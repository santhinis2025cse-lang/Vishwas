const { Resend } = require('resend');

function getResendClient() {
  return new Resend(process.env.RESEND_API_KEY || '');
}

const FROM = process.env.RESEND_FROM_EMAIL || 'noreply@vishwas.ai';

/**
 * sendEmail — generic send wrapper.
 *
 * @param {string}   to
 * @param {string}   subject
 * @param {string}   html
 */
async function sendEmail(to, subject, html) {
  if (!process.env.RESEND_API_KEY) {
    console.warn('[Email] RESEND_API_KEY not set — skipping email send.');
    console.log(`[Email] Would send to: ${to} | Subject: ${subject}`);
    return { id: 'mock-email-id', skipped: true };
  }

  const resend = getResendClient();
  const result = await resend.emails.send({ from: FROM, to, subject, html });
  console.log(`[Email] Sent to ${to}: ${result.id}`);
  return result;
}

/**
 * sendOnboardingEmail — report-ready email after payment.
 */
async function sendOnboardingEmail(to, { url, overallScore, reportUrl }) {
  const subject = `🎉 Your Vishwas Audit Report is Ready!`;
  const html = `
    <div style="font-family:'Segoe UI',sans-serif;max-width:600px;margin:0 auto;padding:32px;background:#f8fafc;border-radius:16px">
      <div style="background:linear-gradient(135deg,#1e40af,#7c3aed);padding:24px;border-radius:12px;color:#fff;margin-bottom:24px">
        <h1 style="margin:0;font-size:24px;font-weight:800">Vishwas</h1>
        <p style="margin:8px 0 0;opacity:0.9">AI-Powered Website Audit</p>
      </div>
      <h2 style="color:#0f172a">Your report is ready!</h2>
      <p style="color:#475569;font-size:15px">
        Great news! We've completed the audit for <strong>${url}</strong>.
      </p>
      <div style="background:#fff;border:2px solid #6366f1;border-radius:12px;padding:20px;margin:20px 0;text-align:center">
        <div style="font-size:48px;font-weight:800;color:${overallScore >= 80 ? '#10b981' : overallScore >= 50 ? '#f59e0b' : '#ef4444'}">${overallScore}</div>
        <div style="color:#64748b;font-size:14px;margin-top:4px">Overall Website Score / 100</div>
      </div>
      <p style="color:#475569;font-size:15px">
        Your full report includes a detailed breakdown of performance, accessibility, SEO, security, and conversion score — plus an exact action plan your developer can follow today.
      </p>
      <div style="text-align:center;margin:32px 0">
        <a href="${reportUrl}" style="background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:700;font-size:16px">
          View Full Report →
        </a>
      </div>
      <p style="color:#94a3b8;font-size:12px;text-align:center">
        Vishwas AI — Helping Indian businesses build better websites.
      </p>
    </div>
  `;
  return sendEmail(to, subject, html);
}

/**
 * sendFollowUpEmail — re-engagement email sent 3+ days after audit.
 */
async function sendFollowUpEmail(to, { url, overallScore, auditId, reportUrl }) {
  const subject = `⏰ Don't leave your website behind — your audit is waiting`;
  const html = `
    <div style="font-family:'Segoe UI',sans-serif;max-width:600px;margin:0 auto;padding:32px;background:#f8fafc;border-radius:16px">
      <div style="background:linear-gradient(135deg,#1e40af,#7c3aed);padding:24px;border-radius:12px;color:#fff;margin-bottom:24px">
        <h1 style="margin:0;font-size:24px;font-weight:800">Vishwas</h1>
      </div>
      <h2 style="color:#0f172a">Your competitors aren't waiting</h2>
      <p style="color:#475569;font-size:15px">
        We ran an audit on <strong>${url}</strong> a few days ago and found your website scored <strong>${overallScore}/100</strong>.
        While you wait, your competitors are fixing the same issues and ranking above you.
      </p>
      <p style="color:#475569;font-size:15px">
        Your full audit report is ready — with specific fixes your developer can implement this week to boost your traffic and conversions.
      </p>
      <div style="text-align:center;margin:32px 0">
        <a href="${reportUrl || `${process.env.APP_BASE_URL}/report/${auditId}`}" 
           style="background:linear-gradient(135deg,#ef4444,#f97316);color:#fff;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:700;font-size:16px">
          View My Report Now →
        </a>
      </div>
      <p style="color:#64748b;font-size:13px;text-align:center">
        Want a fresh rescan? <a href="${process.env.APP_BASE_URL}" style="color:#6366f1">Click here</a> to run another audit free.
      </p>
    </div>
  `;
  return sendEmail(to, subject, html);
}

module.exports = { sendEmail, sendOnboardingEmail, sendFollowUpEmail };
