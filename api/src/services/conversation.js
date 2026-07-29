import Conversation from '../models/conversation.js';
import User from '../models/user.js';
import ApiError from '../utils/ApiError.js';

function isValidObjectId(id) {
  return /^[0-9a-fA-F]{24}$/.test(id);
}

export async function createConversation(userId, participantId) {
  if (!isValidObjectId(participantId)) {
    throw new ApiError(400, 'Invalid participant ID format');
  }

  const participant = await User.findById(participantId);
  if (!participant) {
    throw new ApiError(404, 'User not found');
  }

  if (userId === participantId) {
    throw new ApiError(400, 'Cannot create conversation with yourself');
  }

  const existing = await Conversation.findOne({
    type: 'direct',
    participants: { $all: [userId, participantId], $size: 2 },
  });

  if (existing) {
    return existing;
  }

  const conversation = await Conversation.create({
    participants: [userId, participantId],
    type: 'direct',
    createdBy: userId,
  });

  return conversation;
}

export async function getConversations(userId, page = 1, limit = 20) {
  if (!isValidObjectId(userId)) {
    throw new ApiError(400, 'Invalid user ID');
  }

  const query = { participants: userId };
  const total = await Conversation.countDocuments(query);
  const totalPages = Math.ceil(total / limit) || 1;
  const skip = (page - 1) * limit;

  const conversations = await Conversation.find(query)
    .sort({ lastMessageAt: -1, createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .populate('participants', 'firstName lastName username avatar')
    .populate('lastMessage', 'content senderId createdAt type')
    .lean();

  return { data: conversations, page, limit, total, totalPages };
}

export async function getConversationById(conversationId, userId) {
  if (!isValidObjectId(conversationId)) {
    throw new ApiError(400, 'Invalid conversation ID format');
  }

  const conversation = await Conversation.findById(conversationId)
    .populate('participants', 'firstName lastName username avatar')
    .populate('lastMessage', 'content senderId createdAt type');

  if (!conversation) {
    throw new ApiError(404, 'Conversation not found');
  }

  const isParticipant = conversation.participants.some(
    (p) => p._id.toString() === userId
  );
  if (!isParticipant) {
    throw new ApiError(403, 'Not a participant of this conversation');
  }

  return conversation;
}

export async function archiveConversation(conversationId, userId) {
  if (!isValidObjectId(conversationId)) {
    throw new ApiError(400, 'Invalid conversation ID format');
  }

  const conversation = await Conversation.findById(conversationId);
  if (!conversation) {
    throw new ApiError(404, 'Conversation not found');
  }

  const isParticipant = conversation.participants.some(
    (p) => p.toString() === userId
  );
  if (!isParticipant) {
    throw new ApiError(403, 'Not a participant of this conversation');
  }

  conversation.archived = !conversation.archived;
  await conversation.save();

  return conversation;
}

export async function isParticipant(conversationId, userId) {
  if (!isValidObjectId(conversationId) || !isValidObjectId(userId)) {
    return false;
  }

  const conversation = await Conversation.findById(conversationId).select('participants');
  if (!conversation) return false;

  return conversation.participants.some((p) => p.toString() === userId);
}

export async function updateLastMessage(conversationId, message) {
  await Conversation.findByIdAndUpdate(conversationId, {
    lastMessage: message._id,
    lastMessageAt: message.createdAt,
  });
}
