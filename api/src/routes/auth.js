import { Router } from 'express';
import { z } from 'zod';
import * as authController from '../controllers/auth.js';
import validate from '../middleware/validate.js';
import { loginRateLimiter, otpRateLimiter } from '../middleware/rateLimiter.js';

const router = Router();

const registerSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(50),
  lastName: z.string().trim().min(1, 'Last name is required').max(50),
  username: z.string().trim().min(3, 'Username must be at least 3 characters').max(30)
    .regex(/^[a-zA-Z0-9_]+$/, 'Username can only contain letters, numbers, and underscores'),
  email: z.string().email('Invalid email').toLowerCase(),
  phoneNumber: z.string().optional(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

const verifyOtpSchema = z.object({
  email: z.string().email().toLowerCase(),
  otp: z.string().length(6, 'OTP must be 6 digits').regex(/^\d{6}$/, 'OTP must be numeric'),
});

const loginSchema = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required'),
});

const logoutSchema = z.object({
  accessToken: z.string().min(1, 'Access token is required'),
  refreshToken: z.string().min(1, 'Refresh token is required'),
});

const forgotPasswordSchema = z.object({
  email: z.string().email().toLowerCase(),
});

const resetPasswordSchema = z.object({
  email: z.string().email().toLowerCase(),
  otp: z.string().length(6).regex(/^\d{6}$/),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

router.post('/register', otpRateLimiter(), validate(registerSchema), authController.register);
router.post('/verify-otp', otpRateLimiter(), validate(verifyOtpSchema), authController.verifyOtp);
router.post('/login', loginRateLimiter(), validate(loginSchema), authController.login);
router.post('/refresh', validate(refreshSchema), authController.refresh);
router.post('/logout', validate(logoutSchema), authController.logout);
router.post('/forgot-password', otpRateLimiter(), validate(forgotPasswordSchema), authController.forgotPassword);
router.post('/reset-password', otpRateLimiter(), validate(resetPasswordSchema), authController.resetPassword);


export default router;
