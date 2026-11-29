import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

interface ChannelInfo {
  channelName: string;
  slug?: string;
  logoUrl: string | null;
  server?: string;
  channelCode?: string;
}

const WatchLive: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [channelInfo, setChannelInfo] = useState<ChannelInfo | null>(null);
  const [imgError, setImgError] = useState(false);
  const [embedUrl, setEmbedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    try {
      const stored = sessionStorage.getItem(`live-channel-${id}`);
      if (stored) setChannelInfo(JSON.parse(stored));
    } catch { /* ignore */ }
  }, [id]);

  const channelFromStore = useAppStore((s) => s.liveChannels.find((c) => c.id === id));

  const displayName = channelInfo?.channelName || channelFromStore?.channelName || `Channel ${id}`;
  const server = channelFromStore?.server || channelInfo?.server;
  const channelCode = channelFromStore?.channelCode || channelInfo?.channelCode;

  const resolveEmbed = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ id, name: displayName });
      if (server) params.set('server', server);
      if (channelCode) params.set('code', channelCode);

      const res = await fetch(`/api/live-embed?${params.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.embedUrl) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setEmbedUrl(data.embedUrl);
    } catch (err: any) {
      setError(err.message || 'Failed to load stream');
    } finally {
      setLoading(false);
    }
  }, [id, displayName, server, channelCode]);

  useEffect(() => {
    resolveEmbed();
  }, [resolveEmbed]);

  return (
    <div className="min-h-screen w-full bg-[#0a0a0a] text-white flex flex-col overflow-x-clip">

      {/* Header */}
      <div className="p-4 flex items-center justify-between">
        <button
          onClick={() => navigate('/live-tv')}
          className="text-white hover:text-gray-300 transition bg-white/10 backdrop-blur-md rounded-full p-2 hover:bg-white/20"
        >
          <ArrowLeft className="w-6 h-6" />
        </button>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            <span className="text-xs font-bold tracking-widest text-red-500 uppercase">Live</span>
          </div>
        </div>
      </div>

      {/* Player */}
      <div className="w-full max-w-6xl mx-auto aspect-video bg-black relative shadow-2xl overflow-hidden md:mt-4 md:rounded-2xl flex items-center justify-center">
        {loading ? (
          <Loader2 className="w-8 h-8 text-red-500 animate-spin" />
        ) : error ? (
          <div className="text-center p-6 space-y-3">
            <p className="text-red-400 text-sm">{error}</p>
            <button
              onClick={resolveEmbed}
              className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white text-xs font-medium rounded-lg transition cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : embedUrl ? (
          <iframe
            src={embedUrl}
            width="100%"
            height="100%"
            frameBorder="0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            title={displayName}
            className="absolute inset-0 w-full h-full"
          />
        ) : null}
      </div>

      {/* Info Section */}
      <div className="max-w-8xl mx-auto w-full p-6 md:p-8 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center gap-4">
          {channelInfo?.logoUrl && !imgError && (
            <div className="flex-shrink-0 w-16 h-16 bg-white/5 rounded-lg flex items-center justify-center p-2 border border-white/10">
              <img
                src={channelInfo.logoUrl}
                alt={displayName}
                onError={() => setImgError(true)}
                className="max-w-full max-h-full object-contain"
              />
            </div>
          )}

          <div className="flex-1">
            <h1 className="text-2xl md:text-5xl font-bold">{displayName}</h1>
          </div>
        </div>

        <p className="text-gray-500 text-xs leading-relaxed max-w-2xl">
          This is a live broadcast. Content may vary. If the stream is unavailable, try refreshing the page.
        </p>
      </div>
    </div>
  );
};

export default WatchLive;
