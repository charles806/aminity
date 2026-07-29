import { Router } from 'express';
import { z } from 'zod';
import * as profileController from '../controllers/profile.js';
import authMiddleware from '../middleware/auth.js';
import optionalAuth from '../middleware/optionalAuth.js';
import validate from '../middleware/validate.js';
import { uploadAvatar, uploadCover } from '../middleware/upload.js';

const router = Router();

const updateProfileSchema = z.object({
  username: z
    .string()
    .min(3, 'Username must be at least 3 characters')
    .max(30, 'Username must be at most 30 characters')
    .regex(/^[a-zA-Z0-9_]+$/, 'Username can only contain letters, numbers, and underscores')
    .transform((v) => v.toLowerCase())
    .optional(),
  displayName: z
    .string()
    .min(2, 'Display name must be at least 2 characters')
    .max(50, 'Display name must be at most 50 characters')
    .optional(),
  bio: z
    .string()
    .max(160, 'Bio must be at most 160 characters')
    .optional(),
  website: z
    .string()
    .url('Website must be a valid URL')
    .optional()
    .or(z.literal('')),
  location: z
    .string()
    .max(100, 'Location must be at most 100 characters')
    .optional(),
});

const privacySchema = z.object({
  profileVisibility: z.enum(['public', 'followers', 'private']).optional(),
  allowMessagesFrom: z.enum(['everyone', 'followers', 'contacts', 'nobody']).optional(),
  allowCallsFrom: z.enum(['everyone', 'followers', 'contacts', 'nobody']).optional(),
});

const searchSchema = z.object({
  q: z.string().min(1, 'Search query is required'),
});

router.get('/me', authMiddleware, profileController.getMe);
router.patch('/me', authMiddleware, validate(updateProfileSchema), profileController.updateMe);

router.get('/search', validate(searchSchema, 'query'), profileController.search);

router.get('/:userId', optionalAuth, profileController.getPublicProfile);

router.post('/avatar', authMiddleware, uploadAvatar.single('avatar'), profileController.uploadAvatar);
router.delete('/avatar', authMiddleware, profileController.deleteAvatar);

router.post('/cover', authMiddleware, uploadCover.single('cover'), profileController.uploadCover);
router.delete('/cover', authMiddleware, profileController.deleteCover);

router.patch('/privacy', authMiddleware, validate(privacySchema), profileController.updatePrivacy);

export default router;
