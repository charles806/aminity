import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import User from '../src/models/user.js';
import Post from '../src/models/post.js';
import Like from '../src/models/like.js';
import Comment from '../src/models/comment.js';
import Bookmark from '../src/models/bookmark.js';
import Follow from '../src/models/follow.js';
import Profile from '../src/models/profile.js';

let app;
let request;
let mongod;

vi.mock('../src/config/cloudinary.js', () => {
  return {
    default: {
      uploader: {
        upload: vi.fn().mockResolvedValue({
          secure_url: 'https://res.cloudinary.com/test/image/upload/v1/amity/posts/abc123',
          public_id: 'amity/posts/abc123',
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

async function createPost(overrides = {}) {
  const post = await Post.create({
    authorId: overrides.authorId || new mongoose.Types.ObjectId(),
    type: overrides.type || 'text',
    caption: overrides.caption || 'Test post',
    media: overrides.media || [],
    visibility: overrides.visibility || 'public',
    ...overrides,
  });
  return post;
}

describe('POST /api/v1/posts', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.post('/api/v1/posts').send({ type: 'text', caption: 'Hello' });
    expect(res.status).toBe(401);
  });

  it('should create a text post', async () => {
    const user = await createTestUser({ username: 'cp1', email: 'cp1@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'text', caption: 'Hello world!' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.type).toBe('text');
    expect(res.body.data.caption).toBe('Hello world!');
    expect(res.body.data.author.id).toBe(user._id.toString());
    expect(res.body.data.visibility).toBe('public');
    expect(res.body.data.likesCount).toBe(0);
    expect(res.body.data.commentsCount).toBe(0);

    const post = await Post.findById(res.body.data.id);
    expect(post).not.toBeNull();
    expect(post.isDeleted).toBe(false);

    const updatedUser = await User.findById(user._id);
    expect(updatedUser.postsCount).toBe(1);
  });

  it('should create an image post', async () => {
    const user = await createTestUser({ username: 'cp2', email: 'cp2@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'image',
        caption: 'Look at this photo!',
        media: [{ url: 'https://example.com/photo.jpg', publicId: 'img1', type: 'image' }],
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.type).toBe('image');
    expect(res.body.data.media).toHaveLength(1);
    expect(res.body.data.media[0].url).toBe('https://example.com/photo.jpg');
  });

  it('should create a video post', async () => {
    const user = await createTestUser({ username: 'cp3', email: 'cp3@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'video',
        caption: 'Check out this video!',
        media: [{ url: 'https://example.com/video.mp4', publicId: 'vid1', type: 'video' }],
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.type).toBe('video');
    expect(res.body.data.media).toHaveLength(1);
    expect(res.body.data.media[0].type).toBe('video');
  });

  it('should reject text posts with media', async () => {
    const user = await createTestUser({ username: 'cp4', email: 'cp4@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'text',
        caption: 'Should fail',
        media: [{ url: 'https://example.com/photo.jpg', type: 'image' }],
      });

    expect(res.status).toBe(400);
  });

  it('should reject invalid visibility', async () => {
    const user = await createTestUser({ username: 'cp5', email: 'cp5@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'text', visibility: 'invalid' });

    expect(res.status).toBe(400);
  });

  it('should respect custom visibility setting', async () => {
    const user = await createTestUser({ username: 'cp6', email: 'cp6@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'text', caption: 'Followers only', visibility: 'followers' });

    expect(res.status).toBe(201);
    expect(res.body.data.visibility).toBe('followers');
  });

  it('should reject media array exceeding max', async () => {
    const user = await createTestUser({ username: 'cp7', email: 'cp7@example.com' });
    const token = signToken(user);

    const media = Array.from({ length: 11 }, (_, i) => ({
      url: `https://example.com/photo${i}.jpg`,
      type: 'image',
    }));

    const res = await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'image', media });

    expect(res.status).toBe(400);
  });
});

describe('PATCH /api/v1/posts/:postId', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.patch(`/api/v1/posts/${new mongoose.Types.ObjectId()}`).send({ caption: 'Updated' });
    expect(res.status).toBe(401);
  });

  it('should update own post', async () => {
    const user = await createTestUser({ username: 'up1', email: 'up1@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: user._id, caption: 'Original' });

    const res = await request
      .patch(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ caption: 'Updated caption' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.caption).toBe('Updated caption');

    const updated = await Post.findById(post._id);
    expect(updated.caption).toBe('Updated caption');
  });

  it('should return 403 when updating another users post', async () => {
    const owner = await createTestUser({ username: 'up2', email: 'up2@example.com' });
    const other = await createTestUser({ username: 'up3', email: 'up3@example.com' });
    const token = signToken(other);
    const post = await createPost({ authorId: owner._id });

    const res = await request
      .patch(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ caption: 'Hacked!' });

    expect(res.status).toBe(403);
  });

  it('should return 404 for non-existent post', async () => {
    const user = await createTestUser({ username: 'up4', email: 'up4@example.com' });
    const token = signToken(user);

    const res = await request
      .patch(`/api/v1/posts/${new mongoose.Types.ObjectId()}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ caption: 'Nope' });

    expect(res.status).toBe(404);
  });

  it('should update visibility', async () => {
    const user = await createTestUser({ username: 'up5', email: 'up5@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: user._id, visibility: 'public' });

    const res = await request
      .patch(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ visibility: 'private' });

    expect(res.status).toBe(200);
    expect(res.body.data.visibility).toBe('private');
  });
});

describe('DELETE /api/v1/posts/:postId', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.delete(`/api/v1/posts/${new mongoose.Types.ObjectId()}`);
    expect(res.status).toBe(401);
  });

  it('should delete own post (soft delete)', async () => {
    const user = await createTestUser({ username: 'dp1', email: 'dp1@example.com' });
    const token = signToken(user);

    const createRes = await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'text', caption: 'To delete' });
    const postId = createRes.body.data.id;

    const res = await request
      .delete(`/api/v1/posts/${postId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const deleted = await Post.findById(postId);
    expect(deleted.isDeleted).toBe(true);

    const updatedUser = await User.findById(user._id);
    expect(updatedUser.postsCount).toBe(0);
  });

  it('should return 403 when deleting another users post', async () => {
    const owner = await createTestUser({ username: 'dp2', email: 'dp2@example.com' });
    const other = await createTestUser({ username: 'dp3', email: 'dp3@example.com' });
    const token = signToken(other);
    const post = await createPost({ authorId: owner._id });

    const res = await request
      .delete(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });

  it('should return 404 for non-existent post', async () => {
    const user = await createTestUser({ username: 'dp4', email: 'dp4@example.com' });
    const token = signToken(user);

    const res = await request
      .delete(`/api/v1/posts/${new mongoose.Types.ObjectId()}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('GET /api/v1/posts/feed', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get('/api/v1/posts/feed');
    expect(res.status).toBe(401);
  });

  it('should return posts from followed users', async () => {
    const user = await createTestUser({ username: 'fd1', email: 'fd1@example.com' });
    const followed = await createTestUser({ username: 'fd2', email: 'fd2@example.com' });
    const token = signToken(user);

    await Follow.create({ followerId: user._id, followingId: followed._id, status: 'accepted' });
    await createPost({ authorId: followed._id, caption: 'From followed user' });
    await createPost({ authorId: user._id, caption: 'Own post' });

    const res = await request
      .get('/api/v1/posts/feed')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].caption).toBe('From followed user');
  });

  it('should not include private posts from followed users', async () => {
    const user = await createTestUser({ username: 'fd3', email: 'fd3@example.com' });
    const followed = await createTestUser({ username: 'fd4', email: 'fd4@example.com' });
    const token = signToken(user);

    await Follow.create({ followerId: user._id, followingId: followed._id, status: 'accepted' });
    await createPost({ authorId: followed._id, caption: 'Public post', visibility: 'public' });
    await createPost({ authorId: followed._id, caption: 'Private post', visibility: 'private' });

    const res = await request
      .get('/api/v1/posts/feed')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].caption).toBe('Public post');
  });

  it('should not include deleted posts', async () => {
    const user = await createTestUser({ username: 'fd5', email: 'fd5@example.com' });
    const followed = await createTestUser({ username: 'fd6', email: 'fd6@example.com' });
    const token = signToken(user);

    await Follow.create({ followerId: user._id, followingId: followed._id, status: 'accepted' });
    await createPost({ authorId: followed._id, caption: 'Active post' });
    await createPost({ authorId: followed._id, caption: 'Deleted post', isDeleted: true });

    const res = await request
      .get('/api/v1/posts/feed')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('should support pagination', async () => {
    const user = await createTestUser({ username: 'fd7', email: 'fd7@example.com' });
    const followed = await createTestUser({ username: 'fd8', email: 'fd8@example.com' });
    const token = signToken(user);

    await Follow.create({ followerId: user._id, followingId: followed._id, status: 'accepted' });
    for (let i = 0; i < 5; i++) {
      await createPost({ authorId: followed._id, caption: `Post ${i}` });
    }

    const res = await request
      .get('/api/v1/posts/feed?page=1&limit=2')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(2);
    expect(res.body.total).toBe(5);
    expect(res.body.totalPages).toBe(3);
  });
});

describe('GET /api/v1/posts/public', () => {
  it('should return only public posts', async () => {
    const user = await createTestUser({ username: 'pb1', email: 'pb1@example.com' });
    const token = signToken(user);

    await createPost({ authorId: user._id, caption: 'Public-only-caption-abc', visibility: 'public' });
    await createPost({ authorId: user._id, caption: 'Followers', visibility: 'followers' });
    await createPost({ authorId: user._id, caption: 'Private', visibility: 'private' });

    const res = await request
      .get('/api/v1/posts/public')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.some((p) => p.caption === 'Public-only-caption-abc')).toBe(true);
    expect(res.body.data.some((p) => p.caption === 'Followers')).toBe(false);
    expect(res.body.data.some((p) => p.caption === 'Private')).toBe(false);
  });

  it('should support pagination', async () => {
    const user = await createTestUser({ username: 'pb2', email: 'pb2@example.com' });
    const postIds = [];
    for (let i = 0; i < 5; i++) {
      const p = await createPost({ authorId: user._id, caption: `Paginate-${i}` });
      postIds.push(p._id.toString());
    }

    const res = await request.get('/api/v1/posts/public?page=1&limit=2');

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeLessThanOrEqual(2);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(2);
  });

  it('should work without authentication', async () => {
    const user = await createTestUser({ username: 'pb3', email: 'pb3@example.com' });
    await createPost({ authorId: user._id, caption: 'Unauth-public-test' });

    const res = await request.get('/api/v1/posts/public');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
  });
});

describe('GET /api/v1/posts/me', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get('/api/v1/posts/me');
    expect(res.status).toBe(401);
  });

  it('should return own posts', async () => {
    const user = await createTestUser({ username: 'mp1', email: 'mp1@example.com' });
    const other = await createTestUser({ username: 'mp2', email: 'mp2@example.com' });
    const token = signToken(user);

    await createPost({ authorId: user._id, caption: 'My post' });
    await createPost({ authorId: other._id, caption: 'Not mine' });

    const res = await request
      .get('/api/v1/posts/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].caption).toBe('My post');
  });

  it('should not show deleted posts', async () => {
    const user = await createTestUser({ username: 'mp3', email: 'mp3@example.com' });
    const token = signToken(user);

    await createPost({ authorId: user._id, caption: 'Active' });
    await createPost({ authorId: user._id, caption: 'Deleted', isDeleted: true });

    const res = await request
      .get('/api/v1/posts/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].caption).toBe('Active');
  });
});

describe('GET /api/v1/posts/user/:username', () => {
  it('should return posts for a public user', async () => {
    const viewer = await createTestUser({ username: 'upv1', email: 'upv1@example.com' });
    const target = await createTestUser({ username: 'upt1', email: 'upt1@example.com', isPrivate: false });
    const token = signToken(viewer);

    await createPost({ authorId: target._id, caption: 'Public post' });

    const res = await request
      .get(`/api/v1/posts/user/${target.username}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('should respect post visibility on public profile', async () => {
    const viewer = await createTestUser({ username: 'upv2', email: 'upv2@example.com' });
    const target = await createTestUser({ username: 'upt2', email: 'upt2@example.com', isPrivate: false });
    const token = signToken(viewer);

    await createPost({ authorId: target._id, caption: 'Public', visibility: 'public' });
    await createPost({ authorId: target._id, caption: 'Followers only', visibility: 'followers' });
    await createPost({ authorId: target._id, caption: 'Private', visibility: 'private' });

    const res = await request
      .get(`/api/v1/posts/user/${target.username}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].caption).toBe('Public');
  });

  it('should show followers posts to followers', async () => {
    const target = await createTestUser({ username: 'upt3', email: 'upt3@example.com', isPrivate: false });
    const follower = await createTestUser({ username: 'upv3', email: 'upv3@example.com' });
    const token = signToken(follower);

    await Follow.create({ followerId: follower._id, followingId: target._id, status: 'accepted' });
    await createPost({ authorId: target._id, caption: 'Followers', visibility: 'followers' });

    const res = await request
      .get(`/api/v1/posts/user/${target.username}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].caption).toBe('Followers');
  });

  it('should return empty for private profile when not following', async () => {
    const target = await createTestUser({ username: 'upt4', email: 'upt4@example.com', isPrivate: true });
    const viewer = await createTestUser({ username: 'upv4', email: 'upv4@example.com' });
    const token = signToken(viewer);

    await createPost({ authorId: target._id, caption: 'Hidden post' });

    const res = await request
      .get(`/api/v1/posts/user/${target.username}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
    expect(res.body.total).toBe(0);
  });

  it('should show posts to followers of private profile', async () => {
    const target = await createTestUser({ username: 'upt5', email: 'upt5@example.com', isPrivate: true });
    const follower = await createTestUser({ username: 'upv5', email: 'upv5@example.com' });
    const token = signToken(follower);

    await Follow.create({ followerId: follower._id, followingId: target._id, status: 'accepted' });
    await createPost({ authorId: target._id, caption: 'For followers', visibility: 'public' });

    const res = await request
      .get(`/api/v1/posts/user/${target.username}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('should return 404 for non-existent user', async () => {
    const user = await createTestUser({ username: 'upv6', email: 'upv6@example.com' });
    const token = signToken(user);

    const res = await request
      .get('/api/v1/posts/user/nonexistent')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('GET /api/v1/posts/:postId', () => {
  it('should return a single post', async () => {
    const user = await createTestUser({ username: 'gp1', email: 'gp1@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: user._id, caption: 'Single post' });

    const res = await request
      .get(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.caption).toBe('Single post');
    expect(res.body.data.isLiked).toBe(false);
    expect(res.body.data.isBookmarked).toBe(false);
  });

  it('should return 404 for private post by other user', async () => {
    const owner = await createTestUser({ username: 'gp2', email: 'gp2@example.com' });
    const viewer = await createTestUser({ username: 'gp3', email: 'gp3@example.com' });
    const token = signToken(viewer);
    const post = await createPost({ authorId: owner._id, visibility: 'private' });

    const res = await request
      .get(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should return 404 for followers post by non-follower', async () => {
    const owner = await createTestUser({ username: 'gp4', email: 'gp4@example.com' });
    const viewer = await createTestUser({ username: 'gp5', email: 'gp5@example.com' });
    const token = signToken(viewer);
    const post = await createPost({ authorId: owner._id, visibility: 'followers' });

    const res = await request
      .get(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should show followers post to follower', async () => {
    const owner = await createTestUser({ username: 'gp6', email: 'gp6@example.com' });
    const follower = await createTestUser({ username: 'gp7', email: 'gp7@example.com' });
    const token = signToken(follower);
    const post = await createPost({ authorId: owner._id, visibility: 'followers' });

    await Follow.create({ followerId: follower._id, followingId: owner._id, status: 'accepted' });

    const res = await request
      .get(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
  });

  it('should return 404 for deleted post', async () => {
    const user = await createTestUser({ username: 'gp8', email: 'gp8@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: user._id, isDeleted: true });

    const res = await request
      .get(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should return 400 for invalid ID', async () => {
    const user = await createTestUser({ username: 'gp9', email: 'gp9@example.com' });
    const token = signToken(user);

    const res = await request
      .get('/api/v1/posts/invalid-id')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
  });
});

describe('POST /api/v1/posts/:postId/like', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.post(`/api/v1/posts/${new mongoose.Types.ObjectId()}/like`);
    expect(res.status).toBe(401);
  });

  it('should like a post', async () => {
    const user = await createTestUser({ username: 'lk1', email: 'lk1@example.com' });
    const author = await createTestUser({ username: 'lk2', email: 'lk2@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    const res = await request
      .post(`/api/v1/posts/${post._id}/like`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);

    const like = await Like.findOne({ userId: user._id, postId: post._id });
    expect(like).not.toBeNull();

    const updated = await Post.findById(post._id);
    expect(updated.likesCount).toBe(1);
  });

  it('should return 409 for duplicate like', async () => {
    const user = await createTestUser({ username: 'lk3', email: 'lk3@example.com' });
    const author = await createTestUser({ username: 'lk4', email: 'lk4@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    await request
      .post(`/api/v1/posts/${post._id}/like`)
      .set('Authorization', `Bearer ${token}`);

    const res = await request
      .post(`/api/v1/posts/${post._id}/like`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(409);
    expect(res.body.message).toContain('already liked');
  });

  it('should return 404 for non-existent post', async () => {
    const user = await createTestUser({ username: 'lk5', email: 'lk5@example.com' });
    const token = signToken(user);

    const res = await request
      .post(`/api/v1/posts/${new mongoose.Types.ObjectId()}/like`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/v1/posts/:postId/like', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.delete(`/api/v1/posts/${new mongoose.Types.ObjectId()}/like`);
    expect(res.status).toBe(401);
  });

  it('should unlike a post', async () => {
    const user = await createTestUser({ username: 'ul1', email: 'ul1@example.com' });
    const author = await createTestUser({ username: 'ul2', email: 'ul2@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    await Like.create({ userId: user._id, postId: post._id });
    await Post.findByIdAndUpdate(post._id, { likesCount: 1 });

    const res = await request
      .delete(`/api/v1/posts/${post._id}/like`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const like = await Like.findOne({ userId: user._id, postId: post._id });
    expect(like).toBeNull();

    const updated = await Post.findById(post._id);
    expect(updated.likesCount).toBe(0);
  });

  it('should return 404 when not liked', async () => {
    const user = await createTestUser({ username: 'ul3', email: 'ul3@example.com' });
    const author = await createTestUser({ username: 'ul4', email: 'ul4@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    const res = await request
      .delete(`/api/v1/posts/${post._id}/like`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('POST /api/v1/posts/:postId/comments', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.post(`/api/v1/posts/${new mongoose.Types.ObjectId()}/comments`).send({ content: 'Nice!' });
    expect(res.status).toBe(401);
  });

  it('should add a comment to a post', async () => {
    const user = await createTestUser({ username: 'cm1', email: 'cm1@example.com' });
    const author = await createTestUser({ username: 'cm2', email: 'cm2@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    const res = await request
      .post(`/api/v1/posts/${post._id}/comments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Great post!' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.content).toBe('Great post!');
    expect(res.body.data.author.id).toBe(user._id.toString());

    const comment = await Comment.findOne({ postId: post._id });
    expect(comment).not.toBeNull();

    const updated = await Post.findById(post._id);
    expect(updated.commentsCount).toBe(1);
  });

  it('should return 404 for non-existent post', async () => {
    const user = await createTestUser({ username: 'cm3', email: 'cm3@example.com' });
    const token = signToken(user);

    const res = await request
      .post(`/api/v1/posts/${new mongoose.Types.ObjectId()}/comments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hello' });

    expect(res.status).toBe(404);
  });

  it('should reject empty content', async () => {
    const user = await createTestUser({ username: 'cm4', email: 'cm4@example.com' });
    const author = await createTestUser({ username: 'cm5', email: 'cm5@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    const res = await request
      .post(`/api/v1/posts/${post._id}/comments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: '' });

    expect(res.status).toBe(400);
  });
});

describe('PATCH /api/v1/comments/:commentId', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.patch(`/api/v1/comments/${new mongoose.Types.ObjectId()}`).send({ content: 'Edited' });
    expect(res.status).toBe(401);
  });

  it('should edit own comment', async () => {
    const user = await createTestUser({ username: 'ec1', email: 'ec1@example.com' });
    const author = await createTestUser({ username: 'ec2', email: 'ec2@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });
    const comment = await Comment.create({ postId: post._id, authorId: user._id, content: 'Original' });

    const res = await request
      .patch(`/api/v1/comments/${comment._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Edited comment' });

    expect(res.status).toBe(200);
    expect(res.body.data.content).toBe('Edited comment');
    expect(res.body.data.edited).toBe(true);
  });

  it('should return 403 when editing another users comment', async () => {
    const owner = await createTestUser({ username: 'ec3', email: 'ec3@example.com' });
    const other = await createTestUser({ username: 'ec4', email: 'ec4@example.com' });
    const author = await createTestUser({ username: 'ec5', email: 'ec5@example.com' });
    const token = signToken(other);
    const post = await createPost({ authorId: author._id });
    const comment = await Comment.create({ postId: post._id, authorId: owner._id, content: 'Original' });

    const res = await request
      .patch(`/api/v1/comments/${comment._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hacked!' });

    expect(res.status).toBe(403);
  });

  it('should return 404 for non-existent comment', async () => {
    const user = await createTestUser({ username: 'ec6', email: 'ec6@example.com' });
    const token = signToken(user);

    const res = await request
      .patch(`/api/v1/comments/${new mongoose.Types.ObjectId()}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Edited' });

    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/v1/comments/:commentId', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.delete(`/api/v1/comments/${new mongoose.Types.ObjectId()}`);
    expect(res.status).toBe(401);
  });

  it('should delete own comment', async () => {
    const user = await createTestUser({ username: 'dc1', email: 'dc1@example.com' });
    const author = await createTestUser({ username: 'dc2', email: 'dc2@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id, commentsCount: 1 });
    const comment = await Comment.create({ postId: post._id, authorId: user._id, content: 'To delete' });

    const res = await request
      .delete(`/api/v1/comments/${comment._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const deleted = await Comment.findById(comment._id);
    expect(deleted).toBeNull();

    const updated = await Post.findById(post._id);
    expect(updated.commentsCount).toBe(0);
  });

  it('should return 403 when deleting another users comment', async () => {
    const owner = await createTestUser({ username: 'dc3', email: 'dc3@example.com' });
    const other = await createTestUser({ username: 'dc4', email: 'dc4@example.com' });
    const author = await createTestUser({ username: 'dc5', email: 'dc5@example.com' });
    const token = signToken(other);
    const post = await createPost({ authorId: author._id });
    const comment = await Comment.create({ postId: post._id, authorId: owner._id, content: 'Mine' });

    const res = await request
      .delete(`/api/v1/comments/${comment._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });
});

describe('GET /api/v1/posts/:postId/comments', () => {
  it('should return comments for a post', async () => {
    const user = await createTestUser({ username: 'gc1', email: 'gc1@example.com' });
    const author = await createTestUser({ username: 'gc2', email: 'gc2@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    await Comment.create({ postId: post._id, authorId: user._id, content: 'First!' });
    await Comment.create({ postId: post._id, authorId: author._id, content: 'Second!' });

    const res = await request
      .get(`/api/v1/posts/${post._id}/comments`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
  });

  it('should return 404 for non-existent post', async () => {
    const user = await createTestUser({ username: 'gc3', email: 'gc3@example.com' });
    const token = signToken(user);

    const res = await request
      .get(`/api/v1/posts/${new mongoose.Types.ObjectId()}/comments`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should support pagination', async () => {
    const user = await createTestUser({ username: 'gc4', email: 'gc4@example.com' });
    const author = await createTestUser({ username: 'gc5', email: 'gc5@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    for (let i = 0; i < 5; i++) {
      await Comment.create({ postId: post._id, authorId: user._id, content: `Comment ${i}` });
    }

    const res = await request
      .get(`/api/v1/posts/${post._id}/comments?page=1&limit=2`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.total).toBe(5);
  });
});

describe('POST /api/v1/posts/:postId/bookmark', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.post(`/api/v1/posts/${new mongoose.Types.ObjectId()}/bookmark`);
    expect(res.status).toBe(401);
  });

  it('should bookmark a post', async () => {
    const user = await createTestUser({ username: 'bm1', email: 'bm1@example.com' });
    const author = await createTestUser({ username: 'bm2', email: 'bm2@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    const res = await request
      .post(`/api/v1/posts/${post._id}/bookmark`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);

    const bookmark = await Bookmark.findOne({ userId: user._id, postId: post._id });
    expect(bookmark).not.toBeNull();
  });

  it('should return 409 for duplicate bookmark', async () => {
    const user = await createTestUser({ username: 'bm3', email: 'bm3@example.com' });
    const author = await createTestUser({ username: 'bm4', email: 'bm4@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    await Bookmark.create({ userId: user._id, postId: post._id });

    const res = await request
      .post(`/api/v1/posts/${post._id}/bookmark`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(409);
  });

  it('should return 404 for non-existent post', async () => {
    const user = await createTestUser({ username: 'bm5', email: 'bm5@example.com' });
    const token = signToken(user);

    const res = await request
      .post(`/api/v1/posts/${new mongoose.Types.ObjectId()}/bookmark`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/v1/posts/:postId/bookmark', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.delete(`/api/v1/posts/${new mongoose.Types.ObjectId()}/bookmark`);
    expect(res.status).toBe(401);
  });

  it('should remove a bookmark', async () => {
    const user = await createTestUser({ username: 'rb1', email: 'rb1@example.com' });
    const author = await createTestUser({ username: 'rb2', email: 'rb2@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    await Bookmark.create({ userId: user._id, postId: post._id });

    const res = await request
      .delete(`/api/v1/posts/${post._id}/bookmark`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const bookmark = await Bookmark.findOne({ userId: user._id, postId: post._id });
    expect(bookmark).toBeNull();
  });

  it('should return 404 when not bookmarked', async () => {
    const user = await createTestUser({ username: 'rb3', email: 'rb3@example.com' });
    const author = await createTestUser({ username: 'rb4', email: 'rb4@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    const res = await request
      .delete(`/api/v1/posts/${post._id}/bookmark`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('GET /api/v1/bookmarks', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get('/api/v1/bookmarks');
    expect(res.status).toBe(401);
  });

  it('should return bookmarked posts', async () => {
    const user = await createTestUser({ username: 'gb1', email: 'gb1@example.com' });
    const author = await createTestUser({ username: 'gb2', email: 'gb2@example.com' });
    const token = signToken(user);

    const post1 = await createPost({ authorId: author._id, caption: 'Bookmarked 1' });
    const post2 = await createPost({ authorId: author._id, caption: 'Bookmarked 2' });
    const post3 = await createPost({ authorId: author._id, caption: 'Not bookmarked' });

    await Bookmark.create({ userId: user._id, postId: post1._id });
    await Bookmark.create({ userId: user._id, postId: post2._id });

    const res = await request
      .get('/api/v1/bookmarks')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    const captions = res.body.data.map((p) => p.caption).sort();
    expect(captions).toEqual(['Bookmarked 1', 'Bookmarked 2']);
  });

  it('should not show deleted bookmarked posts', async () => {
    const user = await createTestUser({ username: 'gb3', email: 'gb3@example.com' });
    const author = await createTestUser({ username: 'gb4', email: 'gb4@example.com' });
    const token = signToken(user);

    const active = await createPost({ authorId: author._id, caption: 'Active' });
    const deleted = await createPost({ authorId: author._id, caption: 'Deleted', isDeleted: true });

    await Bookmark.create({ userId: user._id, postId: active._id });
    await Bookmark.create({ userId: user._id, postId: deleted._id });

    const res = await request
      .get('/api/v1/bookmarks')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].caption).toBe('Active');
    expect(res.body.total).toBe(1);
  });

  it('should support pagination', async () => {
    const user = await createTestUser({ username: 'gb5', email: 'gb5@example.com' });
    const author = await createTestUser({ username: 'gb6', email: 'gb6@example.com' });
    const token = signToken(user);

    for (let i = 0; i < 5; i++) {
      const post = await createPost({ authorId: author._id, caption: `P${i}` });
      await Bookmark.create({ userId: user._id, postId: post._id });
    }

    const res = await request
      .get('/api/v1/bookmarks?page=1&limit=2')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.total).toBe(5);
  });
});

describe('Unauthorized requests', () => {
  it('should return 401 for all protected endpoints without a token', async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();
    const endpoints = [
      ['post', '/api/v1/posts'],
      ['get', '/api/v1/posts/feed'],
      ['get', '/api/v1/posts/me'],
      ['patch', `/api/v1/posts/${fakeId}`],
      ['delete', `/api/v1/posts/${fakeId}`],
      ['post', `/api/v1/posts/${fakeId}/like`],
      ['delete', `/api/v1/posts/${fakeId}/like`],
      ['post', `/api/v1/posts/${fakeId}/comments`],
      ['patch', `/api/v1/comments/${fakeId}`],
      ['delete', `/api/v1/comments/${fakeId}`],
      ['post', `/api/v1/posts/${fakeId}/bookmark`],
      ['delete', `/api/v1/posts/${fakeId}/bookmark`],
      ['get', '/api/v1/bookmarks'],
      ['post', '/api/v1/posts/media'],
    ];

    for (const [method, url] of endpoints) {
      const res = await request[method](url);
      expect(res.status, `${method.toUpperCase()} ${url} should return 401`).toBe(401);
    }
  });
});

describe('Invalid IDs', () => {
  it('should return 400 for invalid post IDs', async () => {
    const user = await createTestUser({ username: 'iid1', email: 'iid1@example.com' });
    const token = signToken(user);

    const endpoints = [
      ['get', '/api/v1/posts/invalid'],
      ['patch', '/api/v1/posts/invalid'],
      ['delete', '/api/v1/posts/invalid'],
      ['post', '/api/v1/posts/invalid/like'],
      ['delete', '/api/v1/posts/invalid/like'],
      ['post', '/api/v1/posts/invalid/comments'],
      ['get', '/api/v1/posts/invalid/comments'],
      ['post', '/api/v1/posts/invalid/bookmark'],
      ['delete', '/api/v1/posts/invalid/bookmark'],
    ];

    for (const [method, url] of endpoints) {
      const res = await request[method](url).set('Authorization', `Bearer ${token}`);
      expect(res.status, `${method.toUpperCase()} ${url} should return 400`).toBe(400);
    }
  });
});

describe('Like counter accuracy', () => {
  it('should maintain accurate likesCount after multiple operations', async () => {
    const user1 = await createTestUser({ username: 'la1', email: 'la1@example.com' });
    const user2 = await createTestUser({ username: 'la2', email: 'la2@example.com' });
    const author = await createTestUser({ username: 'la3', email: 'la3@example.com' });
    const token1 = signToken(user1);
    const token2 = signToken(user2);
    const post = await createPost({ authorId: author._id });

    await request.post(`/api/v1/posts/${post._id}/like`).set('Authorization', `Bearer ${token1}`);
    await request.post(`/api/v1/posts/${post._id}/like`).set('Authorization', `Bearer ${token2}`);

    let updated = await Post.findById(post._id);
    expect(updated.likesCount).toBe(2);

    await request.delete(`/api/v1/posts/${post._id}/like`).set('Authorization', `Bearer ${token1}`);

    updated = await Post.findById(post._id);
    expect(updated.likesCount).toBe(1);
  });
});

describe('Comment counter accuracy', () => {
  it('should maintain accurate commentsCount after add and delete', async () => {
    const user = await createTestUser({ username: 'ca1', email: 'ca1@example.com' });
    const author = await createTestUser({ username: 'ca2', email: 'ca2@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    const res1 = await request
      .post(`/api/v1/posts/${post._id}/comments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'First' });

    const res2 = await request
      .post(`/api/v1/posts/${post._id}/comments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Second' });

    let updated = await Post.findById(post._id);
    expect(updated.commentsCount).toBe(2);

    await request
      .delete(`/api/v1/comments/${res1.body.data.id}`)
      .set('Authorization', `Bearer ${token}`);

    updated = await Post.findById(post._id);
    expect(updated.commentsCount).toBe(1);
  });
});

describe('Feed order', () => {
  it('should return posts sorted by newest first', async () => {
    const user = await createTestUser({ username: 'fo1', email: 'fo1@example.com' });
    const followed = await createTestUser({ username: 'fo2', email: 'fo2@example.com' });
    const token = signToken(user);

    await Follow.create({ followerId: user._id, followingId: followed._id, status: 'accepted' });

    const p1 = await createPost({ authorId: followed._id, caption: 'Oldest' });
    await new Promise((r) => setTimeout(r, 50));
    const p2 = await createPost({ authorId: followed._id, caption: 'Middle' });
    await new Promise((r) => setTimeout(r, 50));
    const p3 = await createPost({ authorId: followed._id, caption: 'Newest' });

    const res = await request
      .get('/api/v1/posts/feed')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].caption).toBe('Newest');
    expect(res.body.data[1].caption).toBe('Middle');
    expect(res.body.data[2].caption).toBe('Oldest');
  });
});

describe('PostsCount counter accuracy', () => {
  it('should maintain accurate postsCount after create and delete', async () => {
    const user = await createTestUser({ username: 'pc1', email: 'pc1@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'text', caption: 'First' });

    let updatedUser = await User.findById(user._id);
    expect(updatedUser.postsCount).toBe(1);

    await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'text', caption: 'Second' });

    updatedUser = await User.findById(user._id);
    expect(updatedUser.postsCount).toBe(2);

    await request
      .delete(`/api/v1/posts/${res.body.data.id}`)
      .set('Authorization', `Bearer ${token}`);

    updatedUser = await User.findById(user._id);
    expect(updatedUser.postsCount).toBe(1);
  });
});

describe('POST /api/v1/posts/media', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request
      .post('/api/v1/posts/media')
      .attach('media', Buffer.from('fakeimage'), { filename: 'photo.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(401);
  });

  it('should upload media and return url, publicId and type', async () => {
    const user = await createTestUser({ username: 'md1', email: 'md1@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/posts/media')
      .set('Authorization', `Bearer ${token}`)
      .attach('media', Buffer.from('fakeimage'), { filename: 'photo.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.url).toContain('cloudinary');
    expect(res.body.data.publicId).toBe('amity/posts/abc123');
    expect(res.body.data.type).toBe('image');
    expect(res.body.data.size).toBe(1024);
  });

  it('should reject unsupported file types', async () => {
    const user = await createTestUser({ username: 'md2', email: 'md2@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/posts/media')
      .set('Authorization', `Bearer ${token}`)
      .attach('media', Buffer.from('not an image'), { filename: 'malware.exe', contentType: 'application/octet-stream' });

    expect(res.status).toBe(400);
  });
});

describe('Media type validation', () => {
  it('should reject image post with video media', async () => {
    const user = await createTestUser({ username: 'mt1', email: 'mt1@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'image',
        caption: 'Wrong type',
        media: [{ url: 'https://example.com/video.mp4', publicId: 'vid1', type: 'video' }],
      });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain('Media type must be image');
  });

  it('should reject video post with image media', async () => {
    const user = await createTestUser({ username: 'mt2', email: 'mt2@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'video',
        caption: 'Wrong type',
        media: [{ url: 'https://example.com/photo.jpg', publicId: 'img1', type: 'image' }],
      });

    expect(res.status).toBe(400);
  });

  it('should reject media type mismatch on update', async () => {
    const user = await createTestUser({ username: 'mt3', email: 'mt3@example.com' });
    const token = signToken(user);
    const post = await createPost({
      authorId: user._id,
      type: 'image',
      media: [{ url: 'https://example.com/photo.jpg', publicId: 'img1', type: 'image' }],
    });

    const res = await request
      .patch(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ media: [{ url: 'https://example.com/video.mp4', publicId: 'vid1', type: 'video' }] });

    expect(res.status).toBe(400);
  });
});

describe('Content sanitization', () => {
  it('should strip HTML from post captions on create', async () => {
    const user = await createTestUser({ username: 'sn1', email: 'sn1@example.com' });
    const token = signToken(user);

    const res = await request
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'text', caption: 'Hello <script>alert(1)</script>world' });

    expect(res.status).toBe(201);
    expect(res.body.data.caption).toBe('Hello world');

    const post = await Post.findById(res.body.data.id);
    expect(post.caption).toBe('Hello world');
  });

  it('should strip HTML from post captions on update', async () => {
    const user = await createTestUser({ username: 'sn2', email: 'sn2@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: user._id, caption: 'Original' });

    const res = await request
      .patch(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ caption: 'Updated <b>bold</b> <script>alert(1)</script>' });

    expect(res.status).toBe(200);
    expect(res.body.data.caption).toBe('Updated bold');
  });

  it('should strip HTML from comment content', async () => {
    const user = await createTestUser({ username: 'sn3', email: 'sn3@example.com' });
    const author = await createTestUser({ username: 'sn4', email: 'sn4@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    const res = await request
      .post(`/api/v1/posts/${post._id}/comments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Nice! <img src=x onerror=alert(1)>' });

    expect(res.status).toBe(201);
    expect(res.body.data.content).toBe('Nice!');
  });

  it('should reject whitespace-only comment content', async () => {
    const user = await createTestUser({ username: 'sn5', email: 'sn5@example.com' });
    const author = await createTestUser({ username: 'sn6', email: 'sn6@example.com' });
    const token = signToken(user);
    const post = await createPost({ authorId: author._id });

    const res = await request
      .post(`/api/v1/posts/${post._id}/comments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: '   ' });

    expect(res.status).toBe(400);
  });
});

describe('Post visibility enforcement on interactions', () => {
  it('should return 404 when liking a private post of another user', async () => {
    const owner = await createTestUser({ username: 've1', email: 've1@example.com' });
    const viewer = await createTestUser({ username: 've2', email: 've2@example.com' });
    const token = signToken(viewer);
    const post = await createPost({ authorId: owner._id, visibility: 'private' });

    const res = await request
      .post(`/api/v1/posts/${post._id}/like`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should return 404 when liking a followers post as a non-follower', async () => {
    const owner = await createTestUser({ username: 've3', email: 've3@example.com' });
    const viewer = await createTestUser({ username: 've4', email: 've4@example.com' });
    const token = signToken(viewer);
    const post = await createPost({ authorId: owner._id, visibility: 'followers' });

    const res = await request
      .post(`/api/v1/posts/${post._id}/like`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should allow liking a followers post as a follower', async () => {
    const owner = await createTestUser({ username: 've5', email: 've5@example.com' });
    const follower = await createTestUser({ username: 've6', email: 've6@example.com' });
    const token = signToken(follower);
    const post = await createPost({ authorId: owner._id, visibility: 'followers' });

    await Follow.create({ followerId: follower._id, followingId: owner._id, status: 'accepted' });

    const res = await request
      .post(`/api/v1/posts/${post._id}/like`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(201);

    const updated = await Post.findById(post._id);
    expect(updated.likesCount).toBe(1);
  });

  it('should return 404 when commenting on a followers post as a non-follower', async () => {
    const owner = await createTestUser({ username: 've7', email: 've7@example.com' });
    const viewer = await createTestUser({ username: 've8', email: 've8@example.com' });
    const token = signToken(viewer);
    const post = await createPost({ authorId: owner._id, visibility: 'followers' });

    const res = await request
      .post(`/api/v1/posts/${post._id}/comments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hi' });

    expect(res.status).toBe(404);
  });

  it('should return 404 when bookmarking a private post of another user', async () => {
    const owner = await createTestUser({ username: 've9', email: 've9@example.com' });
    const viewer = await createTestUser({ username: 've10', email: 've10@example.com' });
    const token = signToken(viewer);
    const post = await createPost({ authorId: owner._id, visibility: 'private' });

    const res = await request
      .post(`/api/v1/posts/${post._id}/bookmark`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should return 404 for comments on a followers post as a non-follower', async () => {
    const owner = await createTestUser({ username: 've11', email: 've11@example.com' });
    const viewer = await createTestUser({ username: 've12', email: 've12@example.com' });
    const token = signToken(viewer);
    const post = await createPost({ authorId: owner._id, visibility: 'followers' });

    const res = await request
      .get(`/api/v1/posts/${post._id}/comments`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('Profile privacy enforcement on post access', () => {
  it('should return 404 for a post by a private-profile user when not following', async () => {
    const owner = await createTestUser({ username: 'pp1', email: 'pp1@example.com', isPrivate: true });
    const viewer = await createTestUser({ username: 'pp2', email: 'pp2@example.com' });
    const token = signToken(viewer);
    const post = await createPost({ authorId: owner._id, visibility: 'public' });

    const res = await request
      .get(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should allow viewing a post by a private-profile user when following', async () => {
    const owner = await createTestUser({ username: 'pp3', email: 'pp3@example.com', isPrivate: true });
    const follower = await createTestUser({ username: 'pp4', email: 'pp4@example.com' });
    const token = signToken(follower);
    const post = await createPost({ authorId: owner._id, visibility: 'public' });

    await Follow.create({ followerId: follower._id, followingId: owner._id, status: 'accepted' });

    const res = await request
      .get(`/api/v1/posts/${post._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
  });

  it('should return 404 when liking a public post by a private-profile user as a non-follower', async () => {
    const owner = await createTestUser({ username: 'pp5', email: 'pp5@example.com', isPrivate: true });
    const viewer = await createTestUser({ username: 'pp6', email: 'pp6@example.com' });
    const token = signToken(viewer);
    const post = await createPost({ authorId: owner._id, visibility: 'public' });

    const res = await request
      .post(`/api/v1/posts/${post._id}/like`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});
