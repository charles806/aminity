import { Schema, model } from 'mongoose';

const mediaSchema = new Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, default: '' },
    type: { type: String, enum: ['image', 'video'], default: 'image' },
  },
  { _id: false }
);

const statusSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ['text', 'image', 'video'],
      required: true,
    },
    content: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    media: {
      type: mediaSchema,
      default: null,
    },
    visibility: {
      type: String,
      enum: ['public', 'followers', 'private'],
      default: 'public',
    },
    isDeleted: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

statusSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
statusSchema.index({ userId: 1, isDeleted: 1, expiresAt: 1, createdAt: 1 });
statusSchema.index({ visibility: 1, isDeleted: 1, expiresAt: 1 });

export default model('Status', statusSchema);