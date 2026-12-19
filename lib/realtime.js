import { EventEmitter } from 'events';
import connectDB from './mongodb.js';
import RealtimeEvent from '../models/RealtimeEvent.js';

// Global singleton EventEmitter for instant same-process SSE delivery
const globalForRealtime = globalThis;
if (!globalForRealtime.__kalakartRealtimeEmitter) {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);
  globalForRealtime.__kalakartRealtimeEmitter = emitter;
}

export const realtimeEmitter = globalForRealtime.__kalakartRealtimeEmitter;

/**
 * Emit a real-time event both in-memory (instant local push)
 * and to MongoDB RealtimeEvent (cross-instance serverless sync).
 */
export async function emitRealtimeEvent({ type, channels = ['public'], payload = {} }) {
  const uniqueChannels = Array.from(
    new Set((Array.isArray(channels) ? channels : [channels]).filter(Boolean).map(String))
  );
  if (uniqueChannels.length === 0) uniqueChannels.push('public');

  const timestamp = Date.now();
  let eventId = `${timestamp}_${Math.random().toString(36).slice(2, 9)}`;

  try {
    await connectDB();
    const doc = await RealtimeEvent.create({
      type,
      channels: uniqueChannels,
      payload,
      createdAt: new Date(timestamp),
    });
    eventId = doc._id.toString();
  } catch (err) {
    console.error('RealtimeEvent persist error (non-fatal):', err.message);
  }

  const eventRecord = {
    id: eventId,
    type,
    channels: uniqueChannels,
    payload,
    createdAt: timestamp,
  };

  realtimeEmitter.emit('event', eventRecord);
  return eventRecord;
}
