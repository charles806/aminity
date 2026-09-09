import { Router } from 'express';
import { z } from 'zod';
import * as statusController from '../controllers/status.js';
import authMiddleware from '../middleware/auth.js';
import { postRateLimiter } from '../middleware/rateLimiter.js';
import validate from '../middleware/validate.js';
import { uploadPostMedia } from '../middleware/upload.js';

const router = Router();

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const mediaSchema = z.object({
  url: z.string().url(),
  publicId: z.string().optional().default(''),
  type: z.enum(['image', 'video']),
});

const createStatusSchema = z.object({
  type: z.enum(['text', 'image', 'video']),
  content: z.string().max(500).optional().default(''),
  visibility: z.enum(['public', 'followers', 'private']).optional().default('public'),
  media: mediaSchema.optional(),
});

router.post('/media', authMiddleware, postRateLimiter(), uploadPostMedia.single('media'), statusController.uploadStatusMedia);

router.post('/', authMiddleware, postRateLimiter(), validate(createStatusSchema), statusController.createStatus);
router.get('/me', authMiddleware, validate(paginationSchema, 'query'), statusController.getMyStatuses);
router.get('/user/:username', authMiddleware, validate(paginationSchema, 'query'), statusController.getUserStatuses);
router.get('/', authMiddleware, validate(paginationSchema, 'query'), statusController.getAvailableStatuses);

router.post('/:statusId/view', authMiddleware, postRateLimiter(), statusController.viewStatus);
router.get('/:statusId/viewers', authMiddleware, validate(paginationSchema, 'query'), statusController.getStatusViewers);
router.delete('/:statusId', authMiddleware, postRateLimiter(), statusController.deleteStatus);

export default router;