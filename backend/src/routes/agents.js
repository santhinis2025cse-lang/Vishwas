const express = require('express');
const { runFollowUpAgent } = require('../agents/followUpAgent');

const router = express.Router();

// ──────────────────────────────────────────────────────────────────────────────
// POST /agent/followup
// Triggers the follow-up agent run (secured by secret API key in production)
// ──────────────────────────────────────────────────────────────────────────────
router.post('/agent/followup', async (req, res) => {
  const authHeader = req.headers['x-agent-key'];
  const agentKey = process.env.AGENT_CRON_KEY || 'vishwas-cron-key-123';

  if (process.env.NODE_ENV === 'production' && (!authHeader || authHeader !== agentKey)) {
    return res.status(401).json({ error: 'Unauthorised agent action.' });
  }

  try {
    const result = await runFollowUpAgent();
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('[Agent Trigger] Follow-up failed:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
