import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import User from '../src/models/user.js';
import Profile from '../src/models/profile.js';

let app;
let request;
let mongod;

vi.mock('../src/config/cloudinary.js', () => {
  return {
    default: {
      uploader: {
        upload: vi.fn().mockResolvedValue({
          secure_url: 'https://res.cloudinary.com/test/image/upload/v1/amity/avatars/abc123',
        }),
        destroy: vi.fn().mockResolvedValue({ result: 'ok' }),
      },
      config: vi.fn(),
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

function oid() {
  return new mongoose.Types.ObjectId();
}

describe('GET /api/v1/profile/me', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get('/api/v1/profile/me');
    expect(res.status).toBe(401);
  });

  it('should auto-create and return profile for authenticated user', async () => {
    const user = await createTestUser({ username: 'autocreate', email: 'auto@example.com' });
    const token = signToken(user);

    const res = await request
      .get('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.userId).toBe(user._id.toString());
    expect(res.body.data.username).toBe('autocreate');
    expect(res.body.data.displayName).toBe('John Doe');
  });

  it('should return existing profile on subsequent calls', async () => {
    const user = await createTestUser({ username: 'subsequent', email: 'sub@example.com' });
    const token = signToken(user);

    const res1 = await request
      .get('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token}`);

    const res2 = await request
      .get('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res1.body.data._id).toBe(res2.body.data._id);
  });
});

describe('PATCH /api/v1/profile/me', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.patch('/api/v1/profile/me').send({ displayName: 'New Name' });
    expect(res.status).toBe(401);
  });

  it('should update profile fields', async () => {
    const user = await createTestUser({ username: 'updateme', email: 'updateme@example.com' });
    const token = signToken(user);

    const res = await request
      .patch('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token}`)
      .send({
        displayName: 'Updated Name',
        bio: 'This is my bio',
        location: 'New York',
        website: 'https://example.com',
      });

    expect(res.status).toBe(200);
    expect(res.body.data.displayName).toBe('Updated Name');
    expect(res.body.data.bio).toBe('This is my bio');
    expect(res.body.data.location).toBe('New York');
    expect(res.body.data.website).toBe('https://example.com');
  });

  it('should validate username format', async () => {
    const user = await createTestUser({ username: 'vuser', email: 'vuser@example.com' });
    const token = signToken(user);

    const res = await request
      .patch('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ username: 'bad username!' });

    expect(res.status).toBe(400);
  });

  it('should validate username length', async () => {
    const user = await createTestUser({ username: 'lenuser', email: 'len@example.com' });
    const token = signToken(user);

    const res = await request
      .patch('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ username: 'ab' });

    expect(res.status).toBe(400);
  });

  it('should validate bio max length', async () => {
    const user = await createTestUser({ username: 'biouser', email: 'biotest@example.com' });
    const token = signToken(user);

    const res = await request
      .patch('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ bio: 'a'.repeat(161) });

    expect(res.status).toBe(400);
  });

  it('should reject duplicate username', async () => {
    const user1 = await createTestUser({ username: 'first', email: 'first@example.com' });
    const user2 = await createTestUser({ username: 'second', email: 'second@example.com' });
    const token1 = signToken(user1);
    const token2 = signToken(user2);

    await request
      .get('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token1}`);

    const res = await request
      .patch('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token2}`)
      .send({ username: 'first' });

    expect(res.status).toBe(409);
    expect(res.body.message).toContain('already taken');
  });
});

describe('GET /api/v1/profile/:userId', () => {
  it('should return public profile', async () => {
    const user = await createTestUser({
      username: 'pubuser',
      email: 'pubuser@example.com',
      firstName: 'Public',
      lastName: 'User',
    });
    await Profile.create({
      userId: user._id,
      username: 'pubuser',
      displayName: 'Public User',
      bio: 'Hello world',
    });

    const res = await request.get(`/api/v1/profile/${user._id}`);

    expect(res.status).toBe(200);
    expect(res.body.data.username).toBe('pubuser');
    expect(res.body.data.displayName).toBe('Public User');
  });

  it('should return 404 for private profile', async () => {
    const user = await createTestUser({
      username: 'privprofile',
      email: 'privprofile@example.com',
    });
    await Profile.create({
      userId: user._id,
      username: 'privprofile',
      displayName: 'Private User',
      profileVisibility: 'private',
    });

    const res = await request.get(`/api/v1/profile/${user._id}`);

    expect(res.status).toBe(404);
  });

  it('should return 404 for non-existent profile', async () => {
    const res = await request.get(`/api/v1/profile/${oid()}`);
    expect(res.status).toBe(404);
  });
});

describe('GET /api/v1/profile/search', () => {
  it('should search profiles by username', async () => {
    const user = await createTestUser({
      username: 'searchable',
      email: 'searchtest@example.com',
    });
    await Profile.create({
      userId: user._id,
      username: 'searchable',
      displayName: 'Searchable User',
      profileVisibility: 'public',
    });

    const res = await request.get('/api/v1/profile/search?q=searchable');

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data[0].username).toContain('searchable');
  });

  it('should return 400 for empty search query', async () => {
    const res = await request.get('/api/v1/profile/search?q=');
    expect(res.status).toBe(400);
  });

  it('should return empty array for no matches', async () => {
    const res = await request.get('/api/v1/profile/search?q=zzzznonexistent');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('should exclude private profiles from search', async () => {
    const user = await createTestUser({
      username: 'hiddenprofile',
      email: 'hidden@example.com',
    });
    await Profile.create({
      userId: user._id,
      username: 'hiddenprofile',
      displayName: 'Hidden',
      profileVisibility: 'private',
    });

    const res = await request.get('/api/v1/profile/search?q=hiddenprofile');

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(0);
  });
});

describe('POST /api/v1/profile/avatar', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.post('/api/v1/profile/avatar');
    expect(res.status).toBe(401);
  });

  it('should upload avatar', async () => {
    const user = await createTestUser({ username: 'avatarup', email: 'avatarup@example.com' });
    const token = signToken(user);

    const fakeImage = Buffer.from('fake-image-data');
    const res = await request
      .post('/api/v1/profile/avatar')
      .set('Authorization', `Bearer ${token}`)
      .attach('avatar', fakeImage, 'test.jpg');

    expect(res.status).toBe(200);
    expect(res.body.data.avatar).toContain('cloudinary');
  });
});

describe('DELETE /api/v1/profile/avatar', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.delete('/api/v1/profile/avatar');
    expect(res.status).toBe(401);
  });

  it('should delete avatar', async () => {
    const user = await createTestUser({ username: 'delav', email: 'delav@example.com' });
    const token = signToken(user);

    await Profile.create({
      userId: user._id,
      username: 'delav',
      displayName: 'Del Avatar',
      avatar: 'https://res.cloudinary.com/test/image/upload/v1/amity/avatars/abc123',
    });

    const res = await request
      .delete('/api/v1/profile/avatar')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.avatar).toBe('');
  });
});

describe('POST /api/v1/profile/cover', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.post('/api/v1/profile/cover');
    expect(res.status).toBe(401);
  });

  it('should upload cover photo', async () => {
    const user = await createTestUser({ username: 'coverup', email: 'coverup@example.com' });
    const token = signToken(user);

    const fakeImage = Buffer.from('fake-image-data');
    const res = await request
      .post('/api/v1/profile/cover')
      .set('Authorization', `Bearer ${token}`)
      .attach('cover', fakeImage, 'test.jpg');

    expect(res.status).toBe(200);
    expect(res.body.data.coverPhoto).toContain('cloudinary');
  });
});

describe('DELETE /api/v1/profile/cover', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.delete('/api/v1/profile/cover');
    expect(res.status).toBe(401);
  });

  it('should delete cover photo', async () => {
    const user = await createTestUser({ username: 'delcover', email: 'delcover@example.com' });
    const token = signToken(user);

    await Profile.create({
      userId: user._id,
      username: 'delcover',
      displayName: 'Del Cover',
      coverPhoto: 'https://res.cloudinary.com/test/image/upload/v1/amity/covers/xyz789',
    });

    const res = await request
      .delete('/api/v1/profile/cover')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.coverPhoto).toBe('');
  });
});

describe('PATCH /api/v1/profile/privacy', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request
      .patch('/api/v1/profile/privacy')
      .send({ profileVisibility: 'private' });
    expect(res.status).toBe(401);
  });

  it('should update privacy settings', async () => {
    const user = await createTestUser({ username: 'privset', email: 'privset@example.com' });
    const token = signToken(user);

    const res = await request
      .patch('/api/v1/profile/privacy')
      .set('Authorization', `Bearer ${token}`)
      .send({
        profileVisibility: 'followers',
        allowMessagesFrom: 'contacts',
        allowCallsFrom: 'nobody',
      });

    expect(res.status).toBe(200);
    expect(res.body.data.profileVisibility).toBe('followers');
    expect(res.body.data.allowMessagesFrom).toBe('contacts');
    expect(res.body.data.allowCallsFrom).toBe('nobody');
  });

  it('should reject invalid profileVisibility', async () => {
    const user = await createTestUser({ username: 'invpriv', email: 'invpriv@example.com' });
    const token = signToken(user);

    const res = await request
      .patch('/api/v1/profile/privacy')
      .set('Authorization', `Bearer ${token}`)
      .send({ profileVisibility: 'invalid_value' });

    expect(res.status).toBe(400);
  });

  it('should reject invalid allowMessagesFrom', async () => {
    const user = await createTestUser({ username: 'invmsg', email: 'invmsg@example.com' });
    const token = signToken(user);

    const res = await request
      .patch('/api/v1/profile/privacy')
      .set('Authorization', `Bearer ${token}`)
      .send({ allowMessagesFrom: 'invalid' });

    expect(res.status).toBe(400);
  });
});

describe('Validation failures on profile update', () => {
  it('should reject displayName less than 2 characters', async () => {
    const user = await createTestUser({ username: 'dntoo', email: 'dntoo@example.com' });
    const token = signToken(user);

    const res = await request
      .patch('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ displayName: 'A' });

    expect(res.status).toBe(400);
  });

  it('should reject displayName over 50 characters', async () => {
    const user = await createTestUser({ username: 'dnlong', email: 'dnlong@example.com' });
    const token = signToken(user);

    const res = await request
      .patch('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ displayName: 'A'.repeat(51) });

    expect(res.status).toBe(400);
  });

  it('should reject location over 100 characters', async () => {
    const user = await createTestUser({ username: 'loclong', email: 'loclong@example.com' });
    const token = signToken(user);

    const res = await request
      .patch('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ location: 'A'.repeat(101) });

    expect(res.status).toBe(400);
  });

  it('should reject invalid website URL', async () => {
    const user = await createTestUser({ username: 'weburl', email: 'weburl@example.com' });
    const token = signToken(user);

    const res = await request
      .patch('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ website: 'not-a-url' });

    expect(res.status).toBe(400);
  });

  it('should reject username with special characters', async () => {
    const user = await createTestUser({ username: 'specuser', email: 'specuser@example.com' });
    const token = signToken(user);

    const res = await request
      .patch('/api/v1/profile/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ username: 'user@name!' });

    expect(res.status).toBe(400);
  });
});

describe('Profile not found (public)', () => {
  it('should return 404 for non-existent user ID', async () => {
    const res = await request.get(`/api/v1/profile/${oid()}`);
    expect(res.status).toBe(404);
  });
});
