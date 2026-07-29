import { Router } from 'express';
import userRoutes from './user.js';
import authRoutes from './auth.js';
import profileRoutes from './profile.js';
import conversationRoutes from './conversation.js';
import messageRoutes from './message.js';

const router = Router();

router.use('/users', userRoutes);
router.use('/auth', authRoutes);
router.use('/profile', profileRoutes);
router.use('/conversations', conversationRoutes);
router.use('/messages', messageRoutes);

export default router;
