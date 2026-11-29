import React, { useEffect, useState, useRef, useCallback, memo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Navbar from '../components/Navbar';
import { Play, Search, Tv, X, Loader2 } from 'lucide-react';
import { LiveChannel } from '../store/useAppStore';

const NTV_API = 'https://ntv.st/api/get-channels';
const PAGE_SIZE = 50;

const ChannelCard = memo<{ channel: LiveChannel; onSelect: (c: LiveChannel) => void }>(
  function ChannelCard({ channel, onSelect }) {
  const [imgError, setImgError] = useState(false);
  const handleClick = useCallback(() => onSelect(channel), [onSelect, channel]);

  return (
    <button
      onClick={handleClick}
      className="card-appear group relative aspect-video rounded-lg overflow-hidden cursor-pointer bg-white/5 border border-white/5 hover:border-white/20 hover:bg-white/10 transition-colors duration-150 text-left"
    >
      {channel.logoUrl && !imgError ? (
        <>
          <div className="absolute inset-0 bg-black/60 flex items-center justify-center p-3">
            <img
              src={channel.logoUrl}
              alt={channel.channelName}
              onError={() => setImgError(true)}
              className="max-h-full max-w-full object-contain drop-shadow-lg"
            />
          </div>
          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
            <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center">
              <Play className="w-4 h-4 text-white ml-0.5" />
            </div>
          </div>
        </>
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-2 gap-1.5">
          <div className="w-8 h-8 rounded-full bg-white/10 group-hover:bg-white/20 flex items-center justify-center transition">
            <Play className="w-4 h-4 text-white ml-0.5" />
          </div>
          <p className="text-white text-[11px] font-medium text-center leading-tight line-clamp-2 px-1">
            {channel.channelName}
          </p>
        </div>
      )}

      {channel.logoUrl && !imgError && (
        <div className="absolute bottom-0 left-0 right-0 p-1.5 bg-gradient-to-t from-black/80 to-transparent opacity-0 group-hover:opacity-100 transition-opacity">
          <p className="text-white text-[10px] font-medium text-center line-clamp-1">{channel.channelName}</p>
        </div>
      )}

      <div className="absolute top-1.5 right-1.5 flex items-center gap-1 bg-red-600/80 rounded-full px-1.5 py-0.5">
        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
        <span className="text-[9px] font-bold text-white uppercase tracking-wide">Live</span>
      </div>
    </button>
  );
});

interface ChannelPlayerModalProps {
  channel: LiveChannel;
  onClose: () => void;
}

const ChannelPlayerModal: React.FC<ChannelPlayerModalProps> = ({ channel, onClose }) => {
  const [embedUrl, setEmbedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const resolveEmbed = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        id: channel.id,
        name: channel.channelName,
      });
      if (channel.server) params.set('server', channel.server);
      if (channel.channelCode) params.set('code', channel.channelCode);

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
  }, [channel]);

  useEffect(() => {
    resolveEmbed();
  }, [resolveEmbed]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" />

      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 10 }}
        transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
        onClick={e => e.stopPropagation()}
        className="relative w-full max-w-4xl bg-[#111] border border-white/10 rounded-2xl overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            <span className="text-xs font-bold tracking-widest text-red-500 uppercase">Live</span>
            <span className="text-white font-semibold text-sm ml-1">{channel.channelName}</span>
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-white transition p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Player — ntv.st embed */}
        <div className="w-full aspect-video bg-black flex items-center justify-center">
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
              title={channel.channelName}
              className="w-full h-full"
            />
          ) : null}
        </div>
      </motion.div>
    </motion.div>
  );
};

const LiveTV: React.FC = () => {
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedChannel, setSelectedChannel] = useState<LiveChannel | null>(null);

  const [channels, setChannels] = useState<LiveChannel[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadingRef = useRef(false);
  // Keep latest values accessible inside the IntersectionObserver without re-registering
  const offsetRef = useRef(0);
  const hasMoreRef = useRef(true);
  const queryRef = useRef('');

  // Ref to the latest fetchPage so the sentinel observer can call it without deps
  const fetchPageRef = useRef<(offset: number, query: string) => void>(() => {});

  // Callback ref — re-attaches the IntersectionObserver whenever the sentinel node mounts/unmounts
  const observerRef = useRef<IntersectionObserver | null>(null);
  const sentinelRef = useCallback((node: HTMLDivElement | null) => {
    if (observerRef.current) {
      observerRef.current.disconnect();
      observerRef.current = null;
    }
    if (!node) return;
    observerRef.current = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMoreRef.current && !loadingRef.current) {
          fetchPageRef.current(offsetRef.current, queryRef.current);
        }
      },
      { rootMargin: '0px 0px 1500px 0px' }
    );
    observerRef.current.observe(node);
  }, []); // stable — reads everything through refs

  // Sync refs whenever state changes
  useEffect(() => { offsetRef.current = offset; }, [offset]);
  useEffect(() => { hasMoreRef.current = hasMore; }, [hasMore]);
  useEffect(() => { queryRef.current = debouncedQuery; }, [debouncedQuery]);

  // Debounce search input (400 ms)
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedQuery(searchQuery), 400);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [searchQuery]);

  // Reset list when query changes
  useEffect(() => {
    setChannels([]);
    setOffset(0);
    offsetRef.current = 0;
    setHasMore(true);
    hasMoreRef.current = true;
    setError(null);
    loadingRef.current = false;
  }, [debouncedQuery]);

  const fetchPage = useCallback(async (currentOffset: number, query: string) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(currentOffset) });
      if (query.trim()) params.set('q', query.trim().replace(/\s+/g, '+'));
      const res = await fetch(`${NTV_API}?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const rawList: any[] = Array.isArray(data) ? data : (data.channels ?? data.data ?? []);
      const mapped: LiveChannel[] = rawList.map((c: any) => ({
        id: String(c.channel_id ?? c.id),
        channelName: c.channel_name ?? c.name ?? c.channelName ?? '',
        slug: String(c.channel_id ?? c.id),
        logoUrl: (c.channel_image || c.logo || c.logoUrl) || undefined,
        category: c.category,
        country: c.country,
        server: c.server,
        channelCode: c.channel_code,
      }));

      const nextOffset = currentOffset + mapped.length;
      const more = typeof data.has_more === 'boolean' ? data.has_more : mapped.length === PAGE_SIZE;

      setChannels(prev => currentOffset === 0 ? mapped : [...prev, ...mapped]);
      setOffset(nextOffset);
      offsetRef.current = nextOffset;
      setHasMore(more);
      hasMoreRef.current = more;
    } catch (err: any) {
      setError(err.message || 'Failed to load channels');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  // Keep fetchPageRef pointing at the latest fetchPage
  fetchPageRef.current = fetchPage;

  // Initial fetch when query is settled
  useEffect(() => {
    fetchPage(0, debouncedQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery]);



  return (
    <div
      className="relative min-h-screen bg-[#141414]"
      style={{
        backgroundImage: 'linear-gradient(to bottom, rgba(80,10,10,0.45) 0px, rgba(20,20,20,1) 500px)',
        backgroundRepeat: 'no-repeat',
      }}
    >
      <Navbar />

      <main className="relative z-10 pt-24 md:pt-32 px-4 md:px-14 pb-24">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div className="flex items-center gap-3">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse flex-shrink-0" />
            <h1 className="text-2xl md:text-3xl font-bold text-white">Live TV</h1>
            {channels.length > 0 && (
              <span className="text-gray-500 text-sm">({channels.length}{hasMore ? '+' : ''})</span>
            )}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
            <input
              type="text"
              placeholder="Search channels…"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full bg-white/5 border border-white/10 text-white rounded-full py-2 pl-9 pr-4 text-sm placeholder:text-gray-500 focus:outline-none focus:border-white/30 transition"
            />
          </div>
        </div>

        {error && (
          <div className="bg-red-900/20 border border-red-500/40 rounded-lg p-4 mb-6 text-red-300 text-sm">
            {error}
          </div>
        )}

        {channels.length === 0 && loading ? (
          /* Skeleton placeholders on first load */
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {[...Array(24)].map((_, i) => (
              <div key={i} className="aspect-video bg-white/5 animate-pulse rounded-lg" />
            ))}
          </div>
        ) : channels.length > 0 ? (
          <>
            <div
              className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3"
            >
              {channels.map((channel) => (
                <ChannelCard
                  key={`${channel.id}-${channel.slug}`}
                  channel={channel}
                  onSelect={setSelectedChannel}
                />
              ))}
            </div>

            <div
              ref={sentinelRef}
              className="invisible h-0 overflow-hidden"
              aria-hidden="true"
            />

            {/* Loading spinner / end-of-list indicator */}
            <div className="flex justify-center pt-10 pb-4">
              {loading && channels.length > 0 && <Loader2 className="w-6 h-6 text-gray-500 animate-spin" />}
              {!hasMore && channels.length > 0 && (
                <p className="text-gray-600 text-xs">All channels loaded</p>
              )}
            </div>
          </>
        ) : (
          !loading && (
            <div className="flex flex-col items-center justify-center py-32 text-gray-600 gap-3">
              <Tv className="w-12 h-12 opacity-30" />
              <p className="text-base">
                {searchQuery ? `No channels matching "${searchQuery}"` : 'No channels available'}
              </p>
            </div>
          )
        )}
      </main>

      {/* Channel Player Modal */}
      <AnimatePresence>
        {selectedChannel && (
          <ChannelPlayerModal
            channel={selectedChannel}
            onClose={() => setSelectedChannel(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
};

export default LiveTV;
