import { Router } from 'express';
import { z } from 'zod';
import * as postController from '../controllers/post.js';
import authMiddleware from '../middleware/auth.js';
import { postRateLimiter } from '../middleware/rateLimiter.js';
import validate from '../middleware/validate.js';

const router = Router();

const updateCommentSchema = z.object({
  content: z.string().min(1).max(1000),
});

router.patch('/:commentId', authMiddleware, postRateLimiter(), validate(updateCommentSchema), postController.editComment);
router.delete('/:commentId', authMiddleware, postRateLimiter(), postController.deleteComment);

export default router;