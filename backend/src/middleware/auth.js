const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'vishwas-dev-secret-change-in-prod';

/**
 * authMiddleware — validates a Bearer JWT token.
 * Attaches req.userId and req.userEmail on success.
 */
function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorised: missing or malformed token.' });
  }

  const token = authHeader.slice(7);

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.userId = payload.uid;
    req.userEmail = payload.email;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Unauthorised: invalid or expired token.' });
  }
}

module.exports = { authMiddleware };
