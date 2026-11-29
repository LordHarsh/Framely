import { Request, Response } from 'express';

interface Channel {
  id: string;
  channelName: string;
  logoUrl?: string;
  category?: string;
}

const NTV_API = 'https://ntv.st/api/get-channels';
const PAGE_SIZE = 50;

// In-memory cache so we only hit ntv.st once per server restart (or TTL)
let cachedChannels: Channel[] | null = null;
let cacheExpiry = 0;
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

async function loadChannels(): Promise<Channel[]> {
  const now = Date.now();
  if (cachedChannels && now < cacheExpiry) return cachedChannels;

  // Fetch all pages until we get a partial page
  const all: Channel[] = [];
  let offset = 0;
  while (true) {
    const url = `${NTV_API}?limit=${PAGE_SIZE}&offset=${offset}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`ntv.st returned HTTP ${res.status}`);
    const data = await res.json();
    const rawList: any[] = Array.isArray(data) ? data : (data.channels ?? data.data ?? []);
    rawList.forEach((c: any) => {
      all.push({
        id: String(c.channel_id ?? c.id),
        channelName: c.channel_name ?? c.name ?? c.channelName ?? '',
        logoUrl: (c.channel_image || c.logo || c.logoUrl) || undefined,
        category: c.category,
      });
    });
    if (rawList.length < PAGE_SIZE) break;
    offset += rawList.length;
  }

  cachedChannels = all;
  cacheExpiry = now + CACHE_TTL_MS;
  return all;
}

export async function liveScheduleHandler(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=86400');

  try {
    const channels = await loadChannels();
    return res.json(channels);
  } catch (err: any) {
    console.error('[live-schedule] Load failed:', err.message);
    return res.status(500).json({ error: 'Failed to load channels', details: err.message });
  }
}
