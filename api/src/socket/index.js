import { verifyAccessToken } from '../utils/jwt.js';
import { isTokenBlacklisted } from '../services/redisClient.js';
import User from '../models/user.js';
import Call from '../models/call.js';
import Message from '../models/message.js';
import * as conversationService from '../services/conversation.js';
import * as messageService from '../services/message.js';
import * as callService from '../services/call.js';
import * as chatRedis from '../services/chatRedis.js';

const callTimeouts = new Map();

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

    socket.join(`user:${userId}`);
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

    // --- Call Lifecycle Events ---

    socket.on('call_initiate', async (data, callback) => {
      try {
        const { receiverId, type } = data;

        if (!receiverId || !type) {
          if (callback) callback({ error: 'receiverId and type are required' });
          return;
        }

        const call = await callService.initiateCall(userId, receiverId, type);
        const callId = call._id.toString();

        const callerProfile = await User.findById(userId)
          .select('firstName lastName username displayName avatar')
          .lean();

        io.to(`user:${receiverId}`).emit('incoming_call', {
          callId,
          caller: callerProfile,
          type: call.type,
          status: call.status,
          createdAt: call.createdAt,
        });

        const ringTimeout = parseInt(process.env.CALL_RING_TIMEOUT_MS, 10) || 30000;
        const timeoutId = setTimeout(async () => {
          callTimeouts.delete(callId);
          const result = await callService.timeoutCall(callId);
          if (result) {
            io.to(`user:${result.callerId.toString()}`).emit('call_missed', {
              callId: result._id.toString(),
              status: result.status,
            });
            io.to(`user:${result.receiverId.toString()}`).emit('call_missed', {
              callId: result._id.toString(),
              status: result.status,
            });
          }
        }, ringTimeout);
        callTimeouts.set(callId, timeoutId);

        if (callback) callback({ success: true, data: { callId, status: call.status } });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed to initiate call' });
      }
    });

    socket.on('call_accept', async (data, callback) => {
      try {
        const { callId } = data;
        if (!callId) {
          if (callback) callback({ error: 'callId is required' });
          return;
        }

        const call = await callService.acceptCall(callId, userId);

        if (callTimeouts.has(callId)) {
          clearTimeout(callTimeouts.get(callId));
          callTimeouts.delete(callId);
        }

        io.to(`user:${call.callerId.toString()}`).emit('call_accepted', {
          callId: call._id.toString(),
          status: call.status,
          answeredAt: call.answeredAt,
        });

        if (callback) callback({ success: true, data: { callId: call._id.toString(), status: call.status } });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed to accept call' });
      }
    });

    socket.on('call_reject', async (data, callback) => {
      try {
        const { callId } = data;
        if (!callId) {
          if (callback) callback({ error: 'callId is required' });
          return;
        }

        const call = await callService.rejectCall(callId, userId);

        if (callTimeouts.has(callId)) {
          clearTimeout(callTimeouts.get(callId));
          callTimeouts.delete(callId);
        }

        io.to(`user:${call.callerId.toString()}`).emit('call_rejected', {
          callId: call._id.toString(),
          status: call.status,
          endReason: call.endReason,
        });

        if (callback) callback({ success: true, data: { callId: call._id.toString(), status: call.status } });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed to reject call' });
      }
    });

    socket.on('call_cancel', async (data, callback) => {
      try {
        const { callId } = data;
        if (!callId) {
          if (callback) callback({ error: 'callId is required' });
          return;
        }

        const call = await callService.cancelCall(callId, userId);

        if (callTimeouts.has(callId)) {
          clearTimeout(callTimeouts.get(callId));
          callTimeouts.delete(callId);
        }

        io.to(`user:${call.receiverId.toString()}`).emit('call_cancelled', {
          callId: call._id.toString(),
          status: call.status,
        });

        if (callback) callback({ success: true, data: { callId: call._id.toString(), status: call.status } });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed to cancel call' });
      }
    });

    socket.on('call_end', async (data, callback) => {
      try {
        const { callId } = data;
        if (!callId) {
          if (callback) callback({ error: 'callId is required' });
          return;
        }

        const call = await callService.endCall(callId, userId);

        if (callTimeouts.has(callId)) {
          clearTimeout(callTimeouts.get(callId));
          callTimeouts.delete(callId);
        }

        const otherUserId = call.callerId.toString() === userId
          ? call.receiverId.toString()
          : call.callerId.toString();

        io.to(`user:${otherUserId}`).emit('call_ended', {
          callId: call._id.toString(),
          status: call.status,
          duration: call.duration,
          endedAt: call.endedAt,
          endReason: call.endReason,
        });

        if (callback) callback({ success: true, data: { callId: call._id.toString(), status: call.status } });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed to end call' });
      }
    });

    // --- WebRTC Signalling ---

    socket.on('webrtc_offer', async (data, callback) => {
      try {
        const { callId, offer } = data;
        if (!callId || !offer) {
          if (callback) callback({ error: 'callId and offer are required' });
          return;
        }

        const call = await Call.findById(callId);
        if (!call) {
          if (callback) callback({ error: 'Call not found' });
          return;
        }

        const isParticipant =
          call.callerId.toString() === userId || call.receiverId.toString() === userId;
        if (!isParticipant) {
          if (callback) callback({ error: 'Only participants can send signalling' });
          return;
        }

        if (!['ringing', 'accepted'].includes(call.status)) {
          if (callback) callback({ error: 'Call is not in a valid state for signalling' });
          return;
        }

        const otherUserId = call.callerId.toString() === userId
          ? call.receiverId.toString()
          : call.callerId.toString();

        io.to(`user:${otherUserId}`).emit('webrtc_offer', {
          callId,
          offer,
          from: userId,
        });

        if (callback) callback({ success: true });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed to relay offer' });
      }
    });

    socket.on('webrtc_answer', async (data, callback) => {
      try {
        const { callId, answer } = data;
        if (!callId || !answer) {
          if (callback) callback({ error: 'callId and answer are required' });
          return;
        }

        const call = await Call.findById(callId);
        if (!call) {
          if (callback) callback({ error: 'Call not found' });
          return;
        }

        const isParticipant =
          call.callerId.toString() === userId || call.receiverId.toString() === userId;
        if (!isParticipant) {
          if (callback) callback({ error: 'Only participants can send signalling' });
          return;
        }

        if (!['ringing', 'accepted'].includes(call.status)) {
          if (callback) callback({ error: 'Call is not in a valid state for signalling' });
          return;
        }

        const otherUserId = call.callerId.toString() === userId
          ? call.receiverId.toString()
          : call.callerId.toString();

        io.to(`user:${otherUserId}`).emit('webrtc_answer', {
          callId,
          answer,
          from: userId,
        });

        if (callback) callback({ success: true });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed to relay answer' });
      }
    });

    socket.on('webrtc_ice_candidate', async (data, callback) => {
      try {
        const { callId, candidate } = data;
        if (!callId || !candidate) {
          if (callback) callback({ error: 'callId and candidate are required' });
          return;
        }

        const call = await Call.findById(callId);
        if (!call) {
          if (callback) callback({ error: 'Call not found' });
          return;
        }

        const isParticipant =
          call.callerId.toString() === userId || call.receiverId.toString() === userId;
        if (!isParticipant) {
          if (callback) callback({ error: 'Only participants can send signalling' });
          return;
        }

        if (!['ringing', 'accepted'].includes(call.status)) {
          if (callback) callback({ error: 'Call is not in a valid state for signalling' });
          return;
        }

        const otherUserId = call.callerId.toString() === userId
          ? call.receiverId.toString()
          : call.callerId.toString();

        io.to(`user:${otherUserId}`).emit('webrtc_ice_candidate', {
          callId,
          candidate,
          from: userId,
        });

        if (callback) callback({ success: true });
      } catch (err) {
        if (callback) callback({ error: err.message || 'Failed to relay ICE candidate' });
      }
    });

    socket.on('disconnect', async () => {
      await chatRedis.removeOnlineUser(userId);
      await chatRedis.updatePresence(userId);

      socket.broadcast.emit('user_offline', { userId });
    });
  });
}
