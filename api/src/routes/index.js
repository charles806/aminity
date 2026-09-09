import { Router } from 'express';
import userRoutes from './user.js';
import authRoutes from './auth.js';
import profileRoutes from './profile.js';
import conversationRoutes from './conversation.js';
import messageRoutes from './message.js';
import followRoutes from './follow.js';
import postRoutes from './post.js';
import bookmarkRoutes from './bookmark.js';
import commentRoutes from './comment.js';
import statusRoutes from './status.js';
import callRoutes from './call.js';

const router = Router();

router.use('/users', userRoutes);
router.use('/auth', authRoutes);
router.use('/profile', profileRoutes);
router.use('/conversations', conversationRoutes);
router.use('/messages', messageRoutes);
router.use('/follows', followRoutes);
router.use('/posts', postRoutes);
router.use('/bookmarks', bookmarkRoutes);
router.use('/comments', commentRoutes);
router.use('/statuses', statusRoutes);
router.use('/calls', callRoutes);

export default router;
