const express = require('express');
const { getDb } = require('../config/firebase');
const { getSupportAnswer } = require('../agents/supportAgent');
const { logAgent } = require('../services/agentLogger');

const router = express.Router();

// ──────────────────────────────────────────────────────────────────────────────
// POST /support
// Body: { auditId, question }
// Returns: { answer }
// ──────────────────────────────────────────────────────────────────────────────
router.post('/support', async (req, res) => {
  const { auditId, question } = req.body;

  if (!auditId || !question) {
    return res.status(400).json({ error: '`auditId` and `question` are required.' });
  }

  try {
    const db = getDb();
    
    // Check if audit is unlocked (payment verified)
    const auditDoc = await db.collection('audits').doc(auditId).get();
    if (!auditDoc.exists) {
      return res.status(404).json({ error: 'Audit not found.' });
    }

    const auditData = auditDoc.data();
    if (!auditData.unlocked) {
      return res.status(402).json({ error: 'Payment required to use the support agent.' });
    }

    // Retrieve full report data for context
    const reportDoc = await db.collection('reports').doc(auditId).get();
    if (!reportDoc.exists) {
      return res.status(404).json({ error: 'Report data not found.' });
    }

    const reportData = reportDoc.data();

    // Call Gemini support agent
    const answer = await getSupportAnswer(question, reportData, auditId);

    // Log the interaction
    await logAgent({
      agentName: 'SupportAgent',
      auditId,
      input: { question },
      output: { answer },
      decision: `Answered customer question for audit ${auditId}.`,
    });

    res.json({ answer });
  } catch (err) {
    console.error('[Support] Agent error:', err.message);
    res.status(500).json({ error: 'Failed to process support request.', details: err.message });
  }
});

module.exports = router;
