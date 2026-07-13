const { generateEmail } = require('../services/gemini');
const { sendOnboardingEmail } = require('../services/email');
const { logAgent } = require('../services/agentLogger');
const { getDb } = require('../config/firebase');

/**
 * runOnboardingAgent — triggered after a payment is verified.
 * Generates a personalized welcome email via Gemini and sends it via Resend.
 *
 * @param {string} auditId
 * @param {string} email      - customer's email
 * @param {Object} reportData - the audit report
 */
async function runOnboardingAgent(auditId, email, reportData) {
  const db = getDb();
  const reportUrl = `${process.env.APP_BASE_URL || 'http://localhost:3001'}/report/${auditId}`;

  try {
    // Generate personalised email content via Gemini
    const emailContent = await generateEmail('onboarding', {
      email,
      url: reportData.url,
      overallScore: reportData.overallScore,
      reportUrl,
    }, auditId);

    // Send email
    await sendOnboardingEmail(email, {
      url: reportData.url,
      overallScore: reportData.overallScore,
      reportUrl,
    });

    // Mark onboarding email sent on the payment doc
    const paymentsSnap = await db.collection('payments')
      .where('auditId', '==', auditId)
      .get();

    if (!paymentsSnap.empty) {
      await paymentsSnap.docs[0].ref?.update?.({ onboardingEmailSent: true });
    }

    await logAgent({
      agentName: 'OnboardingAgent',
      auditId,
      input: { email, url: reportData.url },
      output: { emailSubject: emailContent.subject, sent: true },
      decision: `Sent onboarding email to ${email} for audit ${auditId}. ` +
                `Report score: ${reportData.overallScore}. Report URL included.`,
    });

    console.log(`[OnboardingAgent] ✓ Email sent to ${email} for audit ${auditId}`);
  } catch (err) {
    console.error('[OnboardingAgent] ✗ Failed:', err.message);
    await logAgent({
      agentName: 'OnboardingAgent',
      auditId,
      input: { email },
      output: { error: err.message },
      decision: 'Onboarding email failed — will not retry automatically.',
    });
  }
}

module.exports = { runOnboardingAgent };
