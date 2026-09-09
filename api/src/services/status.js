import mongoose from 'mongoose';
import sanitizeHtml from 'sanitize-html';
import Status from '../models/status.js';
import StatusView from '../models/statusView.js';
import User from '../models/user.js';
import Follow from '../models/follow.js';
import { isBlocked } from './follow.js';
import cloudinary from '../config/cloudinary.js';
import ApiError from '../utils/ApiError.js';

const { Types } = mongoose;

const USER_PUBLIC_FIELDS = 'firstName lastName username displayName avatar bio';
const STATUS_DURATION_MS = 24 * 60 * 60 * 1000;

function toObjectId(id) {
  if (!Types.ObjectId.isValid(id)) {
    throw new ApiError(400, 'Invalid ID format');
  }
  return new Types.ObjectId(id);
}

function sanitizeText(value) {
  return sanitizeHtml(value || '', {
    allowedTags: [],
    allowedAttributes: {},
  }).trim();
}

function getActiveStatusQuery(extra = {}) {
  return {
    isDeleted: false,
    expiresAt: { $gt: new Date() },
    ...extra,
  };
}

async function getActiveStatusOrThrow(statusId) {
  const id = toObjectId(statusId);
  const status = await Status.findOne(getActiveStatusQuery({ _id: id }));
  if (!status) {
    throw new ApiError(404, 'Status not found');
  }
  return status;
}

async function isPrivateAuthor(authorId) {
  const user = await User.findById(authorId).select('isPrivate').lean();
  return user ? user.isPrivate : false;
}

async function assertCanViewStatus(userId, status) {
  const isOwner = status.userId.toString() === userId;
  if (isOwner) return;

  if (await isBlocked(userId, status.userId.toString())) {
    throw new ApiError(404, 'Status not found');
  }

  if (status.visibility === 'private') {
    throw new ApiError(404, 'Status not found');
  }

  const requiresFollow =
    status.visibility === 'followers' || (await isPrivateAuthor(status.userId));

  if (!requiresFollow) {
    return;
  }

  const follow = await Follow.findOne({
    followerId: toObjectId(userId),
    followingId: status.userId,
    status: 'accepted',
  });
  if (!follow) {
    throw new ApiError(404, 'Status not found');
  }
}

function assertMediaMatchesType(type, media) {
  if (type === 'text') {
    if (media) {
      throw new ApiError(400, 'Text statuses cannot have media');
    }
    return;
  }
  if (!media) {
    throw new ApiError(400, 'Media is required for image and video statuses');
  }
  if (media.type !== type) {
    throw new ApiError(400, `Media type must be ${type} for a ${type} status`);
  }
}

function getAuthorPublicInfo(author) {
  return {
    id: author._id,
    firstName: author.firstName,
    lastName: author.lastName,
    username: author.username,
    displayName: author.displayName,
    avatar: author.avatar,
  };
}

function serializeStatus(status, viewCount = 0) {
  return {
    id: status._id,
    type: status.type,
    content: status.content,
    media: status.media,
    visibility: status.visibility,
    isExpired: false,
    expiresAt: status.expiresAt,
    viewCount,
    createdAt: status.createdAt,
    updatedAt: status.updatedAt,
  };
}

async function enrichStatuses(statuses, currentUserId, includeViewCounts = false) {
  if (!statuses.length) return [];

  const authorIds = [...new Set(statuses.map((s) => s.userId.toString()))];

  const users = await User.find({ _id: { $in: authorIds } })
    .select(USER_PUBLIC_FIELDS)
    .lean();

  const userMap = {};
  for (const u of users) {
    userMap[u._id.toString()] = u;
  }

  let viewCountMap = {};

  if (includeViewCounts) {
    const statusIds = statuses.map((s) => s._id);
    const counts = await StatusView.aggregate([
      { $match: { statusId: { $in: statusIds } } },
      { $group: { _id: '$statusId', count: { $sum: 1 } } },
    ]);
    for (const c of counts) {
      viewCountMap[c._id.toString()] = c.count;
    }
  }

  return statuses.map((status) => {
    const sid = status._id.toString();
    const author = userMap[status.userId.toString()];
    const serialized = serializeStatus(status, viewCountMap[sid] || 0);
    if (author) {
      serialized.user = getAuthorPublicInfo(author);
    }
    return serialized;
  });
}

function paginationMeta(page, limit, total) {
  const totalPages = Math.ceil(total / limit) || 1;
  return { page, limit, total, totalPages };
}

export async function createStatus(userId, data) {
  const ownerId = toObjectId(userId);

  assertMediaMatchesType(data.type, data.media);

  const content = sanitizeText(data.content);

  if (data.type === 'text' && !content) {
    throw new ApiError(400, 'Text status content cannot be empty');
  }

  const expiresAt = new Date(Date.now() + STATUS_DURATION_MS);

  const status = await Status.create({
    userId: ownerId,
    type: data.type,
    content,
    media: data.media || null,
    visibility: data.visibility || 'public',
    expiresAt,
  });

  const enriched = await enrichStatuses([status.toObject()], userId);
  return enriched[0];
}

export async function uploadStatusMedia(file) {
  if (!file) {
    throw new ApiError(400, 'No file provided');
  }

  const b64 = Buffer.from(file.buffer).toString('base64');
  const dataUri = `data:${file.mimetype};base64,${b64}`;

  const type = file.mimetype.startsWith('video') ? 'video' : 'image';

  const result = await cloudinary.uploader.upload(dataUri, {
    folder: 'amity/statuses',
    resource_type: type,
  });

  return {
    url: result.secure_url,
    publicId: result.public_id,
    type,
    size: result.bytes,
  };
}

export async function getMyStatuses(userId, page = 1, limit = 20) {
  const id = toObjectId(userId);

  const query = getActiveStatusQuery({ userId: id });

  const total = await Status.countDocuments(query);
  const skip = (page - 1) * limit;

  const statuses = await Status.find(query)
    .sort({ createdAt: 1 })
    .skip(skip)
    .limit(limit)
    .lean();

  const data = await enrichStatuses(statuses, userId, true);
  return { data, ...paginationMeta(page, limit, total) };
}

export async function getAvailableStatuses(userId, page = 1, limit = 20) {
  const id = toObjectId(userId);

  const follows = await Follow.find({ followerId: id, status: 'accepted' })
    .select('followingId')
    .lean();

  const followingIds = follows.map((f) => f.followingId);

  if (followingIds.length === 0) {
    return { data: [], page, limit, total: 0, totalPages: 1 };
  }

  const blockedRelations = await Follow.find({
    $or: [
      { followerId: followingIds, followingId: id, status: 'blocked' },
      { followerId: id, followingId: followingIds, status: 'blocked' },
    ],
  })
    .select('followerId followingId')
    .lean();

  const blockedUserIds = new Set();
  for (const rel of blockedRelations) {
    blockedUserIds.add(rel.followerId.toString());
    blockedUserIds.add(rel.followingId.toString());
  }
  blockedUserIds.delete(id.toString());

  const visibleFollowingIds = followingIds.filter(
    (fid) => !blockedUserIds.has(fid.toString())
  );

  if (visibleFollowingIds.length === 0) {
    return { data: [], page, limit, total: 0, totalPages: 1 };
  }

  const query = getActiveStatusQuery({
    userId: { $in: visibleFollowingIds },
    visibility: { $in: ['public', 'followers'] },
  });

  const total = await Status.countDocuments(query);
  const skip = (page - 1) * limit;

  const statuses = await Status.find(query)
    .sort({ createdAt: 1 })
    .skip(skip)
    .limit(limit)
    .lean();

  const enriched = await enrichStatuses(statuses, userId);

  const groups = new Map();
  for (const status of enriched) {
    const key = status.user.id.toString();
    if (!groups.has(key)) {
      groups.set(key, { user: status.user, statuses: [] });
    }

    const group = groups.get(key);
    group.statuses.push({
      id: status.id,
      type: status.type,
      content: status.content,
      media: status.media,
      visibility: status.visibility,
      expiresAt: status.expiresAt,
      createdAt: status.createdAt,
    });

    if (!group.lastStatusAt || status.createdAt > group.lastStatusAt) {
      group.lastStatusAt = status.createdAt;
    }
  }

  const data = [...groups.values()]
    .sort((a, b) => b.lastStatusAt - a.lastStatusAt)
    .map((group) => ({
      user: group.user,
      statuses: group.statuses,
    }));

  return { data, ...paginationMeta(page, limit, total) };
}

export async function getUserStatuses(currentUserId, username, page = 1, limit = 20) {
  const targetUser = await User.findOne({ username: username.toLowerCase() });
  if (!targetUser) {
    throw new ApiError(404, 'User not found');
  }

  const isOwner = currentUserId && targetUser._id.toString() === currentUserId;
  const isViewerBlocked = await isBlocked(currentUserId, targetUser._id.toString());

  let visibilityFilter;
  if (isOwner) {
    visibilityFilter = { $in: ['public', 'followers', 'private'] };
  } else if (isViewerBlocked) {
    return { data: [], page, limit, total: 0, totalPages: 1 };
  } else {
    const follow = await Follow.findOne({
      followerId: toObjectId(currentUserId),
      followingId: targetUser._id,
      status: 'accepted',
    });

    if (follow) {
      visibilityFilter = { $in: ['public', 'followers'] };
    } else if (!targetUser.isPrivate) {
      visibilityFilter = 'public';
    } else {
      return { data: [], page, limit, total: 0, totalPages: 1 };
    }
  }

  const query = getActiveStatusQuery({
    userId: targetUser._id,
    visibility: visibilityFilter,
  });

  const total = await Status.countDocuments(query);
  const skip = (page - 1) * limit;

  const statuses = await Status.find(query)
    .sort({ createdAt: 1 })
    .skip(skip)
    .limit(limit)
    .lean();

  const data = await enrichStatuses(statuses, currentUserId);
  return { data, ...paginationMeta(page, limit, total) };
}

export async function viewStatus(userId, statusId) {
  const status = await getActiveStatusOrThrow(statusId);

  await assertCanViewStatus(userId, status);

  if (status.userId.toString() === userId) {
    return { message: 'Status viewed' };
  }

  await StatusView.updateOne(
    { statusId: status._id, viewerId: toObjectId(userId) },
    { $setOnInsert: { viewedAt: new Date() } },
    { upsert: true }
  );

  return { message: 'Status viewed' };
}

export async function getStatusViewers(userId, statusId, page = 1, limit = 20) {
  const status = await getActiveStatusOrThrow(statusId);

  if (status.userId.toString() !== userId) {
    throw new ApiError(403, 'You can only view viewers of your own statuses');
  }

  const query = { statusId: status._id };
  const total = await StatusView.countDocuments(query);
  const totalPages = Math.ceil(total / limit) || 1;
  const skip = (page - 1) * limit;

  const views = await StatusView.find(query)
    .sort({ viewedAt: -1 })
    .skip(skip)
    .limit(limit)
    .populate('viewerId', USER_PUBLIC_FIELDS)
    .lean();

  const data = views.map((view) => ({
    id: view.viewerId ? view.viewerId._id : view.viewerId,
    firstName: view.viewerId ? view.viewerId.firstName : undefined,
    lastName: view.viewerId ? view.viewerId.lastName : undefined,
    username: view.viewerId ? view.viewerId.username : undefined,
    displayName: view.viewerId ? view.viewerId.displayName : undefined,
    avatar: view.viewerId ? view.viewerId.avatar : undefined,
    bio: view.viewerId ? view.viewerId.bio : undefined,
    viewedAt: view.viewedAt,
  }));

  return { data, page, limit, total, totalPages };
}

export async function deleteStatus(userId, statusId) {
  const id = toObjectId(statusId);

  const status = await Status.findOne({ _id: id, isDeleted: false });
  if (!status) {
    throw new ApiError(404, 'Status not found');
  }

  if (status.userId.toString() !== userId) {
    throw new ApiError(403, 'You can only delete your own statuses');
  }

  status.isDeleted = true;
  await status.save();

  if (
    status.media &&
    status.media.publicId &&
    typeof cloudinary.uploader.destroy === 'function'
  ) {
    const resourceType = status.media.type === 'video' ? 'video' : 'image';
    await cloudinary.uploader.destroy(status.media.publicId, {
      resource_type: resourceType,
    });
  }

  await StatusView.deleteMany({ statusId: status._id });

  return { message: 'Status deleted successfully' };
}