import { MediaItem } from '../types/movie';
import {
  CURATED_CATALOG,
  dynamicItemsCache,
  tmdbService,
  searchImdbSuggestions,
  transliterateToEnglish,
  httpGetJson,
  normalizeGenre,
} from './tmdb';
import { EXTRA_CATALOG } from '../data/extraCatalog';
import { cinemetaCatalog, GENRE_TO_CINEMETA, getCinemetaMeta } from './cinemeta';
import { isRussianOrSoviet } from './contentFilter';
import { deduplicateMediaItems, normalizeTitleKey } from './mediaDedupe';

export interface SimilarMediaItem extends MediaItem {
  similarityScore?: number;
  matchReason?: string;
}

const recommendationsCache = new Map<string, SimilarMediaItem[]>();

// Generic wrapper tags that should NEVER count as a true genre similarity
const GENERIC_GENRES = new Set([
  'кіно',
  'фільм',
  'серіал',
  'movie',
  'film',
  'tv series',
  'series',
  'українське кіно',
  'ukrainian cinema',
  'кино',
  'фильм',
  'сериал',
]);

const STOPWORDS = new Set([
  'його', 'вони', 'вона', 'воно', 'після', 'цього', 'цьому', 'через', 'проти', 'разом',
  'перед', 'також', 'може', 'має', 'бути', 'який', 'яка', 'яке', 'якщо', 'коли',
  'того', 'потім', 'свого', 'своєї', 'своїх', 'фільм', 'серіал', 'історія', 'сюжет',
  'життя', 'події', 'новий', 'нова', 'про', 'для', 'але', 'щоб', 'що', 'як', 'де',
  'the', 'and', 'with', 'from', 'that', 'this', 'part', 'movie', 'series', 'film',
]);

function extractPlotKeywords(text?: string): string[] {
  if (!text || text.length < 24) return [];
  const words = text
    .toLowerCase()
    .replace(/[^a-zа-яіїєґ0-9\s]/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
  return Array.from(new Set(words)).slice(0, 30);
}

function normalizePerson(name?: string): string {
  if (!name) return '';
  return name
    .toLowerCase()
    .replace(/[^a-zа-яіїєґ]/gi, '')
    .trim();
}

function extractSpecificGenres(genres?: string[]): string[] {
  if (!Array.isArray(genres)) return [];
  const out: string[] = [];
  for (const g of genres) {
    const canonical = normalizeGenre(g).trim();
    const low = canonical.toLowerCase();
    if (!low || GENERIC_GENRES.has(low)) continue;
    if (!out.includes(canonical)) out.push(canonical);
  }
  return out;
}

const EXTRA_GENRE_TO_CINEMETA: Record<string, string> = {
  ...GENRE_TO_CINEMETA,
  Жахи: 'Horror',
  Детектив: 'Mystery',
  Мелодрама: 'Romance',
  Історичний: 'History',
  Військовий: 'War',
  Біографія: 'Biography',
  Документальний: 'Documentary',
  Містика: 'Mystery',
  Мультфільм: 'Animation',
};

function extractFranchiseBaseTitle(rawTitle?: string): string {
  if (!rawTitle) return '';
  let t = rawTitle.split(/[:\-–(]/)[0].trim();
  t = t
    .replace(
      /\s+(?:part|ч\.?|частина|chapter|vol\.?)\s*(?:\d+|one|two|three|four|five|six|i{1,3}|iv|v|vi{0,3})$/i,
      ''
    )
    .replace(/\s+(?:\d+|i{1,3}|iv|v|vi{0,3})$/i, '')
    .trim();
  return t;
}

function isSequelOrFranchiseSibling(source: MediaItem, candidate: MediaItem): boolean {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-zа-яіїєґ0-9\s]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

  const sBases = [
    extractFranchiseBaseTitle(source.title),
    extractFranchiseBaseTitle(source.originalTitle),
  ]
    .map(norm)
    .filter((s) => s.length >= 4);

  const cBases = [
    extractFranchiseBaseTitle(candidate.title),
    extractFranchiseBaseTitle(candidate.originalTitle),
  ]
    .map(norm)
    .filter((s) => s.length >= 4);

  if (sBases.length === 0 || cBases.length === 0) return false;

  for (const sb of sBases) {
    for (const cb of cBases) {
      if (sb === cb) return true;
      if (sb.length >= 5 && cb.startsWith(`${sb} `)) {
        const rest = cb.slice(sb.length + 1);
        if (/^(?:\d+|i{1,3}|iv|v|vi{0,3}|part|частина)\b/i.test(rest)) {
          return true;
        }
      }
      if (cb.length >= 5 && sb.startsWith(`${cb} `)) {
        const rest = sb.slice(cb.length + 1);
        if (/^(?:\d+|i{1,3}|iv|v|vi{0,3}|part|частина)\b/i.test(rest)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Calculates strict similarity score and clear match reason between source media and candidate.
 * Rejects unrelated items that share zero specific genres, cast, director, or franchise.
 */
export function scoreSimilarity(
  source: MediaItem,
  candidate: MediaItem
): { score: number; reason?: string } {
  if (candidate.id.toString() === source.id.toString()) return { score: -1 };
  if (source.imdbId && candidate.imdbId && source.imdbId === candidate.imdbId) return { score: -1 };

  const sTitleNorm = normalizeTitleKey(source.title);
  const cTitleNorm = normalizeTitleKey(candidate.title);
  if (sTitleNorm && sTitleNorm === cTitleNorm) return { score: -1 };

  if (isRussianOrSoviet(candidate)) return { score: -1 };

  let score = 0;
  let primaryReason: string | undefined;
  let hasRealAffinity = false;

  // 0. Direct Sequel / Franchise Sibling (+260 pts — always shown first in chronological order)
  if (isSequelOrFranchiseSibling(source, candidate)) {
    score += 260;
    hasRealAffinity = true;
    primaryReason = 'Інша частина / Продовження';
  }

  // 1. Director match (+70 pts)
  if (source.director && candidate.director) {
    const sDir = normalizePerson(source.director);
    const cDir = normalizePerson(candidate.director);
    if (sDir.length >= 4 && cDir.length >= 4 && (sDir.includes(cDir) || cDir.includes(sDir))) {
      score += 70;
      hasRealAffinity = true;
      primaryReason = `Режисер: ${candidate.director}`;
    }
  }

  // 2. Franchise / Universe / Title overlap (+55 pts)
  const sWords = `${source.title} ${source.originalTitle || ''}`
    .toLowerCase()
    .replace(/[^a-zа-яіїєґ0-9\s]/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
  const cWords = `${candidate.title} ${candidate.originalTitle || ''}`
    .toLowerCase()
    .replace(/[^a-zа-яіїєґ0-9\s]/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));

  const commonWords = Array.from(new Set(sWords)).filter((w) => cWords.includes(w));
  if (commonWords.length > 0) {
    score += 55 + Math.min(20, (commonWords.length - 1) * 10);
    hasRealAffinity = true;
    if (!primaryReason) {
      primaryReason = 'Франшиза та схожий всесвіт';
    }
  }

  // 3. Cast overlap (+34 pts per overlapping actor, up to 68 pts)
  if (source.cast && source.cast.length > 0 && candidate.cast && candidate.cast.length > 0) {
    const sCastNorm = source.cast.map(normalizePerson).filter((n) => n.length >= 4);
    let matchedActorName: string | undefined;
    let matchCount = 0;

    for (const actor of candidate.cast) {
      const aNorm = normalizePerson(actor);
      if (aNorm.length >= 4 && sCastNorm.some((sc) => sc.includes(aNorm) || aNorm.includes(sc))) {
        matchCount++;
        if (!matchedActorName) matchedActorName = actor;
      }
    }

    if (matchCount > 0) {
      score += Math.min(68, matchCount * 34);
      hasRealAffinity = true;
      if (!primaryReason && matchedActorName) {
        primaryReason = `У ролях: ${matchedActorName}`;
      }
    }
  }

  // 4. Specific Genres overlap (strictly ignoring generic tags like "Кіно" / "Фільм")
  const sSpecGenres = extractSpecificGenres(source.genres);
  const cSpecGenres = extractSpecificGenres(candidate.genres);
  const matchedGenres: string[] = [];

  if (sSpecGenres.length > 0 && cSpecGenres.length > 0) {
    const sLowSet = new Set(sSpecGenres.map((g) => g.toLowerCase()));
    for (const cg of cSpecGenres) {
      if (sLowSet.has(cg.toLowerCase())) {
        matchedGenres.push(cg);
      }
    }

    if (matchedGenres.length > 0) {
      // Strong quadratic-like bonus when 2+ genres overlap (e.g. Sci-Fi + Adventure)
      const genrePts =
        matchedGenres.length >= 3
          ? 85
          : matchedGenres.length === 2
            ? 62
            : 32;
      score += genrePts;
      hasRealAffinity = true;
      if (!primaryReason) {
        primaryReason = `Жанр: ${matchedGenres.slice(0, 2).join(', ')}`;
      }
    } else {
      // Penalize completely different genres so unrelated films don't sneak in
      score -= 35;
    }
  }

  // 5. Plot/Overview thematic keyword overlap (+8 pts per keyword, up to 32 pts)
  const sKeywords = extractPlotKeywords(source.overview);
  if (sKeywords.length > 0 && candidate.overview) {
    const cOverviewLow = candidate.overview.toLowerCase();
    let plotMatches = 0;
    for (const kw of sKeywords) {
      if (cOverviewLow.includes(kw)) {
        plotMatches++;
      }
    }
    if (plotMatches >= 2) {
      score += Math.min(32, plotMatches * 8);
      if (plotMatches >= 3) hasRealAffinity = true;
      if (!primaryReason && plotMatches >= 3) {
        primaryReason = 'Схожий сюжет та атмосфера';
      }
    }
  }

  // Reject candidates with ZERO real genre, cast, director, franchise, or thematic match
  if (!hasRealAffinity) {
    return { score: -1 };
  }

  // 6. Media Type compatibility (+20 same type, -22 cross-type unless franchise/director match)
  if (candidate.mediaType === source.mediaType) {
    score += 20;
  } else if (commonWords.length === 0) {
    score -= 22;
  }

  // 7. Era proximity (within 4 years: +8 pts, within 8 years: +4 pts)
  if (source.year && candidate.year) {
    const dy = Math.abs(source.year - candidate.year);
    if (dy <= 4) score += 8;
    else if (dy <= 8) score += 4;
  }

  // 8. Quality & rating tie-breakers (kept modest so relevance always dominates)
  if (candidate.rating && candidate.rating >= 7.0) {
    score += Math.min(6, (candidate.rating - 6.5) * 2);
  }
  if (candidate.posterPath && !candidate.posterPath.startsWith('data:image')) {
    score += 4;
  }

  return { score, reason: primaryReason };
}

/**
 * Returns a list of highly relevant similar movies/series for a given media item.
 * Enriches source metadata if needed, queries genre/director/cast catalogs, and ranks strictly.
 */
export async function getSimilarMedia(
  sourceInput: MediaItem,
  limit: number = 18
): Promise<SimilarMediaItem[]> {
  if (!sourceInput) return [];

  const cacheKey = `${sourceInput.id}:${sourceInput.imdbId || ''}`;
  if (recommendationsCache.has(cacheKey)) {
    return recommendationsCache.get(cacheKey)!;
  }

  // Enrich source item if it lacks specific genres, director, or cast (common for IMDb suggestion items)
  let source = sourceInput;
  const specGenresInit = extractSpecificGenres(source.genres);
  if (
    source.imdbId &&
    (specGenresInit.length === 0 || !source.cast?.length || !source.director)
  ) {
    try {
      const meta = await Promise.race([
        getCinemetaMeta(source.imdbId, source.mediaType === 'tv' ? 'series' : 'movie'),
        new Promise<null>((r) => setTimeout(() => r(null), 1800)),
      ]);
      if (meta) {
        source = {
          ...source,
          genres: extractSpecificGenres(meta.genres).length > 0 ? meta.genres : source.genres,
          cast: meta.cast?.length ? meta.cast : source.cast,
          director: meta.director || source.director,
          overview: source.overview && source.overview.length > 60 ? source.overview : meta.overview || source.overview,
        };
      }
    } catch {
      // ignore
    }
  }

  const localPool: MediaItem[] = [
    ...CURATED_CATALOG,
    ...EXTRA_CATALOG,
    ...Array.from(dynamicItemsCache.values()),
  ];

  const candidateMap = new Map<string, MediaItem>();
  for (const item of localPool) {
    if (!item) continue;
    const key = item.imdbId || item.id.toString();
    if (!candidateMap.has(key)) {
      candidateMap.set(key, item);
    }
  }

  const scoreCandidateList = (items: MediaItem[]): SimilarMediaItem[] => {
    const scored: SimilarMediaItem[] = [];
    for (const cand of items) {
      const { score, reason } = scoreSimilarity(source, cand);
      if (score >= 42) {
        scored.push({
          ...cand,
          similarityScore: score,
          matchReason: reason,
        });
      }
    }
    return scored.sort((a, b) => {
      const aSeq = (a.similarityScore || 0) >= 250 ? 1 : 0;
      const bSeq = (b.similarityScore || 0) >= 250 ? 1 : 0;
      if (aSeq !== bSeq) return bSeq - aSeq;
      if (aSeq === 1 && bSeq === 1) {
        const yDiff = (a.year || 0) - (b.year || 0);
        if (yDiff !== 0) return yDiff;
      }
      return (b.similarityScore || 0) - (a.similarityScore || 0);
    });
  };

  let results = scoreCandidateList(Array.from(candidateMap.values()));

  // Live enrichment across matching genres, Jikan anime recommendations, director & lead actor
  try {
    const livePromises: Promise<MediaItem[]>[] = [];
    const specGenres = extractSpecificGenres(source.genres);
    const typeHint = source.mediaType === 'tv' ? 'series' : 'movie';

    // Query Cinemeta for up to 3 specific genres of the source title
    for (const g of specGenres.slice(0, 3)) {
      const cmGenre = EXTRA_GENRE_TO_CINEMETA[g];
      if (cmGenre) {
        livePromises.push(cinemetaCatalog(typeHint, { genre: cmGenre }).catch(() => []));
      }
    }

    // Jikan real anime recommendations if anime has MAL ID
    if (source.mediaType === 'anime' && String(source.id).startsWith('jikan-')) {
      const malId = String(source.id).replace('jikan-', '');
      livePromises.push(
        httpGetJson(`https://api.jikan.moe/v4/anime/${malId}/recommendations`, 2200)
          .then((json) => {
            const entries = Array.isArray(json?.data) ? json.data.slice(0, 12) : [];
            return entries.map((r: any): MediaItem => ({
              id: `jikan-${r.entry?.mal_id}`,
              tmdbId: r.entry?.mal_id,
              title: r.entry?.title || 'Anime',
              originalTitle: r.entry?.title || 'Anime',
              overview: '',
              posterPath: r.entry?.images?.jpg?.large_image_url || r.entry?.images?.jpg?.image_url || '',
              backdropPath: r.entry?.images?.jpg?.large_image_url || '',
              releaseDate: '2023-01-01',
              year: 2023,
              rating: 8.2,
              voteCount: (r.votes || 5) * 100,
              mediaType: 'anime',
              genres: ['Аніме', ...specGenres.slice(0, 2)],
              quality: '1080p Ultra',
              hasUkrainianAudio: false,
            }));
          })
          .catch(() => [])
      );
    }

    if (source.director && source.director.length >= 3) {
      const dirClean = source.director.split(',')[0].trim();
      livePromises.push(tmdbService.searchGlobal(dirClean).catch(() => []));
    }

    if (source.cast && source.cast.length > 0 && source.cast[0].length >= 3) {
      const leadActor = source.cast[0].trim();
      livePromises.push(searchImdbSuggestions(transliterateToEnglish(leadActor)).catch(() => []));
    }

    // Franchise / sequel lookup by base title (stripping sequel numbers & subtitles)
    const baseEn = extractFranchiseBaseTitle(source.originalTitle || source.title);
    const baseLocal = extractFranchiseBaseTitle(source.title);
    if (baseEn.length >= 4) {
      livePromises.push(searchImdbSuggestions(transliterateToEnglish(baseEn)).catch(() => []));
    }
    if (baseLocal.length >= 4 && baseLocal.toLowerCase() !== baseEn.toLowerCase()) {
      livePromises.push(tmdbService.searchGlobal(baseLocal).catch(() => []));
    } else if (baseEn.length >= 4) {
      livePromises.push(tmdbService.searchGlobal(baseEn).catch(() => []));
    }

    const timeoutPromise = new Promise<MediaItem[][]>((resolve) =>
      setTimeout(() => resolve([]), 2600)
    );

    const liveLists = await Promise.race([Promise.all(livePromises), timeoutPromise]);

    for (const list of liveLists) {
      if (Array.isArray(list)) {
        for (const it of list) {
          if (!it) continue;
          const k = it.imdbId || it.id.toString();
          if (!candidateMap.has(k)) {
            candidateMap.set(k, it);
          }
        }
      }
    }

    const allUnique = deduplicateMediaItems(Array.from(candidateMap.values()));
    results = scoreCandidateList(allUnique);
  } catch {
    // Graceful fallback to local results
  }

  const finalItems = results.slice(0, limit);
  if (finalItems.length > 0) {
    recommendationsCache.set(cacheKey, finalItems);
  }
  return finalItems;
}
