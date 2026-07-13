const { GoogleGenerativeAI } = require('@google/generative-ai');
const { logAgent } = require('./agentLogger');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

/**
 * Get a Gemini model instance.
 * Uses gemini-2.0-flash for speed as specified.
 */
function getModel() {
  return genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });
}

/**
 * analyzeAudit — core analysis prompt.
 * Takes raw scan data and returns a structured JSON report.
 *
 * @param {Object} rawData - { url, axeViolations, psiScores, psiMetrics }
 * @param {string} auditId
 * @returns {Object} structured report JSON
 */
async function analyzeAudit(rawData, auditId) {
  const model = getModel();

  const prompt = `
You are an expert web quality analyst. Analyze the following raw scan data for a website audit and return a structured JSON report.

Website URL: ${rawData.url}

PageSpeed Insights Scores (0-100):
- Performance (mobile): ${rawData.psiScores?.performance ?? 'N/A'}
- Accessibility: ${rawData.psiScores?.accessibility ?? 'N/A'}
- Best Practices: ${rawData.psiScores?.bestPractices ?? 'N/A'}
- SEO: ${rawData.psiScores?.seo ?? 'N/A'}

PageSpeed Metrics:
${JSON.stringify(rawData.psiMetrics || {}, null, 2)}

Accessibility Violations (axe-core):
${JSON.stringify((rawData.axeViolations || []).slice(0, 20), null, 2)}

Your task: Generate a comprehensive audit report. Return ONLY valid JSON with this exact structure:
{
  "overallScore": <0-100 integer, weighted average>,
  "trustScore": <0-100, based on best practices + security headers>,
  "mobileScore": <0-100, based on PSI performance>,
  "accessibilityScore": <0-100, based on PSI accessibility + axe violations>,
  "seoScore": <0-100, based on PSI SEO>,
  "conversionScore": <0-100, estimated impact on conversion rate>,
  "topIssues": [
    {
      "title": "<concise issue name>",
      "severity": "<High|Medium|Low>",
      "fix": "<specific actionable fix, 1-2 sentences>",
      "reason": "<one-line reason why this matters>"
    }
  ],
  "developerChecklist": [
    "<actionable technical checklist item>"
  ],
  "clientSummary": "<2-3 paragraph non-technical summary for a business owner explaining what's wrong and the business impact>"
}

Rules:
- topIssues: list exactly 5 issues, ranked by severity (High first)
- developerChecklist: 8-10 specific, actionable items
- clientSummary: friendly, business-impact focused, no jargon
- All scores must be integers 0-100
- Return ONLY the JSON object, no markdown fences, no explanation
`;

  const input = { url: rawData.url, psiScores: rawData.psiScores, axeCount: rawData.axeViolations?.length };

  try {
    const result = await model.generateContent(prompt);
    const text = result.response.text().trim();

    // Strip markdown code fences if present
    const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(cleaned);

    await logAgent({
      agentName: 'AuditAnalysisAgent',
      auditId,
      input,
      output: parsed,
      decision: `Generated structured audit report. Overall score: ${parsed.overallScore}. Top issue: ${parsed.topIssues?.[0]?.title}.`,
    });

    return parsed;
  } catch (err) {
    await logAgent({
      agentName: 'AuditAnalysisAgent',
      auditId,
      input,
      output: { error: err.message },
      decision: 'Gemini analysis failed — returning fallback report.',
    });
    throw new Error(`Gemini analyzeAudit failed: ${err.message}`);
  }
}

/**
 * translateReport — adapts report into the requested language.
 * Not a literal translation — simplified for a non-technical business owner.
 *
 * @param {Object} reportJson - the English report from analyzeAudit
 * @param {string} language   - 'en' | 'hi' | 'ta'
 * @param {string} auditId
 * @returns {Object} same structure, text adapted to language
 */
async function translateReport(reportJson, language, auditId) {
  if (language === 'en') return reportJson; // no translation needed

  const langMap = { hi: 'Hindi', ta: 'Tamil' };
  const targetLang = langMap[language] || 'English';
  const model = getModel();

  const prompt = `
You are a multilingual business communication expert.

Below is a website audit report in English. Adapt it to ${targetLang} for a non-technical Indian business owner.
Rules:
- Do NOT translate technical terms like "HTML", "CSS", "SEO", "PageSpeed" — keep them as-is
- Simplify language; avoid jargon
- Keep the same JSON structure exactly — only translate the text values of: topIssues[].title, topIssues[].fix, topIssues[].reason, developerChecklist items, clientSummary
- Scores are numbers — do NOT translate them
- Return ONLY valid JSON with the identical structure

Report to adapt:
${JSON.stringify(reportJson, null, 2)}
`;

  try {
    const result = await model.generateContent(prompt);
    const text = result.response.text().trim();
    const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const translated = JSON.parse(cleaned);

    await logAgent({
      agentName: 'TranslationAgent',
      auditId,
      input: { language, originalLanguage: 'en' },
      output: { translated: true },
      decision: `Adapted report to ${targetLang} for business owner readability.`,
    });

    return translated;
  } catch (err) {
    console.error('[Gemini] translateReport failed, returning English:', err.message);
    await logAgent({
      agentName: 'TranslationAgent',
      auditId,
      input: { language },
      output: { error: err.message },
      decision: 'Translation failed — falling back to English report.',
    });
    return reportJson; // graceful fallback
  }
}

/**
 * generateSupportAnswer — answers a customer question using their report context.
 *
 * @param {string} question
 * @param {Object} reportData
 * @param {string} auditId
 * @returns {string} answer
 */
async function generateSupportAnswer(question, reportData, auditId) {
  const model = getModel();

  const prompt = `
You are a helpful website quality consultant for the product "Vishwas".
A customer is asking a question about their audit report. Answer it in a friendly, clear, non-technical way.

Their audit report:
- URL: ${reportData.url}
- Overall Score: ${reportData.overallScore}/100
- Top Issues: ${reportData.topIssues?.slice(0, 3).map(i => i.title).join(', ')}
- Client Summary: ${reportData.clientSummary}

Customer question: "${question}"

Provide a helpful, concise answer (2-4 sentences). If they ask about a specific issue, explain it simply and suggest next steps.
`;

  try {
    const result = await model.generateContent(prompt);
    const answer = result.response.text().trim();

    await logAgent({
      agentName: 'SupportAgent',
      auditId,
      input: { question },
      output: { answer },
      decision: 'Generated support answer based on report context.',
    });

    return answer;
  } catch (err) {
    await logAgent({
      agentName: 'SupportAgent',
      auditId,
      input: { question },
      output: { error: err.message },
      decision: 'Support answer generation failed.',
    });
    throw new Error(`Support answer failed: ${err.message}`);
  }
}

/**
 * generateEmail — generates email body for onboarding or follow-up.
 *
 * @param {'onboarding'|'followup'} type
 * @param {Object} data - { email, url, overallScore, reportUrl?, auditId? }
 * @param {string} auditId
 * @returns {{ subject: string, html: string }}
 */
async function generateEmail(type, data, auditId) {
  const model = getModel();

  let prompt;
  if (type === 'onboarding') {
    prompt = `
Generate a professional, warm onboarding email for a business owner whose website audit is ready.
Website: ${data.url}
Overall Score: ${data.overallScore}/100
Report URL: ${data.reportUrl}

Return JSON with fields: { "subject": "...", "html": "..." }
The email should:
- Welcome them to Vishwas
- Highlight their overall score
- Tease 1-2 key findings (don't give too much away)
- Include a clear CTA button linking to ${data.reportUrl}
- Be warm, professional, 150-200 words
Return ONLY JSON.
`;
  } else {
    prompt = `
Generate a follow-up email for a business owner who got a website audit 3+ days ago but hasn't taken action.
Website: ${data.url}
Overall Score: ${data.overallScore}/100
Audit ID: ${data.auditId}

Return JSON with fields: { "subject": "...", "html": "..." }
The email should:
- Remind them of their audit
- Create urgency (competitors are ahead)
- Offer a free rescan or upsell to premium plan
- Include a CTA to view their report
- Be friendly, 120-160 words
Return ONLY JSON.
`;
  }

  try {
    const result = await model.generateContent(prompt);
    const text = result.response.text().trim();
    const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const emailData = JSON.parse(cleaned);

    await logAgent({
      agentName: type === 'onboarding' ? 'OnboardingAgent' : 'FollowUpAgent',
      auditId,
      input: { type, url: data.url },
      output: { subject: emailData.subject },
      decision: `Generated ${type} email for ${data.email || 'user'}.`,
    });

    return emailData;
  } catch (err) {
    const fallback = {
      subject: type === 'onboarding'
        ? 'Your Vishwas Audit Report is Ready!'
        : 'Don\'t forget your Vishwas audit results',
      html: `<p>Your website audit for <strong>${data.url}</strong> is ready. View your report to see your score and top recommendations.</p>`,
    };
    return fallback;
  }
}

module.exports = { analyzeAudit, translateReport, generateSupportAnswer, generateEmail };
