const express = require('express');
const { getDb } = require('../config/firebase');
const { createOrder, verifyPayment } = require('../services/razorpay');
const { runOnboardingAgent } = require('../agents/onboardingAgent');

const router = express.Router();

// ──────────────────────────────────────────────────────────────────────────────
// POST /create-payment
// Body: { auditId, email, plan }
// Returns: { paymentUrl, orderId, amount, currency }
// ──────────────────────────────────────────────────────────────────────────────
router.post('/create-payment', async (req, res) => {
  const { auditId, email, plan = 'basic' } = req.body;

  if (!auditId || !email) {
    return res.status(400).json({ error: '`auditId` and `email` are required.' });
  }

  // Verify the audit exists and is completed
  const db = getDb();
  const auditDoc = await db.collection('audits').doc(auditId).get();
  if (!auditDoc.exists) {
    return res.status(404).json({ error: 'Audit not found.' });
  }

  if (!process.env.RAZORPAY_KEY_ID) {
    // Dev mode: return mock payment info
    const mockOrderId = `order_mock_${auditId.slice(0, 8)}`;
    await db.collection('payments').doc(mockOrderId).set({
      auditId,
      email,
      plan,
      orderId: mockOrderId,
      amount: 49900,
      currency: 'INR',
      verified: false,
      followUpSent: false,
      createdAt: new Date().toISOString(),
    });
    return res.json({
      orderId: mockOrderId,
      amount: 49900,
      currency: 'INR',
      paymentUrl: `${process.env.APP_BASE_URL || 'http://localhost:3001'}/checkout?order_id=${mockOrderId}`,
      keyId: 'rzp_test_mock',
      _note: 'Running in dev mode — no real payment will be charged.',
    });
  }

  try {
    const { orderId, amount, currency, paymentUrl } = await createOrder(auditId, email, plan);

    await db.collection('payments').doc(orderId).set({
      auditId,
      email,
      plan,
      orderId,
      amount,
      currency,
      verified: false,
      followUpSent: false,
      createdAt: new Date().toISOString(),
    });

    res.json({ paymentUrl, orderId, amount, currency, keyId: process.env.RAZORPAY_KEY_ID });
  } catch (err) {
    console.error('[Payment] createOrder failed:', err.message);
    res.status(500).json({ error: 'Failed to create payment order.', details: err.message });
  }
});

// ──────────────────────────────────────────────────────────────────────────────
// POST /verify-payment
// Body: { orderId, paymentId, signature? }
// Returns: { verified: boolean, auditId }
// ──────────────────────────────────────────────────────────────────────────────
router.post('/verify-payment', async (req, res) => {
  const { orderId, paymentId, signature } = req.body;

  if (!orderId || !paymentId) {
    return res.status(400).json({ error: '`orderId` and `paymentId` are required.' });
  }

  const db = getDb();
  const paymentDoc = await db.collection('payments').doc(orderId).get();

  if (!paymentDoc.exists) {
    return res.status(404).json({ error: 'Payment order not found.' });
  }

  const paymentData = paymentDoc.data();

  // Skip signature verification in dev mode
  let verified = false;
  if (!process.env.RAZORPAY_KEY_SECRET || orderId.startsWith('order_mock_')) {
    verified = true; // dev bypass
    console.warn('[Payment] Dev mode — skipping signature verification.');
  } else {
    verified = verifyPayment(orderId, paymentId, signature || '');
  }

  if (!verified) {
    return res.status(400).json({ verified: false, error: 'Payment signature verification failed.' });
  }

  // Mark payment as verified
  await db.collection('payments').doc(orderId).update({
    verified: true,
    paymentId,
    verifiedAt: new Date().toISOString(),
  });

  // Unlock the audit report
  const { auditId, email } = paymentData;
  await db.collection('audits').doc(auditId).update({
    unlocked: true,
    unlockedAt: new Date().toISOString(),
  });

  // Trigger onboarding agent (non-blocking)
  const reportDoc = await db.collection('reports').doc(auditId).get();
  const reportData = reportDoc.exists ? reportDoc.data() : {};
  runOnboardingAgent(auditId, email, reportData).catch(err =>
    console.error('[Payment] OnboardingAgent error:', err.message)
  );

  res.json({ verified: true, auditId });
});

module.exports = router;
