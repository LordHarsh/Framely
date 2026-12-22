import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { getImageSrcSet, getImageUrl } from "../services/tmdb";
import { BannerProps } from "../types";
import { ChevronLeft, ChevronRight, Info, Play, Volume2, VolumeX } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAppStore } from "../store/useAppStore";
import { useTrailerEager } from "../hooks/useTrailer";
import { logger } from "../utils/logger";
import { deriveBannerTags } from "../utils/bannerTags";
import YouTube from "react-youtube";
import axios from "axios";

const TRAILER_AUTOPLAY_DELAY_MS = 1000;
const NO_TRAILER_ADVANCE_MS = 8000;
const TRAILER_ERROR_ADVANCE_MS = 4000;

const CONTENT_VARIANTS = {
  enter: (direction: number) => ({
    opacity: 0,
    x: direction * 20,
  }),
  center: {
    opacity: 1,
    x: 0,
  },
  exit: (direction: number) => ({
    opacity: 0,
    x: direction * -20,
  }),
};

const Banner: React.FC<BannerProps> = ({ movies, movie: singleMovie, loading }) => {
  const navigate = useNavigate();
  const openMoreInfo = useAppStore((s) => s.openMoreInfo);
  const setBannerTrailerState = useAppStore((s) => s.setBannerTrailerState);
  const isModalOpen = useAppStore((s) => s.selectedMovie !== null);

  const items = useMemo(() => {
    if (movies && movies.length > 0) return movies;
    return singleMovie ? [singleMovie] : [];
  }, [movies, singleMovie]);

  const itemsKey = useMemo(() => items.map((m) => m.id).join(","), [items]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const [hasMovedPastFirst, setHasMovedPastFirst] = useState(false);

  // Reset carousel state when the featured set changes (e.g. switching between Browse categories)
  useEffect(() => {
    setActiveIndex(0);
    setDirection(1);
    setHasMovedPastFirst(false);
  }, [itemsKey]);

  const safeIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : 0;
  const activeMovie = items[safeIndex] ?? null;
  const hasMultiple = items.length > 1;

  const activeMovieIdRef = useRef<number | null>(null);
  activeMovieIdRef.current = activeMovie?.id ?? null;

  // Fetch trailer specifically for the currently active featured movie/show
  const { trailer, loading: trailerLoading } = useTrailerEager(activeMovie || { id: 0 });
  const rawTrailerEntry = useAppStore((s) =>
    activeMovie ? s.getTrailer(activeMovie.id) : undefined
  );

  const [isPlaying, setIsPlaying] = useState(false);
  const [trailerFailedForId, setTrailerFailedForId] = useState<number | null>(null);
  const [isMuted, setIsMuted] = useState(true);
  const [player, setPlayer] = useState<any>(null);
  const [logoPath, setLogoPath] = useState<string | null>(null);

  const goToIndex = useCallback(
    (nextIndex: number) => {
      if (items.length <= 1) return;
      const wrapped = ((nextIndex % items.length) + items.length) % items.length;
      if (wrapped === safeIndex) return;
      const movingForward =
        (wrapped > safeIndex && !(safeIndex === 0 && wrapped === items.length - 1)) ||
        (safeIndex === items.length - 1 && wrapped === 0);
      setDirection(movingForward ? 1 : -1);
      setIsPlaying(false);
      setPlayer(null);
      setIsMuted(true);
      setTrailerFailedForId(null);
      if (wrapped > 0) setHasMovedPastFirst(true);
      setActiveIndex(wrapped);
    },
    [items.length, safeIndex]
  );

  const goNext = useCallback(() => {
    if (items.length <= 1) return;
    setDirection(1);
    setIsPlaying(false);
    setPlayer(null);
    setIsMuted(true);
    setTrailerFailedForId(null);
    setHasMovedPastFirst(true);
    setActiveIndex((prev) => (prev + 1) % items.length);
  }, [items.length]);

  const goPrev = useCallback(() => {
    if (items.length <= 1 || !hasMovedPastFirst) return;
    setDirection(-1);
    setIsPlaying(false);
    setPlayer(null);
    setIsMuted(true);
    setTrailerFailedForId(null);
    setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
  }, [items.length, hasMovedPastFirst]);

  // Preload the next slide's backdrop so transitions feel instant
  useEffect(() => {
    if (!hasMultiple) return;
    const nextItem = items[(safeIndex + 1) % items.length];
    if (nextItem?.backdrop_path) {
      const img = new Image();
      const srcSet = getImageSrcSet(nextItem.backdrop_path, [
        { size: "w780", width: 780 },
        { size: "w1280", width: 1280 },
      ]);
      if (srcSet) {
        img.srcset = srcSet;
        img.sizes = "(max-width: 767px) calc(100vw - 2rem), calc(100vw - 7rem)";
      }
      img.src = getImageUrl(nextItem.backdrop_path, "w1280");
    }
  }, [hasMultiple, items, safeIndex]);

  // Reset playback state when active movie changes
  useEffect(() => {
    setIsPlaying(false);
    setPlayer(null);
    setIsMuted(true);
    setTrailerFailedForId(null);
  }, [activeMovie?.id]);

  // Sync logoPath from activeMovie.images (fast path) or fetch on-demand (fallback)
  useEffect(() => {
    if (!activeMovie) {
      setLogoPath(null);
      return;
    }

    const logos = activeMovie.images?.logos;
    if (logos && logos.length > 0) {
      const preferred = logos.find((l) => l.iso_639_1 === "en") || logos[0];
      setLogoPath(preferred.file_path);
      return;
    }

    let cancelled = false;
    setLogoPath(null);

    const fetchLogo = async () => {
      try {
        const backendUrl =
          import.meta.env.VITE_BACKEND_URL ||
          (import.meta.env.PROD ? "" : "http://localhost:3001");
        const mediaType =
          activeMovie.media_type || (activeMovie.first_air_date ? "tv" : "movie");
        const res = await axios.get(
          `${backendUrl}/api/tmdb/${mediaType}/${activeMovie.id}?append_to_response=images`
        );
        if (cancelled) return;
        const fetchedLogos = res.data?.images?.logos;
        if (fetchedLogos && fetchedLogos.length > 0) {
          const preferred =
            fetchedLogos.find((l: any) => l.iso_639_1 === "en") ||
            fetchedLogos[0];
          setLogoPath(preferred.file_path);
        } else {
          setLogoPath(null);
        }
      } catch (e) {
        if (!cancelled) {
          logger.warn("Banner: failed to fetch logo for movie", activeMovie.id, e);
          setLogoPath(null);
        }
      }
    };

    void fetchLogo();
    return () => {
      cancelled = true;
    };
  }, [activeMovie]);

  // Auto-play trailer when available for the active slide
  useEffect(() => {
    if (!trailer || !activeMovie || isModalOpen || trailerFailedForId === activeMovie.id) {
      return;
    }
    const timer = setTimeout(() => setIsPlaying(true), TRAILER_AUTOPLAY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [trailer, activeMovie, isModalOpen, trailerFailedForId]);

  // Fallback auto-advance when a slide has no trailer or its trailer errors out
  useEffect(() => {
    if (!hasMultiple || !activeMovie || isModalOpen || isPlaying) return;

    const confirmedNoTrailer = !trailerLoading && rawTrailerEntry === null;
    const trailerErrored = trailerFailedForId === activeMovie.id;
    if (!confirmedNoTrailer && !trailerErrored) return;

    const delay = trailerErrored ? TRAILER_ERROR_ADVANCE_MS : NO_TRAILER_ADVANCE_MS;
    const expectedId = activeMovie.id;
    const timer = setTimeout(() => {
      if (activeMovieIdRef.current === expectedId) {
        goNext();
      }
    }, delay);

    return () => clearTimeout(timer);
  }, [
    hasMultiple,
    activeMovie,
    isModalOpen,
    isPlaying,
    trailerLoading,
    rawTrailerEntry,
    trailerFailedForId,
    goNext,
  ]);

  const onPlayerReady = (event: any) => {
    setPlayer(event.target);
  };

  const handleTrailerEnd = (slideId: number) => {
    if (activeMovieIdRef.current !== slideId) return;
    logger.log("Trailer ended", hasMultiple ? "— advancing to next featured item" : "— reverting to static banner");
    if (hasMultiple) {
      goNext();
    } else {
      setIsPlaying(false);
      setIsMuted(true);
    }
  };

  const handleTrailerError = (slideId: number) => {
    if (activeMovieIdRef.current !== slideId) return;
    setIsPlaying(false);
    setPlayer(null);
    setTrailerFailedForId(slideId);
  };

  const toggleMute = () => {
    if (player) {
      if (isMuted) {
        player.unMute();
      } else {
        player.mute();
      }
      setIsMuted(!isMuted);
    }
  };

  const truncate = (str: string | undefined, n: number) => {
    return str && str.length > n ? str.substr(0, n - 1) + "..." : str;
  };

  const handlePlay = () => {
    if (activeMovie) {
      const type = activeMovie.media_type === "tv" || activeMovie.name ? "tv" : "movie";
      navigate(`/watch/${type}/${activeMovie.id}`);
    }
  };

  const handleMoreInfo = () => {
    if (activeMovie) {
      let currentTime = 0;

      if (player && isPlaying) {
        currentTime = player.getCurrentTime();
        player.pauseVideo();
      }
      setIsPlaying(false);

      setBannerTrailerState({
        wasPlaying: isPlaying,
        trailerId: trailer,
        playbackTime: currentTime,
        wasMuted: isMuted,
      });

      openMoreInfo(activeMovie);
    }
  };

  const handleBannerKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (!hasMultiple) return;
    if (e.key === "ArrowLeft") {
      if (!hasMovedPastFirst) return;
      e.preventDefault();
      goPrev();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      goNext();
    }
  };

  if (loading || !activeMovie) {
    return (
      <div className="h-[56vw] min-h-[400px] max-h-[85vh] bg-[#141414] animate-pulse rounded-2xl mx-4 md:mx-14" />
    );
  }

  const mediaLabel = activeMovie.media_type === "tv" || activeMovie.first_air_date ? "Series" : "Movie";
  const releaseYear = activeMovie.release_date
    ? new Date(activeMovie.release_date).getFullYear()
    : activeMovie.first_air_date
    ? new Date(activeMovie.first_air_date).getFullYear()
    : null;
  const seasons = activeMovie.number_of_seasons
    ? `${activeMovie.number_of_seasons} Season${activeMovie.number_of_seasons > 1 ? "s" : ""}`
    : null;
  const bannerTags = deriveBannerTags(activeMovie);

  return (
    <header
      tabIndex={hasMultiple ? 0 : undefined}
      onKeyDown={handleBannerKeyDown}
      aria-roledescription={hasMultiple ? "carousel" : undefined}
      aria-label="Featured movies and shows"
      className="group/banner relative h-[56vw] min-h-[400px] max-h-[85vh] overflow-hidden rounded-2xl mx-4 md:mx-14 bg-[#141414] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
    >
      {/* Cross-fading Backdrop Images */}
      <AnimatePresence initial={false}>
        {activeMovie.backdrop_path && (
          <motion.img
            key={`backdrop-${activeMovie.id}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            src={getImageUrl(activeMovie.backdrop_path, "w1280")}
            srcSet={getImageSrcSet(activeMovie.backdrop_path, [
              { size: "w780", width: 780 },
              { size: "w1280", width: 1280 },
            ])}
            sizes="(max-width: 767px) calc(100vw - 2rem), calc(100vw - 7rem)"
            alt=""
            aria-hidden="true"
            loading="eager"
            decoding="async"
            fetchPriority={safeIndex === 0 ? "high" : "auto"}
            className="absolute inset-0 w-full h-full object-cover object-top pointer-events-none select-none"
          />
        )}
      </AnimatePresence>

      {/* Active Slide Trailer */}
      {isPlaying && trailer && trailerFailedForId !== activeMovie.id && (
        <div className="absolute inset-0 w-full h-full overflow-hidden">
          <YouTube
            key={`${activeMovie.id}-${trailer}`}
            videoId={trailer}
            opts={{
              height: "100%",
              width: "100%",
              playerVars: {
                autoplay: 1,
                mute: 1,
                controls: 0,
                showinfo: 0,
                modestbranding: 1,
                rel: 0,
              },
            }}
            onReady={onPlayerReady}
            onEnd={() => handleTrailerEnd(activeMovie.id)}
            onError={() => handleTrailerError(activeMovie.id)}
            className="w-full h-full scale-[1.4] origin-center"
            iframeClassName="w-full h-full"
          />
        </div>
      )}

      {/* Gradients */}
      <div className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/40 to-transparent pointer-events-none" />
      <div className="absolute bottom-0 w-full h-1/2 bg-gradient-to-t from-black/65 via-black/25 to-transparent pointer-events-none" />

      {/* Mute / Unmute Button */}
      {isPlaying && trailer && (
        <button
          type="button"
          onClick={toggleMute}
          className="absolute top-4 right-4 md:top-7 md:right-6 z-20 p-2 rounded-full bg-black/25 hover:bg-black/50 backdrop-blur-md transition-all duration-200 cursor-pointer"
          aria-label={isMuted ? "Unmute" : "Mute"}
        >
          {isMuted ? (
            <VolumeX className="w-4 h-4 md:w-5 md:h-5 text-white" />
          ) : (
            <Volume2 className="w-4 h-4 md:w-5 md:h-5 text-white" />
          )}
        </button>
      )}

      {/* Left / Right Carousel Arrows */}
      {hasMultiple && (
        <>
          <AnimatePresence>
            {hasMovedPastFirst && (
              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className="absolute left-3 md:left-4 top-1/2 -translate-y-1/2 z-20"
              >
                <button
                  type="button"
                  onClick={goPrev}
                  aria-label="Previous featured title"
                  className="w-8 h-8 md:w-10 md:h-10 rounded-full bg-black/35 hover:bg-black/65 border border-white/10 backdrop-blur-md flex items-center justify-center text-white opacity-75 md:opacity-60 md:group-hover/banner:opacity-100 hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer focus:outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white/60"
                >
                  <ChevronLeft className="w-4 h-4 md:w-5 md:h-5" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>
          <button
            type="button"
            onClick={goNext}
            aria-label="Next featured title"
            className="absolute right-3 md:right-4 top-1/2 -translate-y-1/2 z-20 w-8 h-8 md:w-10 md:h-10 rounded-full bg-black/35 hover:bg-black/65 border border-white/10 backdrop-blur-md flex items-center justify-center text-white opacity-75 md:opacity-60 md:group-hover/banner:opacity-100 hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer focus:outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <ChevronRight className="w-4 h-4 md:w-5 md:h-5" />
          </button>
        </>
      )}

      {/* Main Content Area */}
      <div className="relative flex flex-col justify-end h-full px-6 pb-8 md:pb-12 md:px-16 lg:w-[60%] xl:w-[50%] z-10">
        <AnimatePresence mode="wait" custom={direction} initial={false}>
          <motion.div
            key={`content-${activeMovie.id}`}
            custom={direction}
            variants={CONTENT_VARIANTS}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-3"
          >
            {logoPath ? (
              <img
                src={getImageUrl(logoPath, "w500")}
                alt={activeMovie.title || activeMovie.name || activeMovie.original_name}
                loading="eager"
                decoding="async"
                className={`w-full object-contain object-left drop-shadow-2xl transition-all duration-700 ${
                  isPlaying
                    ? "max-w-[160px] sm:max-w-[200px] md:max-w-[260px]"
                    : "max-w-[200px] sm:max-w-[320px] md:max-w-[420px] lg:max-w-[480px]"
                }`}
              />
            ) : (
              <h1
                className={`font-bold text-white drop-shadow-lg transition-all duration-700 ${
                  isPlaying
                    ? "text-xl sm:text-2xl md:text-3xl"
                    : "text-3xl sm:text-4xl md:text-6xl lg:text-7xl"
                }`}
              >
                {activeMovie.title || activeMovie.name || activeMovie.original_name}
              </h1>
            )}

            <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-[#bcbcbc] font-medium flex-wrap">
              <span>{mediaLabel}</span>
              {activeMovie.genres && activeMovie.genres.length > 0 && (
                <>
                  <span className="opacity-40">•</span>
                  <span>{activeMovie.genres.slice(0, 2).map((g) => g.name).join(", ")}</span>
                </>
              )}
              {releaseYear && (
                <>
                  <span className="opacity-40">•</span>
                  <span>{releaseYear}</span>
                </>
              )}
              {seasons && (
                <>
                  <span className="opacity-40">•</span>
                  <span>{seasons}</span>
                </>
              )}
            </div>

            {!isPlaying && (
              <p className="text-[13px] sm:text-sm md:text-base text-white/90 leading-snug drop-shadow-sm max-w-md">
                {truncate(activeMovie.overview, 160)}
              </p>
            )}

            <div className="flex items-center gap-2 sm:gap-3 pt-1">
              <button
                type="button"
                onClick={handlePlay}
                className="flex items-center gap-1.5 bg-white text-black font-semibold text-sm sm:text-[15px] px-4 sm:px-6 py-1.5 sm:py-2 rounded-full transition-opacity hover:opacity-75 active:scale-[0.97] cursor-pointer"
              >
                <Play className="h-4 w-4 sm:h-5 sm:w-5 fill-black" />
                Play
              </button>
              <button
                type="button"
                onClick={handleMoreInfo}
                className="flex items-center gap-1.5 bg-[#6d6d6e]/70 text-white font-semibold text-sm sm:text-[15px] px-4 sm:px-6 py-1.5 sm:py-2 rounded-full transition-opacity hover:bg-[#6d6d6e]/90 active:scale-[0.97] cursor-pointer"
              >
                <Info className="h-4 w-4 sm:h-5 sm:w-5" />
                More Info
              </button>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Bottom Right: Dynamic Tags + Carousel Indicator */}
      {(bannerTags.length > 0 || hasMultiple) && (
        <div className="absolute bottom-5 right-5 md:bottom-8 md:right-8 z-20 flex flex-col items-end gap-3">
          {bannerTags.length > 0 && (
            <div className="hidden md:flex items-center gap-3">
              {bannerTags.map((tag) => (
                <div
                  key={tag.label}
                  className="flex items-center gap-1.5 bg-black/25 backdrop-blur-sm px-3 py-1.5 rounded-md text-white text-[13px] font-medium shadow-xl"
                >
                  <span role="img" aria-hidden="true">{tag.icon}</span>
                  {tag.label}
                </div>
              ))}
            </div>
          )}

          {hasMultiple && (
            <div
              className="flex items-center gap-2.5 bg-black/35 backdrop-blur-md border border-white/10 rounded-full px-3 py-1.5 shadow-lg"
              aria-label={`Featured item ${safeIndex + 1} of ${items.length}`}
            >
              <div className="flex items-center gap-1.5" role="tablist" aria-label="Featured slides">
                {items.map((item, idx) => {
                  const isActive = idx === safeIndex;
                  const title = item.title || item.name || item.original_name || `Slide ${idx + 1}`;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-label={`Show ${title} (${idx + 1} of ${items.length})`}
                      onClick={() => goToIndex(idx)}
                      className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
                        isActive
                          ? "w-6 bg-white"
                          : "w-1.5 bg-white/40 hover:bg-white/75"
                      }`}
                    />
                  );
                })}
              </div>
              <span className="text-[11px] font-medium text-white/90 tabular-nums">
                {safeIndex + 1} / {items.length}
              </span>
            </div>
          )}
        </div>
      )}
    </header>
  );
};

export default Banner;
