import { MediaItem } from '../types/movie';
import {
  CURATED_CATALOG,
  dynamicItemsCache,
  httpGetJson,
  transliterateToEnglish,
  createPosterFallback,
  searchImdbSuggestions,
} from './tmdb';
import { EXTRA_CATALOG } from '../data/extraCatalog';
import { deduplicateMediaItems } from './mediaDedupe';
import { isRussianOrSoviet } from './contentFilter';
import { getCinemetaMeta } from './cinemeta';

export interface ActorProfile {
  id: string;
  name: string;
  englishName: string;
  imdbPersonId?: string;
  photoUrl: string;
  knownFor?: string;
  moviesCount?: number;
  bio?: string;
  residence?: string;
  birthDate?: string;
  deathDate?: string;
  lifeDates?: string;
  isDeceased?: boolean;
}

const actorProfileCache = new Map<string, ActorProfile>();
const actorMoviesCache = new Map<string, MediaItem[]>();

export function createActorAvatarFallback(name: string): string {
  const parts = (name || 'A').trim().split(/\s+/);
  const initials = ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '★';
  const safeInitials = initials.replace(/[<>&"']/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="300" viewBox="0 0 240 300">
    <defs>
      <linearGradient id="ag" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#1e293b"/>
        <stop offset="50%" stop-color="#311022"/>
        <stop offset="100%" stop-color="#0f172a"/>
      </linearGradient>
    </defs>
    <rect width="240" height="300" fill="url(#ag)"/>
    <circle cx="120" cy="112" r="48" fill="#ffffff12" stroke="#f59e0b55" stroke-width="2"/>
    <text x="120" y="128" text-anchor="middle" fill="#fbbf24" font-family="sans-serif" font-weight="900" font-size="38">${safeInitials}</text>
    <text x="120" y="250" text-anchor="middle" fill="#94a3b8" font-family="sans-serif" font-weight="700" font-size="14">CINEMAVAULT STAR</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

// Curated popular stars with verified English names for instant photo & filmography resolution
const POPULAR_STARS_SEED: Array<{ name: string; englishName: string; knownFor: string }> = [
  { name: 'Кілліан Мерфі', englishName: 'Cillian Murphy', knownFor: 'Оппенгеймер • Гострі картузи' },
  { name: 'Тімоті Шаламе', englishName: 'Timothée Chalamet', knownFor: 'Дюна • Вонка' },
  { name: 'Зендея', englishName: 'Zendaya', knownFor: 'Дюна • Людина-павук • Ейфорія' },
  { name: 'Кіану Рівз', englishName: 'Keanu Reeves', knownFor: 'Джон Вік • Матриця' },
  { name: 'Леонардо ДіКапріо', englishName: 'Leonardo DiCaprio', knownFor: 'Початок • Острів проклятих' },
  { name: 'Меттью Макконахі', englishName: 'Matthew McConaughey', knownFor: 'Інтерстеллар • Джентльмени' },
  { name: 'Раян Рейнольдс', englishName: 'Ryan Reynolds', knownFor: 'Дедпул і Росомаха' },
  { name: "Г'ю Джекман", englishName: 'Hugh Jackman', knownFor: 'Росомаха • Престиж' },
  { name: 'Марго Роббі', englishName: 'Margot Robbie', knownFor: 'Барбі • Вовк з Уолл-стріт' },
  { name: 'Скарлетт Йоханссон', englishName: 'Scarlett Johansson', knownFor: 'Месники • Шлюбна історія' },
  { name: 'Том Круз', englishName: 'Tom Cruise', knownFor: 'Місія неможлива • Топ Ґан' },
  { name: 'Енн Гетевей', englishName: 'Anne Hathaway', knownFor: 'Інтерстеллар • Темний лицар' },
  { name: 'Педро Паскаль', englishName: 'Pedro Pascal', knownFor: 'Останні з нас • Мандалорець' },
  { name: 'Дженна Ортега', englishName: 'Jenna Ortega', knownFor: 'Венздей • Крик' },
  { name: 'Роберт Дауні-молодший', englishName: 'Robert Downey Jr.', knownFor: 'Оппенгеймер • Залізна людина' },
  { name: 'Емілі Блант', englishName: 'Emily Blunt', knownFor: 'Оппенгеймер • Тихе місце' },
  { name: 'Джейсон Стейтем', englishName: 'Jason Statham', knownFor: 'Бджоляр • Перевізник • Гнів людський' },
  { name: 'Ана де Армас', englishName: 'Ana de Armas', knownFor: 'Ножі наголо • Той, хто біжить по лезу' },
];

function normActorKey(name: string): string {
  return (name || '')
    .toLowerCase()
    .replace(/['’`\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeMatchName(name: string): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`".]/g, '')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isActorNameMatch(candidateName: string | undefined, targetNames: string[]): boolean {
  const cand = normalizeMatchName(candidateName || '');
  if (!cand) return false;

  for (const rawTarget of targetNames) {
    const target = normalizeMatchName(rawTarget);
    if (!target) continue;
    if (cand === target) return true;

    const candTokens = cand.split(' ').filter(Boolean);
    const targetTokens = target.split(' ').filter(Boolean);
    if (candTokens.length >= 2 && targetTokens.length >= 2) {
      const [shorter, longer] =
        candTokens.length <= targetTokens.length
          ? [candTokens, targetTokens]
          : [targetTokens, candTokens];
      if (shorter.every((tok) => longer.includes(tok))) {
        return true;
      }
    }
  }
  return false;
}

const KNOWN_EN_ALIASES: Record<string, string> = {
  'бред пітт': 'Brad Pitt',
  'бредом піттом': 'Brad Pitt',
  'сільвестр сталлоне': 'Sylvester Stallone',
  'сильвестр сталлоне': 'Sylvester Stallone',
  'арман ассанте': 'Armand Assante',
  'арман асанте': 'Armand Assante',
  'арманом асанте': 'Armand Assante',
  'арманом ассанте': 'Armand Assante',
  'джекі чан': 'Jackie Chan',
  'джеки чан': 'Jackie Chan',
  'джекі чаном': 'Jackie Chan',
  'майкл джордан': 'Michael Jordan',
  'арнольд шварценеггер': 'Arnold Schwarzenegger',
  'том генкс': 'Tom Hanks',
  'том хэнкс': 'Tom Hanks',
  'джонні депп': 'Johnny Depp',
  'аль пачіно': 'Al Pacino',
  'роберт де ніро': 'Robert De Niro',
  'дензел вашингтон': 'Denzel Washington',
  'кіану ривз': 'Keanu Reeves',
  'скарлетт йоханссон': 'Scarlett Johansson',
  'скарлет йохансон': 'Scarlett Johansson',
  'ален делон': 'Alain Delon',
  'алена делона': 'Alain Delon',
  'аленом делоном': 'Alain Delon',
  'брюс вілліс': 'Bruce Willis',
  'брюса вілліса': 'Bruce Willis',
  'джин гекмен': 'Gene Hackman',
  'девід лінч': 'David Lynch',
  'меггі сміт': 'Maggie Smith',
  'вел кілмер': 'Val Kilmer',
  'мішель трахтенберг': 'Michelle Trachtenberg',
};
for (const star of POPULAR_STARS_SEED) {
  KNOWN_EN_ALIASES[normActorKey(star.name)] = star.englishName;
  KNOWN_EN_ALIASES[normActorKey(star.englishName)] = star.englishName;
}

export function resolveEnglishActorName(name: string): string {
  const key = normActorKey(name);
  if (KNOWN_EN_ALIASES[key]) return KNOWN_EN_ALIASES[key];
  if (!/[а-яіїєґё]/i.test(name)) return name.trim();
  return transliterateToEnglish(name.trim());
}

function parseWikidataDate(claims: any, prop: string): string | undefined {
  const raw = claims?.[prop]?.[0]?.mainsnak?.datavalue?.value?.time;
  if (!raw || typeof raw !== 'string') return undefined;
  const m = raw.match(/^[+-]?(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return undefined;
  const [, y, mo, d] = m;
  if (y === '0000') return undefined;
  return `${y}-${mo}-${d}`;
}

function formatLifeDate(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const [, y, mo, d] = m;
  if (mo === '00' || d === '00') return y;
  return `${d}.${mo}.${y}`;
}

function computeAgeYears(birthIso: string, refDate: Date = new Date()): number | null {
  const m = birthIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const by = parseInt(m[1], 10);
  const bm = parseInt(m[2], 10) || 1;
  const bd = parseInt(m[3], 10) || 1;
  let age = refDate.getFullYear() - by;
  const curM = refDate.getMonth() + 1;
  const curD = refDate.getDate();
  if (curM < bm || (curM === bm && curD < bd)) {
    age--;
  }
  return age >= 0 && age < 130 ? age : null;
}

function buildLifeDatesLabel(birthDate?: string, deathDate?: string): string | undefined {
  if (!birthDate && !deathDate) return undefined;
  if (birthDate && deathDate) {
    return `${formatLifeDate(birthDate)} — ${formatLifeDate(deathDate)}`;
  }
  if (deathDate) {
    return `† ${formatLifeDate(deathDate)}`;
  }
  if (birthDate) {
    const age = computeAgeYears(birthDate);
    return age !== null ? `${formatLifeDate(birthDate)} (${age} р.)` : formatLifeDate(birthDate);
  }
  return undefined;
}

/**
 * Fetches actor portrait, IMDb person ID, and verified life dates (birth/death) from keyless public APIs (IMDb Suggestions -> TVMaze -> Wikidata -> Wikipedia).
 */
export async function resolveActorProfile(
  rawName: string,
  hintEnglishName?: string,
  hintKnownFor?: string
): Promise<ActorProfile> {
  const cleanName = rawName.trim();
  const key = normActorKey(cleanName);
  const cached = actorProfileCache.get(key);
  if (cached) return cached;

  let enName = (hintEnglishName || resolveEnglishActorName(cleanName)).trim();
  let photoUrl = '';
  let imdbPersonId: string | undefined;
  let knownFor = hintKnownFor || '';
  let birthDate: string | undefined;
  let deathDate: string | undefined;
  let residence: string | undefined;

  const fetchImdbPerson = async (queryName: string) => {
    const cleanQuery = queryName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s_-]/g, '')
      .replace(/\s+/g, '_');
    if (!cleanQuery) return null;
    const firstChar = cleanQuery.charAt(0);
    const data = await httpGetJson(
      `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(cleanQuery)}.json`,
      3800
    );
    const entries: any[] = Array.isArray(data?.d) ? data.d : [];
    const nameMatchedNm = entries.filter(
      (e) => String(e?.id || '').startsWith('nm') && isActorNameMatch(e?.l, [queryName, cleanName])
    );
    return (
      nameMatchedNm.find((e) => e?.i?.imageUrl) ||
      nameMatchedNm[0] ||
      null
    );
  };

  // 1. IMDb suggestion endpoint (returns real actor portrait URL + nm... ID + knownFor!)
  try {
    const person = await fetchImdbPerson(enName);
    if (person) {
      imdbPersonId = person.id;
      if (person.i?.imageUrl) {
        photoUrl = String(person.i.imageUrl).replace('._V1_.', '._V1_UX400_.');
      }
      if (!knownFor && person.s) {
        knownFor = String(person.s);
      }
    }
  } catch {
    // try fallback
  }

  // 2. Fallback: TVMaze people search (strictly match person name)
  if (!photoUrl) {
    try {
      const tvData = await httpGetJson(
        `https://api.tvmaze.com/search/people?q=${encodeURIComponent(enName)}`,
        3200
      );
      if (Array.isArray(tvData)) {
        const hit = tvData.find(
          (p: any) =>
            isActorNameMatch(p?.person?.name, [enName, cleanName]) &&
            (p?.person?.image?.medium || p?.person?.image?.original)
        );
        if (hit) {
          photoUrl = hit.person.image.medium || hit.person.image.original;
        }
      }
    } catch {
      // try fallback
    }
  }

  // 3. Always query Wikidata for verified birth/death dates (P569/P570), IMDb ID (P345) & portrait fallback (P18)
  try {
    const wdSearch = await httpGetJson(
      `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(cleanName)}&language=uk&uselang=en&type=item&limit=5&format=json&origin=*`,
      3500
    );
    let hits: any[] = Array.isArray(wdSearch?.search) ? wdSearch.search : [];
    if (hits.length === 0 && enName && enName.toLowerCase() !== cleanName.toLowerCase()) {
      const wdSearchEn = await httpGetJson(
        `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(enName)}&language=en&uselang=en&type=item&limit=5&format=json&origin=*`,
        3500
      );
      hits = Array.isArray(wdSearchEn?.search) ? wdSearchEn.search : [];
    }
    const nameMatchedHits = hits.filter((h) =>
      isActorNameMatch(h?.label || h?.match?.text, [cleanName, enName])
    );
    const personHit =
      nameMatchedHits.find((h) =>
        /actor|actress|director|filmmaker|comedian|screenwriter|producer|актор|актриса|режисер/i.test(
          String(h?.description || '')
        )
      ) || nameMatchedHits[0];
    const qid = personHit?.id;
    if (qid) {
      const wdEnt = await httpGetJson(
        `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${qid}&props=claims|labels&languages=uk|en&format=json&origin=*`,
        3500
      );
      const entity = wdEnt?.entities?.[qid];
      const claims = entity?.claims;
      const p31List: any[] = Array.isArray(claims?.P31) ? claims.P31 : [];
      const isHuman =
        p31List.length === 0 ||
        p31List.some((c) => c?.mainsnak?.datavalue?.value?.id === 'Q5');

      if (isHuman) {
        const wdEnLabel = entity?.labels?.en?.value;
        if (wdEnLabel && typeof wdEnLabel === 'string') {
          enName = wdEnLabel.trim();
        }
        if (!photoUrl) {
          const p18 = claims?.P18?.[0]?.mainsnak?.datavalue?.value;
          if (p18) {
            photoUrl = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(p18)}?width=400`;
          }
        }
        if (!imdbPersonId) {
          const p345 = claims?.P345?.[0]?.mainsnak?.datavalue?.value;
          if (p345 && String(p345).startsWith('nm')) imdbPersonId = String(p345);
        }
        birthDate = parseWikidataDate(claims, 'P569');
        deathDate = parseWikidataDate(claims, 'P570');
        const resQid =
          claims?.P551?.[0]?.mainsnak?.datavalue?.value?.id ||
          claims?.P19?.[0]?.mainsnak?.datavalue?.value?.id;
        if (resQid) {
          const placeEnt = await httpGetJson(
            `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${resQid}&props=labels&languages=uk|en&format=json&origin=*`,
            2500
          ).catch(() => null);
          const placeLabels = placeEnt?.entities?.[resQid]?.labels;
          residence = placeLabels?.uk?.value || placeLabels?.en?.value || undefined;
        }
      }
    }
  } catch {
    // ignore
  }

  // 3b. If Wikidata resolved a canonical English name and we still lack a portrait, retry IMDb
  if (!photoUrl && enName) {
    try {
      const person = await fetchImdbPerson(enName);
      if (person) {
        if (!imdbPersonId) imdbPersonId = person.id;
        if (person.i?.imageUrl) {
          photoUrl = String(person.i.imageUrl).replace('._V1_.', '._V1_UX400_.');
        }
        if (!knownFor && person.s) {
          knownFor = String(person.s);
        }
      }
    } catch {
      // ignore
    }
  }

  // 4. Concise Wikipedia bio fallback (zero key needed) — check UK then EN
  let bio = '';
  try {
    const wikiUk = await httpGetJson(
      `https://uk.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanName.replace(/\s+/g, '_'))}`,
      2500
    ).catch(() => null);
    if (wikiUk?.extract && wikiUk.type !== 'disambiguation') {
      bio = String(wikiUk.extract).split(/(?<=[.!?])\s+/).slice(0, 3).join(' ');
    } else if (enName) {
      const wikiEn = await httpGetJson(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(enName.replace(/\s+/g, '_'))}`,
        2500
      ).catch(() => null);
      if (wikiEn?.extract && wikiEn.type !== 'disambiguation') {
        bio = String(wikiEn.extract).split(/(?<=[.!?])\s+/).slice(0, 3).join(' ');
      }
    }
  } catch {}

  const isDeceased = Boolean(deathDate);
  const lifeDates = buildLifeDatesLabel(birthDate, deathDate);

  const profile: ActorProfile = {
    id: imdbPersonId || `actor-${key.replace(/\s+/g, '-')}`,
    name: cleanName,
    englishName: enName,
    imdbPersonId,
    photoUrl: photoUrl || createActorAvatarFallback(cleanName),
    knownFor,
    bio: bio || undefined,
    residence,
    birthDate,
    deathDate,
    lifeDates,
    isDeceased,
  };
  actorProfileCache.set(key, profile);
  return profile;
}

/**
 * Returns popular actors for the Home Page "Movie Stars & Actors" spotlight row.
 */
export function getInitialSpotlightActors(catalogPool: MediaItem[]): ActorProfile[] {
  const countMap = new Map<string, number>();
  for (const item of catalogPool) {
    if (!item?.cast) continue;
    for (const c of item.cast) {
      const k = normActorKey(c);
      countMap.set(k, (countMap.get(k) || 0) + 1);
    }
  }

  return POPULAR_STARS_SEED.map((s) => {
    const k = normActorKey(s.name);
    const cached = actorProfileCache.get(k);
    return {
      id: cached?.id || `star-${k.replace(/\s+/g, '-')}`,
      name: s.name,
      englishName: s.englishName,
      imdbPersonId: cached?.imdbPersonId,
      photoUrl: cached?.photoUrl || createActorAvatarFallback(s.name),
      knownFor: s.knownFor,
      moviesCount: countMap.get(k) || undefined,
    };
  });
}

/**
 * Fetches movies & series starring a specific actor from local catalogs + live IMDb/TVMaze/Wikidata APIs.
 */
export async function fetchActorFilmography(actorName: string): Promise<{
  profile: ActorProfile;
  movies: MediaItem[];
}> {
  const cleanName = actorName.trim();
  const key = normActorKey(cleanName);
  const profile = await resolveActorProfile(cleanName);

  const cachedMovies = actorMoviesCache.get(key);
  if (cachedMovies && cachedMovies.length > 0) {
    return { profile, movies: cachedMovies };
  }

  const enName = profile.englishName;

  // 1. Instant local catalog match across CURATED_CATALOG, EXTRA_CATALOG & dynamicItemsCache
  const localPool: MediaItem[] = [
    ...CURATED_CATALOG,
    ...EXTRA_CATALOG,
    ...Array.from(dynamicItemsCache.values()),
  ];

  const localMatches = localPool.filter((item) => {
    if (!item || isRussianOrSoviet(item)) return false;
    const castList = [...(item.cast || []), ...(item.director ? [item.director] : [])];
    return castList.some((c) => isActorNameMatch(c, [cleanName, enName]));
  });

  // 2. Live API queries in parallel:
  //    a) IMDb suggestion by actor name (filtered strictly to entries whose cast includes the actor)
  //    b) TVMaze person cast credits (strictly matching person name)
  //    c) Wikidata SPARQL by IMDb nm... ID (or English name) for exact filmography with IMDb IDs
  const liveTasks: Promise<MediaItem[]>[] = [];

  liveTasks.push(
    searchImdbSuggestions(enName)
      .then((items) =>
        items.filter((m) =>
          (m.cast || []).some((c) => isActorNameMatch(c, [cleanName, enName]))
        )
      )
      .catch(() => [])
  );

  // TVMaze cast credits
  liveTasks.push(
    (async (): Promise<MediaItem[]> => {
      try {
        const people = await httpGetJson(
          `https://api.tvmaze.com/search/people?q=${encodeURIComponent(enName)}`,
          3500
        );
        const matchedPerson = Array.isArray(people)
          ? people.find((p: any) => isActorNameMatch(p?.person?.name, [cleanName, enName]))
          : undefined;
        const personId = matchedPerson?.person?.id;
        if (!personId) return [];
        const credits = await httpGetJson(
          `https://api.tvmaze.com/people/${personId}/castcredits?embed=show`,
          4000
        );
        if (!Array.isArray(credits)) return [];
        return credits
          .map((c: any) => c?._embedded?.show)
          .filter(Boolean)
          .slice(0, 14)
          .map((show: any): MediaItem => {
            const year = show.premiered ? parseInt(show.premiered.slice(0, 4), 10) : 2022;
            const rating = show.rating?.average || 7.7;
            const poster =
              show.image?.original ||
              show.image?.medium ||
              createPosterFallback(show.name, year, rating);
            const item: MediaItem = {
              id: `tvmaze-${show.id}`,
              tmdbId: show.id,
              imdbId: show.externals?.imdb || undefined,
              title: show.name,
              originalTitle: show.name,
              overview: (show.summary || '').replace(/<[^>]+>/g, '').trim(),
              posterPath: poster,
              backdropPath: show.image?.original || poster,
              releaseDate: show.premiered || `${year}-01-01`,
              year,
              rating,
              voteCount: (show.weight || 75) * 35,
              mediaType: 'tv',
              genres: ['Серіал', 'Драма'],
              duration: show.averageRuntime || 45,
              quality: year >= 2020 ? '4K HDR' : '1080p Ultra',
              hasUkrainianAudio: true,
              cast: [cleanName],
            };
            dynamicItemsCache.set(item.id.toString(), item);
            return item;
          });
      } catch {
        return [];
      }
    })()
  );

  // Wikidata SPARQL for actor's films & series (returns real IMDb tt IDs + localized uk/en titles!)
  liveTasks.push(
    (async (): Promise<MediaItem[]> => {
      try {
        const filterClause = profile.imdbPersonId
          ? `?actor wdt:P345 "${profile.imdbPersonId}".`
          : `?actor rdfs:label "${enName.replace(/"/g, '')}"@en.`;
        const sparql = `
          SELECT DISTINCT ?film ?imdb ?ukTitle ?enTitle ?year WHERE {
            ${filterClause}
            ?film wdt:P161 ?actor .
            ?film wdt:P345 ?imdb .
            FILTER(STRSTARTS(?imdb, "tt"))
            OPTIONAL { ?film wdt:P577 ?pub . BIND(YEAR(?pub) AS ?year) }
            OPTIONAL { ?film rdfs:label ?ukTitle . FILTER(LANG(?ukTitle) = "uk") }
            OPTIONAL { ?film rdfs:label ?enTitle . FILTER(LANG(?enTitle) = "en") }
          }
          ORDER BY DESC(?year)
          LIMIT 28
        `;
        const json = await httpGetJson(
          `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`,
          5000
        );
        const bindings: any[] = Array.isArray(json?.results?.bindings) ? json.results.bindings : [];
        const items: MediaItem[] = [];
        for (const b of bindings) {
          const imdb = b.imdb?.value;
          if (!imdb || !imdb.startsWith('tt')) continue;
          const title = b.ukTitle?.value || b.enTitle?.value;
          if (!title) continue;
          const enTitle = b.enTitle?.value || title;
          const year = b.year?.value ? parseInt(b.year.value, 10) : 2020;
          const item: MediaItem = {
            id: `imdb-${imdb}`,
            imdbId: imdb,
            title,
            originalTitle: enTitle,
            overview: `Фільм «${title}» (${year}) за участю ${cleanName}.`,
            posterPath: `https://images.metahub.space/poster/medium/${imdb}/img`,
            backdropPath: `https://images.metahub.space/background/medium/${imdb}/img`,
            releaseDate: `${year}-01-01`,
            year,
            rating: 7.6,
            voteCount: 1500,
            mediaType: 'movie',
            genres: ['Кіно', 'Драма'],
            quality: year >= 2020 ? '4K HDR' : '1080p Ultra',
            hasUkrainianAudio: true,
            cast: [cleanName],
          };
          dynamicItemsCache.set(item.id.toString(), item);
          items.push(item);
        }
        return items;
      } catch {
        return [];
      }
    })()
  );

  // Also parse "knownFor" titles from IMDb person suggestion, stripping role words (e.g. "Actor") & year suffixes
  if (profile.knownFor) {
    const ROLE_WORDS = new Set([
      'actor',
      'actress',
      'director',
      'producer',
      'writer',
      'self',
      'soundtrack',
      'composer',
      'editor',
      'cinematographer',
      'stunts',
      'camera',
      'art',
      'cast',
      'crew',
      'miscellaneous',
      'thanks',
      'archive footage',
      'executive producer',
      'creator',
      'showrunner',
    ]);
    const knownTitles = profile.knownFor
      .split(/[•,]/)
      .map((s) => s.replace(/\s*\(\d{4}(?:[–-]\d{4})?\)\s*$/g, '').trim())
      .filter((s) => s.length >= 3 && !ROLE_WORDS.has(s.toLowerCase()))
      .slice(0, 3);
    for (const kt of knownTitles) {
      const ktEn = transliterateToEnglish(kt);
      const ktNorm = normalizeMatchName(ktEn);
      liveTasks.push(
        searchImdbSuggestions(ktEn)
          .then((items) =>
            items.filter((m) => {
              const titleMatch =
                normalizeMatchName(m.originalTitle || '') === ktNorm ||
                normalizeMatchName(m.title || '') === ktNorm;
              const castMatch = (m.cast || []).some((c) =>
                isActorNameMatch(c, [cleanName, enName])
              );
              return titleMatch || castMatch;
            })
          )
          .catch(() => [])
      );
    }
  }

  const liveLists = await Promise.race([
    Promise.all(liveTasks),
    new Promise<MediaItem[][]>((r) => setTimeout(() => r([]), 5200)),
  ]);

  const combined = deduplicateMediaItems([
    ...localMatches,
    ...liveLists.flat(),
  ]).filter((m) => !isRussianOrSoviet(m));

  // Enrich top 4 items via Cinemeta in background for accurate genres/posters if needed
  await Promise.all(
    combined.slice(0, 4).map(async (item, idx) => {
      if (item.imdbId && (!item.overview || item.overview.startsWith('Фільм «'))) {
        const meta = await getCinemetaMeta(item.imdbId, item.mediaType === 'tv' ? 'series' : 'movie').catch(() => null);
        if (meta) {
          combined[idx] = {
            ...item,
            genres: meta.genres?.length ? meta.genres : item.genres,
            rating: meta.rating || item.rating,
            overview: meta.overview || item.overview,
            cast: meta.cast?.length ? meta.cast : item.cast,
            director: meta.director || item.director,
          };
        }
      }
    })
  );

  if (combined.length > 0) {
    actorMoviesCache.set(key, combined);
  }
  return { profile, movies: combined };
}
