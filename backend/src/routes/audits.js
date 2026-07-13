const express = require('express');
const { getDb } = require('../config/firebase');
const { authMiddleware } = require('../middleware/auth');

const router = express.Router();

// ──────────────────────────────────────────────────────────────────────────────
// GET /my-audits
// Requires: Authorization: Bearer <JWT>
// Returns: Array of audits belonging to the authenticated user
// ──────────────────────────────────────────────────────────────────────────────
router.get('/my-audits', authMiddleware, async (req, res) => {
  const db = getDb();
  const userId = req.userId;

  try {
    const snap = await db.collection('audits').where('userId', '==', userId).get();

    const audits = snap.docs.map(doc => {
      const d = doc.data();
      return {
        auditId: doc.id,
        url: d.url,
        status: d.status,
        overallScore: d.overallScore || null,
        language: d.language,
        unlocked: d.unlocked || false,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      };
    });

    // Sort newest first
    audits.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.json({ userId, audits });
  } catch (err) {
    console.error('[My Audits] Error:', err.message);
    res.status(500).json({ error: 'Failed to fetch audits.' });
  }
});

module.exports = router;
