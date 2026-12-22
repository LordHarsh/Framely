import { useEffect, useState } from 'react';
import axios from 'axios';
import { Movie } from '../types';

const BATCH_SIZE = 20;
const BATCH_DELAY_MS = 50;
const MAX_CONCURRENT_REQUESTS = 3;

const backendUrl =
  import.meta.env.VITE_BACKEND_URL || (import.meta.env.PROD ? '' : 'http://localhost:3001');

// Maps "movie:123" / "tv:456" -> logo file_path, or null when TMDB confirmed no logo exists.
const logoCache = new Map<string, string | null>();
const pendingQueue = new Set<string>();
const inFlight = new Set<string>();
const listeners = new Map<string, Set<(logoPath: string | null) => void>>();

let flushTimer: ReturnType<typeof setTimeout> | null = null;
let activeRequests = 0;

function getLogoKey(movie: Movie): string {
  const mediaType = movie.media_type || (movie.name || movie.first_air_date ? 'tv' : 'movie');
  return `${mediaType}:${movie.id}`;
}

function getEmbeddedLogoPath(movie: Movie): string | null | undefined {
  const logos = movie.images?.logos;
  if (logos === undefined) return undefined;
  const preferred = logos.find((img) => img.iso_639_1 === 'en') || logos[0];
  return preferred?.file_path ?? null;
}

function notify(key: string, logoPath: string | null) {
  const subs = listeners.get(key);
  if (!subs) return;
  listeners.delete(key);
  subs.forEach((cb) => cb(logoPath));
}

function scheduleFlush() {
  if (flushTimer !== null || pendingQueue.size === 0 || activeRequests >= MAX_CONCURRENT_REQUESTS) {
    return;
  }
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushQueue();
  }, BATCH_DELAY_MS);
}

async function flushQueue() {
  while (pendingQueue.size > 0 && activeRequests < MAX_CONCURRENT_REQUESTS) {
    const batch = Array.from(pendingQueue).slice(0, BATCH_SIZE);
    batch.forEach((key) => {
      pendingQueue.delete(key);
      inFlight.add(key);
    });

    activeRequests++;
    void (async () => {
      try {
        const res = await axios.get<{
          logos?: Record<string, { file_path: string; iso_639_1: string | null } | null>;
        }>(`${backendUrl}/api/logos`, {
          params: { items: batch.join(',') },
          timeout: 15000,
        });
        const resolved = res.data?.logos || {};
        for (const key of batch) {
          if (Object.prototype.hasOwnProperty.call(resolved, key)) {
            const logoPath = resolved[key]?.file_path ?? null;
            logoCache.set(key, logoPath);
            notify(key, logoPath);
          } else {
            // Transient server-side failure for this item; fall back to text without caching null.
            notify(key, null);
          }
        }
      } catch {
        for (const key of batch) {
          notify(key, null);
        }
      } finally {
        batch.forEach((key) => inFlight.delete(key));
        activeRequests--;
        scheduleFlush();
      }
    })();
  }
}

function requestLogo(key: string, onResolved: (logoPath: string | null) => void): () => void {
  if (logoCache.has(key)) {
    onResolved(logoCache.get(key) ?? null);
    return () => {};
  }

  let subs = listeners.get(key);
  if (!subs) {
    subs = new Set();
    listeners.set(key, subs);
  }
  subs.add(onResolved);

  if (!inFlight.has(key)) {
    pendingQueue.add(key);
    scheduleFlush();
  }

  return () => {
    const currentSubs = listeners.get(key);
    if (!currentSubs) return;
    currentSubs.delete(onResolved);
    if (currentSubs.size === 0) {
      listeners.delete(key);
      pendingQueue.delete(key);
    }
  };
}

export function useTitleLogo(movie: Movie, enabled: boolean = true): string | null {
  const embedded = getEmbeddedLogoPath(movie);
  const key = getLogoKey(movie);
  const [fetched, setFetched] = useState<{ key: string; path: string | null } | null>(null);

  useEffect(() => {
    if (!enabled || embedded !== undefined || logoCache.has(key)) return;

    let cancelled = false;
    const cancel = requestLogo(key, (logoPath) => {
      if (!cancelled) {
        setFetched({ key, path: logoPath });
      }
    });

    return () => {
      cancelled = true;
      cancel();
    };
  }, [enabled, embedded, key]);

  if (!enabled) return null;
  if (embedded !== undefined) return embedded;
  if (logoCache.has(key)) return logoCache.get(key) ?? null;
  if (fetched && fetched.key === key) return fetched.path;
  return null;
}
