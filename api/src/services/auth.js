import User from '../models/user.js';
import UserSession from '../models/session.js';
import ApiError from '../utils/ApiError.js';
import { signAccessToken, signRefreshToken, verifyAccessToken, verifyRefreshToken, getTokenExpiry, decodeToken } from '../utils/jwt.js';
import { generateOtp } from '../utils/otp.js';
import {
  storeOtp,
  verifyOtp as verifyRedisOtp,
  deleteOtp,
  blacklistToken,
  checkRateLimit,
  resetRateLimit,
} from './redisClient.js';
import bcrypt from 'bcrypt';
import env from '../config/env.js';

const RATE_LIMIT_WINDOW = 900;
const LOGIN_MAX_ATTEMPTS = 5;
const OTP_MAX_ATTEMPTS = 3;

export async function register({ firstName, lastName, username, email, phoneNumber, password }) {
  const existing = await User.findOne({
    $or: [{ email: email.toLowerCase() }, { username: username.toLowerCase() }],
  });
  if (existing) {
    if (existing.email === email.toLowerCase()) {
      throw new ApiError(409, 'Email already registered');
    }
    throw new ApiError(409, 'Username already taken');
  }

  const permissions = getDefaultPermissions('user');

  const user = await User.create({
    firstName,
    lastName,
    username,
    displayName: `${firstName} ${lastName}`,
    email,
    phoneNumber,
    password,
    permissions,
    status: 'pending',
  });

  const otp = generateOtp();
  await storeOtp(email, otp);
  console.log(`[MOCK OTP] OTP for ${email}: ${otp}`);

  return sanitizeUser(user);
}

export async function verifyOtp(email, otp) {
  const otpKey = `otp:${email.toLowerCase()}`;
  const { allowed } = await checkRateLimit(otpKey, OTP_MAX_ATTEMPTS, RATE_LIMIT_WINDOW);
  if (!allowed) {
    throw new ApiError(429, 'Too many OTP attempts. Try again later.');
  }

  const valid = await verifyRedisOtp(email, otp);
  if (!valid) {
    throw new ApiError(400, 'Invalid or expired OTP');
  }

  const user = await User.findOne({ email: email.toLowerCase() });
  if (!user) {
    throw new ApiError(404, 'User not found');
  }

  user.isEmailVerified = true;
  user.status = 'active';
  await user.save();

  resetRateLimit(otpKey);

  return sanitizeUser(user);
}

export async function login(email, password, ip, userAgent) {
  const rateKey = `login:${email.toLowerCase()}`;
  const { allowed, remaining, ttl } = await checkRateLimit(rateKey, LOGIN_MAX_ATTEMPTS, RATE_LIMIT_WINDOW);
  if (!allowed) {
    const err = new ApiError(429, 'Too many login attempts. Try again later.');
    err.retryAfter = ttl;
    throw err;
  }

  const user = await User.findOne({ email: email.toLowerCase() }).select('+password');
  if (!user) {
    throw new ApiError(401, 'Invalid email or password');
  }

  if (user.isDeleted) {
    throw new ApiError(401, 'Account has been deleted');
  }

  if (user.status === 'suspended' || user.status === 'banned') {
    throw new ApiError(403, `Account is ${user.status}`);
  }

  const isMatch = await user.comparePassword(password);
  if (!isMatch) {
    if (remaining <= 1) {
      resetRateLimit(rateKey);
    }
    throw new ApiError(401, 'Invalid email or password');
  }

  resetRateLimit(rateKey);

  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);
  const decodedRefresh = verifyRefreshToken(refreshToken);

  await UserSession.create({
    userId: user._id,
    refreshToken: await bcrypt.hash(refreshToken, 10),
    ip,
    userAgent,
    deviceInfo: userAgent || '',
    expiresAt: new Date(decodedRefresh.exp * 1000),
  });

  user.lastLogin = new Date();
  user.isOnline = true;
  user.lastSeen = new Date();
  await user.save();

  return {
    user: sanitizeUser(user),
    accessToken,
    refreshToken,
  };
}

export async function refreshAccessToken(refreshToken) {
  let decoded;
  try {
    decoded = verifyRefreshToken(refreshToken);
  } catch {
    throw new ApiError(401, 'Invalid or expired refresh token');
  }

  const sessions = await UserSession.find({
    userId: decoded.sub,
    isRevoked: false,
    expiresAt: { $gt: new Date() },
  });

  let matchedSession = null;
  for (const session of sessions) {
    const isMatch = await bcrypt.compare(refreshToken, session.refreshToken);
    if (isMatch) {
      matchedSession = session;
      break;
    }
  }

  if (!matchedSession) {
    throw new ApiError(401, 'Refresh token has been revoked or expired');
  }

  const user = await User.findById(decoded.sub);
  if (!user || user.isDeleted) {
    throw new ApiError(401, 'User not found');
  }

  if (user.status === 'suspended' || user.status === 'banned') {
    throw new ApiError(403, `Account is ${user.status}`);
  }

  const newAccessToken = signAccessToken(user);

  return { accessToken: newAccessToken };
}

export async function logout(accessToken, refreshToken) {
  const exp = getTokenExpiry(accessToken);
  let jti = null;

  try {
    const decoded = verifyAccessToken(accessToken);
    jti = decoded.jti;
  } catch {
    const decoded = decodeToken(accessToken);
    jti = decoded?.jti || null;
  }

  if (jti && exp) {
    await blacklistToken(jti, exp);
  }

  try {
    const decodedRefresh = verifyRefreshToken(refreshToken);
    if (decodedRefresh.sub) {
      const sessions = await UserSession.find({
        userId: decodedRefresh.sub,
        isRevoked: false,
      });
      for (const session of sessions) {
        const isMatch = await bcrypt.compare(refreshToken, session.refreshToken);
        if (isMatch) {
          session.isRevoked = true;
          await session.save();
          break;
        }
      }

      await User.findByIdAndUpdate(decodedRefresh.sub, {
        isOnline: false,
        lastSeen: new Date(),
      });
    }
  } catch {
    return { message: 'Logged out successfully' };
  }

  return { message: 'Logged out successfully' };
}

export async function forgotPassword(email) {
  const user = await User.findOne({ email: email.toLowerCase() });
  if (!user) {
    throw new ApiError(404, 'No account found with this email');
  }

  const otp = generateOtp();
  await storeOtp(email, otp);
  console.log(`[MOCK OTP] Password reset OTP for ${email}: ${otp}`);

  return { message: 'If the email exists, an OTP has been sent' };
}

export async function resetPassword(email, otp, newPassword) {
  const otpKey = `otp:${email.toLowerCase()}`;
  const { allowed } = await checkRateLimit(otpKey, OTP_MAX_ATTEMPTS, RATE_LIMIT_WINDOW);
  if (!allowed) {
    throw new ApiError(429, 'Too many OTP attempts. Try again later.');
  }

  const valid = await verifyRedisOtp(email, otp);
  if (!valid) {
    throw new ApiError(400, 'Invalid or expired OTP');
  }

  if (newPassword.length < 8) {
    throw new ApiError(400, 'Password must be at least 8 characters');
  }

  const user = await User.findOne({ email: email.toLowerCase() }).select('+password');
  if (!user) {
    throw new ApiError(404, 'User not found');
  }

  user.password = newPassword;
  await user.save();

  await UserSession.updateMany(
    { userId: user._id, isRevoked: false },
    { isRevoked: true }
  );

  resetRateLimit(otpKey);

  return { message: 'Password reset successfully' };
}

function sanitizeUser(user) {
  return {
    _id: user._id,
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    displayName: user.displayName,
    email: user.email,
    phoneNumber: user.phoneNumber,
    avatar: user.avatar,
    bio: user.bio,
    role: user.role,
    permissions: user.permissions,
    status: user.status,
    isEmailVerified: user.isEmailVerified,
    isPhoneVerified: user.isPhoneVerified,
    isVerifiedSeller: user.isVerifiedSeller,
    isActive: user.isActive,
    isPrivate: user.isPrivate,
    hasBlueTick: user.hasBlueTick,
    blueTickType: user.blueTickType,
    followersCount: user.followersCount,
    followingCount: user.followingCount,
    postsCount: user.postsCount,
    productsCount: user.productsCount,
    totalSales: user.totalSales,
    isOnline: user.isOnline,
    lastSeen: user.lastSeen,
    language: user.language,
    theme: user.theme,
    notificationEnabled: user.notificationEnabled,
    twoFactorEnabled: user.twoFactorEnabled,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function getDefaultPermissions(role) {
  switch (role) {
    case 'admin':
      return ['products:create', 'products:edit', 'products:delete', 'users:read', 'users:write', 'system:admin'];
    case 'moderator':
      return ['products:create', 'products:edit', 'products:delete', 'users:read'];
    case 'seller':
      return ['products:create', 'products:edit', 'products:delete'];
    default:
      return [];
  }
}
