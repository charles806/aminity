import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import User from '../src/models/user.js';
import Follow from '../src/models/follow.js';
import Profile from '../src/models/profile.js';

let app;
let request;
let mongod;

vi.mock('../src/services/redisClient.js', () => {
  return {
    isTokenBlacklisted: vi.fn().mockResolvedValue(false),
    storeOtp: vi.fn().mockResolvedValue(true),
    verifyOtp: vi.fn().mockResolvedValue(true),
    deleteOtp: vi.fn().mockResolvedValue(true),
    blacklistToken: vi.fn().mockResolvedValue(true),
    checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, ttl: 0 }),
    resetRateLimit: vi.fn().mockResolvedValue(true),
  };
});

beforeAll(async () => {
  mongod = await MongoMemoryServer.create({
    instance: {
      timeout: 120000,
    },
  });

  await mongoose.connect(mongod.getUri());

  const { default: express } = await import('express');
  const { default: cors } = await import('cors');
  const { default: helmet } = await import('helmet');
  const { default: routes } = await import('../src/routes/index.js');
  const { default: errorHandler } = await import('../src/middleware/errorHandler.js');
  const { default: supertest } = await import('supertest');

  app = express();
  app.use(helmet());
  app.use(cors());
  app.use(express.json());
  app.use('/api/v1', routes);
  app.use(errorHandler);

  request = supertest(app);
}, 180000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

function signToken(user) {
  return jwt.sign(
    { sub: user._id.toString(), role: user.role, permissions: user.permissions },
    process.env.JWT_SECRET,
    { expiresIn: '15m', jwtid: crypto.randomUUID() }
  );
}

async function createTestUser(overrides = {}) {
  const user = await User.create({
    firstName: 'John',
    lastName: 'Doe',
    username: 'johndoe',
    email: 'john@example.com',
    password: 'password123',
    role: 'user',
    status: 'active',
    ...overrides,
  });
  return user;
}

describe('POST /api/v1/follows/:userId', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.post('/api/v1/follows/000000000000000000000000');
    expect(res.status).toBe(401);
  });

  it('should return 400 for invalid userId format', async () => {
    const user = await createTestUser({ username: 'f1', email: 'f1@example.com' });
    const token = signToken(user);
    const res = await request
      .post('/api/v1/follows/invalid-id')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  it('should return 400 when following yourself', async () => {
    const user = await createTestUser({ username: 'f2', email: 'f2@example.com' });
    const token = signToken(user);
    const res = await request
      .post(`/api/v1/follows/${user._id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('cannot follow yourself');
  });

  it('should return 404 when target user does not exist', async () => {
    const user = await createTestUser({ username: 'f3', email: 'f3@example.com' });
    const token = signToken(user);
    const fakeId = new mongoose.Types.ObjectId();
    const res = await request
      .post(`/api/v1/follows/${fakeId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  it('should follow a public account immediately', async () => {
    const follower = await createTestUser({ username: 'fp1', email: 'fp1@example.com' });
    const target = await createTestUser({ username: 'fp2', email: 'fp2@example.com', isPrivate: false });
    const token = signToken(follower);

    const res = await request
      .post(`/api/v1/follows/${target._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('accepted');

    const follow = await Follow.findOne({ followerId: follower._id, followingId: target._id });
    expect(follow).not.toBeNull();
    expect(follow.status).toBe('accepted');

    const updatedFollower = await User.findById(follower._id);
    const updatedTarget = await User.findById(target._id);
    expect(updatedFollower.followingCount).toBe(1);
    expect(updatedTarget.followersCount).toBe(1);
  });

  it('should create a pending request for a private account', async () => {
    const follower = await createTestUser({ username: 'fp3', email: 'fp3@example.com' });
    const target = await createTestUser({ username: 'fp4', email: 'fp4@example.com', isPrivate: true });
    const token = signToken(follower);

    const res = await request
      .post(`/api/v1/follows/${target._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('pending');

    const follow = await Follow.findOne({ followerId: follower._id, followingId: target._id });
    expect(follow).not.toBeNull();
    expect(follow.status).toBe('pending');

    const updatedFollower = await User.findById(follower._id);
    const updatedTarget = await User.findById(target._id);
    expect(updatedFollower.followingCount).toBe(0);
    expect(updatedTarget.followersCount).toBe(0);
  });

  it('should return 409 for duplicate follow', async () => {
    const follower = await createTestUser({ username: 'fp5', email: 'fp5@example.com' });
    const target = await createTestUser({ username: 'fp6', email: 'fp6@example.com', isPrivate: false });
    const token = signToken(follower);

    await request
      .post(`/api/v1/follows/${target._id}`)
      .set('Authorization', `Bearer ${token}`);

    const res = await request
      .post(`/api/v1/follows/${target._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(409);
  });

  it('should return 409 for duplicate follow request on private account', async () => {
    const follower = await createTestUser({ username: 'fp7', email: 'fp7@example.com' });
    const target = await createTestUser({ username: 'fp8', email: 'fp8@example.com', isPrivate: true });
    const token = signToken(follower);

    await request
      .post(`/api/v1/follows/${target._id}`)
      .set('Authorization', `Bearer ${token}`);

    const res = await request
      .post(`/api/v1/follows/${target._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(409);
  });

  it('should return 403 when blocked user tries to follow', async () => {
    const blocker = await createTestUser({ username: 'blk1', email: 'blk1@example.com' });
    const blocked = await createTestUser({ username: 'blk2', email: 'blk2@example.com' });
    await Follow.create({ followerId: blocker._id, followingId: blocked._id, status: 'blocked' });

    const token = signToken(blocked);
    const res = await request
      .post(`/api/v1/follows/${blocker._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });

  it('should return 403 when blocked user with reverse block tries to follow', async () => {
    const userA = await createTestUser({ username: 'blk3', email: 'blk3@example.com' });
    const userB = await createTestUser({ username: 'blk4', email: 'blk4@example.com' });
    await Follow.create({ followerId: userA._id, followingId: userB._id, status: 'blocked' });

    const token = signToken(userB);
    const res = await request
      .post(`/api/v1/follows/${userA._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });
});

describe('DELETE /api/v1/follows/:userId', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.delete('/api/v1/follows/000000000000000000000000');
    expect(res.status).toBe(401);
  });

  it('should unfollow a user successfully', async () => {
    const follower = await createTestUser({ username: 'unf1', email: 'unf1@example.com' });
    const target = await createTestUser({ username: 'unf2', email: 'unf2@example.com' });
    const token = signToken(follower);

    await Follow.create({ followerId: follower._id, followingId: target._id, status: 'accepted' });
    await User.findByIdAndUpdate(follower._id, { followingCount: 1 });
    await User.findByIdAndUpdate(target._id, { followersCount: 1 });

    const res = await request
      .delete(`/api/v1/follows/${target._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const follow = await Follow.findOne({ followerId: follower._id, followingId: target._id });
    expect(follow).toBeNull();

    const updatedFollower = await User.findById(follower._id);
    const updatedTarget = await User.findById(target._id);
    expect(updatedFollower.followingCount).toBe(0);
    expect(updatedTarget.followersCount).toBe(0);
  });

  it('should return 404 when not following', async () => {
    const follower = await createTestUser({ username: 'unf3', email: 'unf3@example.com' });
    const target = await createTestUser({ username: 'unf4', email: 'unf4@example.com' });
    const token = signToken(follower);

    const res = await request
      .delete(`/api/v1/follows/${target._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/v1/follows/remove/:userId', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.delete('/api/v1/follows/remove/000000000000000000000000');
    expect(res.status).toBe(401);
  });

  it('should remove a follower successfully', async () => {
    const target = await createTestUser({ username: 'rm1', email: 'rm1@example.com' });
    const follower = await createTestUser({ username: 'rm2', email: 'rm2@example.com' });
    const token = signToken(target);

    await Follow.create({ followerId: follower._id, followingId: target._id, status: 'accepted' });
    await User.findByIdAndUpdate(follower._id, { followingCount: 1 });
    await User.findByIdAndUpdate(target._id, { followersCount: 1 });

    const res = await request
      .delete(`/api/v1/follows/remove/${follower._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const follow = await Follow.findOne({ followerId: follower._id, followingId: target._id });
    expect(follow).toBeNull();

    const updatedTarget = await User.findById(target._id);
    const updatedFollower = await User.findById(follower._id);
    expect(updatedTarget.followersCount).toBe(0);
    expect(updatedFollower.followingCount).toBe(0);
  });

  it('should return 404 when user is not a follower', async () => {
    const target = await createTestUser({ username: 'rm3', email: 'rm3@example.com' });
    const notFollower = await createTestUser({ username: 'rm4', email: 'rm4@example.com' });
    const token = signToken(target);

    const res = await request
      .delete(`/api/v1/follows/remove/${notFollower._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('GET /api/v1/follows/followers', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get('/api/v1/follows/followers');
    expect(res.status).toBe(401);
  });

  it('should return a paginated list of followers', async () => {
    const target = await createTestUser({ username: 'fl1', email: 'fl1@example.com' });
    const follower1 = await createTestUser({ username: 'fl2', email: 'fl2@example.com' });
    const follower2 = await createTestUser({ username: 'fl3', email: 'fl3@example.com' });
    const token = signToken(target);

    await Follow.create({ followerId: follower1._id, followingId: target._id, status: 'accepted' });
    await Follow.create({ followerId: follower2._id, followingId: target._id, status: 'accepted' });

    const res = await request
      .get('/api/v1/follows/followers')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.total).toBe(2);
  });

  it('should support pagination', async () => {
    const target = await createTestUser({ username: 'fl4', email: 'fl4@example.com' });
    const token = signToken(target);

    for (let i = 0; i < 5; i++) {
      const f = await createTestUser({ username: `flpg${i}`, email: `flpg${i}@example.com` });
      await Follow.create({ followerId: f._id, followingId: target._id, status: 'accepted' });
    }

    const res = await request
      .get('/api/v1/follows/followers?page=1&limit=2')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(2);
    expect(res.body.total).toBe(5);
    expect(res.body.totalPages).toBe(3);
  });
});

describe('GET /api/v1/follows/following', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get('/api/v1/follows/following');
    expect(res.status).toBe(401);
  });

  it('should return a paginated list of following users', async () => {
    const follower = await createTestUser({ username: 'fw1', email: 'fw1@example.com' });
    const target1 = await createTestUser({ username: 'fw2', email: 'fw2@example.com' });
    const target2 = await createTestUser({ username: 'fw3', email: 'fw3@example.com' });
    const token = signToken(follower);

    await Follow.create({ followerId: follower._id, followingId: target1._id, status: 'accepted' });
    await Follow.create({ followerId: follower._id, followingId: target2._id, status: 'accepted' });

    const res = await request
      .get('/api/v1/follows/following')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.total).toBe(2);
  });

  it('should return empty data when not following anyone', async () => {
    const user = await createTestUser({ username: 'fw4', email: 'fw4@example.com' });
    const token = signToken(user);

    const res = await request
      .get('/api/v1/follows/following')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
    expect(res.body.total).toBe(0);
  });
});

describe('GET /api/v1/follows/requests', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get('/api/v1/follows/requests');
    expect(res.status).toBe(401);
  });

  it('should return pending follow requests for private accounts', async () => {
    const target = await createTestUser({ username: 'rq1', email: 'rq1@example.com', isPrivate: true });
    const requester = await createTestUser({ username: 'rq2', email: 'rq2@example.com' });
    const token = signToken(target);

    await Follow.create({ followerId: requester._id, followingId: target._id, status: 'pending' });

    const res = await request
      .get('/api/v1/follows/requests')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].requester.id).toBe(requester._id.toString());
  });

  it('should return empty array for public accounts', async () => {
    const target = await createTestUser({ username: 'rq3', email: 'rq3@example.com', isPrivate: false });
    const token = signToken(target);

    const res = await request
      .get('/api/v1/follows/requests')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });

  it('should not show accepted follows as requests', async () => {
    const target = await createTestUser({ username: 'rq4', email: 'rq4@example.com', isPrivate: true });
    const requester = await createTestUser({ username: 'rq5', email: 'rq5@example.com' });
    const token = signToken(target);

    await Follow.create({ followerId: requester._id, followingId: target._id, status: 'accepted' });

    const res = await request
      .get('/api/v1/follows/requests')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });
});

describe('PATCH /api/v1/follows/requests/:requestId/accept', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.patch('/api/v1/follows/requests/000000000000000000000000/accept');
    expect(res.status).toBe(401);
  });

  it('should accept a follow request and update counters', async () => {
    const target = await createTestUser({ username: 'ac1', email: 'ac1@example.com', isPrivate: true });
    const requester = await createTestUser({ username: 'ac2', email: 'ac2@example.com' });
    const token = signToken(target);

    const follow = await Follow.create({
      followerId: requester._id,
      followingId: target._id,
      status: 'pending',
    });

    const res = await request
      .patch(`/api/v1/follows/requests/${follow._id}/accept`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const updated = await Follow.findById(follow._id);
    expect(updated.status).toBe('accepted');

    const updatedTarget = await User.findById(target._id);
    const updatedRequester = await User.findById(requester._id);
    expect(updatedTarget.followersCount).toBe(1);
    expect(updatedRequester.followingCount).toBe(1);
  });

  it('should return 404 for non-existent request', async () => {
    const target = await createTestUser({ username: 'ac3', email: 'ac3@example.com', isPrivate: true });
    const token = signToken(target);
    const fakeId = new mongoose.Types.ObjectId();

    const res = await request
      .patch(`/api/v1/follows/requests/${fakeId}/accept`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should return 404 when another user tries to accept', async () => {
    const target = await createTestUser({ username: 'ac4', email: 'ac4@example.com', isPrivate: true });
    const requester = await createTestUser({ username: 'ac5', email: 'ac5@example.com' });
    const other = await createTestUser({ username: 'ac6', email: 'ac6@example.com' });
    const token = signToken(other);

    const follow = await Follow.create({
      followerId: requester._id,
      followingId: target._id,
      status: 'pending',
    });

    const res = await request
      .patch(`/api/v1/follows/requests/${follow._id}/accept`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('PATCH /api/v1/follows/requests/:requestId/reject', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.patch('/api/v1/follows/requests/000000000000000000000000/reject');
    expect(res.status).toBe(401);
  });

  it('should reject a follow request', async () => {
    const target = await createTestUser({ username: 'rj1', email: 'rj1@example.com', isPrivate: true });
    const requester = await createTestUser({ username: 'rj2', email: 'rj2@example.com' });
    const token = signToken(target);

    const follow = await Follow.create({
      followerId: requester._id,
      followingId: target._id,
      status: 'pending',
    });

    const res = await request
      .patch(`/api/v1/follows/requests/${follow._id}/reject`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const deleted = await Follow.findById(follow._id);
    expect(deleted).toBeNull();
  });

  it('should return 404 for non-existent request', async () => {
    const target = await createTestUser({ username: 'rj3', email: 'rj3@example.com', isPrivate: true });
    const token = signToken(target);
    const fakeId = new mongoose.Types.ObjectId();

    const res = await request
      .patch(`/api/v1/follows/requests/${fakeId}/reject`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('POST /api/v1/follows/block/:userId', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.post('/api/v1/follows/block/000000000000000000000000');
    expect(res.status).toBe(401);
  });

  it('should block a user successfully', async () => {
    const blocker = await createTestUser({ username: 'bl1', email: 'bl1@example.com' });
    const blocked = await createTestUser({ username: 'bl2', email: 'bl2@example.com' });
    const token = signToken(blocker);

    const res = await request
      .post(`/api/v1/follows/block/${blocked._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const blockDoc = await Follow.findOne({
      followerId: blocker._id,
      followingId: blocked._id,
      status: 'blocked',
    });
    expect(blockDoc).not.toBeNull();
  });

  it('should remove existing follow relationship when blocking', async () => {
    const blocker = await createTestUser({ username: 'bl3', email: 'bl3@example.com' });
    const blocked = await createTestUser({ username: 'bl4', email: 'bl4@example.com' });
    const token = signToken(blocker);

    await Follow.create({ followerId: blocked._id, followingId: blocker._id, status: 'accepted' });
    await User.findByIdAndUpdate(blocker._id, { followersCount: 1 });
    await User.findByIdAndUpdate(blocked._id, { followingCount: 1 });

    const res = await request
      .post(`/api/v1/follows/block/${blocked._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);

    const accepted = await Follow.findOne({
      followerId: blocked._id,
      followingId: blocker._id,
      status: 'accepted',
    });
    expect(accepted).toBeNull();

    const updatedBlocker = await User.findById(blocker._id);
    expect(updatedBlocker.followersCount).toBe(0);
  });

  it('should return 400 when blocking yourself', async () => {
    const user = await createTestUser({ username: 'bl5', email: 'bl5@example.com' });
    const token = signToken(user);

    const res = await request
      .post(`/api/v1/follows/block/${user._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
  });

  it('should return 409 when user is already blocked', async () => {
    const blocker = await createTestUser({ username: 'bl6', email: 'bl6@example.com' });
    const blocked = await createTestUser({ username: 'bl7', email: 'bl7@example.com' });
    const token = signToken(blocker);

    await Follow.create({ followerId: blocker._id, followingId: blocked._id, status: 'blocked' });

    const res = await request
      .post(`/api/v1/follows/block/${blocked._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(409);
  });
});

describe('DELETE /api/v1/follows/block/:userId', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.delete('/api/v1/follows/block/000000000000000000000000');
    expect(res.status).toBe(401);
  });

  it('should unblock a user successfully', async () => {
    const blocker = await createTestUser({ username: 'ub1', email: 'ub1@example.com' });
    const blocked = await createTestUser({ username: 'ub2', email: 'ub2@example.com' });
    const token = signToken(blocker);

    await Follow.create({ followerId: blocker._id, followingId: blocked._id, status: 'blocked' });

    const res = await request
      .delete(`/api/v1/follows/block/${blocked._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const blockDoc = await Follow.findOne({
      followerId: blocker._id,
      followingId: blocked._id,
      status: 'blocked',
    });
    expect(blockDoc).toBeNull();
  });

  it('should return 404 when user is not blocked', async () => {
    const blocker = await createTestUser({ username: 'ub3', email: 'ub3@example.com' });
    const blocked = await createTestUser({ username: 'ub4', email: 'ub4@example.com' });
    const token = signToken(blocker);

    const res = await request
      .delete(`/api/v1/follows/block/${blocked._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('isBlocked utility', () => {
  it('should detect a blocked relationship', async () => {
    const { default: Follow } = await import('../src/models/follow.js');
    const { isBlocked } = await import('../src/services/follow.js');

    const userA = await createTestUser({ username: 'ut1', email: 'ut1@example.com' });
    const userB = await createTestUser({ username: 'ut2', email: 'ut2@example.com' });

    await Follow.create({ followerId: userA._id, followingId: userB._id, status: 'blocked' });

    const result = await isBlocked(userB._id.toString(), userA._id.toString());
    expect(result).toBe(true);
  });

  it('should return false when no block exists', async () => {
    const { isBlocked } = await import('../src/services/follow.js');

    const userA = await createTestUser({ username: 'ut3', email: 'ut3@example.com' });
    const userB = await createTestUser({ username: 'ut4', email: 'ut4@example.com' });

    const result = await isBlocked(userA._id.toString(), userB._id.toString());
    expect(result).toBe(false);
  });
});

describe('Unauthorized requests', () => {
  it('should return 401 for all endpoints without a token', async () => {
    const fakeId = '000000000000000000000000';
    const endpoints = [
      ['post', `/api/v1/follows/${fakeId}`],
      ['delete', `/api/v1/follows/${fakeId}`],
      ['get', '/api/v1/follows/followers'],
      ['get', '/api/v1/follows/following'],
      ['get', '/api/v1/follows/requests'],
      ['patch', `/api/v1/follows/requests/${fakeId}/accept`],
      ['patch', `/api/v1/follows/requests/${fakeId}/reject`],
      ['delete', `/api/v1/follows/remove/${fakeId}`],
      ['post', `/api/v1/follows/block/${fakeId}`],
      ['delete', `/api/v1/follows/block/${fakeId}`],
    ];

    for (const [method, url] of endpoints) {
      const res = await request[method](url);
      expect(res.status).toBe(401);
    }
  });
});

describe('Counter accuracy', () => {
  it('should maintain accurate counts after multiple operations', async () => {
    const alice = await createTestUser({ username: 'cnt1', email: 'cnt1@example.com', isPrivate: false });
    const bob = await createTestUser({ username: 'cnt2', email: 'cnt2@example.com', isPrivate: false });
    const charlie = await createTestUser({ username: 'cnt3', email: 'cnt3@example.com', isPrivate: false });

    const aliceToken = signToken(alice);
    const bobToken = signToken(bob);
    const charlieToken = signToken(charlie);

    await request.post(`/api/v1/follows/${bob._id}`).set('Authorization', `Bearer ${aliceToken}`);
    await request.post(`/api/v1/follows/${charlie._id}`).set('Authorization', `Bearer ${aliceToken}`);
    await request.post(`/api/v1/follows/${alice._id}`).set('Authorization', `Bearer ${bobToken}`);
    await request.post(`/api/v1/follows/${alice._id}`).set('Authorization', `Bearer ${charlieToken}`);

    let updated = await User.findById(alice._id);
    expect(updated.followingCount).toBe(2);
    expect(updated.followersCount).toBe(2);

    await request.delete(`/api/v1/follows/${bob._id}`).set('Authorization', `Bearer ${aliceToken}`);

    updated = await User.findById(alice._id);
    expect(updated.followingCount).toBe(1);

    updated = await User.findById(bob._id);
    expect(updated.followersCount).toBe(0);

    await request
      .delete(`/api/v1/follows/remove/${charlie._id}`)
      .set('Authorization', `Bearer ${aliceToken}`);

    updated = await User.findById(alice._id);
    expect(updated.followersCount).toBe(1);

    updated = await User.findById(charlie._id);
    expect(updated.followingCount).toBe(0);
  });
});
