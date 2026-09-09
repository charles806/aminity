import { Router } from 'express';
import { z } from 'zod';
import * as callController from '../controllers/call.js';
import authMiddleware from '../middleware/auth.js';
import validate from '../middleware/validate.js';

const router = Router();

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const initiateCallSchema = z.object({
  receiverId: z.string().min(1, 'Receiver ID is required'),
  type: z.enum(['voice', 'video'], {
    errorMap: () => ({ message: 'Call type must be voice or video' }),
  }),
});

router.post('/', authMiddleware, validate(initiateCallSchema), callController.initiateCall);
router.get('/', authMiddleware, validate(paginationSchema, 'query'), callController.getCallHistory);
router.get('/:callId', authMiddleware, callController.getCallDetails);

export default router;
