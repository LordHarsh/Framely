import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Volume2,
  X,
} from 'lucide-react';
import type HlsType from 'hls.js';
import {
  IptvChannel,
  buildHlsProxyUrl,
  formatCategoryLabel,
  isStreamFailed,
  markStreamFailed,
} from '../services/iptv';
import LivePlayerControls, { QualityOption } from './LivePlayerControls';

interface IptvPlayerModalProps {
  channel: IptvChannel;
  onClose: () => void;
}

const MAX_AUTO_STREAM_ATTEMPTS = 5;

function pickInitialStreamIndex(channel: IptvChannel): number {
  const firstHealthy = channel.streams.findIndex((s) => !isStreamFailed(s.url));
  return firstHealthy >= 0 ? firstHealthy : 0;
}

function isLikelyProxyFixableStatus(status: number | undefined): boolean {
  // 0 = CORS block / network / timeout; 401/403/406/451 often come from Origin/Referer checks
  return (
    status === undefined ||
    status === 0 ||
    status === 401 ||
    status === 403 ||
    status === 406 ||
    status === 451
  );
}

const CONTROLS_HIDE_DELAY_MS = 3000;

function buildQualityOptions(levels: { height: number; bitrate: number }[]): QualityOption[] {
  if (levels.length <= 1) return [];

  // Map levels with their original index in hls.levels (after any HEVC removal)
  const sorted = levels
    .map((level, index) => ({
      index,
      height: level.height || 0,
      bitrate: level.bitrate || 0,
    }))
    .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);

  const heightCounts = new Map<number, number>();
  for (const item of sorted) {
    if (item.height > 0) {
      heightCounts.set(item.height, (heightCounts.get(item.height) || 0) + 1);
    }
  }

  const options: QualityOption[] = [{ index: -1, label: 'Auto' }];
  for (const item of sorted) {
    const label = item.height > 0 ? `${item.height}p` : `Level ${item.index + 1}`;
    const hasDup = item.height > 0 && (heightCounts.get(item.height) || 0) > 1;
    const sublabel =
      hasDup && item.bitrate > 0 ? `${(item.bitrate / 1_000_000).toFixed(1)} Mbps` : undefined;
    options.push({ index: item.index, label, sublabel });
  }
  return options;
}

const IptvPlayerModal: React.FC<IptvPlayerModalProps> = ({ channel, onClose }) => {
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const triedIndicesRef = useRef<Set<number>>(new Set());
  const autoAttemptsRef = useRef(0);
  const hideControlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showQualityMenuRef = useRef(false);

  const [streamIndex, setStreamIndex] = useState(() => pickInitialStreamIndex(channel));
  const [useProxy, setUseProxy] = useState(
    () => Boolean(channel.streams[pickInitialStreamIndex(channel)]?.requiresCustomHeaders),
  );
  const [loading, setLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autoPlayMuted, setAutoPlayMuted] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  // Custom player UI state
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPiP, setIsPiP] = useState(false);
  const [isAtLiveEdge, setIsAtLiveEdge] = useState(true);
  const [showControls, setShowControls] = useState(true);
  const [qualityOptions, setQualityOptions] = useState<QualityOption[]>([]);
  const [selectedQualityIndex, setSelectedQualityIndex] = useState(-1);
  const [activeQualityHeight, setActiveQualityHeight] = useState<number | null>(null);
  const [showQualityMenu, setShowQualityMenu] = useState(false);

  const pipSupported =
    typeof document !== 'undefined' && Boolean(document.pictureInPictureEnabled);

  useEffect(() => {
    showQualityMenuRef.current = showQualityMenu;
  }, [showQualityMenu]);

  const activeStream = channel.streams[streamIndex] ?? channel.streams[0];
  const hasNextStream = channel.streams.length > 1 && streamIndex < channel.streams.length - 1;

  const streamLabels = useMemo(() => {
    const baseLabels = channel.streams.map((stream, idx) =>
      stream.feed
        ? `${stream.feed}${stream.quality ? ` · ${stream.quality}` : ''}`
        : stream.quality || `Stream ${idx + 1}`,
    );
    const counts = new Map<string, number>();
    for (const label of baseLabels) {
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return baseLabels.map((label, idx) =>
      (counts.get(label) || 0) > 1 ? `${label} #${idx + 1}` : label,
    );
  }, [channel.streams]);

  // Reset state if channel changes
  useEffect(() => {
    const initialIndex = pickInitialStreamIndex(channel);
    triedIndicesRef.current = new Set();
    autoAttemptsRef.current = 0;
    setStreamIndex(initialIndex);
    setUseProxy(Boolean(channel.streams[initialIndex]?.requiresCustomHeaders));
    setStatusMessage(null);
    setAutoPlayMuted(false);
    setQualityOptions([]);
    setSelectedQualityIndex(-1);
    setActiveQualityHeight(null);
    setShowQualityMenu(false);
    setIsAtLiveEdge(true);
    setRetryToken(0);
  }, [channel]);

  const scheduleHideControls = useCallback(() => {
    if (hideControlsTimerRef.current) {
      clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    if (isPlaying && !showQualityMenuRef.current) {
      hideControlsTimerRef.current = setTimeout(() => {
        setShowControls(false);
      }, CONTROLS_HIDE_DELAY_MS);
    }
  }, [isPlaying]);

  const revealControls = useCallback(() => {
    setShowControls(true);
    scheduleHideControls();
  }, [scheduleHideControls]);

  useEffect(() => {
    scheduleHideControls();
    return () => {
      if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
    };
  }, [isPlaying, showQualityMenu, scheduleHideControls]);

  // Body scroll lock + fullscreen & PiP listeners
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleFullscreenChange = () => {
      const container = playerContainerRef.current;
      setIsFullscreen(
        Boolean(container && document.fullscreenElement === container) ||
          Boolean(document.fullscreenElement),
      );
    };

    const video = videoRef.current;
    const handleEnterPiP = () => setIsPiP(true);
    const handleLeavePiP = () => setIsPiP(false);

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    video?.addEventListener('enterpictureinpicture', handleEnterPiP);
    video?.addEventListener('leavepictureinpicture', handleLeavePiP);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      video?.removeEventListener('enterpictureinpicture', handleEnterPiP);
      video?.removeEventListener('leavepictureinpicture', handleLeavePiP);
    };
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || error) return;
    if (video.paused) {
      video.play().catch(() => {
        /* ignore */
      });
    } else {
      video.pause();
    }
    revealControls();
  }, [error, revealControls]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !(video.muted || video.volume === 0);
    video.muted = nextMuted;
    if (!nextMuted && video.volume === 0) {
      video.volume = 0.5;
      setVolume(0.5);
    }
    setIsMuted(nextMuted);
    if (!nextMuted) setAutoPlayMuted(false);
    revealControls();
  }, [revealControls]);

  const handleVolumeChange = useCallback(
    (nextVolume: number) => {
      const clamped = Math.max(0, Math.min(1, nextVolume));
      const video = videoRef.current;
      if (!video) return;
      video.volume = clamped;
      video.muted = clamped === 0;
      setVolume(clamped);
      setIsMuted(clamped === 0);
      if (clamped > 0) setAutoPlayMuted(false);
      revealControls();
    },
    [revealControls],
  );

  const toggleFullscreen = useCallback(async () => {
    const container = playerContainerRef.current;
    if (!container) return;
    try {
      if (!document.fullscreenElement) {
        if (container.requestFullscreen) {
          await container.requestFullscreen();
        } else {
          const webkitVideo = videoRef.current as
            | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
            | null;
          webkitVideo?.webkitEnterFullscreen?.();
        }
      } else if (document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      /* ignore */
    }
    revealControls();
  }, [revealControls]);

  const togglePiP = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      /* ignore */
    }
    revealControls();
  }, [revealControls]);

  const handleJumpToLive = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const liveSyncPos = hlsRef.current?.liveSyncPosition;
    if (typeof liveSyncPos === 'number' && Number.isFinite(liveSyncPos)) {
      video.currentTime = liveSyncPos;
    } else if (video.seekable.length > 0) {
      video.currentTime = video.seekable.end(video.seekable.length - 1);
    }
    video.play().catch(() => {
      /* ignore */
    });
    setIsAtLiveEdge(true);
    revealControls();
  }, [revealControls]);

  const handleSelectQuality = useCallback(
    (levelIndex: number) => {
      const hls = hlsRef.current;
      if (hls) {
        hls.currentLevel = levelIndex;
      }
      setSelectedQualityIndex(levelIndex);
      setShowQualityMenu(false);
      revealControls();
    },
    [revealControls],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape') {
        if (showQualityMenuRef.current) {
          e.preventDefault();
          setShowQualityMenu(false);
          return;
        }
        onClose();
        return;
      }

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlay();
          break;
        case 'm':
          e.preventDefault();
          toggleMute();
          break;
        case 'f':
          e.preventDefault();
          void toggleFullscreen();
          break;
        case 'arrowup':
          e.preventDefault();
          handleVolumeChange(volume + 0.1);
          break;
        case 'arrowdown':
          e.preventDefault();
          handleVolumeChange(volume - 0.1);
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, togglePlay, toggleMute, toggleFullscreen, handleVolumeChange, volume]);

  const cleanupPlayer = useCallback(() => {
    if (hlsRef.current) {
      try {
        hlsRef.current.detachMedia();
      } catch {
        /* ignore */
      }
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
  }, []);

  const selectStream = useCallback(
    (index: number) => {
      const target = channel.streams[index];
      if (!target) return;
      triedIndicesRef.current = new Set();
      autoAttemptsRef.current = 0;
      setStreamIndex(index);
      setUseProxy(target.requiresCustomHeaders);
      setStatusMessage(null);
      setError(null);
      setAutoPlayMuted(false);
      setRetryToken((t) => t + 1);
    },
    [channel.streams],
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeStream) return;

    let cancelled = false;
    let mediaRecovered = false;
    let networkRetried = false;

    const playbackUrl = useProxy ? buildHlsProxyUrl(activeStream) : activeStream.url;
    triedIndicesRef.current.add(streamIndex);

    setLoading(true);
    setError(null);
    setIsPlaying(false);
    setQualityOptions([]);
    setSelectedQualityIndex(-1);
    setActiveQualityHeight(null);
    setShowQualityMenu(false);
    setIsAtLiveEdge(true);
    cleanupPlayer();

    const clearLoading = () => {
      if (!cancelled) {
        setLoading(false);
        setStatusMessage(null);
        setError(null);
      }
    };
    const handlePlay = () => {
      if (!cancelled) setIsPlaying(true);
    };
    const handlePause = () => {
      if (!cancelled) {
        setIsPlaying(false);
        setIsAtLiveEdge(false);
      }
    };
    const handleVolumeSync = () => {
      if (!cancelled) {
        setIsMuted(video.muted);
        setVolume(video.volume);
        if (!video.muted) setAutoPlayMuted(false);
      }
    };
    const handleWaiting = () => {
      if (!cancelled && !video.paused) {
        setLoading(true);
      }
    };
    const handleTimeUpdate = () => {
      if (cancelled) return;
      if (video.currentTime > 0) {
        setLoading(false);
        setStatusMessage(null);
      }
      const livePos = hlsRef.current?.liveSyncPosition;
      const liveEnd =
        typeof livePos === 'number' && Number.isFinite(livePos)
          ? livePos
          : video.seekable.length > 0
            ? video.seekable.end(video.seekable.length - 1)
            : null;
      if (liveEnd !== null) {
        setIsAtLiveEdge(Math.abs(liveEnd - video.currentTime) <= 12);
      }
    };

    const attemptAutoPlay = async () => {
      try {
        await video.play();
        if (!cancelled && !video.muted) {
          setAutoPlayMuted(false);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        // Chrome blocks unmuted autoplay once transient gesture activation expires
        if (name === 'NotAllowedError') {
          video.muted = true;
          try {
            await video.play();
            if (!cancelled) {
              setAutoPlayMuted(true);
              setLoading(false);
            }
            return;
          } catch {
            /* fall through */
          }
        }
        if (!cancelled) setLoading(false);
      }
    };

    const advanceOrFail = (reason: string) => {
      if (cancelled) return;
      markStreamFailed(activeStream.url);

      // Look for another untried stream within the auto-attempt budget
      if (autoAttemptsRef.current < MAX_AUTO_STREAM_ATTEMPTS - 1) {
        const nextIndex = channel.streams.findIndex(
          (s, idx) => !triedIndicesRef.current.has(idx) && !isStreamFailed(s.url),
        );
        if (nextIndex >= 0) {
          autoAttemptsRef.current += 1;
          const nextStream = channel.streams[nextIndex];
          setStatusMessage('Stream unavailable — trying alternate feed…');
          setStreamIndex(nextIndex);
          setUseProxy(nextStream.requiresCustomHeaders);
          return;
        }
      }

      setLoading(false);
      setStatusMessage(null);
      setError(reason);
    };

    const fallbackToProxyOrAdvance = (reason: string, httpStatus?: number) => {
      if (cancelled) return;
      if (!useProxy && isLikelyProxyFixableStatus(httpStatus)) {
        setStatusMessage('Retrying via proxy for Chrome compatibility…');
        setUseProxy(true);
        return;
      }
      advanceOrFail(reason);
    };

    const handleNativeError = () => {
      fallbackToProxyOrAdvance(
        activeStream.isGeoBlocked
          ? 'This stream may be geo-blocked or temporarily offline.'
          : 'Unable to play this stream. It may be offline or blocked by CORS.',
      );
    };

    video.addEventListener('playing', clearLoading);
    video.addEventListener('canplay', clearLoading);
    video.addEventListener('loadeddata', clearLoading);
    video.addEventListener('play', handlePlay);
    video.addEventListener('pause', handlePause);
    video.addEventListener('volumechange', handleVolumeSync);
    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('waiting', handleWaiting);

    const startPlayback = async () => {
      const { default: Hls } = await import('hls.js');
      if (cancelled) return;

      // Prefer hls.js on Chrome/Edge/Firefox/modern Safari; fall back to native HLS on iOS Safari
      if (!Hls.isSupported()) {
        if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.addEventListener('error', handleNativeError);
          video.src = playbackUrl;
          await attemptAutoPlay();
          return;
        }
        setLoading(false);
        setStatusMessage(null);
        setError('Your browser does not support HLS live stream playback.');
        return;
      }

      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 10,
        maxBufferLength: 30,
        backBufferLength: 30,
        manifestLoadingTimeOut: 8000,
        manifestLoadingMaxRetry: 1,
        levelLoadingTimeOut: 8000,
        levelLoadingMaxRetry: 1,
        fragLoadingTimeOut: 10000,
        fragLoadingMaxRetry: 2,
      });
      hlsRef.current = hls;

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;

        // Avoid HEVC levels when H.264 alternatives exist in the same playlist
        const hasAvcLevel = hls.levels.some((l) => /avc1/i.test(l.videoCodec || ''));
        if (hasAvcLevel) {
          for (let i = hls.levels.length - 1; i >= 0; i--) {
            if (/hev1|hvc1/i.test(hls.levels[i].videoCodec || '')) {
              hls.removeLevel(i);
            }
          }
        } else if (
          hls.levels.length > 0 &&
          hls.levels.every((l) => /hev1|hvc1/i.test(l.videoCodec || '')) &&
          typeof MediaSource !== 'undefined' &&
          typeof MediaSource.isTypeSupported === 'function' &&
          !hls.levels.some((l) => {
            const codec = l.videoCodec || '';
            return codec && MediaSource.isTypeSupported(`video/mp4; codecs="${codec}"`);
          })
        ) {
          hls.destroy();
          if (hlsRef.current === hls) hlsRef.current = null;
          advanceOrFail('This stream uses HEVC video, which is not supported by your browser.');
          return;
        }

        setQualityOptions(buildQualityOptions(hls.levels));
        const currentLvl = hls.levels[hls.currentLevel];
        setActiveQualityHeight(currentLvl?.height || null);

        void attemptAutoPlay();
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        if (cancelled) return;
        const level = hls.levels[data.level];
        if (level?.height) {
          setActiveQualityHeight(level.height);
        }
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (cancelled || !data.fatal) return;

        const httpStatus = data.response?.code;

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecovered) {
          mediaRecovered = true;
          hls.recoverMediaError();
          return;
        }

        if (
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          !networkRetried &&
          httpStatus !== 404 &&
          httpStatus !== 410 &&
          httpStatus !== 403 &&
          httpStatus !== 401
        ) {
          networkRetried = true;
          hls.startLoad();
          return;
        }

        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          const message = activeStream.isGeoBlocked
            ? 'This stream may be geo-blocked, offline, or blocking browser playback.'
            : activeStream.requiresCustomHeaders
              ? 'This stream requires custom HTTP headers that could not be relayed.'
              : 'Stream unavailable — it may be offline, geo-blocked, or blocked by CORS.';
          fallbackToProxyOrAdvance(message, httpStatus);
          return;
        }

        advanceOrFail('Unable to decode this stream in Chrome. Try another feed if available.');
      });

      hls.loadSource(playbackUrl);
      hls.attachMedia(video);
    };

    startPlayback().catch(() => {
      if (!cancelled) {
        setLoading(false);
        setStatusMessage(null);
        setError('Failed to initialize the HLS video player.');
      }
    });

    return () => {
      cancelled = true;
      video.removeEventListener('playing', clearLoading);
      video.removeEventListener('canplay', clearLoading);
      video.removeEventListener('loadeddata', clearLoading);
      video.removeEventListener('play', handlePlay);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('volumechange', handleVolumeSync);
      video.removeEventListener('timeupdate', handleTimeUpdate);
      video.removeEventListener('waiting', handleWaiting);
      video.removeEventListener('error', handleNativeError);
      cleanupPlayer();
    };
  }, [activeStream, channel.streams, streamIndex, useProxy, retryToken, cleanupPlayer]);

  const handleRetry = () => {
    triedIndicesRef.current = new Set();
    autoAttemptsRef.current = 0;
    setUseProxy(Boolean(activeStream?.requiresCustomHeaders));
    setStatusMessage(null);
    setRetryToken((t) => t + 1);
  };

  const handleNextStream = () => {
    const nextIndex = (streamIndex + 1) % channel.streams.length;
    selectStream(nextIndex);
  };

  const handleUnmute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    video.play().catch(() => {
      /* ignore */
    });
    setAutoPlayMuted(false);
  };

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
        transition={{ type: 'spring', bounce: 0.15, duration: 0.35 }}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-4xl max-h-[92vh] flex flex-col bg-[#111] border border-white/10 rounded-2xl overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-white/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse flex-shrink-0" />
            <span className="text-xs font-bold tracking-widest text-red-500 uppercase flex-shrink-0">
              Live
            </span>
            <span className="text-white font-semibold text-sm truncate">{channel.name}</span>
            {channel.country && (
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-gray-400 bg-white/5 border border-white/10 px-2 py-0.5 rounded-full flex-shrink-0">
                <Globe className="w-3 h-3" />
                {channel.countryName}
              </span>
            )}
            {activeStream?.quality && (
              <span className="hidden sm:inline-block text-[10px] font-semibold text-white/90 bg-white/10 px-1.5 py-0.5 rounded flex-shrink-0">
                {activeStream.quality}
              </span>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label="Close player"
            className="text-gray-500 hover:text-white transition p-1 flex-shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Custom HLS Player */}
        <div
          ref={playerContainerRef}
          onMouseMove={revealControls}
          onMouseLeave={() => {
            if (isPlaying && !showQualityMenu) setShowControls(false);
          }}
          onTouchStart={revealControls}
          onClick={togglePlay}
          onDoubleClick={() => {
            if (!error) void toggleFullscreen();
          }}
          className={`relative bg-black flex items-center justify-center overflow-hidden ${
            isFullscreen ? 'w-screen h-screen aspect-auto' : 'w-full aspect-video'
          } ${showControls || !isPlaying || error ? 'cursor-default' : 'cursor-none'}`}
        >
          <video
            ref={videoRef}
            playsInline
            className={`w-full h-full object-contain ${error ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
          />

          {/* Channel title inside fullscreen */}
          {isFullscreen && (showControls || !isPlaying || showQualityMenu) && !error && (
            <div className="pointer-events-none absolute top-4 left-4 z-30 flex items-center gap-2 text-white drop-shadow">
              <span className="w-2 h-2 rounded-full bg-[#E50914] animate-pulse" />
              <span className="text-sm sm:text-base font-semibold">{channel.name}</span>
            </div>
          )}

          {autoPlayMuted && !error && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleUnmute();
              }}
              className={`absolute ${isFullscreen ? 'top-12' : 'top-3'} left-3 z-30 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/75 hover:bg-black text-white text-xs font-medium border border-white/20 backdrop-blur-sm transition cursor-pointer`}
            >
              <Volume2 className="w-3.5 h-3.5" />
              Unmute
            </button>
          )}

          {loading && !error && (
            <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-black/40">
              <Loader2 className="w-9 h-9 text-[#E50914] animate-spin" />
              {statusMessage && (
                <p className="text-xs text-gray-200 bg-black/65 px-3 py-1 rounded-full backdrop-blur-sm">
                  {statusMessage}
                </p>
              )}
            </div>
          )}

          {!error && (
            <LivePlayerControls
              visible={showControls}
              isPlaying={isPlaying}
              isLoading={loading}
              isMuted={isMuted}
              volume={volume}
              isFullscreen={isFullscreen}
              isPiP={isPiP}
              pipSupported={pipSupported}
              isAtLiveEdge={isAtLiveEdge}
              qualityOptions={qualityOptions}
              selectedQualityIndex={selectedQualityIndex}
              activeQualityHeight={activeQualityHeight}
              showQualityMenu={showQualityMenu}
              onToggleQualityMenu={() => {
                setShowQualityMenu((prev) => !prev);
                setShowControls(true);
              }}
              onCloseQualityMenu={() => setShowQualityMenu(false)}
              onSelectQuality={handleSelectQuality}
              onTogglePlay={togglePlay}
              onToggleMute={toggleMute}
              onVolumeChange={handleVolumeChange}
              onJumpToLive={handleJumpToLive}
              onTogglePiP={() => void togglePiP()}
              onToggleFullscreen={() => void toggleFullscreen()}
            />
          )}

          {error && (
            <div
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              className="absolute inset-0 z-30 flex flex-col items-center justify-center p-6 text-center gap-4 bg-black/90"
            >
              <AlertCircle className="w-8 h-8 text-red-400" />
              <p className="text-red-300 text-sm max-w-md">{error}</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  onClick={handleRetry}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-white/10 hover:bg-white/20 text-white text-xs font-medium rounded-lg transition cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry
                </button>
                {hasNextStream && (
                  <button
                    onClick={handleNextStream}
                    className="px-4 py-2 bg-red-600/80 hover:bg-red-600 text-white text-xs font-medium rounded-lg transition cursor-pointer"
                  >
                    Try next stream ({streamIndex + 2}/{channel.streams.length})
                  </button>
                )}
                {activeStream && (
                  <a
                    href={activeStream.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-white/5 hover:bg-white/15 border border-white/10 text-gray-200 text-xs font-medium rounded-lg transition"
                  >
                    Open stream URL
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Metadata & Stream Switcher */}
        <div className="px-4 py-3 border-t border-white/10 space-y-2.5 bg-[#0f0f0f] overflow-y-auto">
          {channel.streams.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5 max-h-20 overflow-y-auto pr-1">
              <span className="text-[11px] text-gray-500 mr-1">Streams:</span>
              {channel.streams.map((stream, idx) => {
                const isActive = idx === streamIndex;
                const failed = isStreamFailed(stream.url);
                return (
                  <button
                    key={stream.url}
                    onClick={() => selectStream(idx)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition cursor-pointer border ${
                      isActive
                        ? 'bg-white/15 border-white/30 text-white'
                        : failed
                          ? 'bg-red-950/20 border-red-500/20 text-gray-500 hover:text-gray-300'
                          : 'bg-white/5 border-white/5 text-gray-400 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {streamLabels[idx]}
                    {stream.isGeoBlocked ? ' (Geo)' : ''}
                    {stream.requiresCustomHeaders ? ' (Proxy)' : ''}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-400">
            <div className="flex flex-wrap items-center gap-2">
              {channel.categories.slice(0, 3).map((cat) => (
                <span key={cat} className="px-2 py-0.5 rounded bg-white/5 text-gray-300">
                  {formatCategoryLabel(cat)}
                </span>
              ))}
              {activeStream?.isGeoBlocked && (
                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/20">
                  Geo-blocked
                </span>
              )}
              {activeStream?.isNot24x7 && (
                <span className="px-2 py-0.5 rounded bg-white/5 text-gray-300 border border-white/10">
                  Not 24/7
                </span>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};

export default IptvPlayerModal;
