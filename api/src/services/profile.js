import Profile from '../models/profile.js';
import User from '../models/user.js';
import cloudinary from '../config/cloudinary.js';
import ApiError from '../utils/ApiError.js';

async function ensureProfileExists(userId) {
  let profile = await Profile.findOne({ userId });
  if (profile) return profile;

  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, 'User not found');

  profile = await Profile.create({
    userId: user._id,
    username: user.username,
    displayName: user.displayName || `${user.firstName} ${user.lastName}`.trim(),
    bio: user.bio || '',
    avatar: user.avatar || '',
    hasBlueTick: user.hasBlueTick || false,
    sellerProfileId: user.sellerProfileId || undefined,
    followersCount: user.followersCount || 0,
    followingCount: user.followingCount || 0,
    postsCount: user.postsCount || 0,
  });

  return profile;
}

export async function getMyProfile(userId) {
  const profile = await ensureProfileExists(userId);
  return profile;
}

export async function updateProfile(userId, data) {
  await ensureProfileExists(userId);

  const updates = {};
  const allowedFields = ['username', 'displayName', 'bio', 'website', 'location'];

  for (const field of allowedFields) {
    if (data[field] !== undefined) {
      updates[field] = data[field];
    }
  }

  if (updates.username) {
    const existing = await Profile.findOne({
      username: updates.username.toLowerCase(),
      userId: { $ne: userId },
    });
    if (existing) {
      throw new ApiError(409, 'Username already taken');
    }
    await User.findByIdAndUpdate(userId, { username: updates.username.toLowerCase() });
  }

  const profile = await Profile.findOneAndUpdate({ userId }, updates, {
    new: true,
    runValidators: true,
  });

  if (!profile) throw new ApiError(404, 'Profile not found');
  return profile;
}

export async function getPublicProfile(targetUserId) {
  const profile = await Profile.findOne({ userId: targetUserId });
  if (!profile) throw new ApiError(404, 'Profile not found');

  if (profile.profileVisibility === 'private') {
    throw new ApiError(404, 'Profile not found');
  }

  return profile;
}

export async function searchProfiles(query) {
  if (!query || query.trim().length < 1) {
    throw new ApiError(400, 'Search query is required');
  }

  const regex = new RegExp(query.trim(), 'i');

  const profiles = await Profile.find({
    $or: [{ username: regex }, { displayName: regex }],
    profileVisibility: 'public',
  })
    .select('username displayName avatar bio followersCount')
    .limit(20)
    .lean();

  return profiles;
}

export async function uploadAvatar(userId, file) {
  if (!file) throw new ApiError(400, 'No file provided');

  const profile = await ensureProfileExists(userId);

  const b64 = Buffer.from(file.buffer).toString('base64');
  const dataUri = `data:${file.mimetype};base64,${b64}`;

  const result = await cloudinary.uploader.upload(dataUri, {
    folder: 'amity/avatars',
    width: 400,
    height: 400,
    crop: 'fill',
    gravity: 'face',
  });

  profile.avatar = result.secure_url;
  await profile.save();

  return profile;
}

export async function deleteAvatar(userId) {
  const profile = await ensureProfileExists(userId);

  if (profile.avatar) {
    const publicId = extractPublicId(profile.avatar, 'amity/avatars');
    if (publicId) {
      await cloudinary.uploader.destroy(publicId);
    }
  }

  profile.avatar = '';
  await profile.save();

  return profile;
}

export async function uploadCover(userId, file) {
  if (!file) throw new ApiError(400, 'No file provided');

  const profile = await ensureProfileExists(userId);

  const b64 = Buffer.from(file.buffer).toString('base64');
  const dataUri = `data:${file.mimetype};base64,${b64}`;

  const result = await cloudinary.uploader.upload(dataUri, {
    folder: 'amity/covers',
    width: 1200,
    height: 400,
    crop: 'fill',
  });

  profile.coverPhoto = result.secure_url;
  await profile.save();

  return profile;
}

export async function deleteCover(userId) {
  const profile = await ensureProfileExists(userId);

  if (profile.coverPhoto) {
    const publicId = extractPublicId(profile.coverPhoto, 'amity/covers');
    if (publicId) {
      await cloudinary.uploader.destroy(publicId);
    }
  }

  profile.coverPhoto = '';
  await profile.save();

  return profile;
}

export async function updatePrivacy(userId, data) {
  const profile = await ensureProfileExists(userId);

  const allowed = ['profileVisibility', 'allowMessagesFrom', 'allowCallsFrom'];
  for (const field of allowed) {
    if (data[field] !== undefined) {
      profile[field] = data[field];
    }
  }

  await profile.save();
  return profile;
}

function extractPublicId(url, folder) {
  try {
    const parts = url.split('/');
    const file = parts[parts.length - 1];
    const publicId = file.split('.')[0];
    return `${folder}/${publicId}`;
  } catch {
    return null;
  }
}
