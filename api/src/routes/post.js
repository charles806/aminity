import { Router } from 'express';
import { z } from 'zod';
import * as postController from '../controllers/post.js';
import authMiddleware from '../middleware/auth.js';
import optionalAuth from '../middleware/optionalAuth.js';
import { postRateLimiter } from '../middleware/rateLimiter.js';
import validate from '../middleware/validate.js';
import { uploadPostMedia } from '../middleware/upload.js';

const router = Router();

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const mediaItemSchema = z.object({
  url: z.string().url(),
  publicId: z.string().optional().default(''),
  type: z.enum(['image', 'video']).default('image'),
});

const createPostSchema = z.object({
  type: z.enum(['text', 'image', 'video']),
  caption: z.string().max(2000).optional().default(''),
  visibility: z.enum(['public', 'followers', 'private']).optional().default('public'),
  media: z.array(mediaItemSchema).max(10).optional().default([]),
});

const updatePostSchema = z.object({
  caption: z.string().max(2000).optional(),
  visibility: z.enum(['public', 'followers', 'private']).optional(),
  media: z.array(mediaItemSchema).max(10).optional(),
});

const commentSchema = z.object({
  content: z.string().min(1).max(1000),
});

const updateCommentSchema = z.object({
  content: z.string().min(1).max(1000),
});

router.post('/media', authMiddleware, postRateLimiter(), uploadPostMedia.single('media'), postController.uploadPostMedia);

router.post('/', authMiddleware, postRateLimiter(), validate(createPostSchema), postController.createPost);
router.get('/feed', authMiddleware, validate(paginationSchema, 'query'), postController.getFeed);
router.get('/public', optionalAuth, validate(paginationSchema, 'query'), postController.getPublicFeed);
router.get('/me', authMiddleware, validate(paginationSchema, 'query'), postController.getMyPosts);
router.get('/user/:username', optionalAuth, validate(paginationSchema, 'query'), postController.getUserPosts);
router.get('/:postId', optionalAuth, postController.getPostById);
router.patch('/:postId', authMiddleware, postRateLimiter(), validate(updatePostSchema), postController.updatePost);
router.delete('/:postId', authMiddleware, postRateLimiter(), postController.deletePost);

router.post('/:postId/like', authMiddleware, postRateLimiter(), postController.likePost);
router.delete('/:postId/like', authMiddleware, postRateLimiter(), postController.unlikePost);

router.post('/:postId/comments', authMiddleware, postRateLimiter(), validate(commentSchema), postController.addComment);
router.get('/:postId/comments', optionalAuth, validate(paginationSchema, 'query'), postController.getComments);

router.post('/:postId/bookmark', authMiddleware, postRateLimiter(), postController.bookmarkPost);
router.delete('/:postId/bookmark', authMiddleware, postRateLimiter(), postController.removeBookmark);

export default router;
