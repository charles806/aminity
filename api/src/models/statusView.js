import { Schema, model } from 'mongoose';

const statusViewSchema = new Schema(
  {
    statusId: {
      type: Schema.Types.ObjectId,
      ref: 'Status',
      required: true,
    },
    viewerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    viewedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

statusViewSchema.index({ statusId: 1, viewerId: 1 }, { unique: true });
statusViewSchema.index({ statusId: 1 });

export default model('StatusView', statusViewSchema);