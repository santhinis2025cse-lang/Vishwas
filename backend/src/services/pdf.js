const puppeteer = require('puppeteer');
const { getBucket } = require('../config/firebase');

/**
 * generateAndUpload — renders a styled HTML report as a PDF and uploads it
 * to Firebase Cloud Storage.
 *
 * @param {string} auditId
 * @param {Object} reportData
 * @returns {string} signed download URL (7-day expiry)
 */
async function generateAndUpload(auditId, reportData) {
  let browser;
  try {
    browser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    const page = await browser.newPage();
    const html = buildReportHtml(reportData);
    await page.setContent(html, { waitUntil: 'networkidle0' });

    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '15mm', bottom: '15mm', left: '15mm', right: '15mm' },
    });

    await browser.close();

    // Upload to Firebase Storage
    const bucket = getBucket();
    const fileName = `reports/${auditId}/report.pdf`;
    const file = bucket.file(fileName);

    await file.save(pdfBuffer, { metadata: { contentType: 'application/pdf' } });

    const [signedUrl] = await file.getSignedUrl({
      action: 'read',
      expires: Date.now() + 7 * 24 * 60 * 60 * 1000, // 7-day link
    });

    console.log(`[PDF] Report uploaded for audit ${auditId}`);
    return signedUrl;
  } catch (err) {
    if (browser) await browser.close().catch(() => {});
    console.error(`[PDF] Generation failed for ${auditId}:`, err.message);
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// HTML template for the PDF
// ─────────────────────────────────────────────────────────────────────────────
function buildReportHtml(r) {
  const scoreColor = (s) => {
    if (s >= 80) return '#10b981';
    if (s >= 50) return '#f59e0b';
    return '#ef4444';
  };

  const severityColor = (s) => {
    if (s === 'High') return '#ef4444';
    if (s === 'Medium') return '#f59e0b';
    return '#3b82f6';
  };

  const issuesHtml = (r.topIssues || []).map(issue => `
    <div class="issue-card">
      <div class="issue-header">
        <span class="severity-badge" style="background:${severityColor(issue.severity)}">
          ${issue.severity}
        </span>
        <strong>${escHtml(issue.title)}</strong>
      </div>
      <div class="issue-fix"><strong>Fix:</strong> ${escHtml(issue.fix)}</div>
    </div>
  `).join('');

  const checklistHtml = (r.developerChecklist || []).map(item => `
    <li>${escHtml(item)}</li>
  `).join('');

  const scoreCard = (label, val) => `
    <div class="score-card">
      <div class="score-label">${label}</div>
      <div class="score-val" style="color:${scoreColor(val)}">${val ?? '—'}</div>
    </div>
  `;

  const auditDate = r.createdAt
    ? new Date(r.createdAt).toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' })
    : new Date().toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' });

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Vishwas Audit Report — ${escHtml(r.url)}</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;600;800&display=swap');

  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Outfit', 'Segoe UI', sans-serif;
    color: #1e293b;
    line-height: 1.6;
    background: #fff;
    font-size: 14px;
  }

  /* ── Header ── */
  .header {
    background: linear-gradient(135deg, #1e40af 0%, #7c3aed 100%);
    color: #fff;
    padding: 32px 40px;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
  }
  .logo { font-size: 28px; font-weight: 800; letter-spacing: -0.5px; }
  .logo span { color: #a5f3fc; }
  .header-meta { text-align: right; font-size: 13px; opacity: 0.85; }
  .header-meta .url { font-size: 16px; font-weight: 600; opacity: 1; word-break: break-all; }

  /* ── Overall Score Banner ── */
  .overall-banner {
    background: #f0fdf4;
    border-bottom: 3px solid #10b981;
    padding: 24px 40px;
    display: flex;
    align-items: center;
    gap: 24px;
  }
  .overall-circle {
    width: 80px; height: 80px;
    border-radius: 50%;
    background: #fff;
    border: 4px solid;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 26px;
    font-weight: 800;
    flex-shrink: 0;
  }
  .overall-text h2 { font-size: 20px; color: #0f172a; }
  .overall-text p { font-size: 13px; color: #475569; margin-top: 4px; }

  /* ── Body ── */
  .body { padding: 32px 40px; }

  /* ── Scores Grid ── */
  .section-title {
    font-size: 17px;
    font-weight: 700;
    color: #0f172a;
    margin-bottom: 14px;
    padding-left: 10px;
    border-left: 4px solid #6366f1;
  }
  .scores-grid {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 12px;
    margin-bottom: 36px;
  }
  .score-card {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 12px;
    padding: 14px 10px;
    text-align: center;
  }
  .score-label { font-size: 11px; font-weight: 600; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; }
  .score-val { font-size: 32px; font-weight: 800; margin-top: 6px; }

  /* ── Client Summary ── */
  .summary-box {
    background: linear-gradient(135deg, #eff6ff, #dbeafe);
    border-radius: 12px;
    padding: 20px 24px;
    color: #1e3a8a;
    margin-bottom: 36px;
    font-size: 14px;
    line-height: 1.7;
  }

  /* ── Issues ── */
  .issue-card {
    border: 1px solid #e2e8f0;
    border-radius: 10px;
    padding: 14px 16px;
    margin-bottom: 10px;
    background: #fff;
  }
  .issue-header { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
  .severity-badge {
    font-size: 11px;
    font-weight: 700;
    color: #fff;
    padding: 2px 8px;
    border-radius: 20px;
    text-transform: uppercase;
    flex-shrink: 0;
  }
  .issue-fix { font-size: 13px; color: #475569; margin-top: 4px; }

  /* ── Checklist ── */
  .checklist { padding-left: 22px; }
  .checklist li { margin-bottom: 6px; color: #334155; }

  /* ── Footer ── */
  .footer {
    border-top: 1px solid #e2e8f0;
    padding: 16px 40px;
    text-align: center;
    font-size: 11px;
    color: #94a3b8;
    margin-top: 40px;
  }
</style>
</head>
<body>

<div class="header">
  <div>
    <div class="logo">Vish<span>was</span></div>
    <div style="margin-top:6px;font-size:13px;opacity:0.8">AI-Powered Website Audit</div>
  </div>
  <div class="header-meta">
    <div class="url">${escHtml(r.url)}</div>
    <div style="margin-top:4px">Audit Date: ${auditDate}</div>
  </div>
</div>

<div class="overall-banner">
  <div class="overall-circle" style="border-color:${scoreColor(r.overallScore)};color:${scoreColor(r.overallScore)}">
    ${r.overallScore ?? '—'}
  </div>
  <div class="overall-text">
    <h2>Overall Website Score</h2>
    <p>Based on performance, accessibility, SEO, trust signals, and conversion potential.</p>
  </div>
</div>

<div class="body">

  <div class="section-title">Score Breakdown</div>
  <div class="scores-grid">
    ${scoreCard('Mobile Perf.', r.mobileScore)}
    ${scoreCard('Accessibility', r.accessibilityScore)}
    ${scoreCard('SEO', r.seoScore)}
    ${scoreCard('Trust', r.trustScore)}
    ${scoreCard('Conversion', r.conversionScore)}
  </div>

  <div class="section-title">Executive Summary</div>
  <div class="summary-box">
    ${escHtml(r.clientSummary || '').replace(/\n/g, '<br>')}
  </div>

  <div class="section-title" style="margin-bottom:14px">Top 5 Issues Found</div>
  ${issuesHtml}

  <div class="section-title" style="margin-top:32px;margin-bottom:14px">Developer Action Plan</div>
  <ul class="checklist">
    ${checklistHtml}
  </ul>

</div>

<div class="footer">
  Generated by Vishwas — AI-Powered Website Audit Tool &nbsp;|&nbsp; vishwas.ai
</div>

</body>
</html>`;
}

function escHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = { generateAndUpload };
