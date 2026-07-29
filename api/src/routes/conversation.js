import { Router } from 'express';
import { z } from 'zod';
import * as conversationController from '../controllers/conversation.js';
import authMiddleware from '../middleware/auth.js';
import validate from '../middleware/validate.js';

const router = Router();

const objectIdPattern = /^[0-9a-fA-F]{24}$/;

const createConversationSchema = z.object({
  participantId: z
    .string()
    .regex(objectIdPattern, 'Invalid participant ID format'),
});

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

router.post('/', authMiddleware, validate(createConversationSchema), conversationController.create);
router.get('/', authMiddleware, validate(paginationSchema, 'query'), conversationController.getConversations);
router.get('/:conversationId', authMiddleware, conversationController.getConversation);
router.patch('/:conversationId/archive', authMiddleware, conversationController.archive);

export default router;
