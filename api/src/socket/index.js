import { verifyAccessToken } from '../utils/jwt.js';
import { isTokenBlacklisted } from '../services/redisClient.js';
import User from '../models/user.js';
import Message from '../models/message.js';
import * as conversationService from '../services/conversation.js';
import * as messageService from '../services/message.js';
import * as chatRedis from '../services/chatRedis.js';

export function setupSocket(io) {
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token || socket.handshake.query.token;
      if (!token) {
        return next(new Error('Authentication required'));
      }

      let decoded;
      try {
        decoded = verifyAccessToken(token);
      } catch {
        return next(new Error('Invalid token'));
      }

      const blacklisted = await isTokenBlacklisted(decoded.jti);
      if (blacklisted) {
        return next(new Error('Token has been revoked'));
      }

      const user = await User.findById(decoded.sub);
      if (!user || user.isDeleted || user.status !== 'active') {
        return next(new Error('Invalid user'));
      }

      socket.user = {
        id: user._id.toString(),
        role: user.role,
        permissions: user.permissions,
      };

      next();
    } catch (err) {
      next(new Error('Authentication failed'));
    }
  });

  io.on('connection', async (socket) => {
    const { id: userId } = socket.user;

    await chatRedis.addOnlineUser(userId);
    await chatRedis.updatePresence(userId);

    socket.broadcast.emit('user_online', { userId });

    socket.on('join_conversation', async (data, callback) => {
      try {
        const { conversationId } = data;
        const authorized = await conversationService.isParticipant(conversationId, userId);
        if (!authorized) {
          if (callback) callback({ error: 'Not a participant of this conversation' });
          return;
        }
        socket.join(`conversation:${conversationId}`);
        if (callback) callback({ success: true });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed to join conversation' });
      }
    });

    socket.on('leave_conversation', async (data, callback) => {
      try {
        const { conversationId } = data;
        socket.leave(`conversation:${conversationId}`);
        if (callback) callback({ success: true });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed to leave conversation' });
      }
    });

    socket.on('send_message', async (data, callback) => {
      try {
        const { conversationId, content, type = 'text' } = data;

        const authorized = await conversationService.isParticipant(conversationId, userId);
        if (!authorized) {
          if (callback) callback({ error: 'Not a participant of this conversation' });
          return;
        }

        const rateResult = await chatRedis.checkMessageRate(userId);
        if (!rateResult.allowed) {
          if (callback) callback({ error: 'Too many messages. Try again later.' });
          return;
        }

        const message = await messageService.sendMessage(conversationId, userId, content, type);

        io.to(`conversation:${conversationId}`).emit('receive_message', {
          message,
          conversationId,
        });

        if (callback) callback({ success: true, data: message });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed to send message' });
      }
    });

    socket.on('typing_start', async (data, callback) => {
      try {
        const { conversationId } = data;
        const authorized = await conversationService.isParticipant(conversationId, userId);
        if (!authorized) {
          if (callback) callback({ error: 'Not a participant' });
          return;
        }

        await chatRedis.setTypingIndicator(conversationId, userId);
        socket.to(`conversation:${conversationId}`).emit('typing_start', {
          conversationId,
          userId,
        });

        if (callback) callback({ success: true });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed' });
      }
    });

    socket.on('typing_stop', async (data, callback) => {
      try {
        const { conversationId } = data;
        await chatRedis.removeTypingIndicator(conversationId, userId);
        socket.to(`conversation:${conversationId}`).emit('typing_stop', {
          conversationId,
          userId,
        });

        if (callback) callback({ success: true });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed' });
      }
    });

    socket.on('message_read', async (data, callback) => {
      try {
        const { conversationId, messageId } = data;
        const authorized = await conversationService.isParticipant(conversationId, userId);
        if (!authorized) {
          if (callback) callback({ error: 'Not a participant' });
          return;
        }

        await Message.findByIdAndUpdate(messageId, {
          $addToSet: { readBy: userId },
        });

        io.to(`conversation:${conversationId}`).emit('message_read', {
          conversationId,
          messageId,
          userId,
        });

        if (callback) callback({ success: true });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed' });
      }
    });

    socket.on('disconnect', async () => {
      await chatRedis.removeOnlineUser(userId);
      await chatRedis.updatePresence(userId);

      socket.broadcast.emit('user_offline', { userId });
    });
  });
}
