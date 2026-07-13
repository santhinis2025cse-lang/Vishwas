const { getDb } = require('../config/firebase');
const { generateEmail } = require('../services/gemini');
const { sendFollowUpEmail } = require('../services/email');
const { logAgent } = require('../services/agentLogger');

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * runFollowUpAgent — finds paid audits older than 3 days without a follow-up
 * email sent, generates a personalised rescan/upsell email via Gemini, and sends it.
 *
 * Designed to be called by a Firebase Scheduled Function (every 24h) or cron.
 * Can also be triggered manually via a protected endpoint.
 */
async function runFollowUpAgent() {
  const db = getDb();
  const cutoffTime = new Date(Date.now() - THREE_DAYS_MS).toISOString();

  console.log('[FollowUpAgent] Running... Cutoff:', cutoffTime);

  let payments;
  try {
    const snap = await db.collection('payments')
      .where('verified', '==', true)
      .where('followUpSent', '==', false)
      .get();

    payments = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (err) {
    console.error('[FollowUpAgent] Could not query payments:', err.message);
    return;
  }

  // Filter to only those older than 3 days
  const eligible = payments.filter(p => {
    const createdAt = p.createdAt || p.verifiedAt;
    if (!createdAt) return false;
    return new Date(createdAt).getTime() < Date.now() - THREE_DAYS_MS;
  });

  console.log(`[FollowUpAgent] Found ${eligible.length} eligible payment(s).`);

  for (const payment of eligible) {
    const { auditId, email } = payment;
    if (!email || !auditId) continue;

    try {
      // Fetch report data for context
      const reportDoc = await db.collection('reports').doc(auditId).get();
      const reportData = reportDoc.exists ? reportDoc.data() : { url: 'your website', overallScore: 0 };

      // Generate follow-up email via Gemini
      const emailContent = await generateEmail('followup', {
        email,
        url: reportData.url,
        overallScore: reportData.overallScore,
        auditId,
      }, auditId);

      // Send it
      await sendFollowUpEmail(email, {
        url: reportData.url,
        overallScore: reportData.overallScore,
        auditId,
        reportUrl: reportData.pdfUrl || null,
      });

      // Mark as sent
      await db.collection('payments').doc(payment.id).update({
        followUpSent: true,
        followUpSentAt: new Date().toISOString(),
      });

      await logAgent({
        agentName: 'FollowUpAgent',
        auditId,
        input: { email, daysSincePurchase: Math.floor((Date.now() - new Date(payment.createdAt).getTime()) / 86400000) },
        output: { emailSubject: emailContent.subject, sent: true },
        decision: `Sent follow-up email to ${email} after 3+ days of inactivity. ` +
                  `Offered rescan and report review to re-engage user.`,
      });

      console.log(`[FollowUpAgent] ✓ Follow-up sent to ${email} for audit ${auditId}`);
    } catch (err) {
      console.error(`[FollowUpAgent] ✗ Failed for ${auditId}:`, err.message);
      await logAgent({
        agentName: 'FollowUpAgent',
        auditId,
        input: { email },
        output: { error: err.message },
        decision: 'Follow-up email failed. Will retry on next 24h cycle.',
      });
    }
  }

  console.log('[FollowUpAgent] Cycle complete.');
  return { processed: eligible.length };
}

module.exports = { runFollowUpAgent };
