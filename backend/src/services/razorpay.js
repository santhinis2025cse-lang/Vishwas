const Razorpay = require('razorpay');
const crypto = require('crypto');

function getRazorpay() {
  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID || '',
    key_secret: process.env.RAZORPAY_KEY_SECRET || '',
  });
}

const PLAN_AMOUNTS = {
  basic: 49900,    // ₹499.00 in paise
  premium: 99900,  // ₹999.00 in paise
  enterprise: 199900,
};

/**
 * createOrder — creates a Razorpay order.
 *
 * @param {string} auditId
 * @param {string} email
 * @param {string} plan  - 'basic' | 'premium' | 'enterprise'
 * @returns {{ orderId, amount, currency, paymentUrl }}
 */
async function createOrder(auditId, email, plan) {
  const razorpay = getRazorpay();
  const amount = PLAN_AMOUNTS[plan] || PLAN_AMOUNTS.basic;

  const order = await razorpay.orders.create({
    amount,
    currency: 'INR',
    receipt: `audit_${auditId}`,
    notes: { auditId, email, plan },
  });

  // Build a pre-filled payment link URL for redirect flows
  const paymentUrl = buildPaymentUrl(order.id, amount, email);

  return {
    orderId: order.id,
    amount: order.amount,
    currency: order.currency,
    paymentUrl,
  };
}

/**
 * verifyPayment — verifies Razorpay HMAC-SHA256 signature.
 *
 * @param {string} orderId
 * @param {string} paymentId
 * @param {string} signature
 * @returns {boolean}
 */
function verifyPayment(orderId, paymentId, signature) {
  const secret = process.env.RAZORPAY_KEY_SECRET || '';
  const body = `${orderId}|${paymentId}`;
  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(body)
    .digest('hex');
  return expectedSignature === signature;
}

function buildPaymentUrl(orderId, amount, email) {
  // Razorpay Standard Checkout URL (for redirect-based flows)
  // Frontend will use Razorpay.js with this orderId directly
  const base = process.env.APP_BASE_URL || 'http://localhost:3001';
  return `${base}/checkout?order_id=${orderId}&amount=${amount}`;
}

module.exports = { createOrder, verifyPayment };
