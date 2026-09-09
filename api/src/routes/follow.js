import { Router } from 'express';
import { z } from 'zod';
import * as followController from '../controllers/follow.js';
import authMiddleware from '../middleware/auth.js';
import validate from '../middleware/validate.js';

const router = Router();

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

router.get('/followers', authMiddleware, validate(paginationSchema, 'query'), followController.getFollowers);
router.get('/following', authMiddleware, validate(paginationSchema, 'query'), followController.getFollowing);
router.get('/requests', authMiddleware, validate(paginationSchema, 'query'), followController.getPendingRequests);

router.post('/:userId', authMiddleware, followController.followUser);
router.delete('/:userId', authMiddleware, followController.unfollowUser);

router.patch('/requests/:requestId/accept', authMiddleware, followController.acceptRequest);
router.patch('/requests/:requestId/reject', authMiddleware, followController.rejectRequest);
router.delete('/remove/:userId', authMiddleware, followController.removeFollower);
router.post('/block/:userId', authMiddleware, followController.blockUser);
router.delete('/block/:userId', authMiddleware, followController.unblockUser);

export default router;
