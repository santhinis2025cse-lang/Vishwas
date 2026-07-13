const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../config/firebase');
const { runScanPipeline } = require('../services/scanPipeline');

const router = express.Router();

// ──────────────────────────────────────────────────────────────────────────────
// POST /scan
// Body: { url: string, language: 'en'|'hi'|'ta' }
// Returns: { auditId, status: 'processing' }
// ──────────────────────────────────────────────────────────────────────────────
router.post('/scan', async (req, res) => {
  const { url, language = 'en' } = req.body;

  if (!url) {
    return res.status(400).json({ error: '`url` is required.' });
  }

  // Normalise URL
  let normalised = url.trim();
  if (!/^https?:\/\//i.test(normalised)) {
    normalised = 'https://' + normalised;
  }

  const allowedLangs = ['en', 'hi', 'ta'];
  const lang = allowedLangs.includes(language) ? language : 'en';

  const auditId = uuidv4();
  const userId = req.userId || null; // set if authMiddleware ran (optional)

  const db = getDb();
  await db.collection('audits').doc(auditId).set({
    auditId,
    url: normalised,
    language: lang,
    userId,
    status: 'processing',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  // Fire-and-forget — do not await
  runScanPipeline(auditId, normalised, lang, userId).catch(err =>
    console.error(`[Scan] Pipeline error for ${auditId}:`, err.message)
  );

  res.status(202).json({ auditId, status: 'processing' });
});

// ──────────────────────────────────────────────────────────────────────────────
// GET /audit-status/:auditId
// Returns: { status: 'processing'|'analyzing'|'generating_pdf'|'completed'|'failed' }
// ──────────────────────────────────────────────────────────────────────────────
router.get('/audit-status/:auditId', async (req, res) => {
  const { auditId } = req.params;
  const db = getDb();

  const doc = await db.collection('audits').doc(auditId).get();
  if (!doc.exists) {
    return res.status(404).json({ error: 'Audit not found.' });
  }

  const data = doc.data();
  res.json({
    auditId,
    status: data.status,
    url: data.url,
    createdAt: data.createdAt,
    ...(data.error ? { error: data.error } : {}),
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// GET /preview/:auditId
// Returns: { overallScore, topIssue: { title, severity } }
// (Free locked preview — no payment required)
// ──────────────────────────────────────────────────────────────────────────────
router.get('/preview/:auditId', async (req, res) => {
  const { auditId } = req.params;
  const db = getDb();

  // Check audit status first
  const auditDoc = await db.collection('audits').doc(auditId).get();
  if (!auditDoc.exists) {
    return res.status(404).json({ error: 'Audit not found.' });
  }

  const audit = auditDoc.data();
  if (audit.status !== 'completed') {
    return res.status(202).json({ auditId, status: audit.status, preview: null });
  }

  const reportDoc = await db.collection('reports').doc(auditId).get();
  if (!reportDoc.exists) {
    return res.status(404).json({ error: 'Report not found.' });
  }

  const report = reportDoc.data();
  const topIssue = report.topIssues?.[0] || null;

  res.json({
    auditId,
    url: report.url,
    overallScore: report.overallScore,
    topIssue: topIssue
      ? { title: topIssue.title, severity: topIssue.severity }
      : null,
    language: report.language,
    screenshotUrl: report.screenshotUrl || null,
  });
});

module.exports = router;
