import type { Movie, Season } from '../types';

/**
 * A full TMDB detail response (with append_to_response=images,videos,credits) is about
 * 80 KB per title on average and up to about 280 KB. The UI only ever reads a handful of
 * fields from a title that is kept in My List / watch history, so that is all we keep
 * (about 1 KB; a My List title also keeps its cast).
 */
type AnyMovie = Partial<Movie> & Record<string, any>;

const pickLogo = (movie: AnyMovie): { file_path: string; iso_639_1: string } | undefined => {
  const logos = movie.images?.logos;
  if (!Array.isArray(logos) || logos.length === 0) return undefined;
  const best = logos.find((l: any) => l?.iso_639_1 === 'en') || logos[0];
  return best?.file_path ? { file_path: best.file_path, iso_639_1: best.iso_639_1 } : undefined;
};

const slimSeasons = (seasons: unknown): Season[] | undefined => {
  if (!Array.isArray(seasons) || seasons.length === 0) return undefined;
  return seasons.filter(Boolean).map((s: any) => ({
    air_date: s.air_date,
    episode_count: s.episode_count,
    id: s.id,
    name: s.name,
    overview: s.overview ?? '',
    poster_path: s.poster_path,
    season_number: s.season_number,
    vote_average: s.vote_average,
  }));
};

export function slimMovie(movie: AnyMovie, keepCast = false): Movie {
  const logo = pickLogo(movie);

  const slim: Movie = {
    id: movie.id as number,
    backdrop_path: movie.backdrop_path ?? null,
    poster_path: movie.poster_path ?? null,
    overview: movie.overview ?? '',
    vote_average: movie.vote_average ?? 0,
    // Kept as found: details objects have `genres` but no ids, and the UI shows no genre
    // names for them.
    genre_ids: movie.genre_ids as number[],
  };

  // Optional fields: only written when present so the stored object stays minimal.
  if (movie.title !== undefined) slim.title = movie.title;
  if (movie.name !== undefined) slim.name = movie.name;
  if (movie.original_name !== undefined) slim.original_name = movie.original_name;
  if (movie.media_type !== undefined) slim.media_type = movie.media_type;
  if (movie.vote_count !== undefined) slim.vote_count = movie.vote_count;
  if (movie.first_air_date !== undefined) slim.first_air_date = movie.first_air_date;
  if (movie.release_date !== undefined) slim.release_date = movie.release_date;
  if (movie.runtime !== undefined) slim.runtime = movie.runtime;
  if (movie.number_of_seasons !== undefined) slim.number_of_seasons = movie.number_of_seasons;
  if (Array.isArray(movie.genres)) {
    slim.genres = movie.genres.filter(Boolean).map((g: any) => ({ id: g.id, name: g.name }));
  }
  const seasons = slimSeasons(movie.seasons);
  if (seasons) slim.seasons = seasons;
  if (logo) slim.images = { logos: [logo] };
  // My List copies keep the cast: the More Info modal lists it straight from the stored title.
  const cast = keepCast ? movie.credits?.cast : undefined;
  if (Array.isArray(cast) && cast.length > 0) {
    slim.credits = {
      cast: cast.filter(Boolean).map((c: any) => ({ name: c.name, character: c.character })),
    };
  }

  return slim;
}

/** True when nothing heavy is attached to the title (a My List copy may keep its cast). */
export function isSlim(movie: AnyMovie | undefined, castAllowed = false): boolean {
  if (!movie) return true;
  const images = movie.images as Record<string, unknown[]> | undefined;
  return (
    (castAllowed ? !movie.credits?.crew : !movie.credits) &&
    !movie.videos &&
    !movie.recommendations &&
    !movie.production_companies &&
    (!images || (!images.backdrops && !images.posters && (images.logos?.length ?? 0) <= 1))
  );
}
