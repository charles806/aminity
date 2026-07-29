import sanitizeHtml from 'sanitize-html';
import Message from '../models/message.js';
import Conversation from '../models/conversation.js';
import ApiError from '../utils/ApiError.js';

function isValidObjectId(id) {
  return /^[0-9a-fA-F]{24}$/.test(id);
}

function sanitizeContent(content) {
  return sanitizeHtml(content, {
    allowedTags: [],
    allowedAttributes: {},
  }).trim();
}

async function verifyParticipation(conversationId, userId) {
  const conversation = await Conversation.findById(conversationId).select('participants');
  if (!conversation) {
    throw new ApiError(404, 'Conversation not found');
  }
  const isParticipant = conversation.participants.some(
    (p) => p.toString() === userId
  );
  if (!isParticipant) {
    throw new ApiError(403, 'Not a participant of this conversation');
  }
}

export async function sendMessage(conversationId, senderId, content, type = 'text') {
  if (!isValidObjectId(conversationId)) {
    throw new ApiError(400, 'Invalid conversation ID format');
  }

  const cleanContent = sanitizeContent(content);
  if (!cleanContent) {
    throw new ApiError(400, 'Message content cannot be empty');
  }
  if (cleanContent.length > 4000) {
    throw new ApiError(400, 'Message content exceeds 4000 characters');
  }

  if (!['text', 'image', 'video', 'voice', 'file'].includes(type)) {
    throw new ApiError(400, 'Invalid message type');
  }

  await verifyParticipation(conversationId, senderId);

  const message = await Message.create({
    conversationId,
    senderId,
    type,
    content: cleanContent,
  });

  await Conversation.findByIdAndUpdate(conversationId, {
    lastMessage: message._id,
    lastMessageAt: message.createdAt,
  });

  const populated = await Message.findById(message._id)
    .populate('senderId', 'firstName lastName username avatar');

  return populated;
}

export async function getMessages(conversationId, userId, page = 1, limit = 20) {
  if (!isValidObjectId(conversationId)) {
    throw new ApiError(400, 'Invalid conversation ID format');
  }

  await verifyParticipation(conversationId, userId);

  const query = {
    conversationId,
    deletedForEveryone: { $ne: true },
  };

  const total = await Message.countDocuments(query);
  const totalPages = Math.ceil(total / limit) || 1;
  const skip = (page - 1) * limit;

  const messages = await Message.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .populate('senderId', 'firstName lastName username avatar')
    .populate('replyTo')
    .lean();

  return { data: messages, page, limit, total, totalPages };
}

export async function editMessage(messageId, userId, newContent) {
  if (!isValidObjectId(messageId)) {
    throw new ApiError(400, 'Invalid message ID format');
  }

  const message = await Message.findById(messageId);
  if (!message) {
    throw new ApiError(404, 'Message not found');
  }

  if (message.senderId.toString() !== userId) {
    throw new ApiError(403, 'Cannot edit another users message');
  }

  const cleanContent = sanitizeContent(newContent);
  if (!cleanContent) {
    throw new ApiError(400, 'Message content cannot be empty');
  }
  if (cleanContent.length > 4000) {
    throw new ApiError(400, 'Message content exceeds 4000 characters');
  }

  message.content = cleanContent;
  message.edited = true;
  await message.save();

  const populated = await Message.findById(message._id)
    .populate('senderId', 'firstName lastName username avatar');

  return populated;
}

export async function deleteMessage(messageId, userId) {
  if (!isValidObjectId(messageId)) {
    throw new ApiError(400, 'Invalid message ID format');
  }

  const message = await Message.findById(messageId);
  if (!message) {
    throw new ApiError(404, 'Message not found');
  }

  if (message.senderId.toString() !== userId) {
    throw new ApiError(403, 'Cannot delete another users message');
  }

  message.deletedForEveryone = true;
  await message.save();

  return { success: true, message: 'Message deleted' };
}
