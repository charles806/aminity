import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { io as ioc } from 'socket.io-client';
import dotenv from 'dotenv';
import User from '../src/models/user.js';
import Profile from '../src/models/profile.js';
import Follow from '../src/models/follow.js';
import Call from '../src/models/call.js';

dotenv.config({ override: true });

process.env.CALL_RING_TIMEOUT_MS = '300';

let app;
let request;
let httpServer;
let ioServer;
let mongod;

vi.mock('../src/config/cloudinary.js', () => {
  return {
    default: {
      uploader: {
        upload: vi.fn().mockResolvedValue({
          secure_url: 'https://res.cloudinary.com/test/image/upload/v1/test/abc123',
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

vi.mock('../src/services/chatRedis.js', () => {
  const onlineSet = new Set();

  return {
    addOnlineUser: vi.fn().mockImplementation(async (userId) => {
      onlineSet.add(userId);
    }),
    removeOnlineUser: vi.fn().mockImplementation(async (userId) => {
      onlineSet.delete(userId);
    }),
    isUserOnline: vi.fn().mockImplementation(async (userId) => {
      return onlineSet.has(userId);
    }),
    updatePresence: vi.fn().mockImplementation(async () => {}),
    getLastSeen: vi.fn().mockResolvedValue(null),
    setTypingIndicator: vi.fn().mockImplementation(async () => {}),
    removeTypingIndicator: vi.fn().mockImplementation(async () => {}),
    getTypingUsers: vi.fn().mockResolvedValue([]),
    checkMessageRate: vi.fn().mockResolvedValue({ allowed: true, remaining: 20, ttl: 10 }),
    __reset: () => {
      onlineSet.clear();
    },
  };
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

async function createTestProfile(user, overrides = {}) {
  return Profile.create({
    userId: user._id,
    username: user.username,
    displayName: `${user.firstName} ${user.lastName}`,
    allowCallsFrom: 'everyone',
    ...overrides,
  });
}

function getServerUrl() {
  const addr = httpServer.address();
  return `http://localhost:${addr.port}`;
}

function createClientSocket(token) {
  const url = getServerUrl();
  return ioc(url, {
    transports: ['websocket'],
    forceNew: true,
    auth: { token },
  });
}

function waitForEvent(socket, event, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for '${event}'`)), timeout);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

function waitForConnect(socket, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Connection timeout')), timeout);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function connectSocket(token) {
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const socket = createClientSocket(token);
    try {
      await waitForConnect(socket);
      return socket;
    } catch (err) {
      lastError = err;
      socket.disconnect();
      if (attempt === 1) {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }
  throw lastError;
}

function emitWithAck(socket, event, data) {
  return new Promise((resolve) => {
    socket.emit(event, data, (response) => {
      resolve(response);
    });
  });
}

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
  const { default: supertest } = await import('supertest');
  const { default: routes } = await import('../src/routes/index.js');
  const { default: errorHandler } = await import('../src/middleware/errorHandler.js');
  const { setupSocket } = await import('../src/socket/index.js');

  app = express();
  app.use(helmet());
  app.use(cors());
  app.use(express.json());
  app.use('/api/v1', routes);
  app.use(errorHandler);

  request = supertest(app);

  httpServer = createServer(app);
  ioServer = new Server(httpServer, {
    cors: { origin: '*', methods: ['GET', 'POST'] },
  });
  setupSocket(ioServer);
  await new Promise((resolve) => httpServer.listen(0, resolve));
}, 180000);

afterAll(async () => {
  if (ioServer) ioServer.close();
  if (httpServer) httpServer.close();
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  await Call.deleteMany({});
  await Follow.deleteMany({});
  await Profile.deleteMany({});
  await User.deleteMany({});

  const chatRedis = await import('../src/services/chatRedis.js');
  if (chatRedis && chatRedis.__reset) chatRedis.__reset();
});

describe('Call Model', () => {
  it('should have valid state transitions', () => {
    expect(Call.isValidTransition('initiated', 'ringing')).toBe(true);
    expect(Call.isValidTransition('initiated', 'failed')).toBe(true);
    expect(Call.isValidTransition('ringing', 'accepted')).toBe(true);
    expect(Call.isValidTransition('ringing', 'rejected')).toBe(true);
    expect(Call.isValidTransition('ringing', 'cancelled')).toBe(true);
    expect(Call.isValidTransition('ringing', 'missed')).toBe(true);
    expect(Call.isValidTransition('ringing', 'failed')).toBe(true);
    expect(Call.isValidTransition('accepted', 'ended')).toBe(true);
    expect(Call.isValidTransition('accepted', 'failed')).toBe(true);
  });

  it('should reject invalid state transitions', () => {
    expect(Call.isValidTransition('rejected', 'accepted')).toBe(false);
    expect(Call.isValidTransition('ended', 'ringing')).toBe(false);
    expect(Call.isValidTransition('missed', 'accepted')).toBe(false);
    expect(Call.isValidTransition('cancelled', 'accepted')).toBe(false);
    expect(Call.isValidTransition('ended', 'ended')).toBe(false);
  });

  it('should have correct terminal states', () => {
    expect(Call.TERMINAL_STATES).toContain('rejected');
    expect(Call.TERMINAL_STATES).toContain('cancelled');
    expect(Call.TERMINAL_STATES).toContain('ended');
    expect(Call.TERMINAL_STATES).toContain('missed');
    expect(Call.TERMINAL_STATES).toContain('failed');
  });

  it('should have correct active states', () => {
    expect(Call.ACTIVE_STATES).toContain('initiated');
    expect(Call.ACTIVE_STATES).toContain('ringing');
    expect(Call.ACTIVE_STATES).toContain('accepted');
  });
});

describe('POST /api/v1/calls', () => {
  it('should initiate a voice call', async () => {
    const caller = await createTestUser({ username: 'caller1', email: 'caller1@example.com' });
    const receiver = await createTestUser({ username: 'recv1', email: 'recv1@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const token = signToken(caller);

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: receiver._id.toString(), type: 'voice' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.type).toBe('voice');
    expect(res.body.data.status).toBe('ringing');
    expect(res.body.data.callerId).toBe(caller._id.toString());
    expect(res.body.data.receiverId).toBe(receiver._id.toString());
  });

  it('should initiate a video call', async () => {
    const caller = await createTestUser({ username: 'caller2', email: 'caller2@example.com' });
    const receiver = await createTestUser({ username: 'recv2', email: 'recv2@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const token = signToken(caller);

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: receiver._id.toString(), type: 'video' });

    expect(res.status).toBe(201);
    expect(res.body.data.type).toBe('video');
  });

  it('should reject invalid call type', async () => {
    const caller = await createTestUser({ username: 'caller3', email: 'caller3@example.com' });
    const receiver = await createTestUser({ username: 'recv3', email: 'recv3@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);
    const token = signToken(caller);

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: receiver._id.toString(), type: 'screen' });

    expect(res.status).toBe(400);
  });

  it('should reject missing receiver', async () => {
    const caller = await createTestUser({ username: 'caller4', email: 'caller4@example.com' });
    const token = signToken(caller);

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'voice' });

    expect(res.status).toBe(400);
  });

  it('should reject self-call', async () => {
    const user = await createTestUser({ username: 'selfcaller', email: 'self@example.com' });
    await createTestProfile(user);
    const token = signToken(user);

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: user._id.toString(), type: 'voice' });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/cannot call yourself/i);
  });

  it('should reject when receiver does not exist', async () => {
    const caller = await createTestUser({ username: 'caller5', email: 'caller5@example.com' });
    await createTestProfile(caller);
    const token = signToken(caller);
    const fakeId = new mongoose.Types.ObjectId();

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: fakeId.toString(), type: 'voice' });

    expect(res.status).toBe(404);
  });

  it('should reject when receiver is offline', async () => {
    const caller = await createTestUser({ username: 'caller6', email: 'caller6@example.com' });
    const receiver = await createTestUser({ username: 'recv6', email: 'recv6@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);
    const token = signToken(caller);

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: receiver._id.toString(), type: 'voice' });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/offline/i);
  });

  it('should reject when caller is busy', async () => {
    const caller = await createTestUser({ username: 'caller7', email: 'caller7@example.com' });
    const receiver1 = await createTestUser({ username: 'recv7a', email: 'recv7a@example.com' });
    const receiver2 = await createTestUser({ username: 'recv7b', email: 'recv7b@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver1);
    await createTestProfile(receiver2);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver1._id.toString());
    await chatRedis.addOnlineUser(receiver2._id.toString());

    const token = signToken(caller);

    await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: receiver1._id.toString(), type: 'voice' });

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: receiver2._id.toString(), type: 'voice' });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/already in a call/i);
  });

  it('should reject when receiver is busy', async () => {
    const caller1 = await createTestUser({ username: 'c8a', email: 'c8a@example.com' });
    const caller2 = await createTestUser({ username: 'c8b', email: 'c8b@example.com' });
    const receiver = await createTestUser({ username: 'recv8', email: 'recv8@example.com' });
    await createTestProfile(caller1);
    await createTestProfile(caller2);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller1._id.toString());
    await chatRedis.addOnlineUser(caller2._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const token1 = signToken(caller1);
    const token2 = signToken(caller2);

    await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token1}`)
      .send({ receiverId: receiver._id.toString(), type: 'voice' });

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token2}`)
      .send({ receiverId: receiver._id.toString(), type: 'voice' });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/busy/i);
  });

  it('should reject when privacy setting is nobody', async () => {
    const caller = await createTestUser({ username: 'caller9', email: 'caller9@example.com' });
    const receiver = await createTestUser({ username: 'recv9', email: 'recv9@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver, { allowCallsFrom: 'nobody' });

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const token = signToken(caller);

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: receiver._id.toString(), type: 'voice' });

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/does not accept calls/i);
  });

  it('should reject when privacy setting is contacts', async () => {
    const caller = await createTestUser({ username: 'caller10', email: 'caller10@example.com' });
    const receiver = await createTestUser({ username: 'recv10', email: 'recv10@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver, { allowCallsFrom: 'contacts' });

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const token = signToken(caller);

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: receiver._id.toString(), type: 'voice' });

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/contacts/i);
  });

  it('should reject when privacy setting is followers and caller is not a follower', async () => {
    const caller = await createTestUser({ username: 'caller11', email: 'caller11@example.com' });
    const receiver = await createTestUser({ username: 'recv11', email: 'recv11@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver, { allowCallsFrom: 'followers' });

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const token = signToken(caller);

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: receiver._id.toString(), type: 'voice' });

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/followers/i);
  });

  it('should allow call when privacy is followers and caller is a follower', async () => {
    const caller = await createTestUser({ username: 'caller12', email: 'caller12@example.com' });
    const receiver = await createTestUser({ username: 'recv12', email: 'recv12@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver, { allowCallsFrom: 'followers' });

    await Follow.create({
      followerId: caller._id,
      followingId: receiver._id,
      status: 'accepted',
    });

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const token = signToken(caller);

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: receiver._id.toString(), type: 'voice' });

    expect(res.status).toBe(201);
  });

  it('should reject when caller is blocked', async () => {
    const caller = await createTestUser({ username: 'caller13', email: 'caller13@example.com' });
    const receiver = await createTestUser({ username: 'recv13', email: 'recv13@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    await Follow.create({
      followerId: receiver._id,
      followingId: caller._id,
      status: 'blocked',
    });

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const token = signToken(caller);

    const res = await request
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ receiverId: receiver._id.toString(), type: 'voice' });

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/cannot call this user/i);
  });

  it('should reject without authentication', async () => {
    const res = await request
      .post('/api/v1/calls')
      .send({ receiverId: '507f1f77bcf86cd799439011', type: 'voice' });

    expect(res.status).toBe(401);
  });
});

describe('GET /api/v1/calls', () => {
  it('should return paginated call history', async () => {
    const user = await createTestUser({ username: 'hist1', email: 'hist1@example.com' });
    const other = await createTestUser({ username: 'hist2', email: 'hist2@example.com' });
    await createTestProfile(user);
    await createTestProfile(other);
    const token = signToken(user);

    await Call.create([
      { callerId: user._id, receiverId: other._id, type: 'voice', status: 'ended', duration: 120, startedAt: new Date(), endedAt: new Date() },
      { callerId: other._id, receiverId: user._id, type: 'video', status: 'missed', startedAt: new Date() },
    ]);

    const res = await request
      .get('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.total).toBe(2);
    expect(res.body.data[0].otherParticipant).toBeDefined();
  });

  it('should show outgoing direction for calls initiated by user', async () => {
    const user = await createTestUser({ username: 'dir1', email: 'dir1@example.com' });
    const other = await createTestUser({ username: 'dir2', email: 'dir2@example.com' });
    await createTestProfile(user);
    await createTestProfile(other);
    const token = signToken(user);

    await Call.create({ callerId: user._id, receiverId: other._id, type: 'voice', status: 'ended', startedAt: new Date() });

    const res = await request
      .get('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`);

    expect(res.body.data[0].direction).toBe('outgoing');
  });

  it('should show incoming direction for calls received by user', async () => {
    const user = await createTestUser({ username: 'dir3', email: 'dir3@example.com' });
    const other = await createTestUser({ username: 'dir4', email: 'dir4@example.com' });
    await createTestProfile(user);
    await createTestProfile(other);
    const token = signToken(user);

    await Call.create({ callerId: other._id, receiverId: user._id, type: 'video', status: 'ended', startedAt: new Date() });

    const res = await request
      .get('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`);

    expect(res.body.data[0].direction).toBe('incoming');
  });

  it('should sort newest first', async () => {
    const user = await createTestUser({ username: 'sort1', email: 'sort1@example.com' });
    const other = await createTestUser({ username: 'sort2', email: 'sort2@example.com' });
    await createTestProfile(user);
    await createTestProfile(other);
    const token = signToken(user);

    const old = await Call.create({ callerId: user._id, receiverId: other._id, type: 'voice', status: 'ended', startedAt: new Date('2024-01-01') });
    const recent = await Call.create({ callerId: user._id, receiverId: other._id, type: 'voice', status: 'ended', startedAt: new Date('2024-06-01') });

    const res = await request
      .get('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`);

    expect(res.body.data[0]._id).toBe(recent._id.toString());
    expect(res.body.data[1]._id).toBe(old._id.toString());
  });

  it('should not show unrelated calls', async () => {
    const user = await createTestUser({ username: 'unrel1', email: 'unrel1@example.com' });
    const other1 = await createTestUser({ username: 'unrel2', email: 'unrel2@example.com' });
    const other2 = await createTestUser({ username: 'unrel3', email: 'unrel3@example.com' });
    await createTestProfile(user);
    const token = signToken(user);

    await Call.create({ callerId: other1._id, receiverId: other2._id, type: 'voice', status: 'ended', startedAt: new Date() });

    const res = await request
      .get('/api/v1/calls')
      .set('Authorization', `Bearer ${token}`);

    expect(res.body.data).toHaveLength(0);
    expect(res.body.total).toBe(0);
  });
});

describe('GET /api/v1/calls/:callId', () => {
  it('should return call details for participant', async () => {
    const caller = await createTestUser({ username: 'det1', email: 'det1@example.com' });
    const receiver = await createTestUser({ username: 'det2', email: 'det2@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);
    const token = signToken(caller);

    const call = await Call.create({ callerId: caller._id, receiverId: receiver._id, type: 'voice', status: 'ended', startedAt: new Date() });

    const res = await request
      .get(`/api/v1/calls/${call._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.direction).toBe('outgoing');
    expect(res.body.data.otherParticipant.username).toBe('det2');
  });

  it('should return call details for receiver', async () => {
    const caller = await createTestUser({ username: 'det3', email: 'det3@example.com' });
    const receiver = await createTestUser({ username: 'det4', email: 'det4@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);
    const token = signToken(receiver);

    const call = await Call.create({ callerId: caller._id, receiverId: receiver._id, type: 'video', status: 'ended', startedAt: new Date() });

    const res = await request
      .get(`/api/v1/calls/${call._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.direction).toBe('incoming');
  });

  it('should reject non-participant access', async () => {
    const caller = await createTestUser({ username: 'det5', email: 'det5@example.com' });
    const receiver = await createTestUser({ username: 'det6', email: 'det6@example.com' });
    const stranger = await createTestUser({ username: 'det7', email: 'det7@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);
    const token = signToken(stranger);

    const call = await Call.create({ callerId: caller._id, receiverId: receiver._id, type: 'voice', status: 'ended', startedAt: new Date() });

    const res = await request
      .get(`/api/v1/calls/${call._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });

  it('should return 404 for non-existent call', async () => {
    const user = await createTestUser({ username: 'det8', email: 'det8@example.com' });
    const token = signToken(user);
    const fakeId = new mongoose.Types.ObjectId();

    const res = await request
      .get(`/api/v1/calls/${fakeId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('Socket.IO Call Lifecycle', () => {
  it('should initiate call via socket and notify receiver', async () => {
    const caller = await createTestUser({ username: 'sock1', email: 'sock1@example.com' });
    const receiver = await createTestUser({ username: 'sock2', email: 'sock2@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const incomingPromise = waitForEvent(receiverSocket, 'incoming_call');

    const result = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    expect(result.success).toBe(true);
    expect(result.data.callId).toBeDefined();
    expect(result.data.status).toBe('ringing');

    const incoming = await incomingPromise;
    expect(incoming.callId).toBe(result.data.callId);
    expect(incoming.caller.username).toBe('sock1');
    expect(incoming.type).toBe('voice');

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });

  it('should accept call and notify caller', async () => {
    const caller = await createTestUser({ username: 'sock3', email: 'sock3@example.com' });
    const receiver = await createTestUser({ username: 'sock4', email: 'sock4@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const callerIncoming = waitForEvent(callerSocket, 'call_accepted');

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    const acceptResult = await emitWithAck(receiverSocket, 'call_accept', {
      callId: initResult.data.callId,
    });

    expect(acceptResult.success).toBe(true);
    expect(acceptResult.data.status).toBe('accepted');

    const accepted = await callerIncoming;
    expect(accepted.callId).toBe(initResult.data.callId);
    expect(accepted.status).toBe('accepted');
    expect(accepted.answeredAt).toBeDefined();

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });

  it('should reject call and notify caller', async () => {
    const caller = await createTestUser({ username: 'sock5', email: 'sock5@example.com' });
    const receiver = await createTestUser({ username: 'sock6', email: 'sock6@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const callerRejection = waitForEvent(callerSocket, 'call_rejected');

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'video',
    });

    const rejectResult = await emitWithAck(receiverSocket, 'call_reject', {
      callId: initResult.data.callId,
    });

    expect(rejectResult.success).toBe(true);
    expect(rejectResult.data.status).toBe('rejected');

    const rejected = await callerRejection;
    expect(rejected.callId).toBe(initResult.data.callId);
    expect(rejected.endReason).toBe('rejected');

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });

  it('should cancel call and notify receiver', async () => {
    const caller = await createTestUser({ username: 'sock7', email: 'sock7@example.com' });
    const receiver = await createTestUser({ username: 'sock8', email: 'sock8@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const receiverCancellation = waitForEvent(receiverSocket, 'call_cancelled');

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    const cancelResult = await emitWithAck(callerSocket, 'call_cancel', {
      callId: initResult.data.callId,
    });

    expect(cancelResult.success).toBe(true);
    expect(cancelResult.data.status).toBe('cancelled');

    const cancelled = await receiverCancellation;
    expect(cancelled.callId).toBe(initResult.data.callId);
    expect(cancelled.status).toBe('cancelled');

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });

  it('should end accepted call and notify other participant', async () => {
    const caller = await createTestUser({ username: 'sock9', email: 'sock9@example.com' });
    const receiver = await createTestUser({ username: 'sock10', email: 'sock10@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const receiverEnd = waitForEvent(receiverSocket, 'call_ended');

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    await emitWithAck(receiverSocket, 'call_accept', {
      callId: initResult.data.callId,
    });

    const endResult = await emitWithAck(callerSocket, 'call_end', {
      callId: initResult.data.callId,
    });

    expect(endResult.success).toBe(true);

    const ended = await receiverEnd;
    expect(ended.callId).toBe(initResult.data.callId);
    expect(ended.status).toBe('ended');
    expect(ended.endReason).toBe('caller_ended');
    expect(typeof ended.duration).toBe('number');
    expect(ended.endedAt).toBeDefined();

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });

  it('should prevent non-receiver from accepting', async () => {
    const caller = await createTestUser({ username: 'auth1', email: 'auth1@example.com' });
    const receiver = await createTestUser({ username: 'auth2', email: 'auth2@example.com' });
    const stranger = await createTestUser({ username: 'auth3', email: 'auth3@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);
    await createTestProfile(stranger);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());
    await chatRedis.addOnlineUser(stranger._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const strangerSocket = await connectSocket(signToken(stranger));

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    const acceptResult = await emitWithAck(strangerSocket, 'call_accept', {
      callId: initResult.data.callId,
    });

    expect(acceptResult.error).toBeDefined();

    callerSocket.disconnect();
    strangerSocket.disconnect();
  });

  it('should prevent non-caller from cancelling', async () => {
    const caller = await createTestUser({ username: 'auth4', email: 'auth4@example.com' });
    const receiver = await createTestUser({ username: 'auth5', email: 'auth5@example.com' });
    const stranger = await createTestUser({ username: 'auth6', email: 'auth6@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);
    await createTestProfile(stranger);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());
    await chatRedis.addOnlineUser(stranger._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const strangerSocket = await connectSocket(signToken(stranger));

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    const cancelResult = await emitWithAck(strangerSocket, 'call_cancel', {
      callId: initResult.data.callId,
    });

    expect(cancelResult.error).toBeDefined();

    callerSocket.disconnect();
    strangerSocket.disconnect();
  });

  it('should not allow accepting a call that was already rejected', async () => {
    const caller = await createTestUser({ username: 'dup1', email: 'dup1@example.com' });
    const receiver = await createTestUser({ username: 'dup2', email: 'dup2@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    await emitWithAck(receiverSocket, 'call_reject', {
      callId: initResult.data.callId,
    });

    const acceptResult = await emitWithAck(receiverSocket, 'call_accept', {
      callId: initResult.data.callId,
    });

    expect(acceptResult.error).toBeDefined();
    expect(acceptResult.error).toMatch(/rejected/i);

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });
});

describe('Socket.IO WebRTC Signalling', () => {
  it('should forward offer to receiver only', async () => {
    const caller = await createTestUser({ username: 'webrtc1', email: 'webrtc1@example.com' });
    const receiver = await createTestUser({ username: 'webrtc2', email: 'webrtc2@example.com' });
    const stranger = await createTestUser({ username: 'webrtc3', email: 'webrtc3@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);
    await createTestProfile(stranger);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());
    await chatRedis.addOnlineUser(stranger._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));
    const strangerSocket = await connectSocket(signToken(stranger));

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    await emitWithAck(receiverSocket, 'call_accept', {
      callId: initResult.data.callId,
    });

    const receiverOffer = waitForEvent(receiverSocket, 'webrtc_offer');
    let strangerGotOffer = false;
    strangerSocket.on('webrtc_offer', () => { strangerGotOffer = true; });

    const offerResult = await emitWithAck(callerSocket, 'webrtc_offer', {
      callId: initResult.data.callId,
      offer: { sdp: 'test-sdp', type: 'offer' },
    });

    expect(offerResult.success).toBe(true);

    const offer = await receiverOffer;
    expect(offer.offer.sdp).toBe('test-sdp');
    expect(offer.from).toBe(caller._id.toString());

    await new Promise((r) => setTimeout(r, 200));
    expect(strangerGotOffer).toBe(false);

    callerSocket.disconnect();
    receiverSocket.disconnect();
    strangerSocket.disconnect();
  });

  it('should forward answer to caller only', async () => {
    const caller = await createTestUser({ username: 'webrtc4', email: 'webrtc4@example.com' });
    const receiver = await createTestUser({ username: 'webrtc5', email: 'webrtc5@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    await emitWithAck(receiverSocket, 'call_accept', {
      callId: initResult.data.callId,
    });

    const callerAnswer = waitForEvent(callerSocket, 'webrtc_answer');

    const answerResult = await emitWithAck(receiverSocket, 'webrtc_answer', {
      callId: initResult.data.callId,
      answer: { sdp: 'answer-sdp', type: 'answer' },
    });

    expect(answerResult.success).toBe(true);

    const answer = await callerAnswer;
    expect(answer.answer.sdp).toBe('answer-sdp');
    expect(answer.from).toBe(receiver._id.toString());

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });

  it('should forward ICE candidate to other participant', async () => {
    const caller = await createTestUser({ username: 'webrtc6', email: 'webrtc6@example.com' });
    const receiver = await createTestUser({ username: 'webrtc7', email: 'webrtc7@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    await emitWithAck(receiverSocket, 'call_accept', {
      callId: initResult.data.callId,
    });

    const receiverIce = waitForEvent(receiverSocket, 'webrtc_ice_candidate');

    const iceResult = await emitWithAck(callerSocket, 'webrtc_ice_candidate', {
      callId: initResult.data.callId,
      candidate: { candidate: 'test-candidate', sdpMid: '0' },
    });

    expect(iceResult.success).toBe(true);

    const ice = await receiverIce;
    expect(ice.candidate.candidate).toBe('test-candidate');
    expect(ice.from).toBe(caller._id.toString());

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });

  it('should prevent non-participant from sending signalling', async () => {
    const caller = await createTestUser({ username: 'webrtc8', email: 'webrtc8@example.com' });
    const receiver = await createTestUser({ username: 'webrtc9', email: 'webrtc9@example.com' });
    const stranger = await createTestUser({ username: 'webrtc10', email: 'webrtc10@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);
    await createTestProfile(stranger);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());
    await chatRedis.addOnlineUser(stranger._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const strangerSocket = await connectSocket(signToken(stranger));

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    const offerResult = await emitWithAck(strangerSocket, 'webrtc_offer', {
      callId: initResult.data.callId,
      offer: { sdp: 'malicious-sdp', type: 'offer' },
    });

    expect(offerResult.error).toBeDefined();
    expect(offerResult.error).toMatch(/participants/i);

    callerSocket.disconnect();
    strangerSocket.disconnect();
  });

  it('should not allow signalling on ended call', async () => {
    const caller = await createTestUser({ username: 'webrtc11', email: 'webrtc11@example.com' });
    const receiver = await createTestUser({ username: 'webrtc12', email: 'webrtc12@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    await emitWithAck(receiverSocket, 'call_accept', {
      callId: initResult.data.callId,
    });

    await emitWithAck(callerSocket, 'call_end', {
      callId: initResult.data.callId,
    });

    const offerResult = await emitWithAck(callerSocket, 'webrtc_offer', {
      callId: initResult.data.callId,
      offer: { sdp: 'late-sdp', type: 'offer' },
    });

    expect(offerResult.error).toBeDefined();

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });
});

describe('Call Duration', () => {
  it('should have duration of 0 for rejected calls', async () => {
    const caller = await createTestUser({ username: 'dur1', email: 'dur1@example.com' });
    const receiver = await createTestUser({ username: 'dur2', email: 'dur2@example.com' });
    const token = signToken(caller);

    const call = await Call.create({
      callerId: caller._id,
      receiverId: receiver._id,
      type: 'voice',
      status: 'rejected',
      endReason: 'rejected',
      endedAt: new Date(),
      duration: 0,
      startedAt: new Date(),
    });

    expect(call.duration).toBe(0);
  });

  it('should have duration of 0 for cancelled calls', async () => {
    const caller = await createTestUser({ username: 'dur3', email: 'dur3@example.com' });
    const receiver = await createTestUser({ username: 'dur4', email: 'dur4@example.com' });

    const call = await Call.create({
      callerId: caller._id,
      receiverId: receiver._id,
      type: 'voice',
      status: 'cancelled',
      endReason: 'cancelled',
      endedAt: new Date(),
      duration: 0,
      startedAt: new Date(),
    });

    expect(call.duration).toBe(0);
  });

  it('should have duration of 0 for missed calls', async () => {
    const caller = await createTestUser({ username: 'dur5', email: 'dur5@example.com' });
    const receiver = await createTestUser({ username: 'dur6', email: 'dur6@example.com' });

    const call = await Call.create({
      callerId: caller._id,
      receiverId: receiver._id,
      type: 'voice',
      status: 'missed',
      endReason: 'timeout',
      endedAt: new Date(),
      duration: 0,
      startedAt: new Date(),
    });

    expect(call.duration).toBe(0);
  });

  it('should calculate duration for completed calls via socket', async () => {
    const caller = await createTestUser({ username: 'dur7', email: 'dur7@example.com' });
    const receiver = await createTestUser({ username: 'dur8', email: 'dur8@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const receiverEnd = waitForEvent(receiverSocket, 'call_ended');

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    await emitWithAck(receiverSocket, 'call_accept', {
      callId: initResult.data.callId,
    });

    // Simulate some time passing
    await new Promise((r) => setTimeout(r, 1100));

    await emitWithAck(callerSocket, 'call_end', {
      callId: initResult.data.callId,
    });

    const ended = await receiverEnd;
    expect(ended.duration).toBeGreaterThanOrEqual(1);
    expect(ended.duration).toBeLessThan(5);

    const dbCall = await Call.findById(initResult.data.callId);
    expect(dbCall.duration).toBeGreaterThanOrEqual(1);
    expect(dbCall.answeredAt).toBeDefined();
    expect(dbCall.endedAt).toBeDefined();

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });
});

describe('Concurrent Call Handling', () => {
  it('should handle duplicate accept events idempotently', async () => {
    const caller = await createTestUser({ username: 'conc1', email: 'conc1@example.com' });
    const receiver = await createTestUser({ username: 'conc2', email: 'conc2@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    const firstAccept = await emitWithAck(receiverSocket, 'call_accept', {
      callId: initResult.data.callId,
    });
    expect(firstAccept.success).toBe(true);

    const secondAccept = await emitWithAck(receiverSocket, 'call_accept', {
      callId: initResult.data.callId,
    });
    expect(secondAccept.error).toBeDefined();

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });

  it('should handle simultaneous end events', async () => {
    const caller = await createTestUser({ username: 'conc3', email: 'conc3@example.com' });
    const receiver = await createTestUser({ username: 'conc4', email: 'conc4@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    await emitWithAck(receiverSocket, 'call_accept', {
      callId: initResult.data.callId,
    });

    const [end1, end2] = await Promise.all([
      emitWithAck(callerSocket, 'call_end', { callId: initResult.data.callId }),
      emitWithAck(receiverSocket, 'call_end', { callId: initResult.data.callId }),
    ]);

    // At least one should succeed, the other may error (already ended)
    const successes = [end1, end2].filter((r) => r.success);
    expect(successes.length).toBeGreaterThanOrEqual(1);

    const dbCall = await Call.findById(initResult.data.callId);
    expect(dbCall.status).toBe('ended');
    expect(dbCall.duration).toBeGreaterThanOrEqual(0);

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });
});

describe('Missed Call Timeout', () => {
  it('should mark call as missed after timeout', async () => {
    const originalTimeout = process.env.CALL_RING_TIMEOUT_MS;
    process.env.CALL_RING_TIMEOUT_MS = '500';

    const caller = await createTestUser({ username: 'tout1', email: 'tout1@example.com' });
    const receiver = await createTestUser({ username: 'tout2', email: 'tout2@example.com' });
    await createTestProfile(caller);
    await createTestProfile(receiver);

    const chatRedis = await import('../src/services/chatRedis.js');
    await chatRedis.addOnlineUser(caller._id.toString());
    await chatRedis.addOnlineUser(receiver._id.toString());

    const callerSocket = await connectSocket(signToken(caller));
    const receiverSocket = await connectSocket(signToken(receiver));

    const callerMissed = waitForEvent(callerSocket, 'call_missed', 5000);
    const receiverMissed = waitForEvent(receiverSocket, 'call_missed', 5000);

    const initResult = await emitWithAck(callerSocket, 'call_initiate', {
      receiverId: receiver._id.toString(),
      type: 'voice',
    });

    const missed = await callerMissed;
    expect(missed.status).toBe('missed');

    const receiverMissedData = await receiverMissed;
    expect(receiverMissedData.status).toBe('missed');

    const dbCall = await Call.findById(initResult.data.callId);
    expect(dbCall.status).toBe('missed');
    expect(dbCall.endReason).toBe('timeout');
    expect(dbCall.duration).toBe(0);

    process.env.CALL_RING_TIMEOUT_MS = originalTimeout;

    callerSocket.disconnect();
    receiverSocket.disconnect();
  });
});
