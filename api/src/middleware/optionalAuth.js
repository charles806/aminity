import { verifyAccessToken } from '../utils/jwt.js';

export default async function optionalAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next();
    }

    const token = authHeader.split(' ')[1];
    const decoded = verifyAccessToken(token);

    req.user = {
      id: decoded.sub,
      role: decoded.role,
      permissions: decoded.permissions,
    };
  } catch {
    // Token invalid or expired — continue without user
  }

  next();
}
