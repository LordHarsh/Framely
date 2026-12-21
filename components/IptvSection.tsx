import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { ChevronLeft, ChevronRight, Globe, Loader2, Play, Search, Tv, X } from 'lucide-react';
import {
  IptvCard,
  IptvCatalogView,
  IptvChannel,
  fetchIptvCatalog,
  fetchIptvChannel,
  getCachedIptvCatalog,
} from '../services/iptv';
import IptvPlayerModal from './IptvPlayerModal';

const PAGE_SIZE = 60;

const IptvChannelCard = memo<{ channel: IptvCard; onSelect: (c: IptvCard) => void }>(
  function IptvChannelCard({ channel, onSelect }) {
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
                alt={channel.name}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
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
              {channel.name}
            </p>
          </div>
        )}

        {channel.logoUrl && !imgError && (
          <div className="absolute bottom-0 left-0 right-0 p-1.5 bg-gradient-to-t from-black/85 to-transparent opacity-0 group-hover:opacity-100 transition-opacity">
            <p className="text-white text-[10px] font-medium text-center line-clamp-1">
              {channel.name}
            </p>
          </div>
        )}

        <div className="absolute top-1.5 left-1.5 flex items-center gap-1">
          {channel.country && (
            <span className="bg-black/70 text-gray-200 text-[9px] font-semibold px-1.5 py-0.5 rounded uppercase tracking-wide">
              {channel.country}
            </span>
          )}
          {channel.bestQuality && (
            <span className="bg-black/70 text-white/90 text-[9px] font-semibold px-1.5 py-0.5 rounded">
              {channel.bestQuality}
            </span>
          )}
        </div>

        <div className="absolute top-1.5 right-1.5 flex items-center gap-1 bg-red-600/80 rounded-full px-1.5 py-0.5">
          <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
          <span className="text-[9px] font-bold text-white uppercase tracking-wide">Live</span>
        </div>
      </button>
    );
  },
);

const IptvSection: React.FC = () => {
  const [catalog, setCatalog] = useState<IptvCatalogView | null>(() => getCachedIptvCatalog());
  const [loading, setLoading] = useState(() => !getCachedIptvCatalog());
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedCountry, setSelectedCountry] = useState('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selectedChannel, setSelectedChannel] = useState<IptvChannel | null>(null);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openRequestRef = useRef(0);
  const visibleCountRef = useRef(PAGE_SIZE);
  const filteredLengthRef = useRef(0);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const categoryScrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateCategoryScrollState = useCallback(() => {
    const el = categoryScrollRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    updateCategoryScrollState();
    const el = categoryScrollRef.current;
    if (!el) return;

    el.addEventListener('scroll', updateCategoryScrollState, { passive: true });
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(updateCategoryScrollState)
        : null;
    resizeObserver?.observe(el);
    window.addEventListener('resize', updateCategoryScrollState);

    return () => {
      el.removeEventListener('scroll', updateCategoryScrollState);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updateCategoryScrollState);
    };
  }, [catalog?.categories, updateCategoryScrollState]);

  const scrollCategories = useCallback((direction: 'left' | 'right') => {
    const el = categoryScrollRef.current;
    if (!el) return;
    const distance = Math.max(240, Math.round(el.clientWidth * 0.65));
    el.scrollBy({ left: direction === 'left' ? -distance : distance, behavior: 'smooth' });
  }, []);

  const loadCatalog = useCallback(async (force = false, full = false) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchIptvCatalog(force, full);
      setCatalog(data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load IPTV-org channels';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!getCachedIptvCatalog()) {
      loadCatalog(false);
    }
  }, [loadCatalog]);

  // Debounce search input (250ms)
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedQuery(searchQuery.trim().toLowerCase()), 250);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [searchQuery]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    visibleCountRef.current = PAGE_SIZE;
  }, [debouncedQuery, selectedCategory, selectedCountry]);

  const hasActiveFilters =
    searchQuery.trim().length > 0 || selectedCategory !== 'all' || selectedCountry !== 'all';

  // The first response only carries the first cards. Whatever they cannot answer (a filter,
  // a search, scrolling past them) waits for the full index.
  const isPartial = !!catalog && catalog.channels.length < catalog.totalChannels;
  const awaitingIndex =
    isPartial && (selectedCategory !== 'all' || selectedCountry !== 'all' || debouncedQuery !== '');
  const needsIndex =
    isPartial && (awaitingIndex || hasActiveFilters || visibleCount > catalog.channels.length);

  // Runs again when more cards are asked for, so "Load more" retries a failed load
  useEffect(() => {
    if (needsIndex) loadCatalog(false, true);
  }, [needsIndex, visibleCount, loadCatalog]);

  // Focusing a control announces a filter or a search: start loading the index early
  const preloadIndex = isPartial ? () => loadCatalog(false, true) : undefined;

  const filteredChannels = useMemo(() => {
    if (!catalog || awaitingIndex) return [];
    return catalog.channels.filter((channel) => {
      if (selectedCategory !== 'all' && !channel.categories.includes(selectedCategory)) {
        return false;
      }
      if (selectedCountry !== 'all' && channel.country !== selectedCountry) {
        return false;
      }
      if (debouncedQuery && !channel.searchText.includes(debouncedQuery)) {
        return false;
      }
      return true;
    });
  }, [catalog, awaitingIndex, selectedCategory, selectedCountry, debouncedQuery]);

  const visibleChannels = useMemo(
    () => filteredChannels.slice(0, visibleCount),
    [filteredChannels, visibleCount],
  );

  // Without filters the number of matches is known before the full index is
  const matchCount = isPartial && !awaitingIndex ? catalog.totalChannels : filteredChannels.length;
  const hasMore = visibleCount < matchCount;
  // Scrolling past the first cards also waits for the full index: say so instead of offering "Load more"
  const awaitingMore = isPartial && !error && visibleChannels.length < Math.min(visibleCount, matchCount);

  useEffect(() => {
    visibleCountRef.current = visibleCount;
    filteredLengthRef.current = matchCount;
  }, [visibleCount, matchCount]);

  const sentinelRef = useCallback((node: HTMLDivElement | null) => {
    if (observerRef.current) {
      observerRef.current.disconnect();
      observerRef.current = null;
    }
    if (!node) return;

    observerRef.current = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && visibleCountRef.current < filteredLengthRef.current) {
          setVisibleCount((prev) => {
            const next = Math.min(prev + PAGE_SIZE, filteredLengthRef.current);
            visibleCountRef.current = next;
            return next;
          });
        }
      },
      { rootMargin: '0px 0px 1200px 0px' },
    );
    observerRef.current.observe(node);
  }, []);

  // Only the first cards carry their streams: any other channel is fetched before the player opens
  const openChannel = useCallback(async (card: IptvCard) => {
    const request = ++openRequestRef.current;
    try {
      const channel = await fetchIptvChannel(card);
      // A later click wins over a slow earlier one
      if (request === openRequestRef.current) setSelectedChannel(channel);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load IPTV-org channels');
    }
  }, []);

  const resetFilters = () => {
    setSearchQuery('');
    setDebouncedQuery('');
    setSelectedCategory('all');
    setSelectedCountry('all');
  };

  return (
    <section aria-label="IPTV-org Global Channels" className="space-y-6">
      {/* Sub-header & controls */}
      <div className="flex flex-col gap-4" onFocus={preloadIndex}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="text-lg font-semibold text-white">Global Channels</h2>
            {catalog && (
              <span className="text-gray-400 text-xs">
                {awaitingIndex ? '…' : matchCount.toLocaleString()}
                {hasActiveFilters ? ` of ${catalog.totalChannels.toLocaleString()}` : ''} channels
                {' · '}
                {catalog.totalStreams.toLocaleString()} streams
              </span>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            {/* Country filter */}
            <div className="relative">
              <Globe className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-500" />
              <select
                value={selectedCountry}
                onChange={(e) => setSelectedCountry(e.target.value)}
                disabled={!catalog}
                aria-label="Filter by country"
                className="w-full sm:w-48 bg-white/5 border border-white/10 text-white rounded-full py-2 pl-8 pr-8 text-xs focus:outline-none focus:border-white/30 transition disabled:opacity-50 cursor-pointer"
              >
                <option value="all" className="bg-[#1a1a1a]">
                  All countries
                </option>
                {catalog?.countries.map((country) => (
                  <option key={country.code} value={country.code} className="bg-[#1a1a1a]">
                    {country.name} ({country.count})
                  </option>
                ))}
              </select>
            </div>

            {/* Search */}
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
              <input
                type="text"
                placeholder="Search IPTV-org channels…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-white/5 border border-white/10 text-white rounded-full py-2 pl-9 pr-8 text-sm placeholder:text-gray-500 focus:outline-none focus:border-white/30 transition"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white transition cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Category filter chips */}
        {catalog && catalog.categories.length > 0 && (
          <div className="relative flex items-center">
            {canScrollLeft && (
              <button
                type="button"
                onClick={() => scrollCategories('left')}
                aria-label="Scroll categories left"
                className="absolute left-0 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-[#1a1a1a]/90 hover:bg-white/20 border border-white/15 text-white flex items-center justify-center shadow-lg backdrop-blur-md transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}

            <div
              ref={categoryScrollRef}
              style={{
                WebkitMaskImage:
                  canScrollLeft && canScrollRight
                    ? 'linear-gradient(to right, transparent, black 44px, black calc(100% - 44px), transparent)'
                    : canScrollLeft
                      ? 'linear-gradient(to right, transparent, black 44px)'
                      : canScrollRight
                        ? 'linear-gradient(to right, black calc(100% - 44px), transparent)'
                        : undefined,
                maskImage:
                  canScrollLeft && canScrollRight
                    ? 'linear-gradient(to right, transparent, black 44px, black calc(100% - 44px), transparent)'
                    : canScrollLeft
                      ? 'linear-gradient(to right, transparent, black 44px)'
                      : canScrollRight
                        ? 'linear-gradient(to right, black calc(100% - 44px), transparent)'
                        : undefined,
              }}
              className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-1 w-full"
            >
              <button
                onClick={() => setSelectedCategory('all')}
                className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition cursor-pointer border ${
                  selectedCategory === 'all'
                    ? 'bg-white text-black border-white'
                    : 'bg-white/5 text-gray-300 border-white/10 hover:bg-white/10 hover:text-white'
                }`}
              >
                All
              </button>
              {catalog.categories.map((category) => (
                <button
                  key={category.id}
                  onClick={() => setSelectedCategory(category.id)}
                  className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition cursor-pointer border ${
                    selectedCategory === category.id
                      ? 'bg-white text-black border-white'
                      : 'bg-white/5 text-gray-300 border-white/10 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {category.label}
                  <span
                    className={`ml-1.5 text-[10px] ${
                      selectedCategory === category.id ? 'text-black/60' : 'text-gray-500'
                    }`}
                  >
                    {category.count}
                  </span>
                </button>
              ))}
            </div>

            {canScrollRight && (
              <button
                type="button"
                onClick={() => scrollCategories('right')}
                aria-label="Scroll categories right"
                className="absolute right-0 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-[#1a1a1a]/90 hover:bg-white/20 border border-white/15 text-white flex items-center justify-center shadow-lg backdrop-blur-md transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Error */}
      {error && (
        <div className="bg-red-900/20 border border-red-500/40 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-red-300 text-sm">
          <span>{error}</span>
          <button
            onClick={() => loadCatalog(true, needsIndex)}
            className="self-start sm:self-auto px-4 py-1.5 bg-white/10 hover:bg-white/20 text-white text-xs font-medium rounded-lg transition cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Initial loading state, also shown while filtered results wait for the full index */}
      {(loading && !catalog) || (awaitingIndex && !error) ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-gray-400 text-xs">
            <Loader2 className="w-4 h-4 animate-spin text-red-500" />
            <span>Loading channels and streams from iptv-org…</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {[...Array(24)].map((_, i) => (
              <div key={i} className="aspect-video bg-white/5 animate-pulse rounded-lg" />
            ))}
          </div>
        </div>
      ) : visibleChannels.length > 0 ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {visibleChannels.map((channel) => (
              <IptvChannelCard
                key={channel.id}
                channel={channel}
                onSelect={openChannel}
              />
            ))}
          </div>

          <div
            ref={sentinelRef}
            className="invisible h-0 overflow-hidden"
            aria-hidden="true"
          />

          <div className="flex flex-col items-center gap-2 pt-8 pb-4">
            {awaitingMore ? (
              <div className="flex items-center gap-2 text-gray-400 text-xs">
                <Loader2 className="w-4 h-4 animate-spin text-red-500" />
                <span>Loading channels and streams from iptv-org…</span>
              </div>
            ) : hasMore ? (
              <button
                onClick={() => setVisibleCount((prev) => Math.min(prev + PAGE_SIZE, matchCount))}
                className="px-5 py-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 hover:text-white text-xs font-medium transition cursor-pointer"
              >
                Load more ({(matchCount - visibleChannels.length).toLocaleString()} remaining)
              </button>
            ) : (
              <p className="text-gray-600 text-xs">
                Showing all {matchCount.toLocaleString()} channels
              </p>
            )}
          </div>
        </>
      ) : (
        !loading &&
        catalog &&
        !awaitingIndex && (
          <div className="flex flex-col items-center justify-center py-24 text-gray-500 gap-3">
            <Tv className="w-12 h-12 opacity-30" />
            <p className="text-base text-center">
              {searchQuery
                ? `No channels matching "${searchQuery}"`
                : 'No channels available for the selected filters'}
            </p>
            {hasActiveFilters && (
              <button
                onClick={resetFilters}
                className="px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-medium transition cursor-pointer"
              >
                Reset filters
              </button>
            )}
          </div>
        )
      )}

      {/* HLS Player Modal */}
      <AnimatePresence>
        {selectedChannel && (
          <IptvPlayerModal
            channel={selectedChannel}
            onClose={() => setSelectedChannel(null)}
          />
        )}
      </AnimatePresence>
    </section>
  );
};

export default IptvSection;
