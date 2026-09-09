import mongoose from 'mongoose';
import sanitizeHtml from 'sanitize-html';
import Post from '../models/post.js';
import Like from '../models/like.js';
import Comment from '../models/comment.js';
import Bookmark from '../models/bookmark.js';
import User from '../models/user.js';
import Profile from '../models/profile.js';
import Follow from '../models/follow.js';
import cloudinary from '../config/cloudinary.js';
import ApiError from '../utils/ApiError.js';

const { Types } = mongoose;

const USER_PUBLIC_FIELDS = 'firstName lastName username displayName avatar';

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

async function getPostOrThrow(postId) {
  const id = toObjectId(postId);
  const post = await Post.findOne({ _id: id, isDeleted: false });
  if (!post) {
    throw new ApiError(404, 'Post not found');
  }
  return post;
}

async function isPrivateAuthor(authorId) {
  const user = await User.findById(authorId).select('isPrivate').lean();
  return user ? user.isPrivate : false;
}

async function assertCanViewPost(userId, post) {
  const isOwner = userId && post.authorId.toString() === userId;
  if (isOwner) return;

  if (post.visibility === 'private') {
    throw new ApiError(404, 'Post not found');
  }

  const requiresFollow =
    post.visibility === 'followers' || (await isPrivateAuthor(post.authorId));

  if (!requiresFollow) return;

  if (!userId) {
    throw new ApiError(404, 'Post not found');
  }

  const follow = await Follow.findOne({
    followerId: toObjectId(userId),
    followingId: post.authorId,
    status: 'accepted',
  });
  if (!follow) {
    throw new ApiError(404, 'Post not found');
  }
}

function assertMediaMatchesType(type, media) {
  if (type === 'text') {
    if (media && media.length > 0) {
      throw new ApiError(400, 'Text posts cannot have media');
    }
    return;
  }
  if (!media || media.length === 0) {
    throw new ApiError(400, 'Media is required for non-text posts');
  }
  for (const item of media) {
    if (item.type !== type) {
      throw new ApiError(400, `Media type must be ${type} for a ${type} post`);
    }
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

async function enrichPosts(posts, currentUserId) {
  if (!posts.length) return [];

  const postIds = posts.map((p) => p._id);
  const authorIds = [...new Set(posts.map((p) => p.authorId.toString()))];

  const users = await User.find({ _id: { $in: authorIds } })
    .select(USER_PUBLIC_FIELDS)
    .lean();

  const userMap = {};
  for (const u of users) {
    userMap[u._id.toString()] = u;
  }

  let likeMap = {};
  let bookmarkMap = {};

  if (currentUserId) {
    const likes = await Like.find({ userId: currentUserId, postId: { $in: postIds } }).lean();
    const bookmarks = await Bookmark.find({ userId: currentUserId, postId: { $in: postIds } }).lean();

    for (const l of likes) {
      likeMap[l.postId.toString()] = true;
    }
    for (const b of bookmarks) {
      bookmarkMap[b.postId.toString()] = true;
    }
  }

  return posts.map((post) => {
    const pid = post._id.toString();
    const author = userMap[post.authorId.toString()];
    return {
      id: post._id,
      type: post.type,
      caption: post.caption,
      media: post.media,
      visibility: post.visibility,
      likesCount: post.likesCount,
      commentsCount: post.commentsCount,
      createdAt: post.createdAt,
      updatedAt: post.updatedAt,
      author: author ? getAuthorPublicInfo(author) : { id: post.authorId },
      isLiked: !!likeMap[pid],
      isBookmarked: !!bookmarkMap[pid],
    };
  });
}

function paginationMeta(page, limit, total) {
  const totalPages = Math.ceil(total / limit) || 1;
  return { page, limit, total, totalPages };
}

export async function createPost(userId, data) {
  const authorId = toObjectId(userId);

  assertMediaMatchesType(data.type, data.media);

  if (data.media && data.media.length > 10) {
    throw new ApiError(400, 'Maximum of 10 media files allowed');
  }

  const post = await Post.create({
    authorId,
    type: data.type,
    caption: sanitizeText(data.caption),
    media: data.media || [],
    visibility: data.visibility || 'public',
  });

  await Promise.all([
    User.findByIdAndUpdate(authorId, { $inc: { postsCount: 1 } }),
    Profile.updateOne({ userId: authorId }, { $inc: { postsCount: 1 } }),
  ]);

  const enriched = await enrichPosts([post.toObject()], userId);
  return enriched[0];
}

export async function updatePost(userId, postId, data) {
  const post = await getPostOrThrow(postId);

  if (post.authorId.toString() !== userId) {
    throw new ApiError(403, 'You can only edit your own posts');
  }

  const updates = {};
  if (data.caption !== undefined) updates.caption = sanitizeText(data.caption);
  if (data.visibility !== undefined) updates.visibility = data.visibility;
  if (data.media !== undefined) {
    if (data.media.length > 10) {
      throw new ApiError(400, 'Maximum of 10 media files allowed');
    }
    assertMediaMatchesType(post.type, data.media);
    updates.media = data.media;
  }

  const updated = await Post.findByIdAndUpdate(post._id, updates, { new: true, runValidators: true }).lean();
  if (!updated) throw new ApiError(404, 'Post not found');

  const enriched = await enrichPosts([updated], userId);
  return enriched[0];
}

export async function deletePost(userId, postId) {
  const post = await getPostOrThrow(postId);

  if (post.authorId.toString() !== userId) {
    throw new ApiError(403, 'You can only delete your own posts');
  }

  post.isDeleted = true;
  await post.save();

  const authorId = toObjectId(userId);
  await Promise.all([
    User.findByIdAndUpdate(authorId, { $inc: { postsCount: -1 } }),
    Profile.updateOne({ userId: authorId }, { $inc: { postsCount: -1 } }),
  ]);

  return { message: 'Post deleted successfully' };
}

export async function getFeed(userId, page = 1, limit = 20) {
  const id = toObjectId(userId);

  const follows = await Follow.find({ followerId: id, status: 'accepted' })
    .select('followingId')
    .lean();

  const followingIds = follows.map((f) => f.followingId);

  const query = {
    authorId: { $in: followingIds },
    isDeleted: false,
    visibility: { $in: ['public', 'followers'] },
  };

  const total = await Post.countDocuments(query);
  const skip = (page - 1) * limit;

  const posts = await Post.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  const data = await enrichPosts(posts, userId);
  return { data, ...paginationMeta(page, limit, total) };
}

export async function getPublicFeed(page = 1, limit = 20) {
  const query = { visibility: 'public', isDeleted: false };

  const total = await Post.countDocuments(query);
  const skip = (page - 1) * limit;

  const posts = await Post.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  const data = await enrichPosts(posts, null);
  return { data, ...paginationMeta(page, limit, total) };
}

export async function getMyPosts(userId, page = 1, limit = 20) {
  const id = toObjectId(userId);

  const query = { authorId: id, isDeleted: false };

  const total = await Post.countDocuments(query);
  const skip = (page - 1) * limit;

  const posts = await Post.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  const data = await enrichPosts(posts, userId);
  return { data, ...paginationMeta(page, limit, total) };
}

export async function getUserPosts(currentUserId, username, page = 1, limit = 20) {
  const targetUser = await User.findOne({ username: username.toLowerCase() });
  if (!targetUser) {
    throw new ApiError(404, 'User not found');
  }

  let visibilityFilter;
  const isOwner = currentUserId && targetUser._id.toString() === currentUserId;

  if (isOwner) {
    visibilityFilter = { $in: ['public', 'followers', 'private'] };
  } else if (currentUserId) {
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
  } else {
    if (targetUser.isPrivate) {
      return { data: [], page, limit, total: 0, totalPages: 1 };
    }
    visibilityFilter = 'public';
  }

  const query = {
    authorId: targetUser._id,
    isDeleted: false,
    visibility: visibilityFilter,
  };

  const total = await Post.countDocuments(query);
  const skip = (page - 1) * limit;

  const posts = await Post.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  const data = await enrichPosts(posts, currentUserId);
  return { data, ...paginationMeta(page, limit, total) };
}

export async function getPostById(userId, postId) {
  const post = await getPostOrThrow(postId);

  await assertCanViewPost(userId, post);

  const enriched = await enrichPosts([post.toObject()], userId);
  return enriched[0];
}

export async function likePost(userId, postId) {
  const post = await getPostOrThrow(postId);

  await assertCanViewPost(userId, post);

  const existing = await Like.findOne({ userId: toObjectId(userId), postId: post._id });
  if (existing) {
    throw new ApiError(409, 'You have already liked this post');
  }

  await Like.create({ userId: toObjectId(userId), postId: post._id });
  await Post.findByIdAndUpdate(post._id, { $inc: { likesCount: 1 } });

  return { message: 'Post liked successfully' };
}

export async function unlikePost(userId, postId) {
  const post = await getPostOrThrow(postId);

  const like = await Like.findOneAndDelete({ userId: toObjectId(userId), postId: post._id });
  if (!like) {
    throw new ApiError(404, 'You have not liked this post');
  }

  await Post.findByIdAndUpdate(post._id, { $inc: { likesCount: -1 } });

  return { message: 'Post unliked successfully' };
}

export async function addComment(userId, postId, content) {
  const post = await getPostOrThrow(postId);

  await assertCanViewPost(userId, post);

  const cleanContent = sanitizeText(content);
  if (!cleanContent) {
    throw new ApiError(400, 'Comment content cannot be empty');
  }

  const comment = await Comment.create({
    postId: post._id,
    authorId: toObjectId(userId),
    content: cleanContent,
  });

  await Post.findByIdAndUpdate(post._id, { $inc: { commentsCount: 1 } });

  const populated = await Comment.findById(comment._id)
    .populate('authorId', USER_PUBLIC_FIELDS)
    .lean();

  return {
    id: populated._id,
    content: populated.content,
    edited: populated.edited,
    createdAt: populated.createdAt,
    updatedAt: populated.updatedAt,
    author: populated.authorId ? getAuthorPublicInfo(populated.authorId) : { id: populated.authorId },
  };
}

export async function editComment(userId, commentId, content) {
  const id = toObjectId(commentId);

  const comment = await Comment.findById(id);
  if (!comment) {
    throw new ApiError(404, 'Comment not found');
  }

  if (comment.authorId.toString() !== userId) {
    throw new ApiError(403, 'You can only edit your own comments');
  }

  const cleanContent = sanitizeText(content);
  if (!cleanContent) {
    throw new ApiError(400, 'Comment content cannot be empty');
  }

  comment.content = cleanContent;
  comment.edited = true;
  await comment.save();

  const populated = await Comment.findById(comment._id)
    .populate('authorId', USER_PUBLIC_FIELDS)
    .lean();

  return {
    id: populated._id,
    content: populated.content,
    edited: populated.edited,
    createdAt: populated.createdAt,
    updatedAt: populated.updatedAt,
    author: populated.authorId ? getAuthorPublicInfo(populated.authorId) : { id: populated.authorId },
  };
}

export async function deleteComment(userId, commentId) {
  const id = toObjectId(commentId);

  const comment = await Comment.findById(id);
  if (!comment) {
    throw new ApiError(404, 'Comment not found');
  }

  if (comment.authorId.toString() !== userId) {
    throw new ApiError(403, 'You can only delete your own comments');
  }

  await Comment.findByIdAndDelete(comment._id);
  await Post.findByIdAndUpdate(comment.postId, { $inc: { commentsCount: -1 } });

  return { message: 'Comment deleted successfully' };
}

export async function getComments(userId, postId, page = 1, limit = 20) {
  const id = toObjectId(postId);

  const post = await Post.findOne({ _id: id, isDeleted: false });
  if (!post) {
    throw new ApiError(404, 'Post not found');
  }

  await assertCanViewPost(userId, post);

  const query = { postId: id };

  const total = await Comment.countDocuments(query);
  const skip = (page - 1) * limit;

  const comments = await Comment.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .populate('authorId', USER_PUBLIC_FIELDS)
    .lean();

  const data = comments.map((c) => ({
    id: c._id,
    content: c.content,
    edited: c.edited,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    author: c.authorId ? getAuthorPublicInfo(c.authorId) : { id: c.authorId },
  }));

  return { data, ...paginationMeta(page, limit, total) };
}

export async function bookmarkPost(userId, postId) {
  const post = await getPostOrThrow(postId);

  await assertCanViewPost(userId, post);

  const existing = await Bookmark.findOne({ userId: toObjectId(userId), postId: post._id });
  if (existing) {
    throw new ApiError(409, 'Post is already bookmarked');
  }

  await Bookmark.create({ userId: toObjectId(userId), postId: post._id });

  return { message: 'Post bookmarked successfully' };
}

export async function removeBookmark(userId, postId) {
  const post = await getPostOrThrow(postId);

  const bookmark = await Bookmark.findOneAndDelete({ userId: toObjectId(userId), postId: post._id });
  if (!bookmark) {
    throw new ApiError(404, 'Bookmark not found');
  }

  return { message: 'Bookmark removed successfully' };
}

export async function getBookmarks(userId, page = 1, limit = 20) {
  const id = toObjectId(userId);

  const allBookmarks = await Bookmark.find({ userId: id }).select('postId').lean();
  const bookmarkIds = allBookmarks.map((b) => b.postId);

  const total = await Post.countDocuments({ _id: { $in: bookmarkIds }, isDeleted: false });
  const skip = (page - 1) * limit;

  const bookmarks = await Bookmark.find({ userId: id })
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .populate({
      path: 'postId',
      match: { isDeleted: false },
    })
    .lean();

  const validBookmarks = bookmarks.filter((b) => b.postId);
  const posts = validBookmarks.map((b) => b.postId);

  const data = await enrichPosts(posts, userId);

  return { data, ...paginationMeta(page, limit, total) };
}

export async function uploadPostMedia(file) {
  if (!file) {
    throw new ApiError(400, 'No file provided');
  }

  const b64 = Buffer.from(file.buffer).toString('base64');
  const dataUri = `data:${file.mimetype};base64,${b64}`;

  const type = file.mimetype.startsWith('video') ? 'video' : 'image';

  const result = await cloudinary.uploader.upload(dataUri, {
    folder: 'amity/posts',
    resource_type: type,
  });

  return {
    url: result.secure_url,
    publicId: result.public_id,
    type,
    size: result.bytes,
  };
}
