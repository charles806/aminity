import * as conversationService from '../services/conversation.js';

export async function create(req, res, next) {
  try {
    const conversation = await conversationService.createConversation(
      req.user.id,
      req.validatedBody.participantId
    );
    res.status(201).json({ success: true, data: conversation });
  } catch (err) {
    next(err);
  }
}

export async function getConversations(req, res, next) {
  try {
    const { page, limit } = req.validatedQuery;
    const result = await conversationService.getConversations(req.user.id, page, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getConversation(req, res, next) {
  try {
    const conversation = await conversationService.getConversationById(
      req.params.conversationId,
      req.user.id
    );
    res.json({ success: true, data: conversation });
  } catch (err) {
    next(err);
  }
}

export async function archive(req, res, next) {
  try {
    const conversation = await conversationService.archiveConversation(
      req.params.conversationId,
      req.user.id
    );
    res.json({ success: true, data: conversation });
  } catch (err) {
    next(err);
  }
}
