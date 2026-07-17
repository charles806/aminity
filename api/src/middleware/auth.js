import { verifyAccessToken } from '../utils/jwt.js';
import { isTokenBlacklisted } from '../services/redisClient.js';
import User from '../models/user.js';
import ApiError from '../utils/ApiError.js';

export default async function authMiddleware(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new ApiError(401, 'Authentication required');
    }

    const token = authHeader.split(' ')[1];
    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        throw new ApiError(401, 'Token expired');
      }
      throw new ApiError(401, 'Invalid token');
    }

    const blacklisted = await isTokenBlacklisted(decoded.jti);
    if (blacklisted) {
      throw new ApiError(401, 'Token has been revoked');
    }

    const user = await User.findById(decoded.sub);
    if (!user) {
      throw new ApiError(401, 'User not found');
    }

    if (user.isDeleted) {
      throw new ApiError(401, 'Account has been deleted');
    }

    if (user.status === 'suspended' || user.status === 'banned') {
      throw new ApiError(403, `Account is ${user.status}`);
    }

    req.user = {
      id: user._id.toString(),
      role: user.role,
      permissions: user.permissions,
    };

    next();
  } catch (err) {
    next(err);
  }
}
