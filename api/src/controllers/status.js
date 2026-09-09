import * as statusService from '../services/status.js';

export async function createStatus(req, res, next) {
  try {
    const result = await statusService.createStatus(req.user.id, req.validatedBody);
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function getMyStatuses(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await statusService.getMyStatuses(req.user.id, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getAvailableStatuses(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await statusService.getAvailableStatuses(req.user.id, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getUserStatuses(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await statusService.getUserStatuses(req.user.id, req.params.username, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function viewStatus(req, res, next) {
  try {
    const result = await statusService.viewStatus(req.user.id, req.params.statusId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function getStatusViewers(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await statusService.getStatusViewers(req.user.id, req.params.statusId, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function deleteStatus(req, res, next) {
  try {
    const result = await statusService.deleteStatus(req.user.id, req.params.statusId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function uploadStatusMedia(req, res, next) {
  try {
    const result = await statusService.uploadStatusMedia(req.file);
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}