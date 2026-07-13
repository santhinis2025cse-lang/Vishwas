const { getDb } = require('../config/firebase');

/**
 * logAgent — writes a structured log entry to the `agent_logs` Firestore collection.
 *
 * @param {Object} params
 * @param {string} params.agentName   - Human-readable name of the agent
 * @param {string} params.auditId     - Associated audit document ID
 * @param {*}      params.input       - Input data passed to the agent / Gemini call
 * @param {*}      params.output      - Output / result returned
 * @param {string} params.decision    - Short note on what the AI decided and why
 */
async function logAgent({ agentName, auditId, input, output, decision }) {
  try {
    const db = getDb();
    await db.collection('agent_logs').add({
      agentName,
      auditId: auditId || null,
      input,
      output,
      decision,
      timestamp: db.FieldValue?.serverTimestamp?.() ?? new Date().toISOString(),
    });
  } catch (err) {
    // Never let logging failures crash the main flow
    console.error('[AgentLogger] Failed to write log:', err.message);
  }
}

module.exports = { logAgent };
