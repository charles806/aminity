import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { io as ioc } from 'socket.io-client';
import dotenv from 'dotenv';
import User from '../src/models/user.js';
import Conversation from '../src/models/conversation.js';
import Message from '../src/models/message.js';

dotenv.config({ override: true });

let app;
let request;
let httpServer;
let ioServer;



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
  const store = {};
  return {
    isTokenBlacklisted: vi.fn().mockResolvedValue(false),
    storeOtp: vi.fn().mockResolvedValue(true),
    verifyOtp: vi.fn().mockResolvedValue(true),
    deleteOtp: vi.fn().mockResolvedValue(true),
    blacklistToken: vi.fn().mockResolvedValue(true),
    checkRateLimit: vi.fn().mockImplementation(async (key, max, window) => {
      const now = Date.now();
      const windowKey = `${key}:${Math.floor(now / (window * 1000))}`;
      const count = (store[windowKey] || 0) + 1;
      store[windowKey] = count;
      return { allowed: count <= max, remaining: Math.max(0, max - count), ttl: window };
    }),
    resetRateLimit: vi.fn().mockResolvedValue(true),
    __store: store,
  };
});

vi.mock('../src/services/chatRedis.js', () => {
  const onlineSet = new Set();
  const presenceStore = {};
  const typingStore = {};
  const rateStore = {};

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
    updatePresence: vi.fn().mockImplementation(async (userId) => {
      presenceStore[userId] = Date.now();
    }),
    getLastSeen: vi.fn().mockImplementation(async (userId) => {
      return presenceStore[userId] || null;
    }),
    setTypingIndicator: vi.fn().mockImplementation(async (conversationId, userId) => {
      typingStore[`${conversationId}:${userId}`] = true;
    }),
    removeTypingIndicator: vi.fn().mockImplementation(async (conversationId, userId) => {
      delete typingStore[`${conversationId}:${userId}`];
    }),
    getTypingUsers: vi.fn().mockImplementation(async (conversationId) => {
      return Object.keys(typingStore)
        .filter((k) => k.startsWith(conversationId + ':'))
        .map((k) => k.split(':')[1]);
    }),
    checkMessageRate: vi.fn().mockImplementation(async (userId, max = 20, window = 10) => {
      const now = Date.now();
      const windowKey = `rate:${userId}:${Math.floor(now / (window * 1000))}`;
      const count = (rateStore[windowKey] || 0) + 1;
      rateStore[windowKey] = count;
      return { allowed: count <= max, remaining: Math.max(0, max - count), ttl: window };
    }),
    __reset: () => {
      onlineSet.clear();
      Object.keys(presenceStore).forEach((k) => delete presenceStore[k]);
      Object.keys(typingStore).forEach((k) => delete typingStore[k]);
      Object.keys(rateStore).forEach((k) => delete rateStore[k]);
    },
  };
});

beforeAll(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'amity_test' });

  const collections = await mongoose.connection.db.listCollections().toArray();
  for (const col of collections) {
    await mongoose.connection.db.dropCollection(col.name);
  }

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

  httpServer = createServer(app);
  ioServer = new Server(httpServer, {
    cors: { origin: '*', methods: ['GET', 'POST'] },
  });
  setupSocket(ioServer);

  await new Promise((resolve) => httpServer.listen(0, resolve));

  request = supertest(app);
}, 60000);

afterAll(async () => {
  if (ioServer) ioServer.close();
  if (httpServer) httpServer.close();

  const collections = ['conversations', 'messages', 'users'];
  for (const name of collections) {
    try {
      await mongoose.connection.db.dropCollection(name);
    } catch {}
  }

  await mongoose.disconnect();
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
    username: `user_${crypto.randomUUID().slice(0, 8)}`,
    email: `${crypto.randomUUID().slice(0, 8)}@example.com`,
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

function waitForEvent(socket, event, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for '${event}'`)), timeout);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

function waitForConnect(socket, timeout = 3000) {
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

describe('POST /api/v1/conversations', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.post('/api/v1/conversations').send({ participantId: oid().toString() });
    expect(res.status).toBe(401);
  });

  it('should create a new conversation', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const res = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.participants).toHaveLength(2);
    expect(res.body.data.type).toBe('direct');
  });

  it('should return existing conversation for duplicate', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const res = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    expect(res.status).toBe(201);
    expect(res.body.data.participants).toHaveLength(2);
  });

  it('should prevent duplicate regardless of participant order', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token1 = signToken(user1);

    await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token1}`)
      .send({ participantId: user2._id.toString() });

    const token2 = signToken(user2);
    const res = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token2}`)
      .send({ participantId: user1._id.toString() });

    expect(res.status).toBe(201);
    expect(res.body.data.participants).toHaveLength(2);
  });

  it('should return 400 for invalid participantId', async () => {
    const user = await createTestUser();
    const token = signToken(user);

    const res = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: 'invalid-id' });

    expect(res.status).toBe(400);
  });

  it('should return 404 for non-existent user', async () => {
    const user = await createTestUser();
    const token = signToken(user);

    const res = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: oid().toString() });

    expect(res.status).toBe(404);
  });

  it('should return 400 when creating conversation with yourself', async () => {
    const user = await createTestUser();
    const token = signToken(user);

    const res = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user._id.toString() });

    expect(res.status).toBe(400);
  });
});

describe('GET /api/v1/conversations', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get('/api/v1/conversations');
    expect(res.status).toBe(401);
  });

  it('should return conversations for authenticated user', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const user3 = await createTestUser();
    const token = signToken(user1);

    await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user3._id.toString() });

    const res = await request
      .get('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.total).toBe(2);
  });

  it('should paginate conversations', async () => {
    const user1 = await createTestUser();
    const token = signToken(user1);

    for (let i = 0; i < 5; i++) {
      const u = await createTestUser();
      await request
        .post('/api/v1/conversations')
        .set('Authorization', `Bearer ${token}`)
        .send({ participantId: u._id.toString() });
    }

    const res = await request
      .get('/api/v1/conversations?page=1&limit=3')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(3);
    expect(res.body.total).toBe(5);
    expect(res.body.totalPages).toBe(2);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(3);
  });

  it('should return empty array when user has no conversations', async () => {
    const user = await createTestUser();
    const token = signToken(user);

    const res = await request
      .get('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
    expect(res.body.total).toBe(0);
  });
});

describe('GET /api/v1/conversations/:conversationId', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get(`/api/v1/conversations/${oid()}`);
    expect(res.status).toBe(401);
  });

  it('should return conversation for participant', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const createRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = createRes.body.data._id;

    const res = await request
      .get(`/api/v1/conversations/${convId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data._id).toBe(convId);
  });

  it('should return 403 for non-participant', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const user3 = await createTestUser();
    const token1 = signToken(user1);

    const createRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token1}`)
      .send({ participantId: user2._id.toString() });

    const convId = createRes.body.data._id;
    const token3 = signToken(user3);

    const res = await request
      .get(`/api/v1/conversations/${convId}`)
      .set('Authorization', `Bearer ${token3}`);

    expect(res.status).toBe(403);
  });

  it('should return 404 for non-existent conversation', async () => {
    const user = await createTestUser();
    const token = signToken(user);

    const res = await request
      .get(`/api/v1/conversations/${oid()}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('should return 400 for invalid conversation ID', async () => {
    const user = await createTestUser();
    const token = signToken(user);

    const res = await request
      .get('/api/v1/conversations/invalid-id')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
  });
});

describe('PATCH /api/v1/conversations/:conversationId/archive', () => {
  it('should toggle archive on conversation', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const createRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = createRes.body.data._id;

    const res = await request
      .patch(`/api/v1/conversations/${convId}/archive`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.archived).toBe(true);

    const res2 = await request
      .patch(`/api/v1/conversations/${convId}/archive`)
      .set('Authorization', `Bearer ${token}`);

    expect(res2.status).toBe(200);
    expect(res2.body.data.archived).toBe(false);
  });

  it('should return 403 for non-participant', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const user3 = await createTestUser();
    const token1 = signToken(user1);

    const createRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token1}`)
      .send({ participantId: user2._id.toString() });

    const convId = createRes.body.data._id;
    const token3 = signToken(user3);

    const res = await request
      .patch(`/api/v1/conversations/${convId}/archive`)
      .set('Authorization', `Bearer ${token3}`);

    expect(res.status).toBe(403);
  });
});

describe('POST /api/v1/messages', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.post('/api/v1/messages').send({
      conversationId: oid().toString(),
      content: 'Hello',
    });
    expect(res.status).toBe(401);
  });

  it('should send a text message', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const res = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: 'Hello, world!' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.content).toBe('Hello, world!');
    expect(res.body.data.type).toBe('text');
    expect(res.body.data.senderId._id).toBe(user1._id.toString());
    expect(res.body.data.edited).toBe(false);
  });

  it('should return 400 for empty message content', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const res = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: '' });

    expect(res.status).toBe(400);
  });

  it('should return 400 for whitespace-only content', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const res = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: '   ' });

    expect(res.status).toBe(400);
  });

  it('should return 400 for content over 4000 characters', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const res = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: 'a'.repeat(4001) });

    expect(res.status).toBe(400);
  });

  it('should return 400 for invalid conversation ID', async () => {
    const user = await createTestUser();
    const token = signToken(user);

    const res = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: 'invalid', content: 'Hello' });

    expect(res.status).toBe(400);
  });

  it('should return 403 for non-participant sending a message', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const user3 = await createTestUser();
    const token1 = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token1}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;
    const token3 = signToken(user3);

    const res = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token3}`)
      .send({ conversationId: convId, content: 'Hello' });

    expect(res.status).toBe(403);
  });

  it('should sanitize HTML in message content', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const res = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: '<script>alert("xss")</script>Hello' });

    expect(res.status).toBe(201);
    expect(res.body.data.content).not.toContain('<script>');
    expect(res.body.data.content).toContain('Hello');
  });

  it('should update conversation lastMessage on send', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const msgRes = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: 'Updating lastMessage' });

    const conv = await Conversation.findById(convId);
    expect(conv.lastMessage.toString()).toBe(msgRes.body.data._id);
    expect(conv.lastMessageAt).toBeTruthy();
  });
});

describe('GET /api/v1/messages/:conversationId', () => {
  it('should return 401 when not authenticated', async () => {
    const res = await request.get(`/api/v1/messages/${oid()}`);
    expect(res.status).toBe(401);
  });

  it('should return messages for participant', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: 'Message 1' });

    await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: 'Message 2' });

    const res = await request
      .get(`/api/v1/messages/${convId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.total).toBe(2);
  });

  it('should return messages sorted by createdAt descending', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: 'First' });

    await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: 'Second' });

    await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: 'Third' });

    const res = await request
      .get(`/api/v1/messages/${convId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.body.data[0].content).toBe('Third');
    expect(res.body.data[2].content).toBe('First');
  });

  it('should paginate messages', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    for (let i = 0; i < 5; i++) {
      await request
        .post('/api/v1/messages')
        .set('Authorization', `Bearer ${token}`)
        .send({ conversationId: convId, content: `Message ${i}` });
    }

    const res = await request
      .get(`/api/v1/messages/${convId}?page=1&limit=2`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.total).toBe(5);
    expect(res.body.totalPages).toBe(3);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(2);
  });

  it('should return 403 for non-participant', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const user3 = await createTestUser();
    const token1 = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token1}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;
    const token3 = signToken(user3);

    const res = await request
      .get(`/api/v1/messages/${convId}`)
      .set('Authorization', `Bearer ${token3}`);

    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/v1/messages/:messageId', () => {
  it('should edit own message', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const msgRes = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: 'Original' });

    const msgId = msgRes.body.data._id;

    const res = await request
      .patch(`/api/v1/messages/${msgId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Edited content' });

    expect(res.status).toBe(200);
    expect(res.body.data.content).toBe('Edited content');
    expect(res.body.data.edited).toBe(true);
  });

  it('should return 403 when editing another users message', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token1 = signToken(user1);
    const token2 = signToken(user2);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token1}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const msgRes = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token1}`)
      .send({ conversationId: convId, content: 'User1 message' });

    const msgId = msgRes.body.data._id;

    const res = await request
      .patch(`/api/v1/messages/${msgId}`)
      .set('Authorization', `Bearer ${token2}`)
      .send({ content: 'User2 trying to edit' });

    expect(res.status).toBe(403);
  });

  it('should return 404 for non-existent message', async () => {
    const user = await createTestUser();
    const token = signToken(user);

    const res = await request
      .patch(`/api/v1/messages/${oid()}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Edit' });

    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/v1/messages/:messageId', () => {
  it('should soft-delete own message', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const msgRes = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: convId, content: 'To delete' });

    const msgId = msgRes.body.data._id;

    const res = await request
      .delete(`/api/v1/messages/${msgId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);

    const msg = await Message.findById(msgId);
    expect(msg.deletedForEveryone).toBe(true);
  });

  it('should return 403 when deleting another users message', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token1 = signToken(user1);
    const token2 = signToken(user2);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token1}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const msgRes = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token1}`)
      .send({ conversationId: convId, content: 'User1 msg' });

    const msgId = msgRes.body.data._id;

    const res = await request
      .delete(`/api/v1/messages/${msgId}`)
      .set('Authorization', `Bearer ${token2}`);

    expect(res.status).toBe(403);
  });

  it('should exclude soft-deleted messages from list', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token1 = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token1}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const m1 = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token1}`)
      .send({ conversationId: convId, content: 'Keep me' });

    const m2 = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token1}`)
      .send({ conversationId: convId, content: 'Delete me' });

    await request
      .delete(`/api/v1/messages/${m2.body.data._id}`)
      .set('Authorization', `Bearer ${token1}`);

    const res = await request
      .get(`/api/v1/messages/${convId}`)
      .set('Authorization', `Bearer ${token1}`);

    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]._id).toBe(m1.body.data._id);
  });
});

describe('Validation failures', () => {
  it('should return 400 for invalid conversation ID in message POST', async () => {
    const user = await createTestUser();
    const token = signToken(user);

    const res = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: 'bad-id', content: 'Hello' });

    expect(res.status).toBe(400);
  });

  it('should return 400 for missing content', async () => {
    const user = await createTestUser();
    const token = signToken(user);

    const res = await request
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ conversationId: oid().toString() });

    expect(res.status).toBe(400);
  });
});

describe('Socket.IO', () => {
  it('should authenticate with valid token', async () => {
    const user = await createTestUser();
    const token = signToken(user);

    const socket = createClientSocket(token);
    await waitForConnect(socket);

    expect(socket.connected).toBe(true);
    socket.disconnect();
  });

  it('should reject unauthenticated connection', async () => {
    const socket = createClientSocket('invalid-token');

    try {
      await waitForConnect(socket);
      expect(true).toBe(false);
    } catch (err) {
      expect(err.message).toContain('Invalid token');
    }

    socket.disconnect();
  });

  it('should reject connection with no token', async () => {
    const url = getServerUrl();
    const socket = ioc(url, { transports: ['websocket'], forceNew: true });

    try {
      await waitForConnect(socket);
      expect(true).toBe(false);
    } catch (err) {
      expect(err.message).toContain('Authentication');
    }

    socket.disconnect();
  });

  it('should allow join_conversation for participant', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token = signToken(user1);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const socket = createClientSocket(token);
    await waitForConnect(socket);

    const result = await new Promise((resolve) => {
      socket.emit('join_conversation', { conversationId: convId }, (response) => {
        resolve(response);
      });
    });

    expect(result.success).toBe(true);
    socket.disconnect();
  });

  it('should reject join_conversation for non-participant', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const user3 = await createTestUser();
    const token1 = signToken(user1);
    const token3 = signToken(user3);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token1}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const socket = createClientSocket(token3);
    await waitForConnect(socket);

    const result = await new Promise((resolve) => {
      socket.emit('join_conversation', { conversationId: convId }, (response) => {
        resolve(response);
      });
    });

    expect(result.error).toContain('Not a participant');
    socket.disconnect();
  });

  it('should deliver send_message to room participants', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token1 = signToken(user1);
    const token2 = signToken(user2);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token1}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const socket1 = createClientSocket(token1);
    const socket2 = createClientSocket(token2);
    await waitForConnect(socket1);
    await waitForConnect(socket2);

    await new Promise((resolve) => {
      socket1.emit('join_conversation', { conversationId: convId }, resolve);
    });
    await new Promise((resolve) => {
      socket2.emit('join_conversation', { conversationId: convId }, resolve);
    });

    const receivePromise = waitForEvent(socket2, 'receive_message');

    await new Promise((resolve) => {
      socket1.emit('send_message', {
        conversationId: convId,
        content: 'Hello from socket!',
      }, resolve);
    });

    const received = await receivePromise;
    expect(received.message.content).toBe('Hello from socket!');
    expect(received.conversationId).toBe(convId);

    socket1.disconnect();
    socket2.disconnect();
  });

  it('should reject send_message from non-participant', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const user3 = await createTestUser();
    const token1 = signToken(user1);
    const token3 = signToken(user3);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token1}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const socket = createClientSocket(token3);
    await waitForConnect(socket);

    const result = await new Promise((resolve) => {
      socket.emit('send_message', {
        conversationId: convId,
        content: 'Should fail',
      }, resolve);
    });

    expect(result.error).toContain('Not a participant');
    socket.disconnect();
  });

  it('should emit typing_start events', async () => {
    const user1 = await createTestUser();
    const user2 = await createTestUser();
    const token1 = signToken(user1);
    const token2 = signToken(user2);

    const convRes = await request
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${token1}`)
      .send({ participantId: user2._id.toString() });

    const convId = convRes.body.data._id;

    const socket1 = createClientSocket(token1);
    const socket2 = createClientSocket(token2);
    await waitForConnect(socket1);
    await waitForConnect(socket2);

    await new Promise((resolve) => {
      socket1.emit('join_conversation', { conversationId: convId }, resolve);
    });
    await new Promise((resolve) => {
      socket2.emit('join_conversation', { conversationId: convId }, resolve);
    });

    const typingPromise = waitForEvent(socket2, 'typing_start');

    await new Promise((resolve) => {
      socket1.emit('typing_start', { conversationId: convId }, resolve);
    });

    const typingData = await typingPromise;
    expect(typingData.conversationId).toBe(convId);
    expect(typingData.userId).toBe(user1._id.toString());

    socket1.disconnect();
    socket2.disconnect();
  });
});
