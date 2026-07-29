import { Schema, model } from 'mongoose';

const profileSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      minlength: 3,
      maxlength: 30,
    },
    displayName: {
      type: String,
      trim: true,
      minlength: 2,
      maxlength: 50,
    },
    bio: {
      type: String,
      default: '',
      maxlength: 160,
    },
    avatar: {
      type: String,
      default: '',
    },
    coverPhoto: {
      type: String,
      default: '',
    },
    website: {
      type: String,
      default: '',
    },
    location: {
      type: String,
      default: '',
      maxlength: 100,
    },
    hasBlueTick: {
      type: Boolean,
      default: false,
    },
    sellerProfileId: {
      type: Schema.Types.ObjectId,
      ref: 'SellerProfile',
    },
    followersCount: {
      type: Number,
      default: 0,
    },
    followingCount: {
      type: Number,
      default: 0,
    },
    postsCount: {
      type: Number,
      default: 0,
    },
    profileVisibility: {
      type: String,
      enum: ['public', 'followers', 'private'],
      default: 'public',
    },
    allowMessagesFrom: {
      type: String,
      enum: ['everyone', 'followers', 'contacts', 'nobody'],
      default: 'everyone',
    },
    allowCallsFrom: {
      type: String,
      enum: ['everyone', 'followers', 'contacts', 'nobody'],
      default: 'everyone',
    },
  },
  { timestamps: true }
);

profileSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.__v;
  return obj;
};

export default model('Profile', profileSchema);
