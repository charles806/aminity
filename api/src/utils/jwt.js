import jwt from 'jsonwebtoken';
import env from '../config/env.js';
import crypto from 'crypto';

export function signAccessToken(user) {
  const payload = {
    sub: user._id.toString(),
    role: user.role,
    permissions: user.permissions,
  };
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
    jwtid: crypto.randomUUID(),
  });
}

export function signRefreshToken(user) {
  const payload = { sub: user._id.toString() };
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN,
    jwtid: crypto.randomUUID(),
  });
}

export function verifyAccessToken(token) {
  return jwt.verify(token, env.JWT_SECRET);
}

export function verifyRefreshToken(token) {
  return jwt.verify(token, env.JWT_REFRESH_SECRET);
}

export function getTokenExpiry(token) {
  const decoded = jwt.decode(token);
  return decoded ? decoded.exp : 0;
}

export function decodeToken(token) {
  return jwt.decode(token);
}
