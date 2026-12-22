import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Play, X } from 'lucide-react';
import { motion } from 'framer-motion';
import { Movie } from '../types';
import { getImageUrl } from '../services/tmdb';
import { useTitleLogo } from '../services/logoCache';
import { useAppStore } from '../store/useAppStore';

interface ContinueWatchingItem {
  id: string;
  movie: Movie;
  progress: number; // 0-100
  season?: number;
  episode?: number;
  lastWatched: number;
  isAnime?: boolean;
}

interface ContinueWatchingRowProps {
  items: ContinueWatchingItem[];
  onRemove: (id: string) => void;
}

/**
 * A specialized row for "Continue Watching" items with progress bars
 */
const ContinueWatchingRow: React.FC<ContinueWatchingRowProps> = ({ items, onRemove }) => {
  const rowRef = React.useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = rowRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = rowRef.current;
    if (!el) return;

    el.addEventListener('scroll', updateScrollState, { passive: true });
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateScrollState) : null;
    resizeObserver?.observe(el);
    window.addEventListener('resize', updateScrollState);

    return () => {
      el.removeEventListener('scroll', updateScrollState);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updateScrollState);
    };
  }, [items.length, updateScrollState]);

  const handleScroll = (direction: 'left' | 'right') => {
    const el = rowRef.current;
    if (!el) return;
    const scrollTo =
      direction === 'left' ? el.scrollLeft - el.clientWidth : el.scrollLeft + el.clientWidth;
    el.scrollTo({ left: scrollTo, behavior: 'smooth' });
  };

  if (items.length === 0) return null;

  return (
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-100px" }}
      transition={{ type: 'spring', bounce: 0, duration: 0.5 }}
      className="h-fit px-4 md:px-14 mb-4 sm:mb-6 group/row relative pointer-events-none"
      aria-labelledby="continue-watching-heading"
    >
      <h2
        id="continue-watching-heading"
        className="w-auto cursor-pointer text-[13px] sm:text-sm md:text-[25px] font-semibold text-[#e5e5e5] hover:text-white transition duration-200 mb-2 sm:mb-3 pointer-events-auto inline-flex items-center gap-1 group/title"
      >
        Continue Watching
      </h2>

      <div className="relative -ml-1 md:-ml-2">
        {canScrollLeft && (
          <button
            type="button"
            aria-label="Scroll Continue Watching left"
            onClick={() => handleScroll('left')}
            className="absolute top-0 bottom-0 left-0 z-40 m-auto h-8 w-8 md:h-10 md:w-10 cursor-pointer opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 transition-opacity pointer-events-auto bg-black/50 hover:bg-black/80 text-white rounded-full p-1.5 flex items-center justify-center"
          >
            <ChevronLeft className="h-full w-full" />
          </button>
        )}

        <div
          ref={rowRef}
          className="flex space-x-3 md:space-x-4 overflow-x-auto scrollbar-hide px-1 md:px-2 pointer-events-auto"
        >
          {items.map((item, index) => (
            <ContinueWatchingCard
              key={item.id}
              item={item}
              onRemove={onRemove}
              index={index}
            />
          ))}
        </div>

        {canScrollRight && (
          <button
            type="button"
            aria-label="Scroll Continue Watching right"
            onClick={() => handleScroll('right')}
            className="absolute top-0 bottom-0 right-0 z-40 m-auto h-8 w-8 md:h-10 md:w-10 cursor-pointer opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 transition-opacity pointer-events-auto bg-black/50 hover:bg-black/80 text-white rounded-full p-1.5 flex items-center justify-center"
          >
            <ChevronRight className="h-full w-full" />
          </button>
        )}
      </div>
    </motion.section>
  );
};

interface ContinueWatchingCardProps {
  item: ContinueWatchingItem;
  onRemove: (id: string) => void;
  index: number;
}

const ContinueWatchingCard: React.FC<ContinueWatchingCardProps> = ({ item, onRemove, index }) => {
  const { movie, progress, season, episode, id, isAnime } = item;
  const mediaType = movie.media_type || (movie.first_air_date ? 'tv' : 'movie');
  
  // Build the watch URL with season/episode for TV shows
  const watchPrefix = isAnime ? '/watch/anime' : '/watch';
  const watchUrl = mediaType === 'tv'
    ? `${watchPrefix}/tv/${movie.id}`
    : `${watchPrefix}/movie/${movie.id}`;

  const title = movie.title || movie.name || 'Unknown';
  const [failedLogoPath, setFailedLogoPath] = useState<string | null>(null);
  const logoPath = useTitleLogo(movie, Number.isFinite(movie.id) && movie.id > 0);

  // Format time remaining (rough estimate)
  const formatTimeRemaining = () => {
    if (!item.movie.runtime) return null;
    const remainingMinutes = Math.round((item.movie.runtime * (100 - progress)) / 100);
    if (remainingMinutes < 60) return `${remainingMinutes}m left`;
    const hours = Math.floor(remainingMinutes / 60);
    const mins = remainingMinutes % 60;
    return `${hours}h ${mins}m left`;
  };

  const episodeLabel = mediaType === 'tv' && season && episode ? `S${season} E${episode}` : null;
  const timeRemaining = formatTimeRemaining();
  const progressLabel = [episodeLabel, timeRemaining].filter(Boolean).join(' · ');

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ delay: index * 0.05, duration: 0.3 }}
      className="relative flex-shrink-0 w-[280px] md:w-[320px] group/card"
    >
      {/* Card */}
      <Link to={watchUrl} aria-label={title} className="block">
        <div className="relative aspect-video rounded-md overflow-hidden bg-gray-800">
          {/* Backdrop Image — spring hover per Apple §4 */}
          <motion.img
            src={getImageUrl(movie.backdrop_path || movie.poster_path, 'w500')}
            alt={title}
            className="w-full h-full object-cover"
            loading="lazy"
            decoding="async"
            whileHover={{ scale: 1.05 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.35 }}
          />
          
          {/* Gradient overlay */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />

          {/* Progress pill (top-left, opposite the remove button) */}
          {progressLabel && (
            <div className="absolute top-2 left-2 z-10 pointer-events-none bg-black/65 backdrop-blur-sm text-white/90 text-[11px] font-medium px-2 py-0.5 rounded-md ring-1 ring-white/10">
              {progressLabel}
            </div>
          )}

          {/* Title logo overlay with plain-text fallback when no logo exists */}
          <div className="absolute bottom-1 left-0 right-0 p-3 flex items-end justify-center h-1/2 pointer-events-none">
            {logoPath && failedLogoPath !== logoPath ? (
              <img
                key={logoPath}
                src={getImageUrl(logoPath, 'w300')}
                alt={title}
                loading="lazy"
                decoding="async"
                onError={() => setFailedLogoPath(logoPath)}
                className="w-3/4 max-h-14 object-contain drop-shadow-lg"
              />
            ) : (
              <span className="text-white font-extrabold text-sm md:text-base text-center drop-shadow-lg leading-tight px-2 line-clamp-2">
                {title}
              </span>
            )}
          </div>

          {/* Play button overlay on hover */}
          <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover/card:opacity-100 transition-opacity">
            <div className="w-14 h-14 bg-white/90 rounded-full flex items-center justify-center">
              <Play className="w-6 h-6 text-black fill-black ml-1" />
            </div>
          </div>

          {/* Progress bar */}
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-gray-600">
            <div 
              className="h-full bg-framely-red transition-all duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      </Link>

      {/* Remove button */}
      <button
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onRemove(id);
        }}
        className="absolute top-2 right-2 w-8 h-8 bg-black/70 hover:bg-black/90 rounded-full flex items-center justify-center transition-all z-10 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/card:opacity-100 shadow-lg ring-1 ring-white/25"
        aria-label="Remove from Continue Watching"
        title="Remove from Continue Watching"
      >
        <X className="w-4 h-4 text-white" />
      </button>
    </motion.div>
  );
};

export default ContinueWatchingRow;
