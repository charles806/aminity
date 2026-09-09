import mongoose from 'mongoose';
import Call from '../models/call.js';
import User from '../models/user.js';
import Profile from '../models/profile.js';
import Follow from '../models/follow.js';
import ApiError from '../utils/ApiError.js';
import * as chatRedis from './chatRedis.js';

const { Types } = mongoose;

const USER_PUBLIC_FIELDS = 'firstName lastName username displayName avatar';

function toObjectId(id) {
  if (!Types.ObjectId.isValid(id)) {
    throw new ApiError(400, 'Invalid ID format');
  }
  return new Types.ObjectId(id);
}

function paginationMeta(page, limit, total) {
  const totalPages = Math.ceil(total / limit) || 1;
  return { page, limit, total, totalPages };
}

async function isBlocked(userId, targetUserId) {
  const block = await Follow.findOne({
    $or: [
      { followerId: userId, followingId: targetUserId, status: 'blocked' },
      { followerId: targetUserId, followingId: userId, status: 'blocked' },
    ],
  });
  return !!block;
}

async function checkCallPrivacy(callerId, receiverId) {
  const profile = await Profile.findOne({ userId: receiverId });
  if (!profile) return;

  const setting = profile.allowCallsFrom;

  if (setting === 'nobody') {
    throw new ApiError(403, 'User does not accept calls');
  }

  if (setting === 'contacts') {
    throw new ApiError(403, 'Calls from contacts are not supported yet');
  }

  if (setting === 'followers') {
    const follow = await Follow.findOne({
      followerId: callerId,
      followingId: receiverId,
      status: 'accepted',
    });
    if (!follow) {
      throw new ApiError(403, 'User only accepts calls from followers');
    }
  }
}

async function hasActiveCall(userId) {
  const active = await Call.findOne({
    $or: [{ callerId: userId }, { receiverId: userId }],
    status: { $in: Call.ACTIVE_STATES },
  });
  return active;
}

export async function initiateCall(callerIdRaw, receiverIdRaw, type) {
  if (!['voice', 'video'].includes(type)) {
    throw new ApiError(400, 'Invalid call type. Must be voice or video');
  }

  const callerId = toObjectId(callerIdRaw);
  const receiverId = toObjectId(receiverIdRaw);

  if (callerId.equals(receiverId)) {
    throw new ApiError(400, 'You cannot call yourself');
  }

  const receiver = await User.findById(receiverId);
  if (!receiver) {
    throw new ApiError(404, 'Receiver not found');
  }

  if (receiver.isDeleted || receiver.status !== 'active') {
    throw new ApiError(404, 'Receiver not found');
  }

  const blocked = await isBlocked(callerId, receiverId);
  if (blocked) {
    throw new ApiError(403, 'Cannot call this user');
  }

  await checkCallPrivacy(callerId, receiverId);

  const callerBusy = await hasActiveCall(callerId);
  if (callerBusy) {
    throw new ApiError(409, 'You are already in a call');
  }

  const receiverBusy = await hasActiveCall(receiverId);
  if (receiverBusy) {
    throw new ApiError(409, 'User is busy');
  }

  const isOnline = await chatRedis.isUserOnline(receiverId.toString());
  if (!isOnline) {
    throw new ApiError(400, 'User is offline');
  }

  const call = await Call.create({
    callerId,
    receiverId,
    type,
    status: 'ringing',
    startedAt: new Date(),
  });

  return call;
}

export async function acceptCall(callIdRaw, userIdRaw) {
  const callId = toObjectId(callIdRaw);
  const userId = toObjectId(userIdRaw);

  const call = await Call.findOneAndUpdate(
    {
      _id: callId,
      receiverId: userId,
      status: 'ringing',
    },
    {
      status: 'accepted',
      answeredAt: new Date(),
    },
    { new: true }
  );

  if (!call) {
    const existing = await Call.findById(callId);
    if (!existing) throw new ApiError(404, 'Call not found');
    if (!existing.receiverId.equals(userId)) {
      throw new ApiError(403, 'Only the receiver can accept this call');
    }
    if (Call.TERMINAL_STATES.includes(existing.status)) {
      throw new ApiError(400, `Call already ${existing.status}`);
    }
    if (existing.status === 'accepted') {
      throw new ApiError(400, 'Call already accepted');
    }
    throw new ApiError(400, 'Call cannot be accepted in current state');
  }

  return call;
}

export async function rejectCall(callIdRaw, userIdRaw) {
  const callId = toObjectId(callIdRaw);
  const userId = toObjectId(userIdRaw);

  const now = new Date();
  const call = await Call.findOneAndUpdate(
    {
      _id: callId,
      receiverId: userId,
      status: 'ringing',
    },
    {
      status: 'rejected',
      endReason: 'rejected',
      endedAt: now,
      duration: 0,
    },
    { new: true }
  );

  if (!call) {
    const existing = await Call.findById(callId);
    if (!existing) throw new ApiError(404, 'Call not found');
    if (!existing.receiverId.equals(userId)) {
      throw new ApiError(403, 'Only the receiver can reject this call');
    }
    if (Call.TERMINAL_STATES.includes(existing.status)) {
      throw new ApiError(400, `Call already ${existing.status}`);
    }
    throw new ApiError(400, 'Call cannot be rejected in current state');
  }

  return call;
}

export async function cancelCall(callIdRaw, userIdRaw) {
  const callId = toObjectId(callIdRaw);
  const userId = toObjectId(userIdRaw);

  const now = new Date();
  const call = await Call.findOneAndUpdate(
    {
      _id: callId,
      callerId: userId,
      status: 'ringing',
    },
    {
      status: 'cancelled',
      endReason: 'cancelled',
      endedAt: now,
      duration: 0,
    },
    { new: true }
  );

  if (!call) {
    const existing = await Call.findById(callId);
    if (!existing) throw new ApiError(404, 'Call not found');
    if (!existing.callerId.equals(userId)) {
      throw new ApiError(403, 'Only the caller can cancel this call');
    }
    if (Call.TERMINAL_STATES.includes(existing.status)) {
      throw new ApiError(400, `Call already ${existing.status}`);
    }
    if (existing.status === 'accepted') {
      throw new ApiError(400, 'Cannot cancel an accepted call. Use end instead');
    }
    throw new ApiError(400, 'Call cannot be cancelled in current state');
  }

  return call;
}

export async function endCall(callIdRaw, userIdRaw) {
  const callId = toObjectId(callIdRaw);
  const userId = toObjectId(userIdRaw);

  const existing = await Call.findById(callId);
  if (!existing) {
    throw new ApiError(404, 'Call not found');
  }

  const isParticipant =
    existing.callerId.equals(userId) || existing.receiverId.equals(userId);
  if (!isParticipant) {
    throw new ApiError(403, 'Only participants can end a call');
  }

  if (existing.status === 'ended') {
    return existing;
  }

  if (existing.status !== 'accepted') {
    throw new ApiError(400, 'Only an active call can be ended');
  }

  const now = new Date();
  const duration = existing.answeredAt
    ? Math.floor((now.getTime() - existing.answeredAt.getTime()) / 1000)
    : 0;

  const endReason = existing.callerId.equals(userId)
    ? 'caller_ended'
    : 'receiver_ended';

  const call = await Call.findOneAndUpdate(
    {
      _id: callId,
      status: 'accepted',
    },
    {
      status: 'ended',
      endReason,
      endedAt: now,
      duration,
    },
    { new: true }
  );

  return call || existing;
}

export async function timeoutCall(callIdRaw) {
  const callId = toObjectId(callIdRaw);

  const now = new Date();
  const call = await Call.findOneAndUpdate(
    {
      _id: callId,
      status: 'ringing',
    },
    {
      status: 'missed',
      endReason: 'timeout',
      endedAt: now,
      duration: 0,
    },
    { new: true }
  );

  return call;
}

export async function getCallById(callIdRaw, userIdRaw) {
  const callId = toObjectId(callIdRaw);
  const userId = toObjectId(userIdRaw);

  const call = await Call.findById(callId).lean();
  if (!call) {
    throw new ApiError(404, 'Call not found');
  }

  const isParticipant =
    call.callerId.toString() === userId.toString() ||
    call.receiverId.toString() === userId.toString();
  if (!isParticipant) {
    throw new ApiError(403, 'Only participants can view call details');
  }

  const otherUserId = call.callerId.toString() === userId.toString()
    ? call.receiverId
    : call.callerId;

  const otherUser = await User.findById(otherUserId)
    .select(USER_PUBLIC_FIELDS)
    .lean();

  return {
    ...call,
    otherParticipant: otherUser || null,
    direction: call.callerId.toString() === userId.toString() ? 'outgoing' : 'incoming',
  };
}

export async function getCallHistory(userIdRaw, page = 1, limit = 20) {
  const userId = toObjectId(userIdRaw);

  const query = {
    $or: [{ callerId: userId }, { receiverId: userId }],
  };

  const total = await Call.countDocuments(query);
  const skip = (page - 1) * limit;

  const calls = await Call.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  const enriched = await Promise.all(
    calls.map(async (call) => {
      const otherUserId = call.callerId.toString() === userId.toString()
        ? call.receiverId
        : call.callerId;

      const otherUser = await User.findById(otherUserId)
        .select(USER_PUBLIC_FIELDS)
        .lean();

      return {
        ...call,
        direction: call.callerId.toString() === userId.toString() ? 'outgoing' : 'incoming',
        otherParticipant: otherUser || null,
      };
    })
  );

  return { data: enriched, ...paginationMeta(page, limit, total) };
}
