const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../config/firebase');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'vishwas-dev-secret-change-in-prod';
const JWT_EXPIRES = '7d';

function signToken(uid, email) {
  return jwt.sign({ uid, email }, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}

// ──────────────────────────────────────────────────────────────────────────────
// POST /signup
// Body: { email, password, name? }
// Returns: { token, userId, email }
// ──────────────────────────────────────────────────────────────────────────────
router.post('/signup', async (req, res) => {
  const { email, password, name } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: '`email` and `password` are required.' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  }

  const db = getDb();

  // Check if email already exists
  const existing = await db.collection('users').where('email', '==', email).get();
  if (!existing.empty) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const userId = uuidv4();

  await db.collection('users').doc(userId).set({
    userId,
    email,
    name: name || null,
    passwordHash,
    createdAt: new Date().toISOString(),
    plan: 'free',
  });

  const token = signToken(userId, email);
  res.status(201).json({ token, userId, email });
});

// ──────────────────────────────────────────────────────────────────────────────
// POST /login
// Body: { email, password }
// Returns: { token, userId, email }
// ──────────────────────────────────────────────────────────────────────────────
router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: '`email` and `password` are required.' });
  }

  const db = getDb();
  const snap = await db.collection('users').where('email', '==', email).get();

  if (snap.empty) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const userDoc = snap.docs[0];
  const user = userDoc.data();

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const token = signToken(user.userId, user.email);
  res.json({ token, userId: user.userId, email: user.email, name: user.name });
});

module.exports = router;
