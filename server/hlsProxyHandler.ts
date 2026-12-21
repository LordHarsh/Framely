import type { Request, Response } from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 12000;
const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_SEGMENT_BYTES = 15 * 1024 * 1024; // 15 MB

const STRIP_RESPONSE_HEADERS = new Set([
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-allow-headers',
  'access-control-allow-methods',
  'access-control-expose-headers',
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'content-security-policy',
  'content-security-policy-report-only',
  'x-frame-options',
  'cross-origin-embedder-policy',
  'cross-origin-opener-policy',
  'cross-origin-resource-policy',
  'set-cookie',
]);

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // current, RFC1918, loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 192 && b === 0) return true; // IETF protocol / TEST-NET-1
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true; // benchmark / TEST-NET-2
  if (a === 203 && b === 0) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice(7);
    if (net.isIPv4(mapped)) return isPrivateIPv4(mapped);
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      return isPrivateIPv4(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
    }
    return true;
  }
  if (/^f[cd][0-9a-f]{2}:/.test(normalized)) return true; // unique local fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(normalized)) return true; // link-local fe80::/10
  if (normalized.startsWith('ff')) return true; // multicast
  return false;
}

function isPrivateIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true;
}

async function assertSafeTargetUrl(rawUrl: string): Promise<URL> {
  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }

  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new Error('Unsupported URL protocol');
  }
  if (target.username || target.password) {
    throw new Error('Credentials in URL are not allowed');
  }

  const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Host is not allowed');
  }

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) throw new Error('Private IP addresses are not allowed');
    return target;
  }

  const records = await dns.lookup(hostname, { all: true });
  if (!records.length || records.some((r) => isPrivateIp(r.address))) {
    throw new Error('Target resolves to a disallowed address');
  }

  return target;
}

function sanitizeHeaderValue(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\r\n]+/g, '').trim();
  if (!cleaned || cleaned.length > maxLength) return null;
  return cleaned;
}

function sanitizeReferrer(value: unknown): string | null {
  const cleaned = sanitizeHeaderValue(value, 512);
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function buildProxyUrl(targetUrl: string, referrer: string | null, ua: string | null): string {
  const params = new URLSearchParams({ url: targetUrl });
  if (referrer) params.set('referrer', referrer);
  if (ua) params.set('ua', ua);
  return `/api/hls-proxy?${params.toString()}`;
}

function rewritePlaylist(
  rawText: string,
  baseUrl: string,
  referrer: string | null,
  ua: string | null,
): string {
  const lines = rawText.split(/\r?\n/);
  const output: string[] = [];

  for (const rawLine of lines) {
    let line = rawLine;
    const trimmed = line.trim();

    if (!trimmed) {
      output.push(line);
      continue;
    }

    // Repair malformed HLS tags missing their leading "#" (e.g. "EXT-X-VERSION:6")
    if (/^EXT-X-[A-Z0-9-]+:/i.test(trimmed)) {
      line = `#${trimmed}`;
      output.push(
        line.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
          try {
            const absolute = new URL(uri, baseUrl).toString();
            return `URI="${buildProxyUrl(absolute, referrer, ua)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        }),
      );
      continue;
    }

    if (trimmed.startsWith('#')) {
      output.push(
        line.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
          try {
            const absolute = new URL(uri, baseUrl).toString();
            return `URI="${buildProxyUrl(absolute, referrer, ua)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        }),
      );
      continue;
    }

    try {
      const absolute = new URL(trimmed, baseUrl).toString();
      output.push(buildProxyUrl(absolute, referrer, ua));
    } catch {
      output.push(line);
    }
  }

  return output.join('\n');
}

async function fetchWithValidatedRedirects(
  initialUrl: string,
  method: string,
  headers: Record<string, string>,
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await assertSafeTargetUrl(currentUrl);
    const response = await fetch(safeUrl.toString(), {
      method,
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return { response, finalUrl: safeUrl.toString() };
      }
      if (hop === MAX_REDIRECTS) {
        throw new Error('Too many redirects');
      }
      currentUrl = new URL(location, safeUrl.toString()).toString();
      continue;
    }

    return { response, finalUrl: safeUrl.toString() };
  }

  throw new Error('Too many redirects');
}

async function readBodyWithLimit(response: globalThis.Response, maxBytes: number): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error('Upstream response too large');
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

export async function hlsProxyHandler(req: Request, res: Response) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Accept, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  if (!rawUrl) {
    return res.status(400).json({ error: 'Missing ?url= parameter' });
  }

  const referrer = sanitizeReferrer(req.query.referrer);
  const ua =
    sanitizeHeaderValue(req.query.ua, 256) ||
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  const requestHeaders: Record<string, string> = {
    'User-Agent': ua,
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  if (referrer) {
    requestHeaders['Referer'] = referrer;
  }
  if (typeof req.headers.range === 'string') {
    requestHeaders['Range'] = req.headers.range;
  }

  try {
    const { response: upstream, finalUrl } = await fetchWithValidatedRedirects(
      rawUrl,
      req.method,
      requestHeaders,
    );

    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: `Upstream returned HTTP ${upstream.status}` });
    }

    if (req.method === 'HEAD') {
      res.status(upstream.status);
      upstream.headers.forEach((value, key) => {
        if (!STRIP_RESPONSE_HEADERS.has(key.toLowerCase())) {
          try {
            res.setHeader(key, value);
          } catch {
            /* ignore invalid header */
          }
        }
      });
      return res.end();
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const isPlaylistHint =
      contentType.includes('mpegurl') ||
      contentType.includes('x-m3u') ||
      /\.m3u8?(\?|$)/i.test(finalUrl);

    if (isPlaylistHint) {
      const body = await readBodyWithLimit(upstream, MAX_PLAYLIST_BYTES);
      const text = body.toString('utf8');
      const trimmedStart = text.trimStart();

      if (!trimmedStart.startsWith('#EXTM3U')) {
        return res.status(502).json({ error: 'Upstream did not return a valid HLS playlist' });
      }

      const rewritten = rewritePlaylist(text, finalUrl, referrer, sanitizeHeaderValue(req.query.ua, 256));
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).send(rewritten);
    }

    // fetch() decodes Content-Encoding, so the upstream length only fits an identity body
    const length = upstream.headers.has('content-encoding')
      ? null
      : upstream.headers.get('content-length');
    if (Number(length) > MAX_SEGMENT_BYTES) {
      await upstream.body?.cancel();
      throw new Error('Upstream response too large');
    }

    const reader = upstream.body?.getReader();
    // Stop pulling from the origin once the viewer is gone or the response was cut
    res.on('close', () => reader?.cancel().catch(() => {}));
    if (res.destroyed) await reader?.cancel();
    // A failure before the first chunk is still answered with JSON by the catch below
    let chunk = await reader?.read();

    res.status(upstream.status);
    upstream.headers.forEach((value, key) => {
      if (!STRIP_RESPONSE_HEADERS.has(key.toLowerCase())) {
        try {
          res.setHeader(key, value);
        } catch {
          /* ignore invalid header */
        }
      }
    });
    res.setHeader('Cache-Control', 'public, max-age=30');
    // res.send(buffer) used to fill in both
    if (!res.getHeader('content-type')) res.setHeader('Content-Type', 'application/octet-stream');
    if (length) res.setHeader('Content-Length', length);

    // Relay chunks as they arrive. Writes do not wait for a slow viewer, so the origin is still
    // read within FETCH_TIMEOUT_MS and at most one copy of the segment waits in memory
    let sent = 0;
    while (chunk && !chunk.done) {
      sent += chunk.value.byteLength;
      if (sent > MAX_SEGMENT_BYTES) throw new Error('Upstream response too large');
      res.write(chunk.value);
      chunk = await reader?.read();
    }
    return res.end();
  } catch (err: unknown) {
    // Part of a segment already went out, so the only signal left is a cut connection
    if (res.headersSent) return res.destroy();
    const message = err instanceof Error ? err.message : 'Failed to proxy HLS stream';
    const isBadRequest =
      message.includes('Invalid URL') ||
      message.includes('not allowed') ||
      message.includes('Unsupported URL');
    return res.status(isBadRequest ? 403 : 502).json({ error: message });
  }
}
