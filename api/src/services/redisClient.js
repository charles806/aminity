import redis from '../config/redis.js';
import env from '../config/env.js';

const OTP_PREFIX = 'otp:';
const BLACKLIST_PREFIX = 'blacklist:';
const RATE_LIMIT_PREFIX = 'rate:';

export async function storeOtp(email, otp) {
  const key = `${OTP_PREFIX}${email.toLowerCase()}`;
  await redis.set(key, otp, 'EX', env.OTP_EXPIRY_SECONDS);
}

export async function verifyOtp(email, otp) {
  const key = `${OTP_PREFIX}${email.toLowerCase()}`;
  const stored = await redis.get(key);
  if (!stored || stored !== otp) return false;
  await redis.del(key);
  return true;
}

export async function deleteOtp(email) {
  const key = `${OTP_PREFIX}${email.toLowerCase()}`;
  await redis.del(key);
}

export async function blacklistToken(jti, expiresAt) {
  const key = `${BLACKLIST_PREFIX}${jti}`;
  const ttl = Math.max(0, Math.floor(expiresAt - Date.now() / 1000));
  if (ttl > 0) {
    await redis.set(key, '1', 'EX', ttl);
  }
}

export async function isTokenBlacklisted(jti) {
  const key = `${BLACKLIST_PREFIX}${jti}`;
  const result = await redis.get(key);
  return result !== null;
}

export async function checkRateLimit(key, maxAttempts, windowSeconds) {
  const redisKey = `${RATE_LIMIT_PREFIX}${key}`;
  const current = await redis.incr(redisKey);
  if (current === 1) {
    await redis.expire(redisKey, windowSeconds);
  }
  const ttl = await redis.ttl(redisKey);
  return { allowed: current <= maxAttempts, remaining: Math.max(0, maxAttempts - current), ttl };
}

export async function resetRateLimit(key) {
  const redisKey = `${RATE_LIMIT_PREFIX}${key}`;
  await redis.del(redisKey);
}
