import { Schema, model } from 'mongoose';
import bcrypt from 'bcrypt';

const userSchema = new Schema({
  firstName: { type: String, required: true, trim: true },
  lastName: { type: String, required: true, trim: true },
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  displayName: { type: String, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phoneNumber: { type: String, trim: true },
  avatar: { type: String, default: '' },
  bio: { type: String, default: '', maxlength: 500 },

  password: { type: String, required: true, minlength: 8, select: false },
  passwordChangedAt: Date,
  lastLogin: Date,

  isEmailVerified: { type: Boolean, default: false },
  isPhoneVerified: { type: Boolean, default: false },
  isVerifiedSeller: { type: Boolean, default: false },

  role: { type: String, enum: ['user', 'seller', 'admin', 'moderator'], default: 'user' },
  permissions: [{ type: String }],

  status: { type: String, enum: ['active', 'suspended', 'banned', 'pending'], default: 'pending' },
  isActive: { type: Boolean, default: true },
  isDeleted: { type: Boolean, default: false },
  deletedAt: Date,

  isPrivate: { type: Boolean, default: false },
  showLastSeen: { type: Boolean, default: true },
  showPhoneNumber: { type: Boolean, default: false },
  allowMessagesFrom: { type: String, enum: ['everyone', 'followers', 'nobody'], default: 'everyone' },

  isOnline: { type: Boolean, default: false },
  lastSeen: Date,

  hasBlueTick: { type: Boolean, default: false },
  blueTickType: { type: String, enum: ['business', 'creator', 'verified'] },
  blueTickExpiresAt: Date,
  verifiedAt: Date,

  sellerProfileId: { type: Schema.Types.ObjectId, ref: 'SellerProfile' },

  followersCount: { type: Number, default: 0 },
  followingCount: { type: Number, default: 0 },
  postsCount: { type: Number, default: 0 },
  productsCount: { type: Number, default: 0 },
  totalSales: { type: Number, default: 0 },

  language: { type: String, default: 'en' },
  theme: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
  notificationEnabled: { type: Boolean, default: true },

  twoFactorEnabled: { type: Boolean, default: false },
}, { timestamps: true });

userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 12);
  this.passwordChangedAt = new Date();
  return next();
});

userSchema.methods.comparePassword = async function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

userSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.password;
  return obj;
};

export default model('User', userSchema);
