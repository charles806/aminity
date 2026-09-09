import Follow from '../models/follow.js';
import User from '../models/user.js';
import Profile from '../models/profile.js';
import ApiError from '../utils/ApiError.js';

import mongoose from 'mongoose';

const { Types } = mongoose;

function toObjectId(id) {
  if (!Types.ObjectId.isValid(id)) {
    throw new ApiError(400, 'Invalid ID format');
  }
  return new Types.ObjectId(id);
}

const USER_PUBLIC_FIELDS = 'firstName lastName username displayName avatar bio';

async function updateCounts(followerId, followingId, amount) {
  await Promise.all([
    User.findByIdAndUpdate(followerId, { $inc: { followingCount: amount } }),
    User.findByIdAndUpdate(followingId, { $inc: { followersCount: amount } }),
    Profile.updateOne({ userId: followerId }, { $inc: { followingCount: amount } }),
    Profile.updateOne({ userId: followingId }, { $inc: { followersCount: amount } }),
  ]);
}

export async function followUser(currentUserId, targetUserId) {
  const followerId = toObjectId(currentUserId);
  const followingId = toObjectId(targetUserId);

  if (followerId.equals(followingId)) {
    throw new ApiError(400, 'You cannot follow yourself');
  }

  const targetUser = await User.findById(followingId);
  if (!targetUser) {
    throw new ApiError(404, 'User not found');
  }

  const existing = await Follow.findOne({
    followerId,
    followingId,
  });

  if (existing) {
    if (existing.status === 'blocked') {
      throw new ApiError(403, 'This action is not allowed');
    }
    if (existing.status === 'accepted') {
      throw new ApiError(409, 'You are already following this user');
    }
    if (existing.status === 'pending') {
      throw new ApiError(409, 'Follow request already sent');
    }
  }

  const blocked = await Follow.findOne({
    $or: [
      { followerId: followingId, followingId: followerId, status: 'blocked' },
      { followerId: followerId, followingId: followingId, status: 'blocked' },
    ],
  });

  if (blocked) {
    throw new ApiError(403, 'This action is not allowed');
  }

  const status = targetUser.isPrivate ? 'pending' : 'accepted';

  const follow = await Follow.create({
    followerId,
    followingId,
    status,
  });

  if (status === 'accepted') {
    await updateCounts(followerId, followingId, 1);
    return { status: 'accepted', message: 'Followed successfully' };
  }

  return { status: 'pending', message: 'Follow request sent' };
}

export async function unfollowUser(currentUserId, targetUserId) {
  const followerId = toObjectId(currentUserId);
  const followingId = toObjectId(targetUserId);

  const follow = await Follow.findOneAndDelete({
    followerId,
    followingId,
    status: 'accepted',
  });

  if (!follow) {
    throw new ApiError(404, 'You are not following this user');
  }

  await updateCounts(followerId, followingId, -1);

  return { message: 'Unfollowed successfully' };
}

export async function getFollowers(userId, page = 1, limit = 20) {
  const id = toObjectId(userId);

  const query = { followingId: id, status: 'accepted' };
  const total = await Follow.countDocuments(query);
  const totalPages = Math.ceil(total / limit) || 1;
  const skip = (page - 1) * limit;

  const follows = await Follow.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .populate('followerId', USER_PUBLIC_FIELDS)
    .lean();

  const data = follows.map((f) => ({
    id: f.followerId._id,
    firstName: f.followerId.firstName,
    lastName: f.followerId.lastName,
    username: f.followerId.username,
    displayName: f.followerId.displayName,
    avatar: f.followerId.avatar,
    bio: f.followerId.bio,
    followedAt: f.createdAt,
  }));

  return { data, page, limit, total, totalPages };
}

export async function getFollowing(userId, page = 1, limit = 20) {
  const id = toObjectId(userId);

  const query = { followerId: id, status: 'accepted' };
  const total = await Follow.countDocuments(query);
  const totalPages = Math.ceil(total / limit) || 1;
  const skip = (page - 1) * limit;

  const follows = await Follow.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .populate('followingId', USER_PUBLIC_FIELDS)
    .lean();

  const data = follows.map((f) => ({
    id: f.followingId._id,
    firstName: f.followingId.firstName,
    lastName: f.followingId.lastName,
    username: f.followingId.username,
    displayName: f.followingId.displayName,
    avatar: f.followingId.avatar,
    bio: f.followingId.bio,
    followedAt: f.createdAt,
  }));

  return { data, page, limit, total, totalPages };
}

export async function getPendingRequests(userId, page = 1, limit = 20) {
  const id = toObjectId(userId);

  const user = await User.findById(id);
  if (!user) throw new ApiError(404, 'User not found');

  if (!user.isPrivate) {
    return { data: [], page, limit, total: 0, totalPages: 1 };
  }

  const query = { followingId: id, status: 'pending' };
  const total = await Follow.countDocuments(query);
  const totalPages = Math.ceil(total / limit) || 1;
  const skip = (page - 1) * limit;

  const requests = await Follow.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .populate('followerId', USER_PUBLIC_FIELDS)
    .lean();

  const data = requests.map((r) => ({
    requestId: r._id,
    requester: {
      id: r.followerId._id,
      firstName: r.followerId.firstName,
      lastName: r.followerId.lastName,
      username: r.followerId.username,
      displayName: r.followerId.displayName,
      avatar: r.followerId.avatar,
    },
    requestedAt: r.createdAt,
  }));

  return { data, page, limit, total, totalPages };
}

export async function acceptRequest(currentUserId, requestId) {
  const userId = toObjectId(currentUserId);
  const reqId = toObjectId(requestId);

  const follow = await Follow.findOne({
    _id: reqId,
    followingId: userId,
    status: 'pending',
  });

  if (!follow) {
    throw new ApiError(404, 'Follow request not found');
  }

  follow.status = 'accepted';
  await follow.save();

  await updateCounts(follow.followerId, follow.followingId, 1);

  return { message: 'Follow request accepted' };
}

export async function rejectRequest(currentUserId, requestId) {
  const userId = toObjectId(currentUserId);
  const reqId = toObjectId(requestId);

  const follow = await Follow.findOneAndDelete({
    _id: reqId,
    followingId: userId,
    status: 'pending',
  });

  if (!follow) {
    throw new ApiError(404, 'Follow request not found');
  }

  return { message: 'Follow request rejected' };
}

export async function removeFollower(currentUserId, targetUserId) {
  const userId = toObjectId(currentUserId);
  const followerId = toObjectId(targetUserId);

  const follow = await Follow.findOneAndDelete({
    followerId,
    followingId: userId,
    status: 'accepted',
  });

  if (!follow) {
    throw new ApiError(404, 'User is not following you');
  }

  await updateCounts(followerId, userId, -1);

  return { message: 'Follower removed successfully' };
}

export async function blockUser(currentUserId, targetUserId) {
  const blockerId = toObjectId(currentUserId);
  const blockedId = toObjectId(targetUserId);

  if (blockerId.equals(blockedId)) {
    throw new ApiError(400, 'You cannot block yourself');
  }

  const targetUser = await User.findById(blockedId);
  if (!targetUser) {
    throw new ApiError(404, 'User not found');
  }

  const existingBlock = await Follow.findOne({
    followerId: blockerId,
    followingId: blockedId,
    status: 'blocked',
  });

  if (existingBlock) {
    throw new ApiError(409, 'User is already blocked');
  }

  const followToDelete = await Follow.findOneAndDelete({
    followerId: blockedId,
    followingId: blockerId,
    status: 'accepted',
  });

  if (followToDelete) {
    await updateCounts(blockedId, blockerId, -1);
  }

  const beingFollowed = await Follow.findOneAndDelete({
    followerId: blockerId,
    followingId: blockedId,
    status: 'accepted',
  });

  if (beingFollowed) {
    await updateCounts(blockerId, blockedId, -1);
  }

  await Follow.findOneAndDelete({
    followerId: blockedId,
    followingId: blockerId,
    status: 'pending',
  });

  await Follow.findOneAndDelete({
    followerId: blockerId,
    followingId: blockedId,
    status: 'pending',
  });

  await Follow.create({
    followerId: blockerId,
    followingId: blockedId,
    status: 'blocked',
  });

  return { message: 'User blocked successfully' };
}

export async function unblockUser(currentUserId, targetUserId) {
  const blockerId = toObjectId(currentUserId);
  const blockedId = toObjectId(targetUserId);

  const follow = await Follow.findOneAndDelete({
    followerId: blockerId,
    followingId: blockedId,
    status: 'blocked',
  });

  if (!follow) {
    throw new ApiError(404, 'User is not blocked');
  }

  return { message: 'User unblocked successfully' };
}

export async function isBlocked(userId, targetUserId) {
  const block = await Follow.findOne({
    $or: [
      { followerId: userId, followingId: targetUserId, status: 'blocked' },
      { followerId: targetUserId, followingId: userId, status: 'blocked' },
    ],
  });
  return !!block;
}
