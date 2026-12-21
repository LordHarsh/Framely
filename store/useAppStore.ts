import { create } from "zustand";
import { persist, createJSONStorage, type PersistStorage } from "zustand/middleware";
import { Movie } from "../types";
import axios from "axios";
import { logger } from "../utils/logger";
import { AnimeCatalog, fetchAnimeCatalog as fetchAnimeCatalogFromSource } from "../services/anime";
import { slimMovie, isSlim } from "../utils/slimMovie";

export interface MovieData {
  trending: Movie[];
  topRated: Movie[];
  action: Movie[];
  comedy: Movie[];
  horror: Movie[];
  romance: Movie[];
  documentaries: Movie[];
  upcoming: Movie[];
  hindi: Movie[];
}

export interface LiveChannel {
  id: string;
  channelName: string;
  slug?: string;
  logoUrl?: string;
  category?: string;
  country?: string;
  server?: string;
  channelCode?: string;
}

const emptyAnimeCatalog: AnimeCatalog = { trending: [], topRated: [], movies: [] };

interface AppState {
  // My List functionality
  myList: Movie[];
  selectedMovie: Movie | null;
  addToList: (movie: Movie) => void;
  removeFromList: (movieId: number) => void;
  isInList: (movieId: number) => boolean;
  openMoreInfo: (movie: Movie) => void;
  closeMoreInfo: () => void;

  // Movie data caching
  movieData: MovieData;
  movieDataLoading: boolean;
  movieDataError: Error | null;
  lastFetched: number | null;
  fetchMovieData: (force?: boolean) => Promise<void>;

  // Live channels
  liveChannels: LiveChannel[];
  liveChannelsLoading: boolean;
  liveChannelsError: string | null;
  lastLiveChannelsFetched: number | null;
  fetchLiveChannels: (force?: boolean) => Promise<void>;

  // Anime catalog
  animeCatalog: AnimeCatalog;
  animeCatalogLoading: boolean;
  animeCatalogError: string | null;
  lastAnimeCatalogFetched: number | null;
  fetchAnimeCatalog: (force?: boolean) => Promise<void>;

  // Trailer Cache
  trailerCache: Record<number, string | null>;
  getTrailer: (id: number) => string | null | undefined;
  setTrailer: (id: number, url: string | null) => void;

  // Trailer Playback State
  playingTrailer: { videoId: string; movie: Movie } | null;
  setPlayingTrailer: (videoId: string, movie: Movie) => void;
  clearPlayingTrailer: () => void;

  // Global Hover State - ensures only one card is hovered at a time
  hoveredMovieId: string | null;
  setHoveredMovie: (movieId: string | null) => void;
  clearHoveredMovie: () => void;

  // Banner Trailer State - for seamless handoff to MoreInfoModal
  bannerTrailerState: { 
    wasPlaying: boolean; 
    trailerId: string | null;
    playbackTime?: number;
    wasMuted?: boolean;
  } | null;
  setBannerTrailerState: (state: { 
    wasPlaying: boolean; 
    trailerId: string | null;
    playbackTime?: number;
    wasMuted?: boolean;
  } | null) => void;
  // Watch History State
  watchHistory: Record<string, { season?: number; episode?: number; lastWatched: number; timestamp?: number; duration?: number; mediaType?: 'movie' | 'tv'; movie?: Movie }>;
  updateWatchHistory: (id: number | string, data: { season?: number; episode?: number; timestamp?: number; duration?: number; mediaType?: 'movie' | 'tv'; movie?: Movie }) => void;
  getWatchHistory: (id: number | string) => { season?: number; episode?: number; lastWatched: number; timestamp?: number; duration?: number; mediaType?: 'movie' | 'tv'; movie?: Movie } | undefined;
  removeFromWatchHistory: (id: number | string) => void;

  // Ad Blocker Modal Preference
  hideAdBlockerModal: boolean;
  setHideAdBlockerModal: (hide: boolean) => void;

  // Player Selection
  preferredPlayer: string;
  setPreferredPlayer: (player: string) => void;
}

const CACHE_TTL = 30 * 60 * 1000; // 30 minutes in milliseconds

// Playback position is reported several times a second by the embedded players.
// Persisting it once every few seconds of progress is plenty for "resume where I left off".
const PROGRESS_SAVE_INTERVAL_S = 5;

// A saved position is treated differently below, at and above 10 s and 95 % of the duration
// (Continue Watching, resume), so a save that crosses one of these cut-offs is never skipped.
const progressZone = (timestamp: number, duration?: number) =>
  `${Math.sign(timestamp - 10)}:${duration ? Math.sign(timestamp - duration * 0.95) : 0}`;

// ---- Persistence ---------------------------------------------------------
// zustand's persist middleware serialises and writes on EVERY set(), including
// sets that only touch transient UI state (hover, loading flags, trailer cache).
// Only write when one of the persisted slices actually changed.
type PersistedState = Pick<AppState, "myList" | "watchHistory" | "hideAdBlockerModal" | "preferredPlayer">;

const jsonStorage = createJSONStorage<PersistedState>(() => localStorage);
let lastWritten: PersistedState | null = null;

const changeOnlyStorage: PersistStorage<PersistedState> | undefined = jsonStorage && {
  getItem: (name) => jsonStorage.getItem(name),
  setItem: (name, value) => {
    const next = value.state;
    const keys = Object.keys(next) as (keyof PersistedState)[];
    if (lastWritten && keys.every((key) => Object.is(lastWritten![key], next[key]))) return;
    jsonStorage.setItem(name, value);
    // Only remember the state once it is really in storage, so a failed write is retried.
    lastWritten = next;
  },
  removeItem: (name) => {
    lastWritten = null;
    return jsonStorage.removeItem(name);
  },
};

// A title is slimmed once per source object and the result reused. Progress updates that carry
// the same details object therefore store the same reference and are recognised as unchanged,
// while a freshly fetched details object still replaces what was stored before.
const storedMovieCache = new WeakMap<object, Movie>();
const toStoredMovie = (movie: Movie): Movie => {
  // Not an object (a details request answered with text, say): store it as it is.
  if (typeof movie !== 'object') return movie;
  let stored = storedMovieCache.get(movie);
  if (!stored) {
    stored = slimMovie(movie);
    storedMovieCache.set(movie, stored);
  }
  return stored;
};

const emptyMovieData: MovieData = {
  trending: [],
  topRated: [],
  action: [],
  comedy: [],
  horror: [],
  romance: [],
  documentaries: [],
  upcoming: [],
  hindi: [],
};

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      // My List state
      myList: [],
      selectedMovie: null,

      // Movie data state
      movieData: emptyMovieData,
      movieDataLoading: false,
      movieDataError: null,
      lastFetched: null,

      // Live channels state
      liveChannels: [],
      liveChannelsLoading: false,
      liveChannelsError: null,
      lastLiveChannelsFetched: null,

      // Anime catalog
      animeCatalog: emptyAnimeCatalog,
      animeCatalogLoading: false,
      animeCatalogError: null,
      lastAnimeCatalogFetched: null,

      // Trailer Cache - NOT persisted to avoid quota issues
      trailerCache: {} as Record<number, string | null>,
      getTrailer: (id: number) => get().trailerCache[id],
      setTrailer: (id: number, url: string | null) => {
        // Limit cache size to 100 entries to prevent memory bloat
        const cache = get().trailerCache;
        const keys = Object.keys(cache);
        if (keys.length > 100) {
          // Remove oldest 20 entries
          const toRemove = keys.slice(0, 20);
          const newCache = { ...cache };
          toRemove.forEach(k => delete newCache[Number(k)]);
          set({ trailerCache: { ...newCache, [id]: url } });
        } else {
          set({ trailerCache: { ...cache, [id]: url } });
        }
      },

      // Trailer Playback State
      playingTrailer: null,
      setPlayingTrailer: (videoId: string, movie: Movie) =>
        set({ playingTrailer: { videoId, movie } }),
      clearPlayingTrailer: () => set({ playingTrailer: null }),

      // Global Hover State
      hoveredMovieId: null as string | null,
      setHoveredMovie: (movieId: string | null) => {
        // Every card calls this on mouseleave; don't notify ~1000 subscribers for a no-op.
        if (get().hoveredMovieId !== movieId) set({ hoveredMovieId: movieId });
      },
      clearHoveredMovie: () => {
        if (get().hoveredMovieId !== null) set({ hoveredMovieId: null });
      },

      // Banner Trailer State
      bannerTrailerState: null,
      setBannerTrailerState: (state) => set({ bannerTrailerState: state }),

      // Watch History
      watchHistory: {},
      updateWatchHistory: (id, data) => {
        const prev = get().watchHistory[id];

        // Keep only the fields the UI needs from the title: a full TMDB details object is about
        // 80 KB on average, up to about 280 KB. The stored object itself is sometimes handed back
        // to us (details not loaded yet): keep it as is.
        const movie = !data.movie
          ? prev?.movie
          : data.movie === prev?.movie
            ? prev.movie
            : toStoredMovie(data.movie);

        // Pure progress tick (same episode, a few seconds further on): nothing worth a store
        // update yet. A step back is always saved, so the saved position is never ahead of the
        // player.
        const isProgressOnly =
          prev !== undefined &&
          prev.timestamp !== undefined &&
          data.timestamp !== undefined &&
          data.season === prev.season &&
          data.episode === prev.episode &&
          (data.mediaType === undefined || data.mediaType === prev.mediaType) &&
          Math.abs((data.duration ?? 0) - (prev.duration ?? 0)) < 1 &&
          movie === prev.movie;
        if (isProgressOnly) {
          const ahead = data.timestamp! - prev.timestamp!;
          if (
            ahead >= 0 &&
            ahead < PROGRESS_SAVE_INTERVAL_S &&
            progressZone(data.timestamp!, data.duration) ===
              progressZone(prev.timestamp!, prev.duration)
          ) {
            return;
          }
        }

        set((state) => ({
          watchHistory: {
            ...state.watchHistory,
            [id]: { ...state.watchHistory[id], ...data, movie, lastWatched: Date.now() },
          },
        }));
      },
      getWatchHistory: (id) => get().watchHistory[id],
      removeFromWatchHistory: (id) =>
        set((state) => {
          const newHistory = { ...state.watchHistory };
          delete newHistory[String(id)];
          return { watchHistory: newHistory };
        }),

      // Ad Blocker Modal Preference
      hideAdBlockerModal: false,
      setHideAdBlockerModal: (hide: boolean) => set({ hideAdBlockerModal: hide }),

      // Player Selection
      preferredPlayer: 'cinesrc',
      setPreferredPlayer: (player: string) => set({ preferredPlayer: player }),

      // My List actions
      addToList: (movie) => {
        const { myList } = get();
        if (!myList.find((m) => m.id === movie.id)) {
          set({ myList: [...myList, slimMovie(movie, true)] });
        }
      },
      removeFromList: (movieId) => {
        set({ myList: get().myList.filter((m) => m.id !== movieId) });
      },
      isInList: (movieId) => {
        return !!get().myList.find((m) => m.id === movieId);
      },
      openMoreInfo: (movie) => {
        set({ selectedMovie: movie });
      },
      closeMoreInfo: () => {
        set({ selectedMovie: null });
      },

      // Live channel fetching — called from Home so data is ready before the user navigates to Live TV
      // Uses ntv.st API with pagination; loads the first page (50 channels) eagerly.
      fetchLiveChannels: async (force = false) => {
        const { lastLiveChannelsFetched, liveChannelsLoading, liveChannels } = get();
        const now = Date.now();
        const isCacheFresh = lastLiveChannelsFetched && now - lastLiveChannelsFetched < CACHE_TTL;

        if (!force && isCacheFresh && liveChannels.length > 0) return;
        if (liveChannelsLoading) return;

        set({ liveChannelsLoading: true, liveChannelsError: null });
        try {
          const res = await fetch('https://ntv.st/api/get-channels?limit=50&offset=0');
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();

          const rawList: any[] = Array.isArray(data) ? data : (data.channels ?? data.data ?? []);
          const channels: LiveChannel[] = rawList
            .filter((c: any) => c.channel_id ?? c.id)
            .map((c: any) => ({
              id: String(c.channel_id ?? c.id),
              channelName: c.channel_name ?? c.name ?? c.channelName ?? '',
              slug: String(c.channel_id ?? c.id),
              logoUrl: (c.channel_image || c.logo || c.logoUrl) || undefined,
              category: c.category,
              country: c.country,
              server: c.server,
              channelCode: c.channel_code,
            }));

          set({ liveChannels: channels, liveChannelsLoading: false, lastLiveChannelsFetched: now });
          logger.log(`✅ Live channels fetched: ${channels.length}`);
        } catch (err: any) {
          logger.error('❌ Error fetching live channels:', err);
          set({ liveChannelsError: err.message || 'Failed to load channels', liveChannelsLoading: false });
        }
      },

      // Anime catalog fetching — called from Home so the Anime page is ready on arrival.
      fetchAnimeCatalog: async (force = false) => {
        const { lastAnimeCatalogFetched, animeCatalogLoading, animeCatalog } = get();
        const now = Date.now();
        const isCacheFresh = lastAnimeCatalogFetched && now - lastAnimeCatalogFetched < CACHE_TTL;
        const hasCatalog = animeCatalog.trending.length + animeCatalog.topRated.length + animeCatalog.movies.length > 0;

        if (!force && isCacheFresh && hasCatalog) return;
        if (animeCatalogLoading) return;

        set({ animeCatalogLoading: true, animeCatalogError: null });
        try {
          const catalog = await fetchAnimeCatalogFromSource();
          set({ animeCatalog: catalog, animeCatalogLoading: false, lastAnimeCatalogFetched: now });
          logger.log(`✅ Anime catalog fetched: ${catalog.trending.length + catalog.topRated.length + catalog.movies.length}`);
        } catch (err: any) {
          logger.error('❌ Error fetching anime catalog:', err);
          set({ animeCatalogError: err.message || 'Failed to load anime', animeCatalogLoading: false });
        }
      },

      // Movie data fetching with intelligent caching
      fetchMovieData: async (force = false) => {
        const { lastFetched, movieDataLoading, movieData } = get();
        const now = Date.now();

        // Check if cache is fresh (within TTL)
        const isCacheFresh = lastFetched && now - lastFetched < CACHE_TTL;

        // Skip fetch if cache is fresh and not forced
        if (!force && isCacheFresh) {
          logger.log("✓ Using cached movie data (fresh)");
          return;
        }

        // Skip if already loading
        if (movieDataLoading) {
          logger.log("⏳ Movie data fetch already in progress");
          return;
        }

        // If cache exists but is stale, show cached data while fetching
        const hasCache = movieData.trending.length > 0;
        if (hasCache && !isCacheFresh) {
          logger.log("🔄 Cache stale, refreshing in background...");
        }

        try {
          set({ movieDataLoading: true, movieDataError: null });

          const backendUrl =
            import.meta.env.VITE_BACKEND_URL || (import.meta.env.PROD ? '' : 'http://localhost:3001');
          const response = await axios.get(`${backendUrl}/api/movies/homepage`);

          // Defensive: Ensure response has the expected structure
          const responseData = response.data || {};
          const safeData: MovieData = {
            trending: Array.isArray(responseData.trending) ? responseData.trending : [],
            topRated: Array.isArray(responseData.topRated) ? responseData.topRated : [],
            action: Array.isArray(responseData.action) ? responseData.action : [],
            comedy: Array.isArray(responseData.comedy) ? responseData.comedy : [],
            horror: Array.isArray(responseData.horror) ? responseData.horror : [],
            romance: Array.isArray(responseData.romance) ? responseData.romance : [],
            documentaries: Array.isArray(responseData.documentaries) ? responseData.documentaries : [],
            upcoming: Array.isArray(responseData.upcoming) ? responseData.upcoming : [],
            hindi: Array.isArray(responseData.hindi) ? responseData.hindi : []
          };

          set({
            movieData: safeData,
            movieDataLoading: false,
            lastFetched: Date.now(),
            movieDataError: null,
          });

          logger.log("✅ Movie data fetched and cached successfully");
        } catch (err) {
          logger.error("❌ Error fetching movie data:", err);
          set({
            movieDataError:
              err instanceof Error
                ? err
                : new Error("Failed to fetch movie data"),
            movieDataLoading: false,
          });
        }
      },
    }),
    {
      name: "framley-storage",
      storage: changeOnlyStorage,
      // Only persist essential user data, NOT large cached data
      partialize: (state): PersistedState => ({
        myList: state.myList,
        watchHistory: state.watchHistory,
        hideAdBlockerModal: state.hideAdBlockerModal,
        preferredPlayer: state.preferredPlayer,
      }),
      // Migrate old player IDs that no longer exist
      migrate: (persistedState: any, version: number) => {
        if (persistedState?.preferredPlayer === 'nxsha' || persistedState?.preferredPlayer === 'videasy' || persistedState?.preferredPlayer === 'vidking') {
          persistedState.preferredPlayer = 'cinesrc';
        }
        // v5: titles in My List / watch history used to be stored as full TMDB detail objects.
        // An entry that cannot be slimmed is kept as stored: a throw here would make persist
        // drop everything.
        if (version < 5 && persistedState) {
          if (Array.isArray(persistedState.myList)) {
            persistedState.myList = persistedState.myList.map((m: any) => {
              try {
                return isSlim(m, true) ? m : slimMovie(m, true);
              } catch {
                return m;
              }
            });
          }
          const history = persistedState.watchHistory;
          if (history && typeof history === 'object') {
            for (const key of Object.keys(history)) {
              const entry = history[key];
              try {
                if (entry?.movie && !isSlim(entry.movie)) entry.movie = slimMovie(entry.movie);
              } catch {
                // keep the entry as stored
              }
            }
          }
        }
        return persistedState;
      },
      version: 5,
    }
  )
);
