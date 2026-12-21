export const IPTV_CHANNELS_URL = 'https://iptv-org.github.io/api/channels.json';
export const IPTV_STREAMS_URL = 'https://iptv-org.github.io/api/streams.json';
export const IPTV_LOGOS_URL = 'https://iptv-org.github.io/api/logos.json';
export const IPTV_CATALOG_URL = '/api/iptv-catalog';

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const FETCH_TIMEOUT_MS = 25000;

interface RawIptvChannel {
  id: string;
  name: string;
  alt_names?: string[];
  network?: string | null;
  owners?: string[];
  country?: string;
  categories?: string[];
  is_nsfw?: boolean;
  closed?: string | null;
  website?: string | null;
}

interface RawIptvStream {
  channel?: string | null;
  feed?: string | null;
  title?: string;
  url?: string;
  quality?: string | null;
  labels?: string[];
  user_agent?: string | null;
  referrer?: string | null;
}

interface RawIptvLogo {
  channel?: string;
  feed?: string | null;
  in_use?: boolean;
  tags?: string[];
  width?: number;
  height?: number;
  format?: string | null;
  url?: string;
}

export interface IptvStream {
  url: string;
  title: string;
  feed: string | null;
  quality: string | null;
  labels: string[];
  referrer: string | null;
  userAgent: string | null;
  requiresCustomHeaders: boolean;
  isGeoBlocked: boolean;
  isNot24x7: boolean;
}

export interface IptvChannel {
  id: string;
  name: string;
  altNames: string[];
  network: string | null;
  country: string;
  countryName: string;
  categories: string[];
  website: string | null;
  logoUrl?: string;
  streams: IptvStream[];
  bestQuality: string | null;
  hasPlayableStream: boolean;
  isAllGeoBlocked: boolean;
  searchText: string;
}

export interface IptvCategoryOption {
  id: string;
  label: string;
  count: number;
}

export interface IptvCountryOption {
  code: string;
  name: string;
  count: number;
}

export interface IptvCatalog {
  channels: IptvChannel[];
  categories: IptvCategoryOption[];
  countries: IptvCountryOption[];
  totalStreams: number;
  fetchedAt: number;
}

// What a channel card, the filters and the search read
export type IptvCard = Pick<
  IptvChannel,
  | 'id'
  | 'name'
  | 'country'
  | 'countryName'
  | 'categories'
  | 'logoUrl'
  | 'bestQuality'
  | 'searchText'
>;

// The catalogue as /api/iptv-catalog serves it: `channels` holds the first cards (part=first)
// or all of them (part=index), and `totalChannels` tells the two apart.
export interface IptvCatalogView extends Omit<IptvCatalog, 'channels'> {
  channels: IptvCard[];
  totalChannels: number;
}

type IptvCatalogPart = 'first' | 'index';

let cachedCatalog: IptvCatalogView | null = null;
const inflightPromises = new Map<IptvCatalogPart, Promise<IptvCatalogView>>();
const failedStreamUrls = new Set<string>();

export function markStreamFailed(url: string): void {
  failedStreamUrls.add(url);
}

export function isStreamFailed(url: string): boolean {
  return failedStreamUrls.has(url);
}

export function buildHlsProxyUrl(stream: Pick<IptvStream, 'url' | 'referrer' | 'userAgent'>): string {
  const params = new URLSearchParams({ url: stream.url });
  if (stream.referrer) params.set('referrer', stream.referrer);
  if (stream.userAgent) params.set('ua', stream.userAgent);
  return `/api/hls-proxy?${params.toString()}`;
}

const regionNames =
  typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'region' })
    : null;

const countryNameCache = new Map<string, string>();

export function getCountryName(code: string): string {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return 'Unknown';

  const cached = countryNameCache.get(normalized);
  if (cached) return cached;

  let name = normalized;
  if (regionNames) {
    try {
      name = regionNames.of(normalized) || normalized;
    } catch {
      name = normalized;
    }
  }
  countryNameCache.set(normalized, name);
  return name;
}

export function formatCategoryLabel(category: string): string {
  return category
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

// Prioritize Chrome-friendly H.264 resolutions (1080p/720p) over >1080p streams,
// which in iptv-org are disproportionately HEVC-only, high-bitrate test feeds, or broken.
function parseQualityRank(quality: string | null): number {
  if (!quality) return 450;
  const match = quality.match(/(\d{3,4})([pi]?)/i);
  if (!match) return 450;
  const height = Number(match[1]);
  const isInterlaced = match[2]?.toLowerCase() === 'i';

  if (height === 1080) return isInterlaced ? 780 : 900;
  if (height === 720) return isInterlaced ? 740 : 850;
  if (height === 576 || height === 540 || height === 504) return isInterlaced ? 620 : 700;
  if (height === 480) return isInterlaced ? 580 : 650;
  if (height === 360) return 500;
  if (height === 1440) return 400;
  if (height > 1440) return 300;
  return 250;
}

function scoreStream(stream: IptvStream): number {
  let score = 0;
  if (!stream.requiresCustomHeaders) score += 100000;
  if (!stream.isGeoBlocked) score += 10000;
  if (!stream.isNot24x7) score += 2000;
  score += parseQualityRank(stream.quality);
  return score;
}

function scoreLogo(logo: RawIptvLogo): number {
  let score = 0;
  if (logo.in_use) score += 1000;
  if (!logo.feed) score += 200;

  const format = (logo.format || '').toUpperCase();
  if (format === 'PNG' || format === 'SVG' || format === 'WEBP') score += 100;
  else if (format === 'AVIF') score += 50;
  else if (format === 'JPEG' || format === 'JPG') score += 10;

  const tags = (logo.tags || []).map((t) => t.toLowerCase());
  if (tags.includes('transparent')) score += 40;
  if (tags.includes('horizontal')) score += 30;
  if (tags.includes('white') || tags.includes('darkbackground') || tags.includes('dark-background')) {
    score += 25;
  }
  if (tags.includes('black')) score -= 35;

  const width = logo.width || 0;
  if (width >= 120 && width <= 1024) score += 20;
  else if (width > 1024) score += 10;

  return score;
}

function buildLogoMap(rawLogos: RawIptvLogo[]): Map<string, string> {
  const bestScores = new Map<string, number>();
  const logoMap = new Map<string, string>();

  for (const logo of rawLogos) {
    if (!logo.channel || !logo.url || !logo.url.startsWith('https://')) continue;
    const score = scoreLogo(logo);
    const prevScore = bestScores.get(logo.channel);
    if (prevScore === undefined || score > prevScore) {
      bestScores.set(logo.channel, score);
      logoMap.set(logo.channel, logo.url);
    }
  }

  return logoMap;
}

async function fetchJsonWithTimeout<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url} (HTTP ${res.status})`);
  }
  return res.json() as Promise<T>;
}

function buildCatalog(
  rawChannels: RawIptvChannel[],
  rawStreams: RawIptvStream[],
  rawLogos: RawIptvLogo[],
): IptvCatalog {
  const activeChannelMap = new Map<string, RawIptvChannel>();
  for (const channel of rawChannels) {
    if (!channel.id || !channel.name || channel.closed || channel.is_nsfw) continue;
    activeChannelMap.set(channel.id, channel);
  }

  const streamsByChannel = new Map<string, IptvStream[]>();
  const seenUrlsByChannel = new Map<string, Set<string>>();

  for (const raw of rawStreams) {
    if (!raw.channel || !activeChannelMap.has(raw.channel)) continue;
    if (typeof raw.url !== 'string') continue;

    const trimmedUrl = raw.url.trim();
    if (!trimmedUrl.startsWith('https://') || !trimmedUrl.toLowerCase().includes('.m3u8')) {
      continue;
    }

    let seenUrls = seenUrlsByChannel.get(raw.channel);
    if (!seenUrls) {
      seenUrls = new Set<string>();
      seenUrlsByChannel.set(raw.channel, seenUrls);
    }
    if (seenUrls.has(trimmedUrl)) continue;
    seenUrls.add(trimmedUrl);

    const labels = Array.isArray(raw.labels) ? raw.labels : [];
    const normalizedLabels = labels.map((l) => l.toLowerCase());
    const referrer = raw.referrer?.trim() || null;
    const userAgent = raw.user_agent?.trim() || null;

    const stream: IptvStream = {
      url: trimmedUrl,
      title: raw.title?.trim() || activeChannelMap.get(raw.channel)!.name,
      feed: raw.feed || null,
      quality: raw.quality?.trim() || null,
      labels,
      referrer,
      userAgent,
      requiresCustomHeaders: Boolean(referrer || userAgent),
      isGeoBlocked: normalizedLabels.includes('geo-blocked'),
      isNot24x7: normalizedLabels.includes('not 24/7'),
    };

    const existing = streamsByChannel.get(raw.channel);
    if (existing) existing.push(stream);
    else streamsByChannel.set(raw.channel, [stream]);
  }

  const logoMap = rawLogos.length > 0 ? buildLogoMap(rawLogos) : new Map<string, string>();
  const categoryCounts = new Map<string, number>();
  const countryCounts = new Map<string, number>();
  const channels: IptvChannel[] = [];
  let totalStreams = 0;

  for (const [channelId, streams] of streamsByChannel.entries()) {
    const raw = activeChannelMap.get(channelId);
    if (!raw || streams.length === 0) continue;

    streams.sort((a, b) => scoreStream(b) - scoreStream(a));
    totalStreams += streams.length;

    const country = (raw.country || '').trim().toUpperCase();
    const countryName = country ? getCountryName(country) : 'International';
    const categories = Array.isArray(raw.categories)
      ? raw.categories.map((c) => c.trim().toLowerCase()).filter(Boolean)
      : [];
    const altNames = Array.isArray(raw.alt_names)
      ? raw.alt_names.map((n) => n.trim()).filter(Boolean)
      : [];
    const website =
      typeof raw.website === 'string' && /^https?:\/\//i.test(raw.website.trim())
        ? raw.website.trim()
        : null;

    for (const cat of categories) {
      categoryCounts.set(cat, (categoryCounts.get(cat) || 0) + 1);
    }
    if (country) {
      countryCounts.set(country, (countryCounts.get(country) || 0) + 1);
    }

    const bestStream = streams[0];
    const searchParts = [
      raw.name,
      ...altNames,
      raw.network || '',
      country,
      countryName,
      ...categories,
    ];

    channels.push({
      id: channelId,
      name: raw.name.trim(),
      altNames,
      network: raw.network?.trim() || null,
      country,
      countryName,
      categories,
      website,
      logoUrl: logoMap.get(channelId),
      streams,
      bestQuality: bestStream.quality,
      hasPlayableStream: streams.some((s) => !s.requiresCustomHeaders),
      isAllGeoBlocked: streams.every((s) => s.isGeoBlocked),
      searchText: searchParts.join(' ').toLowerCase(),
    });
  }

  // Sort channels so immediately playable, non-geo-blocked, logo-backed HD channels surface first
  channels.sort((a, b) => {
    if (a.hasPlayableStream !== b.hasPlayableStream) return a.hasPlayableStream ? -1 : 1;
    if (a.isAllGeoBlocked !== b.isAllGeoBlocked) return a.isAllGeoBlocked ? 1 : -1;
    const aHasLogo = Boolean(a.logoUrl);
    const bHasLogo = Boolean(b.logoUrl);
    if (aHasLogo !== bHasLogo) return aHasLogo ? -1 : 1;
    const qualityDiff = parseQualityRank(b.bestQuality) - parseQualityRank(a.bestQuality);
    if (qualityDiff !== 0) return qualityDiff;
    return a.name.localeCompare(b.name);
  });

  const categories: IptvCategoryOption[] = Array.from(categoryCounts.entries())
    .map(([id, count]) => ({ id, label: formatCategoryLabel(id), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const countries: IptvCountryOption[] = Array.from(countryCounts.entries())
    .map(([code, count]) => ({ code, name: getCountryName(code), count }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    channels,
    categories,
    countries,
    totalStreams,
    fetchedAt: Date.now(),
  };
}

// Downloads the three iptv-org dumps and joins them. /api/iptv-catalog runs this on the server
// (cached there and on the CDN); the browser only runs it when that endpoint is unavailable.
export async function fetchFullIptvCatalog(): Promise<IptvCatalog> {
  const [channels, streams, logos] = await Promise.all([
    fetchJsonWithTimeout<RawIptvChannel[]>(IPTV_CHANNELS_URL),
    fetchJsonWithTimeout<RawIptvStream[]>(IPTV_STREAMS_URL),
    fetchJsonWithTimeout<RawIptvLogo[]>(IPTV_LOGOS_URL).catch(() => [] as RawIptvLogo[]),
  ]);

  return buildCatalog(channels, streams, logos);
}

// The server names countries with its runtime's ICU data, which can differ from the browser's
// (Node says "Hong Kong SAR China" where Chrome says "Hong Kong"). Name them here instead, so
// cards, the country list and search match what the in-browser build shows.
function withBrowserCountryName<T extends IptvCard>(card: T): T {
  if (!card.country) return card;
  const countryName = getCountryName(card.country);
  if (countryName === card.countryName) return card;

  // searchText joins name, alt names, network, code, country name and categories
  const code = card.country.toLowerCase();
  const serverPart = `${code} ${card.countryName.toLowerCase()}`;
  const at = card.searchText.lastIndexOf(serverPart);
  const searchText =
    at < 0
      ? card.searchText
      : `${card.searchText.slice(0, at)}${code} ${countryName.toLowerCase()}${card.searchText.slice(at + serverPart.length)}`;
  return { ...card, countryName, searchText };
}

function withBrowserCountryNames(view: IptvCatalogView): IptvCatalogView {
  return {
    ...view,
    channels: view.channels.map((card) => withBrowserCountryName(card)),
    countries: view.countries
      .map((option) => ({ ...option, name: getCountryName(option.code) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

async function fetchCatalogView(part: IptvCatalogPart): Promise<IptvCatalogView> {
  let view: IptvCatalogView;
  try {
    view = await fetchJsonWithTimeout<IptvCatalogView>(`${IPTV_CATALOG_URL}?part=${part}`);
    if (
      !Array.isArray(view.channels) ||
      !Array.isArray(view.countries) ||
      (part === 'index' && view.channels.length < view.totalChannels)
    ) {
      throw new Error(`Unexpected response from ${IPTV_CATALOG_URL}`);
    }
    view = withBrowserCountryNames(view);
  } catch {
    // No working endpoint (static hosting, a deployment without the function, an outage):
    // build the whole catalogue in the browser, as before.
    const catalog = await fetchFullIptvCatalog();
    view = { ...catalog, totalChannels: catalog.channels.length };
  }

  // The cache TTL counts from when this browser got the catalogue, not from the server's build
  return { ...view, fetchedAt: Date.now() };
}

export function getCachedIptvCatalog(): IptvCatalogView | null {
  if (cachedCatalog && Date.now() - cachedCatalog.fetchedAt < CACHE_TTL_MS) {
    return cachedCatalog;
  }
  return null;
}

// `full` asks for every card (part=index) instead of only the first ones (part=first)
export async function fetchIptvCatalog(force = false, full = false): Promise<IptvCatalogView> {
  const part: IptvCatalogPart = full ? 'index' : 'first';
  if (!force) {
    const fresh = getCachedIptvCatalog();
    if (fresh && (!full || fresh.channels.length >= fresh.totalChannels)) return fresh;
    const inflight = inflightPromises.get(part);
    if (inflight) return inflight;
  }

  const promise = (async () => {
    const catalog = await fetchCatalogView(part);
    cachedCatalog = catalog;
    return catalog;
  })();

  inflightPromises.set(part, promise);
  try {
    return await promise;
  } finally {
    if (inflightPromises.get(part) === promise) {
      inflightPromises.delete(part);
    }
  }
}

// A complete channel, with its streams in failover order, for the player
export async function fetchIptvChannel(card: IptvCard): Promise<IptvChannel> {
  // The first cards, and every card of a client-side build, are complete channels already
  if ('streams' in card) return card as IptvChannel;

  const channel = await fetchJsonWithTimeout<IptvChannel>(
    `${IPTV_CATALOG_URL}?part=channel&id=${encodeURIComponent(card.id)}`,
  );
  if (!Array.isArray(channel.streams)) {
    throw new Error(`Unexpected response from ${IPTV_CATALOG_URL}`);
  }
  return withBrowserCountryName(channel);
}
