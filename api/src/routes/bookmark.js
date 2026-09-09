import { Router } from 'express';
import { z } from 'zod';
import * as postController from '../controllers/post.js';
import authMiddleware from '../middleware/auth.js';
import { postRateLimiter } from '../middleware/rateLimiter.js';
import validate from '../middleware/validate.js';

const router = Router();

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

router.get('/', authMiddleware, validate(paginationSchema, 'query'), postController.getBookmarks);

export default router;