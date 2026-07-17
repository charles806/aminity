import * as authService from '../services/auth.js';

export async function register(req, res, next) {
  try {
    const result = await authService.register(req.validatedBody);
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function verifyOtp(req, res, next) {
  try {
    const result = await authService.verifyOtp(req.validatedBody.email, req.validatedBody.otp);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function login(req, res, next) {
  try {
    const ip = req.ip || req.connection.remoteAddress;
    const userAgent = req.headers['user-agent'] || '';
    const result = await authService.login(req.validatedBody.email, req.validatedBody.password, ip, userAgent);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function refresh(req, res, next) {
  try {
    const result = await authService.refreshAccessToken(req.validatedBody.refreshToken);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function logout(req, res, next) {
  try {
    const result = await authService.logout(req.validatedBody.accessToken, req.validatedBody.refreshToken);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function forgotPassword(req, res, next) {
  try {
    const result = await authService.forgotPassword(req.validatedBody.email);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export async function resetPassword(req, res, next) {
  try {
    const result = await authService.resetPassword(
      req.validatedBody.email,
      req.validatedBody.otp,
      req.validatedBody.password
    );
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}
