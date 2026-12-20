import React, { useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Check,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  Settings,
  Volume2,
  VolumeX,
} from 'lucide-react';

export interface QualityOption {
  index: number; // -1 for Auto
  label: string;
  sublabel?: string;
}

interface LivePlayerControlsProps {
  visible: boolean;
  isPlaying: boolean;
  isLoading: boolean;
  isMuted: boolean;
  volume: number;
  isFullscreen: boolean;
  isPiP: boolean;
  pipSupported: boolean;
  isAtLiveEdge: boolean;
  qualityOptions: QualityOption[];
  selectedQualityIndex: number; // -1 for Auto
  activeQualityHeight: number | null;
  showQualityMenu: boolean;
  onToggleQualityMenu: () => void;
  onCloseQualityMenu: () => void;
  onSelectQuality: (levelIndex: number) => void;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onVolumeChange: (volume: number) => void;
  onJumpToLive: () => void;
  onTogglePiP: () => void;
  onToggleFullscreen: () => void;
}

const LivePlayerControls: React.FC<LivePlayerControlsProps> = ({
  visible,
  isPlaying,
  isLoading,
  isMuted,
  volume,
  isFullscreen,
  isPiP,
  pipSupported,
  isAtLiveEdge,
  qualityOptions,
  selectedQualityIndex,
  activeQualityHeight,
  showQualityMenu,
  onToggleQualityMenu,
  onCloseQualityMenu,
  onSelectQuality,
  onTogglePlay,
  onToggleMute,
  onVolumeChange,
  onJumpToLive,
  onTogglePiP,
  onToggleFullscreen,
}) => {
  const qualityMenuRef = useRef<HTMLDivElement | null>(null);

  // Close quality popover when clicking outside
  useEffect(() => {
    if (!showQualityMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (qualityMenuRef.current && !qualityMenuRef.current.contains(e.target as Node)) {
        onCloseQualityMenu();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showQualityMenu, onCloseQualityMenu]);

  const effectiveVolume = isMuted ? 0 : volume;
  const volumePercent = Math.round(effectiveVolume * 100);
  const selectedOption = qualityOptions.find((q) => q.index === selectedQualityIndex);
  const qualityBadgeLabel =
    selectedQualityIndex === -1
      ? activeQualityHeight
        ? `${activeQualityHeight}p`
        : 'Auto'
      : selectedOption?.label || 'Auto';

  const shouldShowOverlay = visible || !isPlaying || showQualityMenu;

  return (
    <AnimatePresence>
      {shouldShowOverlay && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="absolute inset-0 z-20 flex flex-col justify-between bg-gradient-to-t from-black/85 via-transparent to-black/25 pointer-events-none select-none"
        >
          {/* Spacer top */}
          <div />

          {/* Center Play Button when paused and idle */}
          {!isPlaying && !isLoading && (
            <div className="flex items-center justify-center pointer-events-none">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePlay();
                }}
                aria-label="Play"
                className="pointer-events-auto w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-full bg-black/55 hover:bg-black/75 border border-white/20 backdrop-blur-md flex items-center justify-center text-white shadow-2xl transition-transform duration-150 hover:scale-105 active:scale-95 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                <Play className="w-7 h-7 sm:w-8 sm:h-8 ml-1 fill-white" />
              </button>
            </div>
          )}

          {/* Bottom Bar */}
          <div
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className="pointer-events-auto px-3 sm:px-4 pb-3 pt-6 flex items-center justify-between gap-2"
          >
            {/* Left controls */}
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              {/* Play / Pause */}
              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="p-1.5 rounded-full text-white hover:bg-white/15 transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
              >
                {isPlaying ? (
                  <Pause className="w-5 h-5 fill-white" />
                ) : (
                  <Play className="w-5 h-5 fill-white ml-0.5" />
                )}
              </button>

              {/* Volume */}
              <div className="flex items-center gap-1.5 group/volume">
                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={isMuted || volume === 0 ? 'Unmute' : 'Mute'}
                  className="p-1.5 rounded-full text-white hover:bg-white/15 transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-5 h-5" />
                  ) : (
                    <Volume2 className="w-5 h-5" />
                  )}
                </button>
                <div className="hidden sm:flex items-center h-6 w-0 group-hover/volume:w-24 group-focus-within/volume:w-24 overflow-hidden transition-[width] duration-200">
                  <div className="relative flex-shrink-0 w-24 h-6 px-2 flex items-center">
                    {/* Accessible interactive range input layered on top */}
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={effectiveVolume}
                      onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                      aria-label="Volume"
                      className="peer absolute inset-0 z-10 w-full h-full opacity-0 cursor-pointer"
                    />
                    {/* Track */}
                    <div className="relative w-full h-1 rounded-full bg-white/30 pointer-events-none">
                      <div
                        className="absolute inset-y-0 left-0 rounded-full bg-[#E50914]"
                        style={{ width: `${volumePercent}%` }}
                      />
                    </div>
                    {/* Circular thumb positioned within padded track bounds */}
                    <span
                      className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white shadow-md transition-shadow peer-focus-visible:ring-2 peer-focus-visible:ring-white/70"
                      style={{ left: `calc(0.5rem + (100% - 1rem) * ${effectiveVolume})` }}
                    />
                  </div>
                </div>
              </div>

              {/* Live edge button */}
              <button
                type="button"
                onClick={onJumpToLive}
                title={isAtLiveEdge ? 'Watching live' : 'Jump back to live edge'}
                aria-label={isAtLiveEdge ? 'Watching live' : 'Jump to live'}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold uppercase tracking-wider transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50 ${
                  isAtLiveEdge
                    ? 'text-white bg-white/10 hover:bg-white/15'
                    : 'text-gray-300 bg-white/5 hover:bg-white/15 hover:text-white'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    isAtLiveEdge ? 'bg-[#E50914] animate-pulse' : 'bg-gray-500'
                  }`}
                />
                {isAtLiveEdge ? 'Live' : 'Go Live'}
              </button>
            </div>

            {/* Right controls */}
            <div className="flex items-center gap-1 sm:gap-1.5">
              {/* Quality selector */}
              {qualityOptions.length > 1 && (
                <div ref={qualityMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={onToggleQualityMenu}
                    aria-label="Video quality"
                    aria-expanded={showQualityMenu}
                    aria-haspopup="menu"
                    className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-full text-white text-[11px] font-medium transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50 ${
                      showQualityMenu ? 'bg-white/20' : 'hover:bg-white/15'
                    }`}
                  >
                    <Settings className={`w-4 h-4 transition-transform duration-200 ${showQualityMenu ? 'rotate-45' : ''}`} />
                    <span className="hidden sm:inline">{qualityBadgeLabel}</span>
                  </button>

                  <AnimatePresence>
                    {showQualityMenu && (
                      <motion.div
                        role="menu"
                        initial={{ opacity: 0, y: 6, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 6, scale: 0.96 }}
                        transition={{ duration: 0.15 }}
                        className="absolute bottom-full right-0 mb-2 min-w-[152px] rounded-xl bg-[#141414]/95 backdrop-blur-xl border border-white/15 shadow-2xl p-1.5 z-30"
                      >
                        <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                          Quality
                        </div>
                        {qualityOptions.map((option) => {
                          const isActive = option.index === selectedQualityIndex;
                          return (
                            <button
                              key={option.index}
                              type="button"
                              role="menuitemradio"
                              aria-checked={isActive}
                              onClick={() => onSelectQuality(option.index)}
                              className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer ${
                                isActive
                                  ? 'bg-white/15 text-white font-semibold'
                                  : 'text-gray-300 hover:bg-white/10 hover:text-white'
                              }`}
                            >
                              <span className="flex items-center gap-1.5">
                                {option.label}
                                {option.sublabel && (
                                  <span className="text-[10px] text-gray-400 font-normal">
                                    {option.sublabel}
                                  </span>
                                )}
                              </span>
                              {isActive && <Check className="w-3.5 h-3.5 text-[#E50914] flex-shrink-0" />}
                            </button>
                          );
                        })}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Picture-in-Picture */}
              {pipSupported && (
                <button
                  type="button"
                  onClick={onTogglePiP}
                  aria-label={isPiP ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}
                  className={`p-1.5 rounded-full transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50 ${
                    isPiP
                      ? 'text-[#E50914] bg-white/15'
                      : 'text-white hover:bg-white/15'
                  }`}
                >
                  <PictureInPicture2 className="w-5 h-5" />
                </button>
              )}

              {/* Fullscreen */}
              <button
                type="button"
                onClick={onToggleFullscreen}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                className="p-1.5 rounded-full text-white hover:bg-white/15 transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
              >
                {isFullscreen ? (
                  <Minimize className="w-5 h-5" />
                ) : (
                  <Maximize className="w-5 h-5" />
                )}
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default LivePlayerControls;
