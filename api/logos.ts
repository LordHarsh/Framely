import type { VercelRequest, VercelResponse } from '@vercel/node';
import axios from 'axios';
import https from 'https';

const tmdbAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 24,
  family: 4,
  timeout: 10000,
});

const TMDB_READ_ACCESS_TOKEN =
  process.env.TMDB_READ_ACCESS_TOKEN || process.env.TMDB_API_KEY || process.env.VITE_TMDB_API_KEY;
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';

const MAX_ITEMS_PER_REQUEST = 40;
const FETCH_CONCURRENCY = 12;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 5000;

export interface TitleLogo {
  file_path: string;
  iso_639_1: string | null;
}

const logoCache = new Map<string, { logo: TitleLogo | null; expiresAt: number }>();

function getCachedLogo(key: string): { hit: boolean; logo: TitleLogo | null } {
  const entry = logoCache.get(key);
  if (!entry) return { hit: false, logo: null };
  if (Date.now() > entry.expiresAt) {
    logoCache.delete(key);
    return { hit: false, logo: null };
  }
  return { hit: true, logo: entry.logo };
}

function setCachedLogo(key: string, logo: TitleLogo | null) {
  if (logoCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = logoCache.keys().next().value;
    if (oldestKey) logoCache.delete(oldestKey);
  }
  logoCache.set(key, { logo, expiresAt: Date.now() + CACHE_TTL_MS });
}

function pickUsedLogo(logos: any[] = []): TitleLogo | null {
  const picked = logos.find((l) => l.iso_639_1 === 'en') || logos[0];
  if (!picked?.file_path) return null;
  return { file_path: picked.file_path, iso_639_1: picked.iso_639_1 ?? null };
}

function parseItemsParam(raw: unknown): Array<{ key: string; type: 'movie' | 'tv'; id: number }> {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const seen = new Set<string>();
  const parsed: Array<{ key: string; type: 'movie' | 'tv'; id: number }> = [];

  for (const token of raw.split(',')) {
    const trimmed = token.trim();
    const match = trimmed.match(/^(movie|tv):(\d+)$/);
    if (!match) continue;
    const type = match[1] as 'movie' | 'tv';
    const id = Number(match[2]);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const key = `${type}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    parsed.push({ key, type, id });
    if (parsed.length >= MAX_ITEMS_PER_REQUEST) break;
  }

  return parsed;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!TMDB_READ_ACCESS_TOKEN) {
    return res.status(500).json({ error: 'TMDB Read Access Token not configured' });
  }

  const items = parseItemsParam(req.query.items);
  if (items.length === 0) {
    return res.status(200).json({ logos: {} });
  }

  const logos: Record<string, TitleLogo | null> = {};
  const toFetch: Array<{ key: string; type: 'movie' | 'tv'; id: number }> = [];

  for (const item of items) {
    const cached = getCachedLogo(item.key);
    if (cached.hit) {
      logos[item.key] = cached.logo;
    } else {
      toFetch.push(item);
    }
  }

  let hadTransientFailure = false;
  let nextIndex = 0;

  const workers = Array.from({ length: Math.min(FETCH_CONCURRENCY, toFetch.length) }, async () => {
    while (nextIndex < toFetch.length) {
      const current = toFetch[nextIndex++];
      try {
        const response = await axios.get(`${TMDB_BASE_URL}/${current.type}/${current.id}/images`, {
          headers: { Authorization: `Bearer ${TMDB_READ_ACCESS_TOKEN}` },
          httpsAgent: tmdbAgent,
          timeout: 8000,
        });
        const logo = pickUsedLogo(response.data?.logos);
        setCachedLogo(current.key, logo);
        logos[current.key] = logo;
      } catch (err: any) {
        if (err?.response?.status === 404) {
          setCachedLogo(current.key, null);
          logos[current.key] = null;
        } else {
          hadTransientFailure = true;
        }
      }
    }
  });

  await Promise.all(workers);

  if (hadTransientFailure) {
    res.setHeader('Cache-Control', 'no-store');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');
  }

  return res.status(200).json({ logos });
}
