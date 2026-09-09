import * as followService from '../services/follow.js';

export async function followUser(req, res, next) {
  try {
    const result = await followService.followUser(req.user.id, req.params.userId);
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function unfollowUser(req, res, next) {
  try {
    const result = await followService.unfollowUser(req.user.id, req.params.userId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function getFollowers(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await followService.getFollowers(req.user.id, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getFollowing(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await followService.getFollowing(req.user.id, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getPendingRequests(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await followService.getPendingRequests(req.user.id, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function acceptRequest(req, res, next) {
  try {
    const result = await followService.acceptRequest(req.user.id, req.params.requestId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function rejectRequest(req, res, next) {
  try {
    const result = await followService.rejectRequest(req.user.id, req.params.requestId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function removeFollower(req, res, next) {
  try {
    const result = await followService.removeFollower(req.user.id, req.params.userId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function blockUser(req, res, next) {
  try {
    const result = await followService.blockUser(req.user.id, req.params.userId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function unblockUser(req, res, next) {
  try {
    const result = await followService.unblockUser(req.user.id, req.params.userId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}
