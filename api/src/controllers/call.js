import * as callService from '../services/call.js';

export async function initiateCall(req, res, next) {
  try {
    const { receiverId, type } = req.validatedBody;
    const call = await callService.initiateCall(req.user.id, receiverId, type);
    res.status(201).json({ success: true, data: call });
  } catch (err) {
    next(err);
  }
}

export async function getCallHistory(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await callService.getCallHistory(req.user.id, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getCallDetails(req, res, next) {
  try {
    const result = await callService.getCallById(req.params.callId, req.user.id);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}
