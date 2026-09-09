import { checkRateLimit } from '../services/redisClient.js';
import ApiError from '../utils/ApiError.js';

const WINDOW_SECONDS = 900;
const MAX_ATTEMPTS = 5;

export function globalRateLimiter(max = MAX_ATTEMPTS, windowSeconds = WINDOW_SECONDS) {
  return async function (req, res, next) {
    try {
      const clientIp = req.ip || req.connection.remoteAddress || 'unknown';
      const key = `global:${clientIp}`;
      const { allowed, ttl } = await checkRateLimit(key, max, windowSeconds);
      if (!allowed) {
        res.set('Retry-After', String(ttl));
        throw new ApiError(429, `Too many requests. Try again in ${ttl} seconds.`);
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function loginRateLimiter() {
  return async function (req, res, next) {
    try {
      const clientIp = req.ip || req.connection.remoteAddress || 'unknown';
      const key = `login:${clientIp}`;
      const { allowed, ttl } = await checkRateLimit(key, 5, 900);
      if (!allowed) {
        res.set('Retry-After', String(ttl));
        throw new ApiError(429, `Too many login attempts. Try again in ${ttl} seconds.`);
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function otpRateLimiter() {
  return async function (req, res, next) {
    try {
      const clientIp = req.ip || req.connection.remoteAddress || 'unknown';
      const key = `otp:${clientIp}`;
      const { allowed, ttl } = await checkRateLimit(key, 3, 900);
      if (!allowed) {
        res.set('Retry-After', String(ttl));
        throw new ApiError(429, `Too many OTP requests. Try again in ${ttl} seconds.`);
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function messageRateLimiter() {
  return async function (req, res, next) {
    try {
      const key = `chat:rate:${req.user.id}`;
      const { allowed, ttl } = await checkRateLimit(key, 20, 10);
      if (!allowed) {
        res.set('Retry-After', String(ttl));
        throw new ApiError(429, `Too many messages. Try again in ${ttl} seconds.`);
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function postRateLimiter() {
  return async function (req, res, next) {
    try {
      const key = `post:rate:${req.user.id}`;
      const { allowed, ttl } = await checkRateLimit(key, 30, 900);
      if (!allowed) {
        res.set('Retry-After', String(ttl));
        throw new ApiError(429, `Too many requests. Try again in ${ttl} seconds.`);
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
