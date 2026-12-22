import React, { useEffect, useCallback, useMemo } from "react";
import Navbar from "../components/Navbar";
import Banner from "../components/Banner";
import Row from "../components/Row";
import ContinueWatchingRow from "../components/ContinueWatchingRow";
import ContentErrorPage from "../components/ContentErrorPage";
import WhatsNewModal from "../components/WhatsNewModal";
import { useMovieData } from "../hooks/useMovieData";
import { useContinueWatching } from "../hooks/useContinueWatching";
import { useAppStore } from "../store/useAppStore";
import { useSeo } from "../hooks/useSeo";

const Home: React.FC = () => {
  const { data, loading, error } = useMovieData();

  // SEO for Home page
  useSeo({
    title: undefined, // Uses default title
    description: 'Watch unlimited movies and TV shows on Framely. Stream trending content, top-rated movies, action thrillers and more.',
    type: 'website',
  });

  // Trigger fetch on mount - will use cache if fresh, or refresh if stale
  const fetchData = useCallback(() => {
    useAppStore.getState().fetchMovieData(true); // Force refresh
  }, []);

  useEffect(() => {
    useAppStore.getState().fetchMovieData();
    useAppStore.getState().fetchLiveChannels(); // prefetch so Live TV loads instantly
    useAppStore.getState().fetchAnimeCatalog(); // prefetch so Anime loads instantly
  }, []);

  // Get My List and Continue Watching
  const myList = useAppStore((state) => state.myList);
  const animeCatalog = useAppStore((state) => state.animeCatalog);
  const removeFromWatchHistory = useAppStore((state) => state.removeFromWatchHistory);
  
  // Use the enriched first 6 trending items (logos/keywords/ratings loaded by backend)
  const bannerMovies = useMemo(() => data.trending.slice(0, 6), [data.trending]);

  // Combine all movies for continue watching lookup
  const allMovies = useMemo(() => [
    ...data.trending,
    ...data.topRated,
    ...data.action,
    ...data.comedy,
    ...data.horror,
    ...data.romance,
    ...data.documentaries,
    ...data.upcoming,
    ...data.hindi,
    ...animeCatalog.trending,
    ...animeCatalog.topRated,
    ...animeCatalog.movies,
    ...myList,
  ], [data, animeCatalog, myList]);
  
  const continueWatchingItems = useContinueWatching(allMovies);

  const handleRemoveFromContinueWatching = useCallback((id: string) => {
    removeFromWatchHistory(id);
  }, [removeFromWatchHistory]);

  // Check if we have any data - computed AFTER all hooks
  const hasNoData = !loading && 
    data.trending.length === 0 && 
    data.topRated.length === 0 && 
    data.action.length === 0;

  if (error || hasNoData) {
    return (
      <ContentErrorPage 
        errorMessage="Sorry we're having trouble with your request."
      />
    );
  }

  return (
    <div 
      className="relative min-h-screen bg-[#141414]"
      style={{
        backgroundImage: 'linear-gradient(to bottom, rgba(120, 15, 15, 0.4) 0px, rgba(60, 10, 10, 0.3) 150px, rgba(20, 20, 20, 1) 500px)',
        backgroundRepeat: 'no-repeat'
      }}
    >
      <WhatsNewModal />
      <Navbar />
      <main className="relative z-10 pt-20 md:pt-24 mb-24">
        {/* Hero banner — self-contained block, rows sit below it (Netflix layout) */}
        <Banner movies={bannerMovies} loading={loading} />

        {/* Content rows — start cleanly below the banner with no overlap */}
        <section className="relative z-20 space-y-2 pt-6 pb-8" style={{ overflowX: 'clip' }}>
          {/* Watch It Again / Continue Watching - shown first if user has items */}
          {continueWatchingItems.length > 0 && (
            <ContinueWatchingRow
              items={continueWatchingItems}
              onRemove={handleRemoveFromContinueWatching}
            />
          )}
          
          <Row title="Trending Now" movies={data.trending} loading={loading} />
          {myList.length > 0 && (
            <Row title="My List" movies={myList} loading={false} />
          )}
          <Row title="Upcoming Movies & Shows" movies={data.upcoming} loading={loading} />
          <Row title="Top Rated" movies={data.topRated} loading={loading} />
          <Row title="Popular in India" movies={data.hindi} loading={loading} />
          <Row title="Action Thrillers" movies={data.action} loading={loading} />
          <Row title="Scary Movies" movies={data.horror} loading={loading} />
        </section>
      </main>
    </div>
  );
};

export default Home;
