import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { useAuth } from './AuthContext';
import toast from 'react-hot-toast';

const RealtimeContext = createContext(null);

const REALTIME_EVENT_TYPES = [
  'order:created',
  'order:updated',
  'product:updated',
  'seller:updated',
  'category:updated',
  'coupon:updated',
  'user:updated',
  'review:created',
];

export function RealtimeProvider({ children }) {
  const { user, token, isSeller, isAdmin, refreshUser } = useAuth();
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState(null);

  const subscribersRef = useRef(new Set());
  const seenIdsRef = useRef(new Set());
  const lastCursorRef = useRef(Date.now());
  const userRef = useRef({ user, isSeller, isAdmin, refreshUser });

  useEffect(() => {
    userRef.current = { user, isSeller, isAdmin, refreshUser };
  }, [user, isSeller, isAdmin, refreshUser]);

  const subscribe = useCallback((eventTypes, handler) => {
    const types = Array.isArray(eventTypes) ? eventTypes : [eventTypes];
    const entry = { types, handler };
    subscribersRef.current.add(entry);
    return () => {
      subscribersRef.current.delete(entry);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return;
    }

    let es = null;
    let reconnectTimer = null;
    let closed = false;

    const dispatchEvent = (rawEvent) => {
      try {
        const parsed = JSON.parse(rawEvent.data);
        if (parsed.id && seenIdsRef.current.has(parsed.id)) return;
        if (parsed.id) {
          seenIdsRef.current.add(parsed.id);
          if (seenIdsRef.current.size > 300) {
            const first = seenIdsRef.current.values().next().value;
            seenIdsRef.current.delete(first);
          }
        }

        if (parsed.createdAt && parsed.createdAt > lastCursorRef.current) {
          lastCursorRef.current = parsed.createdAt;
        }

        setLastEvent(parsed);

        // Role-aware live notifications
        const { user: currUser, isSeller: currSeller, isAdmin: currAdmin, refreshUser: doRefresh } = userRef.current;
        const channels = Array.isArray(parsed.channels) ? parsed.channels : [];
        const uid = currUser?._id;

        if (parsed.type === 'order:created') {
          if (currSeller && uid && channels.includes(`seller:${uid}`)) {
            toast.success('New customer order received in your workshop!');
          } else if (currAdmin && channels.includes('admin')) {
            toast.success(`New order placed (₹${Number(parsed.payload?.totalAmount || 0).toLocaleString('en-IN')})`);
          }
        } else if (parsed.type === 'order:updated') {
          if (uid && channels.includes(`user:${uid}`) && !currAdmin) {
            const statusLabel = (parsed.payload?.orderStatus || 'UPDATED').replace(/_/g, ' ');
            toast.success(`Live Order Update: ${statusLabel}`);
          }
        } else if (parsed.type === 'seller:updated') {
          const action = parsed.payload?.action;
          if (currAdmin && (action === 'applied' || action === 'reapplied')) {
            toast.success(`New artisan application: ${parsed.payload?.shopName || 'Studio'}`);
          } else if (uid && channels.includes(`user:${uid}`) && action === 'approved') {
            toast.success('Congratulations! Your artisan studio has been approved!');
            if (doRefresh) doRefresh();
          } else if (uid && channels.includes(`user:${uid}`) && (action === 'rejected' || action === 'suspended')) {
            if (doRefresh) doRefresh();
          }
        } else if (parsed.type === 'user:updated' && uid && parsed.payload?.userId === uid) {
          if (doRefresh) doRefresh();
        }

        subscribersRef.current.forEach((entry) => {
          if (entry.types.includes('*') || entry.types.includes(parsed.type)) {
            try {
              entry.handler(parsed);
            } catch (err) {
              console.error('Realtime subscriber error:', err);
            }
          }
        });
      } catch (err) {
        console.error('Failed to parse SSE payload:', err);
      }
    };

    const connect = () => {
      if (closed) return;
      const params = new URLSearchParams();
      params.set('since', String(lastCursorRef.current));
      if (token) params.set('token', token);

      es = new EventSource(`/api/realtime/stream?${params.toString()}`);

      es.addEventListener('connected', () => {
        if (!closed) setConnected(true);
      });

      REALTIME_EVENT_TYPES.forEach((type) => {
        es.addEventListener(type, dispatchEvent);
      });

      es.onerror = () => {
        if (closed) return;
        setConnected(false);
        if (es) {
          es.close();
          es = null;
        }
        reconnectTimer = setTimeout(connect, 2500);
      };
    };

    connect();

    return () => {
      closed = true;
      setConnected(false);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (es) es.close();
    };
  }, [token, user?._id, user?.role]);

  return (
    <RealtimeContext.Provider value={{ connected, lastEvent, subscribe }}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime() {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    return {
      connected: false,
      lastEvent: null,
      subscribe: () => () => {},
    };
  }
  return ctx;
}

export function useRealtimeEvent(eventTypes, handler) {
  const { subscribe } = useRealtime();
  const handlerRef = useRef(handler);

  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  const typesKey = Array.isArray(eventTypes) ? eventTypes.join(',') : String(eventTypes);

  useEffect(() => {
    const types = typesKey.split(',').filter(Boolean);
    return subscribe(types, (ev) => {
      if (handlerRef.current) handlerRef.current(ev);
    });
  }, [typesKey, subscribe]);
}
