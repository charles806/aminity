import { Router } from 'express';
import { getAll, getById } from '../controllers/user.js';
import authMiddleware from '../middleware/auth.js';

const router = Router();

router.get('/', authMiddleware, getAll);
router.get('/:id', authMiddleware, getById);

export default router;
