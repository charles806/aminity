import { Schema, model } from 'mongoose';

const VALID_TRANSITIONS = {
  initiated: ['ringing', 'failed'],
  ringing: ['accepted', 'rejected', 'cancelled', 'missed', 'failed'],
  accepted: ['ended', 'failed'],
  rejected: [],
  cancelled: [],
  ended: [],
  missed: [],
  failed: [],
};

const callSchema = new Schema(
  {
    callerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    receiverId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    type: {
      type: String,
      enum: ['voice', 'video'],
      required: true,
    },
    status: {
      type: String,
      enum: ['initiated', 'ringing', 'accepted', 'rejected', 'cancelled', 'ended', 'missed', 'failed'],
      default: 'initiated',
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    answeredAt: {
      type: Date,
      default: null,
    },
    endedAt: {
      type: Date,
      default: null,
    },
    duration: {
      type: Number,
      default: 0,
    },
    endReason: {
      type: String,
      enum: ['caller_ended', 'receiver_ended', 'rejected', 'cancelled', 'timeout', 'connection_failed'],
      default: null,
    },
  },
  { timestamps: true }
);

callSchema.index({ callerId: 1, createdAt: -1 });
callSchema.index({ receiverId: 1, createdAt: -1 });
callSchema.index({ status: 1 });

callSchema.statics.isValidTransition = function (fromStatus, toStatus) {
  const allowed = VALID_TRANSITIONS[fromStatus];
  if (!allowed) return false;
  return allowed.includes(toStatus);
};

callSchema.statics.TERMINAL_STATES = ['rejected', 'cancelled', 'ended', 'missed', 'failed'];
callSchema.statics.ACTIVE_STATES = ['initiated', 'ringing', 'accepted'];

export default model('Call', callSchema);
