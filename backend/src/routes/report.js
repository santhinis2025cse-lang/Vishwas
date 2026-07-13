const express = require('express');
const { getDb } = require('../config/firebase');

const router = express.Router();

// ──────────────────────────────────────────────────────────────────────────────
// GET /report/:auditId
// Returns the full report JSON (requires payment to be verified / unlocked)
// ──────────────────────────────────────────────────────────────────────────────
router.get('/report/:auditId', async (req, res) => {
  const { auditId } = req.params;
  const db = getDb();

  // Check audit
  const auditDoc = await db.collection('audits').doc(auditId).get();
  if (!auditDoc.exists) {
    return res.status(404).json({ error: 'Audit not found.' });
  }

  const audit = auditDoc.data();
  if (audit.status !== 'completed') {
    return res.status(202).json({
      auditId,
      status: audit.status,
      message: 'Audit is not yet complete.',
    });
  }

  // Check payment unlock
  if (!audit.unlocked) {
    return res.status(402).json({
      error: 'Payment required.',
      auditId,
      message: 'This report is locked. Please complete payment to access the full report.',
    });
  }

  // Fetch report
  const reportDoc = await db.collection('reports').doc(auditId).get();
  if (!reportDoc.exists) {
    return res.status(404).json({ error: 'Report data not found.' });
  }

  const report = reportDoc.data();

  res.json({
    url: report.url,
    overallScore: report.overallScore,
    trustScore: report.trustScore,
    mobileScore: report.mobileScore,
    accessibilityScore: report.accessibilityScore,
    seoScore: report.seoScore,
    conversionScore: report.conversionScore,
    topIssues: report.topIssues || [],
    developerChecklist: report.developerChecklist || [],
    clientSummary: report.clientSummary,
    language: report.language,
    screenshotUrl: report.screenshotUrl || null,
    pdfUrl: report.pdfUrl || null,
    createdAt: report.createdAt,
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// GET /report/:auditId/pdf
// Returns { pdfUrl } — signed URL to the generated PDF (requires unlock)
// ──────────────────────────────────────────────────────────────────────────────
router.get('/report/:auditId/pdf', async (req, res) => {
  const { auditId } = req.params;
  const db = getDb();

  const auditDoc = await db.collection('audits').doc(auditId).get();
  if (!auditDoc.exists) {
    return res.status(404).json({ error: 'Audit not found.' });
  }

  const audit = auditDoc.data();
  if (!audit.unlocked) {
    return res.status(402).json({
      error: 'Payment required to download the PDF report.',
    });
  }

  const reportDoc = await db.collection('reports').doc(auditId).get();
  if (!reportDoc.exists) {
    return res.status(404).json({ error: 'Report not found.' });
  }

  const { pdfUrl } = reportDoc.data();
  if (!pdfUrl) {
    return res.status(404).json({ error: 'PDF not yet generated. Please try again shortly.' });
  }

  res.json({ auditId, pdfUrl });
});

module.exports = router;
