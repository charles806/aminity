import * as messageService from '../services/message.js';

export async function send(req, res, next) {
  try {
    const message = await messageService.sendMessage(
      req.validatedBody.conversationId,
      req.user.id,
      req.validatedBody.content,
      req.validatedBody.type
    );
    res.status(201).json({ success: true, data: message });
  } catch (err) {
    next(err);
  }
}

export async function getMessages(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await messageService.getMessages(
      req.params.conversationId,
      req.user.id,
      page,
      limit
    );
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function edit(req, res, next) {
  try {
    const message = await messageService.editMessage(
      req.params.messageId,
      req.user.id,
      req.validatedBody.content
    );
    res.json({ success: true, data: message });
  } catch (err) {
    next(err);
  }
}

export async function deleteMessage(req, res, next) {
  try {
    const result = await messageService.deleteMessage(
      req.params.messageId,
      req.user.id
    );
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}
