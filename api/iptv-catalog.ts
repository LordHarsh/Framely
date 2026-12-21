import type { VercelRequest, VercelResponse } from '@vercel/node';
import { fetchFullIptvCatalog } from '../services/iptv.js';
import type { IptvCard, IptvCatalog, IptvChannel } from '../services/iptv.js';

// Channels in the first response: what a desktop first screen mounts (two pages of 60)
const FIRST_COUNT = 120;

// In-memory cache (Vercel serverless functions are short-lived, but this helps
// when the same warm instance handles multiple requests in quick succession).
let cachedCatalog: IptvCatalog | null = null;
let cacheExpiry = 0;
let pendingCatalog: Promise<IptvCatalog> | null = null;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

async function loadCatalog(): Promise<IptvCatalog> {
  if (cachedCatalog && Date.now() < cacheExpiry) return cachedCatalog;

  // Concurrent requests share one download and build
  if (!pendingCatalog) {
    pendingCatalog = fetchFullIptvCatalog().finally(() => {
      pendingCatalog = null;
    });
  }

  cachedCatalog = await pendingCatalog;
  cacheExpiry = Date.now() + CACHE_TTL_MS;
  return cachedCatalog;
}

function toCard(channel: IptvChannel): IptvCard {
  const { id, name, country, countryName, categories, logoUrl, bestQuality, searchText } = channel;
  return { id, name, country, countryName, categories, logoUrl, bestQuality, searchText };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const { channels, ...rest } = await loadCatalog();
    const { part, id } = req.query;

    if (part === 'channel') {
      const channel = channels.find((c) => c.id === id);
      if (!channel) return res.status(404).json({ error: 'Unknown channel' });

      res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
      return res.json(channel);
    }

    // The first channels are sent complete, so opening one needs no further request.
    // The rest of the index only carries what a card, the filters and the search read.
    const first = channels.slice(0, FIRST_COUNT);
    const cards = part === 'index' ? [...first, ...channels.slice(FIRST_COUNT).map(toCard)] : first;

    res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
    return res.json({ ...rest, totalChannels: channels.length, channels: cards });
  } catch (err: any) {
    console.error('[iptv-catalog] Load failed:', err.message);
    return res.status(500).json({ error: 'Failed to load IPTV catalogue', details: err.message });
  }
}
