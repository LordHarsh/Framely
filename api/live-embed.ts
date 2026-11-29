import type { VercelRequest, VercelResponse } from '@vercel/node';

const NTV_BASE = 'https://ntv.st';

function buildNtvChannelUrl(params: {
  id?: string;
  name?: string;
  server?: string;
  code?: string;
}): string | null {
  const id = (params.id || '').trim();
  const name = (params.name || '').trim();
  const server = (params.server || '').trim();
  const code = (params.code || '').trim();

  if (server === 'cdnlive' && name) {
    const slug = name.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9\-]/g, '');
    return `${NTV_BASE}/channel/titan/${slug}?code=${encodeURIComponent(code || 'us')}`;
  }
  if (server === 'scorpion' && name) {
    return `${NTV_BASE}/channel/scorpion/${encodeURIComponent(name)}`;
  }
  if (server === 'hesgoales' && name) {
    const slug = name.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9\-]/g, '');
    if (slug) return `${NTV_BASE}/channel/falcon/${slug}`;
  }
  if (id) {
    return `${NTV_BASE}/channel/phoenix/${encodeURIComponent(id)}`;
  }
  return null;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const id = typeof req.query.id === 'string' ? req.query.id : undefined;
  const name = typeof req.query.name === 'string' ? req.query.name : undefined;
  const server = typeof req.query.server === 'string' ? req.query.server : undefined;
  const code = typeof req.query.code === 'string' ? req.query.code : undefined;

  const targetUrl = buildNtvChannelUrl({ id, name, server, code });
  if (!targetUrl) {
    return res.status(400).json({ error: 'Missing channel parameters' });
  }

  try {
    const upstream = await fetch(targetUrl, {
      headers: {
        'User-Agent': (req.headers['user-agent'] as string) || 'Mozilla/5.0',
        'Accept': 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: `ntv.st returned HTTP ${upstream.status}` });
    }

    const html = await upstream.text();
    const match = html.match(/data-page="app"[^>]*>([^<]+)</);
    if (!match) {
      return res.status(502).json({ error: 'Could not locate channel metadata on ntv.st' });
    }

    const pageData = JSON.parse(decodeHtmlEntities(match[1]));
    const rawEmbedUrl = pageData?.props?.embedUrl;
    if (!rawEmbedUrl || typeof rawEmbedUrl !== 'string') {
      return res.status(404).json({ error: 'Embed URL not available for this channel' });
    }

    const embedUrl = new URL(rawEmbedUrl, NTV_BASE).toString();
    res.setHeader('Cache-Control', 'public, s-maxage=120');
    return res.json({ embedUrl });
  } catch (err: any) {
    console.error('[live-embed] Failed to resolve embed URL:', err.message);
    return res.status(502).json({ error: 'Failed to resolve embed URL', details: err.message });
  }
}
