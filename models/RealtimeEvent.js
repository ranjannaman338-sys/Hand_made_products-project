import mongoose from 'mongoose';

const realtimeEventSchema = new mongoose.Schema({
  type: {
    type: String,
    required: true,
    index: true,
  },
  channels: {
    type: [String],
    default: ['public'],
    index: true,
  },
  payload: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: 3600, // Auto-expire after 1 hour
  },
});

realtimeEventSchema.index({ channels: 1, createdAt: 1 });

export default mongoose.models.RealtimeEvent ||
  mongoose.model('RealtimeEvent', realtimeEventSchema);
