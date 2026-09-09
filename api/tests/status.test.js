import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import User from '../src/models/user.js';
import Status from '../src/models/status.js';
import StatusView from '../src/models/statusView.js';
import Follow from '../src/models/follow.js';

let app;
let request;
let mongod;

vi.mock('../src/config/cloudinary.js', () => {
  return {
    default: {
      uploader: {
        upload: vi.fn().mockResolvedValue({
          secure_url: 'https://res.cloudinary.com/test/image/upload/v1/amity/statuses/abc123',
          public_id: 'amity/statuses/abc123',
          bytes: 1024,
        }),
        destroy: vi.fn().mockResolvedValue({ result: 'ok' }),
      },
    },
  };
});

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

beforeEach(async () => {
  await Status.deleteMany({});
  await StatusView.deleteMany({});
  await Follow.deleteMany({});
  await User.deleteMany({});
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

async function createStatus(overrides = {}) {
  const status = await Status.create({
    userId: overrides.userId || new mongoose.Types.ObjectId(),
    type: overrides.type || 'text',
    content: overrides.content || 'Test status',
    media: overrides.media ?? null,
    visibility: overrides.visibility || 'public',
    expiresAt: overrides.expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000),
    isDeleted: overrides.isDeleted ?? false,
    ...overrides,
  });
  return status;
}

describe('POST /api/v1/statuses', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.post('/api/v1/statuses').send({ type: 'text', content: 'Hello' });
    expect(res.status).toBe(401);
  });

  it('should create a text status', async () => {
    const user = await createTestUser({ username: 'st1', email: 'st1@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'text', content: 'Good morning' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.type).toBe('text');
    expect(res.body.data.content).toBe('Good morning');
    expect(res.body.data.user.id).toBe(user._id.toString());

    const status = await Status.findById(res.body.data.id);
    expect(status).not.toBeNull();
  });

  it('should create an image status with caption', async () => {
    const user = await createTestUser({ username: 'st2', email: 'st2@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'image',
        content: 'Sunset vibes',
        media: { url: 'https://example.com/photo.jpg', publicId: 'img1', type: 'image' },
      });

    expect(res.status).toBe(201);
    expect(res.body.data.type).toBe('image');
    expect(res.body.data.media.url).toBe('https://example.com/photo.jpg');
    expect(res.body.data.media.type).toBe('image');
    expect(res.body.data.content).toBe('Sunset vibes');
  });

  it('should create a video status', async () => {
    const user = await createTestUser({ username: 'st3', email: 'st3@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'video',
        media: { url: 'https://example.com/video.mp4', publicId: 'vid1', type: 'video' },
      });

    expect(res.status).toBe(201);
    expect(res.body.data.type).toBe('video');
    expect(res.body.data.media.type).toBe('video');
  });

  it('should reject an empty text status', async () => {
    const user = await createTestUser({ username: 'st4', email: 'st4@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'text', content: '   ' });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain('cannot be empty');
  });

  it('should reject an image status without media', async () => {
    const user = await createTestUser({ username: 'st5', email: 'st5@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'image', content: 'No media here' });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain('Media is required');
  });

  it('should reject a video status without media', async () => {
    const user = await createTestUser({ username: 'st6', email: 'st6@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'video' });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain('Media is required');
  });

  it('should reject a text status with media', async () => {
    const user = await createTestUser({ username: 'st7', email: 'st7@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'text',
        content: 'Text only',
        media: { url: 'https://example.com/photo.jpg', publicId: 'img1', type: 'image' },
      });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain('cannot have media');
  });

  it('should reject an image status with video media', async () => {
    const user = await createTestUser({ username: 'st8', email: 'st8@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'image',
        media: { url: 'https://example.com/video.mp4', publicId: 'vid1', type: 'video' },
      });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain('Media type must be image');
  });

  it('should reject invalid status type', async () => {
    const user = await createTestUser({ username: 'st9', email: 'st9@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'audio', content: 'Not a status type' });

    expect(res.status).toBe(400);
  });

  it('should reject invalid visibility', async () => {
    const user = await createTestUser({ username: 'st10', email: 'st10@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'text', content: 'Hello', visibility: 'everyone' });

    expect(res.status).toBe(400);
  });

  it('should set expiresAt to 24 hours after creation', async () => {
    const user = await createTestUser({ username: 'st11', email: 'st11@example.com' });
    const token = signToken(user);

    const before = Date.now();

    const res = await request
      .post('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'text', content: 'Expiring soon' });

    const status = await Status.findById(res.body.data.id);
    expect(status.expiresAt).not.toBeNull();

    const expectedMin = new Date(before + 24 * 60 * 60 * 1000).getTime() - 5000;
    const expectedMax = new Date(Date.now() + 24 * 60 * 60 * 1000).getTime() + 5000;
    expect(status.expiresAt.getTime()).toBeGreaterThanOrEqual(expectedMin);
    expect(status.expiresAt.getTime()).toBeLessThanOrEqual(expectedMax);
  });

  it('should sanitize content', async () => {
    const user = await createTestUser({ username: 'st12', email: 'st12@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'text', content: '<script>alert(1)</script>Safe text' });

    expect(res.status).toBe(201);
    expect(res.body.data.content).toBe('Safe text');
  });
});

describe('GET /api/v1/statuses/me', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get('/api/v1/statuses/me');
    expect(res.status).toBe(401);
  });

  it('should return only own active statuses ordered oldest to newest', async () => {
    const user = await createTestUser({ username: 'me1', email: 'me1@example.com' });
    const other = await createTestUser({ username: 'me2', email: 'me2@example.com' });
    const token = signToken(user);

    await createStatus({ userId: user._id, content: 'First', createdAt: new Date(Date.now() - 60000) });
    await createStatus({ userId: other._id, content: 'Other user' });
    const second = await createStatus({ userId: user._id, content: 'Second' });
    await createStatus({ userId: user._id, content: 'Third', createdAt: new Date(Date.now() - 30000) });

    const res = await request
      .get('/api/v1/statuses/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(3);
    expect(res.body.data[0].content).toBe('First');
    expect(res.body.data[1].content).toBe('Third');
    expect(res.body.data[2].content).toBe('Second');
    expect(res.body.data[2].id).toBe(second._id.toString());
    expect(res.body.data.every((s) => s.user.id === user._id.toString())).toBe(true);
  });

  it('should include view counts', async () => {
    const owner = await createTestUser({ username: 'me3', email: 'me3@example.com' });
    const viewer1 = await createTestUser({ username: 'me4', email: 'me4@example.com' });
    const viewer2 = await createTestUser({ username: 'me5', email: 'me5@example.com' });
    const token = signToken(owner);

    const status = await createStatus({ userId: owner._id, content: 'Seen status' });

    await StatusView.create({ statusId: status._id, viewerId: viewer1._id });
    await StatusView.create({ statusId: status._id, viewerId: viewer2._id });

    const res = await request
      .get('/api/v1/statuses/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].viewCount).toBe(2);
  });

  it('should not return expired statuses', async () => {
    const user = await createTestUser({ username: 'me6', email: 'me6@example.com' });
    const token = signToken(user);

    await createStatus({ userId: user._id, content: 'Active' });
    await createStatus({
      userId: user._id,
      content: 'Expired',
      expiresAt: new Date(Date.now() - 1000),
    });

    const res = await request
      .get('/api/v1/statuses/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].content).toBe('Active');
  });

  it('should not return soft-deleted statuses', async () => {
    const user = await createTestUser({ username: 'me7', email: 'me7@example.com' });
    const token = signToken(user);

    await createStatus({ userId: user._id, content: 'Active' });
    await createStatus({ userId: user._id, content: 'Deleted', isDeleted: true });

    const res = await request
      .get('/api/v1/statuses/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].content).toBe('Active');
  });

  it('should support pagination', async () => {
    const user = await createTestUser({ username: 'me8', email: 'me8@example.com' });
    const token = signToken(user);

    for (let i = 0; i < 5; i++) {
      await createStatus({ userId: user._id, content: `Status ${i}` });
    }

    const res = await request
      .get('/api/v1/statuses/me?page=1&limit=2')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(2);
    expect(res.body.total).toBe(5);
    expect(res.body.totalPages).toBe(3);
  });
});

describe('GET /api/v1/statuses', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get('/api/v1/statuses');
    expect(res.status).toBe(401);
  });

  it('should return statuses from followed users grouped by user', async () => {
    const viewer = await createTestUser({ username: 'av1', email: 'av1@example.com' });
    const alice = await createTestUser({ username: 'av2', email: 'av2@example.com' });
    const bob = await createTestUser({ username: 'av3', email: 'av3@example.com' });
    const token = signToken(viewer);

    await Follow.create({ followerId: viewer._id, followingId: alice._id, status: 'accepted' });
    await Follow.create({ followerId: viewer._id, followingId: bob._id, status: 'accepted' });

    const aliceOld = await createStatus({
      userId: alice._id,
      content: 'Alice old',
      createdAt: new Date(Date.now() - 60000),
    });
    const aliceNew = await createStatus({ userId: alice._id, content: 'Alice new' });
    const bobStatus = await createStatus({ userId: bob._id, content: 'Bob status' });

    const res = await request
      .get('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.total).toBe(3);

    const bobGroup = res.body.data.find((g) => g.user.id === bob._id.toString());
    const aliceGroup = res.body.data.find((g) => g.user.id === alice._id.toString());

    expect(bobGroup).toBeDefined();
    expect(aliceGroup).toBeDefined();
    expect(bobGroup.statuses).toHaveLength(1);
    expect(bobGroup.statuses[0].id).toBe(bobStatus._id.toString());
    expect(aliceGroup.statuses).toHaveLength(2);
    expect(aliceGroup.statuses[0].id).toBe(aliceOld._id.toString());
    expect(aliceGroup.statuses[1].id).toBe(aliceNew._id.toString());
  });

  it('should return public and followers-only statuses from followed users', async () => {
    const viewer = await createTestUser({ username: 'av4', email: 'av4@example.com' });
    const alice = await createTestUser({ username: 'av5', email: 'av5@example.com' });
    const token = signToken(viewer);

    await Follow.create({ followerId: viewer._id, followingId: alice._id, status: 'accepted' });

    await createStatus({ userId: alice._id, content: 'Public', visibility: 'public' });
    await createStatus({ userId: alice._id, content: 'Followers only', visibility: 'followers' });

    const res = await request
      .get('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].statuses).toHaveLength(2);
  });

  it('should hide followers-only statuses from non-followers', async () => {
    const viewer = await createTestUser({ username: 'av6', email: 'av6@example.com' });
    const alice = await createTestUser({ username: 'av7', email: 'av7@example.com' });
    const token = signToken(viewer);

    await createStatus({ userId: alice._id, content: 'Followers only', visibility: 'followers' });

    const res = await request
      .get('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
    expect(res.body.total).toBe(0);
  });

  it('should not show own statuses in available statuses', async () => {
    const user = await createTestUser({ username: 'av8', email: 'av8@example.com' });
    const token = signToken(user);

    await createStatus({ userId: user._id, content: 'My own' });

    const res = await request
      .get('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });

  it('should hide statuses from blocked users', async () => {
    const viewer = await createTestUser({ username: 'av9', email: 'av9@example.com' });
    const alice = await createTestUser({ username: 'av10', email: 'av10@example.com' });
    const token = signToken(viewer);

    await Follow.create({ followerId: viewer._id, followingId: alice._id, status: 'blocked' });
    await createStatus({ userId: alice._id, content: 'Blocked status' });

    const res = await request
      .get('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });

  it('should hide statuses when blocked by the author', async () => {
    const viewer = await createTestUser({ username: 'av11', email: 'av11@example.com' });
    const alice = await createTestUser({ username: 'av12', email: 'av12@example.com' });
    const token = signToken(viewer);

    await Follow.create({ followerId: alice._id, followingId: viewer._id, status: 'blocked' });
    await createStatus({ userId: alice._id, content: 'Hidden status' });

    const res = await request
      .get('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });

  it('should not return expired or deleted statuses', async () => {
    const viewer = await createTestUser({ username: 'av13', email: 'av13@example.com' });
    const alice = await createTestUser({ username: 'av14', email: 'av14@example.com' });
    const token = signToken(viewer);

    await Follow.create({ followerId: viewer._id, followingId: alice._id, status: 'accepted' });
    await createStatus({ userId: alice._id, content: 'Active' });
    await createStatus({
      userId: alice._id,
      content: 'Expired',
      expiresAt: new Date(Date.now() - 1000),
    });
    await createStatus({ userId: alice._id, content: 'Deleted', isDeleted: true });

    const res = await request
      .get('/api/v1/statuses')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].statuses).toHaveLength(1);
    expect(res.body.data[0].statuses[0].content).toBe('Active');
  });
});

describe('GET /api/v1/statuses/user/:username', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get('/api/v1/statuses/user/johndoe');
    expect(res.status).toBe(401);
  });

  it('should return 404 for unknown username', async () => {
    const user = await createTestUser({ username: 'us1', email: 'us1@example.com' });
    const token = signToken(user);

    const res = await request
      .get('/api/v1/statuses/user/doesnotexist')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should return all own statuses including private', async () => {
    const owner = await createTestUser({ username: 'us2', email: 'us2@example.com' });
    const token = signToken(owner);

    await createStatus({ userId: owner._id, content: 'Public one' });
    await createStatus({ userId: owner._id, content: 'Private one', visibility: 'private' });

    const res = await request
      .get(`/api/v1/statuses/user/${owner.username}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
  });

  it('should return public and followers statuses to an accepted follower', async () => {
    const owner = await createTestUser({ username: 'us3', email: 'us3@example.com' });
    const follower = await createTestUser({ username: 'us4', email: 'us4@example.com' });
    const token = signToken(follower);

    await Follow.create({ followerId: follower._id, followingId: owner._id, status: 'accepted' });
    await createStatus({ userId: owner._id, content: 'Public' });
    await createStatus({ userId: owner._id, content: 'Followers only', visibility: 'followers' });
    await createStatus({ userId: owner._id, content: 'Private', visibility: 'private' });

    const res = await request
      .get(`/api/v1/statuses/user/${owner.username}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data.map((s) => s.content).sort()).toEqual([
      'Followers only',
      'Public',
    ]);
  });

  it('should return only public statuses to non-followers of a public account', async () => {
    const owner = await createTestUser({ username: 'us5', email: 'us5@example.com', isPrivate: false });
    const stranger = await createTestUser({ username: 'us6', email: 'us6@example.com' });
    const token = signToken(stranger);

    await createStatus({ userId: owner._id, content: 'Public' });
    await createStatus({ userId: owner._id, content: 'Followers only', visibility: 'followers' });

    const res = await request
      .get(`/api/v1/statuses/user/${owner.username}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].content).toBe('Public');
  });

  it('should return nothing for a private account, without leaking statuses', async () => {
    const owner = await createTestUser({ username: 'us7', email: 'us7@example.com', isPrivate: true });
    const stranger = await createTestUser({ username: 'us8', email: 'us8@example.com' });
    const token = signToken(stranger);

    await createStatus({ userId: owner._id, content: 'Hidden public', visibility: 'public' });
    await createStatus({ userId: owner._id, content: 'Hidden private', visibility: 'private' });

    const res = await request
      .get(`/api/v1/statuses/user/${owner.username}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
    expect(res.body.total).toBe(0);
  });

  it('should hide all statuses when blocked', async () => {
    const owner = await createTestUser({ username: 'us9', email: 'us9@example.com' });
    const viewer = await createTestUser({ username: 'us10', email: 'us10@example.com' });
    const token = signToken(viewer);

    await Follow.create({ followerId: viewer._id, followingId: owner._id, status: 'blocked' });
    await createStatus({ userId: owner._id, content: 'Blocked content' });

    const res = await request
      .get(`/api/v1/statuses/user/${owner.username}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });

  it('should hide all statuses when blocked by the author', async () => {
    const owner = await createTestUser({ username: 'us11', email: 'us11@example.com' });
    const viewer = await createTestUser({ username: 'us12', email: 'us12@example.com' });
    const token = signToken(viewer);

    await Follow.create({ followerId: owner._id, followingId: viewer._id, status: 'blocked' });
    await createStatus({ userId: owner._id, content: 'Hidden by author' });

    const res = await request
      .get(`/api/v1/statuses/user/${owner.username}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });

  it('should exclude expired and deleted statuses even for the owner', async () => {
    const owner = await createTestUser({ username: 'us13', email: 'us13@example.com' });
    const token = signToken(owner);

    await createStatus({ userId: owner._id, content: 'Active' });
    await createStatus({
      userId: owner._id,
      content: 'Expired',
      expiresAt: new Date(Date.now() - 1000),
    });
    await createStatus({ userId: owner._id, content: 'Deleted', isDeleted: true });

    const res = await request
      .get(`/api/v1/statuses/user/${owner.username}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].content).toBe('Active');
  });
});

describe('POST /api/v1/statuses/:statusId/view', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.post('/api/v1/statuses/000000000000000000000000/view');
    expect(res.status).toBe(401);
  });

  it('should return 400 for invalid statusId', async () => {
    const user = await createTestUser({ username: 'vw1', email: 'vw1@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses/not-an-id/view')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
  });

  it('should create a view record', async () => {
    const owner = await createTestUser({ username: 'vw2', email: 'vw2@example.com' });
    const viewer = await createTestUser({ username: 'vw3', email: 'vw3@example.com' });
    const token = signToken(viewer);

    const status = await createStatus({ userId: owner._id, content: 'Watch me' });

    const res = await request
      .post(`/api/v1/statuses/${status._id}/view`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const views = await StatusView.find({ statusId: status._id });
    expect(views).toHaveLength(1);
    expect(views[0].viewerId.toString()).toBe(viewer._id.toString());
  });

  it('should not create duplicate view records', async () => {
    const owner = await createTestUser({ username: 'vw4', email: 'vw4@example.com' });
    const viewer = await createTestUser({ username: 'vw5', email: 'vw5@example.com' });
    const token = signToken(viewer);

    const status = await createStatus({ userId: owner._id, content: 'Watch me twice' });

    await request.post(`/api/v1/statuses/${status._id}/view`).set('Authorization', `Bearer ${token}`);
    const res = await request
      .post(`/api/v1/statuses/${status._id}/view`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);

    const views = await StatusView.find({ statusId: status._id });
    expect(views).toHaveLength(1);
  });

  it('should not create a view record when owner views own status', async () => {
    const owner = await createTestUser({ username: 'vw6', email: 'vw6@example.com' });
    const token = signToken(owner);

    const status = await createStatus({ userId: owner._id, content: 'My own view' });

    const res = await request
      .post(`/api/v1/statuses/${status._id}/view`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);

    const views = await StatusView.find({ statusId: status._id });
    expect(views).toHaveLength(0);
  });

  it('should return 404 for a missing status', async () => {
    const user = await createTestUser({ username: 'vw7', email: 'vw7@example.com' });
    const token = signToken(user);

    const fakeId = new mongoose.Types.ObjectId();
    const res = await request
      .post(`/api/v1/statuses/${fakeId}/view`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should reject viewing an expired status', async () => {
    const owner = await createTestUser({ username: 'vw8', email: 'vw8@example.com' });
    const viewer = await createTestUser({ username: 'vw9', email: 'vw9@example.com' });
    const token = signToken(viewer);

    const status = await createStatus({
      userId: owner._id,
      content: 'Expired status',
      expiresAt: new Date(Date.now() - 1000),
    });

    const res = await request
      .post(`/api/v1/statuses/${status._id}/view`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should reject viewing a deleted status', async () => {
    const owner = await createTestUser({ username: 'vw10', email: 'vw10@example.com' });
    const viewer = await createTestUser({ username: 'vw11', email: 'vw11@example.com' });
    const token = signToken(viewer);

    const status = await createStatus({
      userId: owner._id,
      content: 'Deleted status',
      isDeleted: true,
    });

    const res = await request
      .post(`/api/v1/statuses/${status._id}/view`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should reject viewing a private status of another user', async () => {
    const owner = await createTestUser({ username: 'vw12', email: 'vw12@example.com' });
    const viewer = await createTestUser({ username: 'vw13', email: 'vw13@example.com' });
    const token = signToken(viewer);

    const status = await createStatus({
      userId: owner._id,
      content: 'Private status',
      visibility: 'private',
    });

    const res = await request
      .post(`/api/v1/statuses/${status._id}/view`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should reject viewing a followers-only status without an accepted follow', async () => {
    const owner = await createTestUser({ username: 'vw14', email: 'vw14@example.com' });
    const viewer = await createTestUser({ username: 'vw15', email: 'vw15@example.com' });
    const token = signToken(viewer);

    const status = await createStatus({
      userId: owner._id,
      content: 'Followers only',
      visibility: 'followers',
    });

    const res = await request
      .post(`/api/v1/statuses/${status._id}/view`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should allow viewing a followers-only status as an accepted follower', async () => {
    const owner = await createTestUser({ username: 'vw16', email: 'vw16@example.com' });
    const viewer = await createTestUser({ username: 'vw17', email: 'vw17@example.com' });
    const token = signToken(viewer);

    await Follow.create({ followerId: viewer._id, followingId: owner._id, status: 'accepted' });
    const status = await createStatus({
      userId: owner._id,
      content: 'Followers only',
      visibility: 'followers',
    });

    const res = await request
      .post(`/api/v1/statuses/${status._id}/view`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);

    const views = await StatusView.find({ statusId: status._id });
    expect(views).toHaveLength(1);
  });

  it('should reject viewing when blocked by the owner', async () => {
    const owner = await createTestUser({ username: 'vw18', email: 'vw18@example.com' });
    const viewer = await createTestUser({ username: 'vw19', email: 'vw19@example.com' });
    const token = signToken(viewer);

    await Follow.create({ followerId: owner._id, followingId: viewer._id, status: 'blocked' });
    const status = await createStatus({ userId: owner._id, content: 'Blocked view' });

    const res = await request
      .post(`/api/v1/statuses/${status._id}/view`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should reject viewing a private account status without an accepted follow', async () => {
    const owner = await createTestUser({ username: 'vw20', email: 'vw20@example.com', isPrivate: true });
    const viewer = await createTestUser({ username: 'vw21', email: 'vw21@example.com' });
    const token = signToken(viewer);

    const status = await createStatus({ userId: owner._id, content: 'Private account status' });

    const res = await request
      .post(`/api/v1/statuses/${status._id}/view`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('GET /api/v1/statuses/:statusId/viewers', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get('/api/v1/statuses/000000000000000000000000/viewers');
    expect(res.status).toBe(401);
  });

  it('should return 400 for invalid statusId', async () => {
    const user = await createTestUser({ username: 'vr1', email: 'vr1@example.com' });
    const token = signToken(user);

    const res = await request
      .get('/api/v1/statuses/not-an-id/viewers')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
  });

  it('should allow owner to retrieve viewers with public profile data', async () => {
    const owner = await createTestUser({ username: 'vr2', email: 'vr2@example.com' });
    const viewer1 = await createTestUser({ username: 'vr3', email: 'vr3@example.com' });
    const viewer2 = await createTestUser({ username: 'vr4', email: 'vr4@example.com' });
    const token = signToken(owner);

    const status = await createStatus({ userId: owner._id, content: 'See who watched' });

    await StatusView.create({ statusId: status._id, viewerId: viewer1._id });
    await StatusView.create({ statusId: status._id, viewerId: viewer2._id });

    const res = await request
      .get(`/api/v1/statuses/${status._id}/viewers`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.total).toBe(2);

    const usernames = res.body.data.map((v) => v.username).sort();
    expect(usernames).toEqual(['vr3', 'vr4']);
    expect(res.body.data[0]).not.toHaveProperty('email');
    expect(res.body.data[0]).not.toHaveProperty('password');
    expect(res.body.data[0].viewedAt).toBeDefined();
  });

  it('should return 403 for a non-owner', async () => {
    const owner = await createTestUser({ username: 'vr5', email: 'vr5@example.com' });
    const stranger = await createTestUser({ username: 'vr6', email: 'vr6@example.com' });
    const token = signToken(stranger);

    const status = await createStatus({ userId: owner._id, content: 'Private viewers' });

    const res = await request
      .get(`/api/v1/statuses/${status._id}/viewers`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });

  it('should return 404 for a missing status', async () => {
    const user = await createTestUser({ username: 'vr7', email: 'vr7@example.com' });
    const token = signToken(user);

    const fakeId = new mongoose.Types.ObjectId();
    const res = await request
      .get(`/api/v1/statuses/${fakeId}/viewers`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should support pagination', async () => {
    const owner = await createTestUser({ username: 'vr8', email: 'vr8@example.com' });
    const token = signToken(owner);

    const status = await createStatus({ userId: owner._id, content: 'Paginated viewers' });

    for (let i = 0; i < 5; i++) {
      const v = await createTestUser({ username: `vrpg${i}`, email: `vrpg${i}@example.com` });
      await StatusView.create({ statusId: status._id, viewerId: v._id });
    }

    const res = await request
      .get(`/api/v1/statuses/${status._id}/viewers?page=1&limit=2`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(2);
    expect(res.body.total).toBe(5);
    expect(res.body.totalPages).toBe(3);
  });
});

describe('DELETE /api/v1/statuses/:statusId', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.delete('/api/v1/statuses/000000000000000000000000');
    expect(res.status).toBe(401);
  });

  it('should allow the owner to delete their own status', async () => {
    const owner = await createTestUser({ username: 'dl1', email: 'dl1@example.com' });
    const token = signToken(owner);

    const status = await createStatus({ userId: owner._id, content: 'Delete me' });

    const res = await request
      .delete(`/api/v1/statuses/${status._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const updated = await Status.findById(status._id);
    expect(updated.isDeleted).toBe(true);
  });

  it('should reject deletion by another user', async () => {
    const owner = await createTestUser({ username: 'dl2', email: 'dl2@example.com' });
    const stranger = await createTestUser({ username: 'dl3', email: 'dl3@example.com' });
    const token = signToken(stranger);

    const status = await createStatus({ userId: owner._id, content: 'Not yours' });

    const res = await request
      .delete(`/api/v1/statuses/${status._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);

    const updated = await Status.findById(status._id);
    expect(updated.isDeleted).toBe(false);
  });

  it('should return 404 after a status was already deleted', async () => {
    const owner = await createTestUser({ username: 'dl4', email: 'dl4@example.com' });
    const token = signToken(owner);

    const status = await createStatus({ userId: owner._id, content: 'Gone already', isDeleted: true });

    const res = await request
      .delete(`/api/v1/statuses/${status._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should allow deleting an expired but not yet removed status', async () => {
    const owner = await createTestUser({ username: 'dl5', email: 'dl5@example.com' });
    const token = signToken(owner);

    const status = await createStatus({
      userId: owner._id,
      content: 'Expired but deletable',
      expiresAt: new Date(Date.now() - 1000),
    });

    const res = await request
      .delete(`/api/v1/statuses/${status._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
  });

  it('should destroy associated media via cloudinary', async () => {
    const { default: cloudinary } = await import('../src/config/cloudinary.js');
    const owner = await createTestUser({ username: 'dl6', email: 'dl6@example.com' });
    const token = signToken(owner);

    const status = await createStatus({
      userId: owner._id,
      type: 'image',
      media: { url: 'https://example.com/photo.jpg', publicId: 'amity/statuses/img1', type: 'image' },
    });

    const res = await request
      .delete(`/api/v1/statuses/${status._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith(
      'amity/statuses/img1',
      { resource_type: 'image' }
    );
  });

  it('should remove view records for the deleted status', async () => {
    const owner = await createTestUser({ username: 'dl7', email: 'dl7@example.com' });
    const viewer = await createTestUser({ username: 'dl8', email: 'dl8@example.com' });
    const token = signToken(owner);

    const status = await createStatus({ userId: owner._id, content: 'Cleanup views' });
    await StatusView.create({ statusId: status._id, viewerId: viewer._id });

    const res = await request
      .delete(`/api/v1/statuses/${status._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);

    const views = await StatusView.find({ statusId: status._id });
    expect(views).toHaveLength(0);
  });

  it('should not appear in my statuses after deletion', async () => {
    const owner = await createTestUser({ username: 'dl9', email: 'dl9@example.com' });
    const other = await createTestUser({ username: 'dl10', email: 'dl10@example.com' });
    const token = signToken(owner);

    await Follow.create({ followerId: other._id, followingId: owner._id, status: 'accepted' });
    const status = await createStatus({ userId: owner._id, content: 'Will be deleted' });

    await request.delete(`/api/v1/statuses/${status._id}`).set('Authorization', `Bearer ${token}`);

    const myRes = await request
      .get('/api/v1/statuses/me')
      .set('Authorization', `Bearer ${token}`);
    expect(myRes.body.data).toHaveLength(0);

    const otherRes = await request
      .get('/api/v1/statuses')
      .set('Authorization', `Bearer ${signToken(other)}`);
    expect(otherRes.body.data).toHaveLength(0);
  });
});

describe('POST /api/v1/statuses/media', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request
      .post('/api/v1/statuses/media')
      .attach('media', Buffer.from('fakeimage'), { filename: 'photo.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(401);
  });

  it('should upload media and return url, publicId and type', async () => {
    const user = await createTestUser({ username: 'md1', email: 'md1@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses/media')
      .set('Authorization', `Bearer ${token}`)
      .attach('media', Buffer.from('fakeimage'), { filename: 'photo.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.url).toContain('cloudinary');
    expect(res.body.data.publicId).toBe('amity/statuses/abc123');
    expect(res.body.data.type).toBe('image');
  });

  it('should reject unsupported file types', async () => {
    const user = await createTestUser({ username: 'md2', email: 'md2@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/statuses/media')
      .set('Authorization', `Bearer ${token}`)
      .attach('media', Buffer.from('not an image'), { filename: 'malware.exe', contentType: 'application/octet-stream' });

    expect(res.status).toBe(400);
  });
});

describe('Unauthorized requests', () => {
  it('should return 401 for all endpoints without a token', async () => {
    const fakeId = '000000000000000000000000';
    const endpoints = [
      ['post', '/api/v1/statuses'],
      ['get', '/api/v1/statuses'],
      ['get', '/api/v1/statuses/me'],
      ['get', '/api/v1/statuses/user/johndoe'],
      ['post', `/api/v1/statuses/${fakeId}/view`],
      ['get', `/api/v1/statuses/${fakeId}/viewers`],
      ['delete', `/api/v1/statuses/${fakeId}`],
    ];

    for (const [method, url] of endpoints) {
      const res = await request[method](url);
      expect(res.status).toBe(401);
    }
  });
});

describe('Indexes', () => {
  it('should enforce unique statusId/viewerId views', async () => {
    const owner = await createTestUser({ username: 'ix1', email: 'ix1@example.com' });
    const viewer = await createTestUser({ username: 'ix2', email: 'ix2@example.com' });

    const status = await createStatus({ userId: owner._id, content: 'Unique views' });

    await StatusView.create({ statusId: status._id, viewerId: viewer._id });

    let duplicateRejected = false;
    try {
      await StatusView.create({ statusId: status._id, viewerId: viewer._id });
    } catch (err) {
      duplicateRejected = true;
    }

    expect(duplicateRejected).toBe(true);
    const views = await StatusView.find({ statusId: status._id });
    expect(views).toHaveLength(1);
  });
});