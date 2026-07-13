const { generateSupportAnswer } = require('../services/gemini');

/**
 * getSupportAnswer — answers a customer question using their report data.
 *
 * @param {string} question
 * @param {Object} reportData
 * @param {string} auditId
 * @returns {string} answer
 */
async function getSupportAnswer(question, reportData, auditId) {
  return generateSupportAnswer(question, reportData, auditId);
}

module.exports = { getSupportAnswer };
