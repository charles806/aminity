import * as profileService from '../services/profile.js';

export async function getMe(req, res, next) {
  try {
    const profile = await profileService.getMyProfile(req.user.id);
    res.json({ success: true, data: profile });
  } catch (err) {
    next(err);
  }
}

export async function updateMe(req, res, next) {
  try {
    const profile = await profileService.updateProfile(req.user.id, req.validatedBody);
    res.json({ success: true, data: profile });
  } catch (err) {
    next(err);
  }
}

export async function getPublicProfile(req, res, next) {
  try {
    const profile = await profileService.getPublicProfile(req.params.userId);
    res.json({ success: true, data: profile });
  } catch (err) {
    next(err);
  }
}

export async function search(req, res, next) {
  try {
    const profiles = await profileService.searchProfiles(req.validatedQuery?.q);
    res.json({ success: true, data: profiles });
  } catch (err) {
    next(err);
  }
}

export async function uploadAvatar(req, res, next) {
  try {
    const profile = await profileService.uploadAvatar(req.user.id, req.file);
    res.json({ success: true, data: profile });
  } catch (err) {
    next(err);
  }
}

export async function deleteAvatar(req, res, next) {
  try {
    const profile = await profileService.deleteAvatar(req.user.id);
    res.json({ success: true, data: profile });
  } catch (err) {
    next(err);
  }
}

export async function uploadCover(req, res, next) {
  try {
    const profile = await profileService.uploadCover(req.user.id, req.file);
    res.json({ success: true, data: profile });
  } catch (err) {
    next(err);
  }
}

export async function deleteCover(req, res, next) {
  try {
    const profile = await profileService.deleteCover(req.user.id);
    res.json({ success: true, data: profile });
  } catch (err) {
    next(err);
  }
}

export async function updatePrivacy(req, res, next) {
  try {
    const profile = await profileService.updatePrivacy(req.user.id, req.validatedBody);
    res.json({ success: true, data: profile });
  } catch (err) {
    next(err);
  }
}
