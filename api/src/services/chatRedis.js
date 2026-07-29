import redis from '../config/redis.js';
import { checkRateLimit } from './redisClient.js';

const ONLINE_PREFIX = 'chat:online:';
const PRESENCE_PREFIX = 'chat:presence:';
const TYPING_PREFIX = 'chat:typing:';
const RATE_PREFIX = 'chat:rate:';

const ONLINE_TTL = 300;
const PRESENCE_TTL = 86400;
const TYPING_TTL = 7;

export async function addOnlineUser(userId) {
  const key = `${ONLINE_PREFIX}${userId}`;
  await redis.set(key, '1', 'EX', ONLINE_TTL);
}

export async function removeOnlineUser(userId) {
  const key = `${ONLINE_PREFIX}${userId}`;
  await redis.del(key);
}

export async function isUserOnline(userId) {
  const key = `${ONLINE_PREFIX}${userId}`;
  const result = await redis.get(key);
  return result !== null;
}

export async function updatePresence(userId) {
  const key = `${PRESENCE_PREFIX}${userId}`;
  await redis.set(key, String(Date.now()), 'EX', PRESENCE_TTL);
}

export async function getLastSeen(userId) {
  const key = `${PRESENCE_PREFIX}${userId}`;
  const result = await redis.get(key);
  return result ? parseInt(result, 10) : null;
}

export async function setTypingIndicator(conversationId, userId) {
  const key = `${TYPING_PREFIX}${conversationId}:${userId}`;
  await redis.set(key, '1', 'EX', TYPING_TTL);
}

export async function removeTypingIndicator(conversationId, userId) {
  const key = `${TYPING_PREFIX}${conversationId}:${userId}`;
  await redis.del(key);
}

export async function getTypingUsers(conversationId) {
  const pattern = `${TYPING_PREFIX}${conversationId}:*`;
  let cursor = '0';
  const userIds = [];

  do {
    const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 50);
    cursor = nextCursor;
    for (const key of keys) {
      const parts = key.split(':');
      userIds.push(parts[parts.length - 1]);
    }
  } while (cursor !== '0');

  return userIds;
}

export async function checkMessageRate(userId, max = 20, windowSeconds = 10) {
  const key = `${RATE_PREFIX}${userId}`;
  const current = await redis.incr(key);
  if (current === 1) {
    await redis.expire(key, windowSeconds);
  }
  const ttl = await redis.ttl(key);
  return { allowed: current <= max, remaining: Math.max(0, max - current), ttl };
}
