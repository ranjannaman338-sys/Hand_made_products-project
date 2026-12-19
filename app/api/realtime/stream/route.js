import connectDB from '@/lib/mongodb';
import { verifyToken } from '@/lib/auth';
import User from '@/models/User';
import RealtimeEvent from '@/models/RealtimeEvent';
import { realtimeEmitter } from '@/lib/realtime';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function resolveAllowedChannels(req) {
  const channels = ['public'];
  try {
    const { searchParams } = new URL(req.url);
    let token = searchParams.get('token') || '';

    if (!token) {
      const authHeader = req.headers.get('authorization');
      if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.substring(7).trim();
      }
    }

    if (!token) {
      const cookieHeader = req.headers.get('cookie');
      if (cookieHeader) {
        const match = cookieHeader.match(/(?:^|;\s*)kalakart_token=([^;]+)/);
        if (match) token = decodeURIComponent(match[1]);
      }
    }

    if (token) {
      const decoded = verifyToken(token);
      if (decoded?.userId) {
        await connectDB();
        const user = await User.findById(decoded.userId).select('_id role isActive').lean();
        if (user && user.isActive) {
          const uid = user._id.toString();
          channels.push(`user:${uid}`);
          if (user.role === 'seller') {
            channels.push(`seller:${uid}`);
          }
          if (user.role === 'admin') {
            channels.push('admin');
            channels.push(`seller:${uid}`);
          }
        }
      }
    }
  } catch (err) {
    console.error('SSE channel resolution error:', err.message);
  }
  return channels;
}

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const sinceParam = parseInt(searchParams.get('since') || '0', 10);
  let lastCursor = Number.isFinite(sinceParam) && sinceParam > 0 ? sinceParam : Date.now();

  const allowedChannels = await resolveAllowedChannels(req);
  const allowedSet = new Set(allowedChannels);
  const encoder = new TextEncoder();

  let cleanup = null;

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const seenIds = new Set();

      const safeEnqueue = (chunk) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          doCleanup();
        }
      };

      const sendEvent = (ev) => {
        if (!ev || closed) return;
        const idStr = String(ev.id || ev._id || '');
        if (idStr && seenIds.has(idStr)) return;

        const evChannels = Array.isArray(ev.channels) ? ev.channels : [];
        if (!evChannels.some((ch) => allowedSet.has(ch))) return;

        if (idStr) {
          seenIds.add(idStr);
          if (seenIds.size > 500) {
            const first = seenIds.values().next().value;
            seenIds.delete(first);
          }
        }

        const ts = typeof ev.createdAt === 'number'
          ? ev.createdAt
          : new Date(ev.createdAt || Date.now()).getTime();
        if (ts > lastCursor) lastCursor = ts;

        const data = JSON.stringify({
          id: idStr,
          type: ev.type,
          channels: evChannels,
          payload: ev.payload || {},
          createdAt: ts,
        });

        safeEnqueue(`event: ${ev.type}\ndata: ${data}\n\n`);
      };

      // 1. Send initial handshake
      safeEnqueue(
        `event: connected\ndata: ${JSON.stringify({
          channels: allowedChannels,
          ts: Date.now(),
        })}\n\n`
      );

      // 2. Subscribe to in-memory emitter (instant <5ms local delivery)
      const onMemoryEvent = (ev) => sendEvent(ev);
      realtimeEmitter.on('event', onMemoryEvent);

      // 3. Catch up missed events & sync across serverless instances via MongoDB
      const syncFromDb = async () => {
        if (closed) return;
        try {
          await connectDB();
          const docs = await RealtimeEvent.find({
            channels: { $in: allowedChannels },
            createdAt: { $gt: new Date(lastCursor) },
          })
            .sort({ createdAt: 1 })
            .limit(50)
            .lean();

          for (const doc of docs) {
            sendEvent(doc);
          }
        } catch (err) {
          // Non-fatal; next interval or reconnect will recover
        }
      };

      // Initial catchup if client reconnected with ?since=
      if (sinceParam > 0) {
        await syncFromDb();
      }

      const dbPollTimer = setInterval(syncFromDb, 2000);
      const heartbeatTimer = setInterval(() => {
        safeEnqueue(`: ping ${Date.now()}\n\n`);
      }, 15000);

      // Gracefully recycle long-lived streams before serverless 60s limit
      const maxLifeTimer = setTimeout(() => {
        doCleanup();
        try {
          controller.close();
        } catch {}
      }, 50000);

      function doCleanup() {
        if (closed) return;
        closed = true;
        realtimeEmitter.off('event', onMemoryEvent);
        clearInterval(dbPollTimer);
        clearInterval(heartbeatTimer);
        clearTimeout(maxLifeTimer);
      }

      cleanup = doCleanup;

      if (req.signal) {
        req.signal.addEventListener('abort', () => {
          doCleanup();
          try {
            controller.close();
          } catch {}
        });
      }
    },
    cancel() {
      if (cleanup) cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
