import * as postService from '../services/post.js';

export async function createPost(req, res, next) {
  try {
    const result = await postService.createPost(req.user.id, req.validatedBody);
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function updatePost(req, res, next) {
  try {
    const result = await postService.updatePost(req.user.id, req.params.postId, req.validatedBody);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function deletePost(req, res, next) {
  try {
    const result = await postService.deletePost(req.user.id, req.params.postId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function getFeed(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await postService.getFeed(req.user.id, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getPublicFeed(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await postService.getPublicFeed(page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getMyPosts(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await postService.getMyPosts(req.user.id, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getUserPosts(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const userId = req.user ? req.user.id : null;
    const result = await postService.getUserPosts(userId, req.params.username, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getPostById(req, res, next) {
  try {
    const userId = req.user ? req.user.id : null;
    const result = await postService.getPostById(userId, req.params.postId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function likePost(req, res, next) {
  try {
    const result = await postService.likePost(req.user.id, req.params.postId);
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function unlikePost(req, res, next) {
  try {
    const result = await postService.unlikePost(req.user.id, req.params.postId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function addComment(req, res, next) {
  try {
    const result = await postService.addComment(req.user.id, req.params.postId, req.validatedBody.content);
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function getComments(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const userId = req.user ? req.user.id : null;
    const result = await postService.getComments(userId, req.params.postId, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function editComment(req, res, next) {
  try {
    const result = await postService.editComment(req.user.id, req.params.commentId, req.validatedBody.content);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function deleteComment(req, res, next) {
  try {
    const result = await postService.deleteComment(req.user.id, req.params.commentId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function bookmarkPost(req, res, next) {
  try {
    const result = await postService.bookmarkPost(req.user.id, req.params.postId);
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function removeBookmark(req, res, next) {
  try {
    const result = await postService.removeBookmark(req.user.id, req.params.postId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function getBookmarks(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await postService.getBookmarks(req.user.id, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function uploadPostMedia(req, res, next) {
  try {
    const result = await postService.uploadPostMedia(req.file);
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}
