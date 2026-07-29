import { Router } from 'express';
import { z } from 'zod';
import * as messageController from '../controllers/message.js';
import authMiddleware from '../middleware/auth.js';
import { messageRateLimiter } from '../middleware/rateLimiter.js';
import validate from '../middleware/validate.js';

const router = Router();

const objectIdPattern = /^[0-9a-fA-F]{24}$/;

const sendMessageSchema = z.object({
  conversationId: z
    .string()
    .regex(objectIdPattern, 'Invalid conversation ID format'),
  content: z
    .string()
    .min(1, 'Message content is required')
    .max(4000, 'Message content must not exceed 4000 characters'),
  type: z
    .enum(['text', 'image', 'video', 'voice', 'file'])
    .default('text'),
});

const editMessageSchema = z.object({
  content: z
    .string()
    .min(1, 'Message content is required')
    .max(4000, 'Message content must not exceed 4000 characters'),
});

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

router.post('/', authMiddleware, messageRateLimiter(), validate(sendMessageSchema), messageController.send);
router.get('/:conversationId', authMiddleware, validate(paginationSchema, 'query'), messageController.getMessages);
router.patch('/:messageId', authMiddleware, validate(editMessageSchema), messageController.edit);
router.delete('/:messageId', authMiddleware, messageController.deleteMessage);

export default router;
