import multer from 'multer';
import ApiError from '../utils/ApiError.js';

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const AVATAR_MAX_SIZE = 2 * 1024 * 1024;
const COVER_MAX_SIZE = 5 * 1024 * 1024;

const storage = multer.memoryStorage();

function fileFilter(allowedTypes) {
  return function (_req, file, cb) {
    if (!allowedTypes.includes(file.mimetype)) {
      return cb(new ApiError(400, `Invalid file type. Allowed: ${allowedTypes.join(', ')}`));
    }
    cb(null, true);
  };
}

export const uploadAvatar = multer({
  storage,
  limits: { fileSize: AVATAR_MAX_SIZE },
  fileFilter: fileFilter(ALLOWED_TYPES),
});

export const uploadCover = multer({
  storage,
  limits: { fileSize: COVER_MAX_SIZE },
  fileFilter: fileFilter(ALLOWED_TYPES),
});

const POST_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/quicktime', 'video/x-msvideo'];
const POST_MEDIA_MAX_SIZE = 100 * 1024 * 1024;

export const uploadPostMedia = multer({
  storage,
  limits: { fileSize: POST_MEDIA_MAX_SIZE },
  fileFilter: fileFilter(POST_MEDIA_TYPES),
});
