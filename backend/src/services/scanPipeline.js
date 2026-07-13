const { chromium } = require('playwright');
const axios = require('axios');
const { getDb, getBucket } = require('../config/firebase');
const { analyzeAudit, translateReport } = require('./gemini');
const { generateAndUpload } = require('./pdf');

const PAGESPEED_API = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
const AXE_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/axe-core/4.10.2/axe.min.js';

/**
 * runScanPipeline — the full async scan pipeline.
 * Called fire-and-forget from POST /scan.
 * Updates Firestore as it progresses so the status endpoint stays accurate.
 *
 * @param {string} auditId
 * @param {string} url
 * @param {string} language  - 'en' | 'hi' | 'ta'
 * @param {string} userId    - may be null for anonymous scans
 */
async function runScanPipeline(auditId, url, language, userId) {
  const db = getDb();
  const auditRef = db.collection('audits').doc(auditId);

  const updateStatus = (status, extra = {}) =>
    auditRef.update({ status, updatedAt: new Date().toISOString(), ...extra });

  let screenshotUrl = null;
  let axeViolations = [];
  let psiScores = {};
  let psiMetrics = {};

  try {
    // ── Step 1: PageSpeed Insights (runs in parallel with Playwright) ──────────
    const psiPromise = fetchPageSpeed(url);

    // ── Step 2: Playwright + axe-core ─────────────────────────────────────────
    const playwrightResult = await runPlaywrightAndAxe(url, auditId);
    axeViolations = playwrightResult.violations;

    // Upload screenshot to Firebase Storage
    if (playwrightResult.screenshotBuffer) {
      screenshotUrl = await uploadScreenshot(
        playwrightResult.screenshotBuffer,
        auditId
      );
    }

    // Await PSI
    const psiData = await psiPromise;
    psiScores = psiData.scores;
    psiMetrics = psiData.metrics;

    // ── Step 3: Gemini analysis ────────────────────────────────────────────────
    await updateStatus('analyzing');
    const rawData = { url, axeViolations, psiScores, psiMetrics };
    let report = await analyzeAudit(rawData, auditId);

    // ── Step 4: Gemini translation (if not English) ────────────────────────────
    report = await translateReport(report, language, auditId);
    report.language = language;
    report.url = url;
    report.screenshotUrl = screenshotUrl;
    report.createdAt = new Date().toISOString();

    // ── Step 5: Save report to Firestore ──────────────────────────────────────
    await db.collection('reports').doc(auditId).set(report);

    // ── Step 6: Generate PDF ───────────────────────────────────────────────────
    await updateStatus('generating_pdf');
    const pdfUrl = await generateAndUpload(auditId, report);
    await db.collection('reports').doc(auditId).update({ pdfUrl });

    // ── Step 7: Mark completed ────────────────────────────────────────────────
    await updateStatus('completed', {
      overallScore: report.overallScore,
      topIssueSummary: report.topIssues?.[0]?.title || '',
    });

    console.log(`[ScanPipeline] ✓ Audit ${auditId} completed. Score: ${report.overallScore}`);
  } catch (err) {
    console.error(`[ScanPipeline] ✗ Audit ${auditId} failed:`, err.message);
    await updateStatus('failed', { error: err.message }).catch(() => {});
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PageSpeed Insights
// ─────────────────────────────────────────────────────────────────────────────
async function fetchPageSpeed(url) {
  const apiKey = process.env.PAGESPEED_API_KEY;
  if (!apiKey) {
    console.warn('[PSI] PAGESPEED_API_KEY not set — skipping PageSpeed scan.');
    return { scores: {}, metrics: {} };
  }

  const categories = ['performance', 'accessibility', 'best-practices', 'seo'];
  const params = new URLSearchParams({
    url,
    key: apiKey,
    strategy: 'mobile',
  });
  categories.forEach(c => params.append('category', c));

  const response = await axios.get(`${PAGESPEED_API}?${params.toString()}`, {
    timeout: 60000,
  });
  const lr = response.data.lighthouseResult || {};
  const cats = lr.categories || {};
  const audits = lr.audits || {};

  const scores = {
    performance: cats.performance?.score != null ? Math.round(cats.performance.score * 100) : null,
    accessibility: cats.accessibility?.score != null ? Math.round(cats.accessibility.score * 100) : null,
    bestPractices: cats['best-practices']?.score != null ? Math.round(cats['best-practices'].score * 100) : null,
    seo: cats.seo?.score != null ? Math.round(cats.seo.score * 100) : null,
  };

  const metrics = {
    firstContentfulPaint: audits['first-contentful-paint']?.displayValue,
    speedIndex: audits['speed-index']?.displayValue,
    largestContentfulPaint: audits['largest-contentful-paint']?.displayValue,
    timeToInteractive: audits['interactive']?.displayValue,
    totalBlockingTime: audits['total-blocking-time']?.displayValue,
    cumulativeLayoutShift: audits['cumulative-layout-shift']?.displayValue,
  };

  return { scores, metrics };
}

// ─────────────────────────────────────────────────────────────────────────────
// Playwright + axe-core
// ─────────────────────────────────────────────────────────────────────────────
async function runPlaywrightAndAxe(url, auditId) {
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    });
    const page = await context.newPage();

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    // Brief settle time for dynamic content
    await page.waitForTimeout(2000);

    // Screenshot
    const screenshotBuffer = await page.screenshot({ fullPage: false, type: 'jpeg', quality: 80 });

    // Inject axe-core
    let axeScript;
    try {
      axeScript = require('fs').readFileSync(
        require.resolve('axe-core/axe.min.js'),
        'utf8'
      );
    } catch {
      // fallback: download from CDN
      const res = await axios.get(AXE_CDN, { timeout: 15000 });
      axeScript = res.data;
    }

    await page.evaluate(axeScript);
    const axeResults = await page.evaluate(() => axe.run());

    await browser.close();

    return {
      screenshotBuffer,
      violations: axeResults.violations || [],
      passes: axeResults.passes?.length || 0,
    };
  } catch (err) {
    if (browser) await browser.close().catch(() => {});
    console.error(`[Playwright] Error for ${url}:`, err.message);
    return { screenshotBuffer: null, violations: [], passes: 0 };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Screenshot upload
// ─────────────────────────────────────────────────────────────────────────────
async function uploadScreenshot(buffer, auditId) {
  try {
    const bucket = getBucket();
    const fileName = `screenshots/${auditId}.jpg`;
    const file = bucket.file(fileName);
    await file.save(buffer, { metadata: { contentType: 'image/jpeg' } });

    const [url] = await file.getSignedUrl({
      action: 'read',
      expires: Date.now() + 7 * 24 * 60 * 60 * 1000, // 7 days
    });
    return url;
  } catch (err) {
    console.error('[Screenshot] Upload failed:', err.message);
    return null;
  }
}

module.exports = { runScanPipeline };
