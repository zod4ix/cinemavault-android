import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { SupportedLanguage } from '../i18n/translations';
import { remoteConfigService } from './remoteConfig';

export type TrackLangCode = 'uk' | 'en' | 'ru' | 'other';

export interface ExtractedAudioTrack {
  index: number;
  name: string;
  isUkrainian: boolean;
  lang: TrackLangCode;
}

export interface ExtractedSubtitle {
  url: string;
  name: string;
}

export interface ExtractedStreamResult {
  hlsUrl: string;
  audioTracks: ExtractedAudioTrack[];
  preferredAudioIndex: number;
  subtitles: ExtractedSubtitle[];
  title?: string;
  sourceHost: string;
}

const FALLBACK_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36';

function getRuntimeUserAgent(): string {
  if (typeof navigator !== 'undefined' && navigator.userAgent) {
    return navigator.userAgent;
  }
  return FALLBACK_MOBILE_UA;
}

const UKR_VOICE_REGEX =
  /(укр|ukr|\bua\b|uateam|1\+1|2\+2|новий|ictv|стб|тет|суспільн|цікава|незламн|postmodern|le\s?doyen|tak\s?treba|dniprofilm|дніпро|толока|hurtom|гуртом|кінопаб|bambooua|fanvox|незупиняй|бабай|melodic|gwean|двохголос.*укр|дубл.*укр|багатоголос.*укр|озвуч.*укр)/i;
const EN_VOICE_REGEX =
  /(eng|english|original|оригінал|оригинал|\ben\b)/i;
const RU_VOICE_REGEX =
  /(рус|rus|\bru\b|дублирован|дубляж|lostfilm|hdrezka|red head|jaskier|newstudio|kubik|кубик|пифагор|rhs|tvshows|baibako|alexfilm|сыендук|coldfilm|одноголос)/i;

export function detectTrackLang(name: string): TrackLangCode {
  if (UKR_VOICE_REGEX.test(name)) return 'uk';
  if (EN_VOICE_REGEX.test(name)) return 'en';
  if (RU_VOICE_REGEX.test(name)) return 'ru';
  return 'other';
}

export function selectPreferredAudioIndex(
  audioTracks: ExtractedAudioTrack[],
  appLanguage: SupportedLanguage = 'uk'
): number {
  if (!audioTracks || audioTracks.length === 0) return -1;
  const target: TrackLangCode = appLanguage;
  const exact = audioTracks.find((t) => t.lang === target);
  if (exact) return exact.index;

  return -1;
}

export function withLanguagePreference(
  res: ExtractedStreamResult | null,
  appLanguage: SupportedLanguage = 'uk'
): ExtractedStreamResult | null {
  if (!res) return null;
  return {
    ...res,
    preferredAudioIndex: selectPreferredAudioIndex(res.audioTracks, appLanguage),
  };
}

const CACHE_TTL_MS = 20 * 60 * 1000;
const DEAD_MIRROR_TTL_MS = 4 * 60 * 1000;
const streamCache = new Map<string, { data: ExtractedStreamResult; at: number }>();
const inflightRequests = new Map<string, Promise<ExtractedStreamResult | null>>();
const deadMirrorHosts = new Map<string, number>();
let fastestMirrorHost: string | null = null;

const STRMFREE_CACHE_TTL_MS = 45 * 1000;
const STRMFREE_ERR_CACHE_TTL_MS = 8 * 1000;
const STRMFREE_MIRROR_STORAGE_KEY = 'cv_strmfree_mirror_v1';

export const STRMFREE_MIRRORS = [
  'https://strmfree.st',
  'https://strmfree.pk',
  'https://streamfree.top',
] as const;

export function getEffectiveStrmFreeMirrors(): string[] {
  return remoteConfigService.getStrmFreeMirrors(STRMFREE_MIRRORS);
}

let activeStrmFreeMirror: string | null = null;
const failedStrmFreeMirrors = new Map<string, number>();
const STRMFREE_MIRROR_COOLDOWN_MS = 3 * 60 * 1000;

export function getActiveStrmFreeBase(): string {
  const now = Date.now();
  const mirrors = getEffectiveStrmFreeMirrors();
  if (!activeStrmFreeMirror) {
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(STRMFREE_MIRROR_STORAGE_KEY) : null;
      if (saved && mirrors.includes(saved)) {
        activeStrmFreeMirror = saved;
      }
    } catch {}
  }
  if (activeStrmFreeMirror && mirrors.includes(activeStrmFreeMirror)) {
    const failedAt = failedStrmFreeMirrors.get(activeStrmFreeMirror);
    if (!failedAt || now - failedAt >= STRMFREE_MIRROR_COOLDOWN_MS) {
      return activeStrmFreeMirror;
    }
  }
  const healthy = mirrors.find((m) => {
    const failedAt = failedStrmFreeMirrors.get(m);
    return !failedAt || now - failedAt >= STRMFREE_MIRROR_COOLDOWN_MS;
  });
  return healthy || mirrors[0];
}

function setActiveStrmFreeBase(base: string): void {
  activeStrmFreeMirror = base;
  failedStrmFreeMirrors.delete(base);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STRMFREE_MIRROR_STORAGE_KEY, base);
    }
  } catch {}
}

export function markStrmFreeMirrorFailed(baseOrUrl: string): void {
  try {
    const origin = baseOrUrl.startsWith('http') ? new URL(baseOrUrl).origin : baseOrUrl;
    if (getEffectiveStrmFreeMirrors().includes(origin)) {
      failedStrmFreeMirrors.set(origin, Date.now());
      if (activeStrmFreeMirror === origin) {
        activeStrmFreeMirror = null;
      }
    }
  } catch {}
}

export function isStrmFreeEmbedUrl(url: string): boolean {
  if (!url) return false;
  const low = url.toLowerCase();
  if (low.includes('/embed/') && getEffectiveStrmFreeMirrors().some((m) => low.startsWith(m.toLowerCase()))) {
    return true;
  }
  return (
    low.includes('strmfree.st/embed/') ||
    low.includes('strmfree.pk/embed/') ||
    low.includes('streamfree.top/embed/')
  );
}

export function rewriteStrmFreeUrlToActiveMirror(url: string): string {
  if (!url) return url;
  const active = getActiveStrmFreeBase();
  const hostsPattern = getEffectiveStrmFreeMirrors()
    .map((m) => m.replace(/^https?:\/\//i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  return url.replace(new RegExp(`^https?:\\/\\/(?:${hostsPattern})`, 'i'), active);
}

export async function fetchStrmFreeJsonWithFailover<T = any>(
  path: string,
  timeoutMs = 2600
): Promise<{ data: T; base: string } | null> {
  const preferred = getActiveStrmFreeBase();
  const mirrors = getEffectiveStrmFreeMirrors();
  const now = Date.now();
  const ordered = [
    preferred,
    ...mirrors.filter((m) => m !== preferred),
  ].sort((a, b) => {
    const fa = failedStrmFreeMirrors.get(a) || 0;
    const fb = failedStrmFreeMirrors.get(b) || 0;
    const aAlive = !fa || now - fa >= STRMFREE_MIRROR_COOLDOWN_MS;
    const bAlive = !fb || now - fb >= STRMFREE_MIRROR_COOLDOWN_MS;
    if (aAlive !== bAlive) return aAlive ? -1 : 1;
    return 0;
  });

  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  for (const base of ordered) {
    const res = await fetchHtmlOrJson(`${base}${cleanPath}`, timeoutMs, {
      Referer: 'https://vinegret.net/',
    });
    if (res.status >= 200 && res.status < 300 && res.text) {
      try {
        const parsed = JSON.parse(res.text) as T;
        setActiveStrmFreeBase(base);
        return { data: parsed, base };
      } catch {
        markStrmFreeMirrorFailed(base);
      }
    } else {
      markStrmFreeMirrorFailed(base);
    }
  }
  return null;
}

const strmFreeCache = new Map<
  string,
  { data: { hlsUrl?: string; embedUrl: string } | null; at: number; ttl: number }
>();

const REZKA_MIRROR_HOSTS = [
  'api.kinogram.best',
  'api.namy.ws',
  'api.embess.ws',
  'api.delivembd.ws',
];

function getEffectiveRezkaMirrors(): string[] {
  return remoteConfigService.getRezkaMirrors(REZKA_MIRROR_HOSTS);
}

const ZETVIDEO_HOSTS = ['zetvideo.net', 'video.zetvideo.net'];

async function fetchHtmlOrJson(
  url: string,
  timeoutMs = 2600,
  extraHeaders: Record<string, string> = {}
): Promise<{ status: number; text: string }> {
  try {
    if (Capacitor.isNativePlatform()) {
      const r = await CapacitorHttp.get({
        url,
        headers: {
          'User-Agent': getRuntimeUserAgent(),
          Accept: 'text/html,application/json,*/*',
          ...extraHeaders,
        },
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
        responseType: 'text',
      });
      return {
        status: r.status,
        text: typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? ''),
      };
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: {
          Accept: 'text/html,application/json,*/*',
          ...extraHeaders,
        },
      });
      return { status: res.status, text: await res.text() };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { status: 0, text: '' };
  }
}

function extractBalancedJsonArray(source: string, startIdx: number): string | null {
  if (startIdx < 0 || source[startIdx] !== '[') return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = startIdx; i < source.length; i++) {
    const ch = source[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) {
        return source.slice(startIdx, i + 1);
      }
    }
  }
  return null;
}

function extractBalancedJsonObject(source: string, startIdx: number): string | null {
  if (startIdx < 0 || source[startIdx] !== '{') return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = startIdx; i < source.length; i++) {
    const ch = source[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(startIdx, i + 1);
      }
    }
  }
  return null;
}

function mapAudioTracks(
  names: unknown,
  appLanguage: SupportedLanguage = 'uk'
): {
  audioTracks: ExtractedAudioTrack[];
  preferredAudioIndex: number;
} {
  if (!Array.isArray(names)) return { audioTracks: [], preferredAudioIndex: -1 };
  const audioTracks: ExtractedAudioTrack[] = names
    .map((raw, idx) => {
      const name = String(raw || '').trim();
      const lang = detectTrackLang(name);
      return {
        index: idx,
        name,
        isUkrainian: lang === 'uk',
        lang,
      };
    })
    .filter((t) => Boolean(t.name) && !/^delete$/i.test(t.name));

  return {
    audioTracks,
    preferredAudioIndex: selectPreferredAudioIndex(audioTracks, appLanguage),
  };
}

function mapSubtitles(cc: unknown): ExtractedSubtitle[] {
  if (!Array.isArray(cc)) return [];
  return cc
    .filter((c) => c && typeof c.url === 'string' && c.url.startsWith('http'))
    .map((c) => ({
      url: String(c.url),
      name: String(c.name || 'Subtitles').trim(),
    }));
}

function parseVenomPlayerHtml(
  html: string,
  host: string,
  imdbOrKey: string,
  targetSeason?: number,
  targetEpisode?: number
): ExtractedStreamResult | null {
  if (!html || html.length < 300) return null;
  const mkIdx = html.lastIndexOf('makePlayer(');
  if (mkIdx < 0) return null;
  const block = html.slice(mkIdx);

  if (/blocked:\s*true/i.test(block.slice(0, 600))) {
    return null;
  }

  // Case A: TV Series with `seasons: [...]` JSON array — cache ALL seasons/episodes at once!
  const seasonsKeyIdx = block.indexOf('seasons:');
  if (seasonsKeyIdx >= 0) {
    const arrStart = block.indexOf('[', seasonsKeyIdx);
    const jsonStr = extractBalancedJsonArray(block, arrStart);
    if (jsonStr) {
      try {
        const seasons = JSON.parse(jsonStr);
        if (Array.isArray(seasons) && seasons.length > 0) {
          let picked: ExtractedStreamResult | null = null;
          const wantS = targetSeason || 1;
          const wantE = targetEpisode || 1;

          for (const sObj of seasons) {
            const sNum = Number(sObj?.season);
            if (!Number.isFinite(sNum) || sObj?.blocked) continue;
            const eps = Array.isArray(sObj?.episodes) ? sObj.episodes : [];
            for (const ep of eps) {
              if (!ep || ep.blocked || typeof ep.hls !== 'string' || !ep.hls.startsWith('http')) {
                continue;
              }
              const eNum = Number(ep.episode);
              const { audioTracks, preferredAudioIndex } = mapAudioTracks(ep.audio?.names);
              const subtitles = mapSubtitles(ep.cc);
              const item: ExtractedStreamResult = {
                hlsUrl: ep.hls,
                audioTracks,
                preferredAudioIndex,
                subtitles,
                title: ep.title ? String(ep.title) : undefined,
                sourceHost: host,
              };
              const cacheKey = `${host}:${imdbOrKey}:s${sNum}e${eNum}`;
              streamCache.set(cacheKey, { data: item, at: Date.now() });
              if (sNum === wantS && eNum === wantE) {
                picked = item;
              }
            }
          }

          if (picked) return picked;
          // Fallback to first playable episode in requested season if episode number mismatched
          for (const sObj of seasons) {
            if (Number(sObj?.season) === wantS && Array.isArray(sObj?.episodes)) {
              const firstEp = sObj.episodes.find(
                (ep: any) => ep && !ep.blocked && typeof ep.hls === 'string' && ep.hls.startsWith('http')
              );
              if (firstEp) {
                const { audioTracks, preferredAudioIndex } = mapAudioTracks(firstEp.audio?.names);
                return {
                  hlsUrl: firstEp.hls,
                  audioTracks,
                  preferredAudioIndex,
                  subtitles: mapSubtitles(firstEp.cc),
                  title: firstEp.title ? String(firstEp.title) : undefined,
                  sourceHost: host,
                };
              }
            }
          }
        }
      } catch {
        // Fall through to single-source extraction
      }
    }
  }

  // Case B: Movie with `source: { hls: "...", audio: {...}, cc: [...] }`
  const hlsMatch = block.match(/hls:\s*"([^"]+\.m3u8[^"]*)"/);
  if (!hlsMatch || !hlsMatch[1] || !hlsMatch[1].startsWith('http')) {
    return null;
  }

  let audioNames: unknown = undefined;
  const audioIdx = block.indexOf('audio:');
  if (audioIdx >= 0) {
    const objStart = block.indexOf('{', audioIdx);
    const objStr = extractBalancedJsonObject(block, objStart);
    if (objStr) {
      try {
        audioNames = JSON.parse(objStr)?.names;
      } catch {
        // ignore
      }
    }
  }

  let subtitles: ExtractedSubtitle[] = [];
  const ccIdx = block.indexOf('cc:');
  if (ccIdx >= 0) {
    const arrStart = block.indexOf('[', ccIdx);
    const arrStr = extractBalancedJsonArray(block, arrStart);
    if (arrStr) {
      try {
        subtitles = mapSubtitles(JSON.parse(arrStr));
      } catch {
        // ignore
      }
    }
  }

  const titleMatch = block.match(/title:\s*"([^"]+)"/);
  const { audioTracks, preferredAudioIndex } = mapAudioTracks(audioNames);
  const res: ExtractedStreamResult = {
    hlsUrl: hlsMatch[1],
    audioTracks,
    preferredAudioIndex,
    subtitles,
    title: titleMatch?.[1],
    sourceHost: host,
  };

  const cacheKey = `${host}:${imdbOrKey}:s${targetSeason || 1}e${targetEpisode || 1}`;
  streamCache.set(cacheKey, { data: res, at: Date.now() });
  return res;
}

export function isRezkaDirectMirrorUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const host = new URL(url, 'https://localhost').hostname.toLowerCase();
    return getEffectiveRezkaMirrors().includes(host);
  } catch {
    return false;
  }
}

export function isZetvideoUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const host = new URL(url, 'https://localhost').hostname.toLowerCase();
    return ZETVIDEO_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

export function isDirectExtractableUrl(url?: string): boolean {
  return isRezkaDirectMirrorUrl(url) || isZetvideoUrl(url);
}

function parsePlayerJsHtml(
  html: string,
  host: string,
  keyPart: string,
  season = 1,
  episode = 1
): ExtractedStreamResult | null {
  if (!html || html.length < 80) return null;
  const fileMatch = html.match(/file\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
  if (!fileMatch || !fileMatch[1] || !fileMatch[1].startsWith('http')) {
    return null;
  }

  const subtitles: ExtractedSubtitle[] = [];
  const subMatch = html.match(/subtitle\s*:\s*["']([^"']+)["']/i);
  if (subMatch && subMatch[1]) {
    const parts = subMatch[1].split(',');
    for (const part of parts) {
      const m = part.trim().match(/^\[([^\]]+)\](https?:\/\/.+)$/i);
      if (m && m[2]) {
        subtitles.push({
          name: m[1].trim(),
          url: m[2].trim(),
        });
      }
    }
  }

  const res: ExtractedStreamResult = {
    hlsUrl: fileMatch[1],
    audioTracks: [{ index: 0, name: 'Українська (UAFix)', isUkrainian: true, lang: 'uk' }],
    preferredAudioIndex: 0,
    subtitles,
    sourceHost: host,
  };
  const cacheKey = `${host}:${keyPart}:s${season}e${episode}`;
  streamCache.set(cacheKey, { data: res, at: Date.now() });
  return res;
}

export function getCachedExtractedStream(
  embedUrl: string,
  season = 1,
  episode = 1,
  appLanguage: SupportedLanguage = 'uk'
): ExtractedStreamResult | null {
  try {
    const u = new URL(embedUrl, 'https://localhost');
    const host = u.hostname.toLowerCase();
    const imdbMatch = u.pathname.match(/\/embed\/imdb\/(tt\d+)/i);
    const keyPart = imdbMatch ? imdbMatch[1] : u.pathname;
    const cacheKey = `${host}:${keyPart}:s${season}e${episode}`;
    const hit = streamCache.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return withLanguagePreference(hit.data, appLanguage);
    }
  } catch {
    // ignore
  }
  return null;
}

export function getCachedAnyRezkaStream(
  embedUrl?: string,
  imdbId?: string,
  season = 1,
  episode = 1,
  appLanguage: SupportedLanguage = 'uk'
): ExtractedStreamResult | null {
  if (embedUrl) {
    const direct = getCachedExtractedStream(embedUrl, season, episode, appLanguage);
    if (direct) return direct;
  }
  if (imdbId && imdbId.startsWith('tt')) {
    const orderedHosts = getEffectiveRezkaMirrors().sort((a, b) => {
      if (a === fastestMirrorHost) return -1;
      if (b === fastestMirrorHost) return 1;
      return 0;
    });
    for (const host of orderedHosts) {
      const hit = streamCache.get(`${host}:${imdbId}:s${season}e${episode}`);
      if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
        return withLanguagePreference(hit.data, appLanguage);
      }
    }
  }
  return null;
}

/**
 * Extracts direct master.m3u8 + audio tracks + VTT subtitles from HDRezka VenomPlayer mirrors
 * (`api.embess.ws`, `api.namy.ws`, `api.kinogram.best`, `api.delivembd.ws`).
 * Bypasses heavy iframe JS player, WebRTC P2P trackers, and VAST ads.
 */
export async function extractDirectStreamFromEmbedUrl(
  embedUrl: string,
  season = 1,
  episode = 1,
  timeoutMs = 2400,
  appLanguage: SupportedLanguage = 'uk'
): Promise<ExtractedStreamResult | null> {
  if (!embedUrl || !embedUrl.startsWith('http')) return null;

  let host = '';
  let keyPart = '';
  let isZet = false;
  try {
    const u = new URL(embedUrl);
    host = u.hostname.toLowerCase();
    isZet = ZETVIDEO_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
    if (!getEffectiveRezkaMirrors().includes(host) && !isZet) return null;
    const imdbMatch = u.pathname.match(/\/embed\/imdb\/(tt\d+)/i);
    keyPart = imdbMatch ? imdbMatch[1] : u.pathname;
  } catch {
    return null;
  }

  const cacheKey = `${host}:${keyPart}:s${season}e${episode}`;
  const cached = streamCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return withLanguagePreference(cached.data, appLanguage);
  }

  const pending = inflightRequests.get(cacheKey);
  if (pending) return withLanguagePreference(await pending, appLanguage);

  const task = (async () => {
    const deadAt = deadMirrorHosts.get(host);
    if (deadAt && Date.now() - deadAt < DEAD_MIRROR_TTL_MS) {
      return null;
    }
    const res = await fetchHtmlOrJson(
      embedUrl,
      timeoutMs,
      isZet ? { Referer: 'https://uafix.net/' } : {}
    );
    if (res.status === 0 || res.status >= 500) {
      deadMirrorHosts.set(host, Date.now());
      return null;
    }
    if (res.status < 200 || res.status >= 400 || !res.text) return null;
    const parsed = isZet
      ? parsePlayerJsHtml(res.text, host, keyPart, season, episode)
      : parseVenomPlayerHtml(res.text, host, keyPart, season, episode);
    if (parsed) {
      if (!isZet) fastestMirrorHost = host;
      deadMirrorHosts.delete(host);
    }
    return parsed;
  })();

  inflightRequests.set(cacheKey, task);
  try {
    return withLanguagePreference(await task, appLanguage);
  } finally {
    inflightRequests.delete(cacheKey);
  }
}

function raceFirstNonNull<T>(tasks: Array<Promise<T | null>>): Promise<T | null> {
  return new Promise((resolve) => {
    if (tasks.length === 0) {
      resolve(null);
      return;
    }
    let settled = false;
    let remaining = tasks.length;
    tasks.forEach((p) => {
      p.then((val) => {
        if (!settled && val) {
          settled = true;
          resolve(val);
          return;
        }
        remaining--;
        if (!settled && remaining <= 0) resolve(null);
      }).catch(() => {
        remaining--;
        if (!settled && remaining <= 0) resolve(null);
      });
    });
  });
}

/**
 * Extracts direct .m3u8 from any available HDRezka mirror by IMDb ID.
 * Uses staggered hedged racing: starts the fastest/primary mirror immediately and
 * hedges across backup mirrors after 550ms if primary hasn't responded yet.
 */
export async function extractDirectStreamByImdb(
  imdbId: string,
  season = 1,
  episode = 1,
  isSeries = false,
  appLanguage: SupportedLanguage = 'uk'
): Promise<ExtractedStreamResult | null> {
  if (!imdbId || !imdbId.startsWith('tt')) return null;

  for (const host of getEffectiveRezkaMirrors()) {
    const cached = streamCache.get(`${host}:${imdbId}:s${season}e${episode}`);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
      return withLanguagePreference(cached.data, appLanguage);
    }
  }

  const buildUrl = (host: string) =>
    isSeries
      ? `https://${host}/embed/imdb/${imdbId}?season=${season}&episode=${episode}`
      : `https://${host}/embed/imdb/${imdbId}`;

  const now = Date.now();
  const orderedHosts = [...REZKA_MIRROR_HOSTS].sort((a, b) => {
    if (a === fastestMirrorHost) return -1;
    if (b === fastestMirrorHost) return 1;
    return 0;
  });
  const aliveHosts = orderedHosts.filter((h) => {
    const t = deadMirrorHosts.get(h);
    return !t || now - t >= DEAD_MIRROR_TTL_MS;
  });
  const targets = aliveHosts.length > 0 ? aliveHosts : orderedHosts;

  // Parallel fast-start race on top 2 fastest mirrors + short hedge for backups (faster than HDRezka web)
  const primaryPromise = extractDirectStreamFromEmbedUrl(
    buildUrl(targets[0]),
    season,
    episode,
    1800,
    appLanguage
  );
  const secondaryPromise = extractDirectStreamFromEmbedUrl(
    buildUrl(targets[1]),
    season,
    episode,
    1800,
    appLanguage
  );

  const fastPairWinner = await raceFirstNonNull([
    primaryPromise,
    secondaryPromise,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 950)),
  ]);
  if (fastPairWinner) {
    return fastPairWinner;
  }

  return raceFirstNonNull([
    primaryPromise,
    secondaryPromise,
    ...targets.slice(2).map((h) =>
      extractDirectStreamFromEmbedUrl(buildUrl(h), season, episode, 2000, appLanguage)
    ),
  ]);
}

export function prefetchNextEpisodeStream(
  imdbId: string | undefined,
  season: number,
  episode: number,
  isSeries: boolean,
  appLanguage: SupportedLanguage = 'uk'
): void {
  if (!isSeries || !imdbId || !imdbId.startsWith('tt')) return;
  const nextEp = episode + 1;
  if (getCachedAnyRezkaStream(undefined, imdbId, season, nextEp, appLanguage)) return;
  extractDirectStreamByImdb(imdbId, season, nextEp, true, appLanguage).catch(() => null);
}

/**
 * Resolves a live StreamFree match to its verified live embed URL and direct `.m3u8` stream
 * using `/api/v1/sources/<key>` + `/get-stream-key/<key>` + `_0x[variant]`.
 * Returns `null` if the stream is NOT live yet (`sources: []`), preventing dead "Starting soon" iframes!
 */
export async function resolveStrmFreeLiveStream(
  streamKey: string
): Promise<{ hlsUrl?: string; embedUrl: string } | null> {
  if (!streamKey) return null;
  const cleanKey = streamKey.replace(/(1080p\d*|720p|540p)$/i, '');

  const cached = strmFreeCache.get(cleanKey);
  if (cached && Date.now() - cached.at < cached.ttl) {
    return cached.data;
  }

  try {
    const srcResp = await fetchStrmFreeJsonWithFailover<{
      sources?: Array<{ quality?: string; url?: string; live?: boolean }>;
    }>(`/api/v1/sources/${encodeURIComponent(cleanKey)}`, 2400);

    if (!srcResp) {
      strmFreeCache.set(cleanKey, {
        data: null,
        at: Date.now(),
        ttl: STRMFREE_ERR_CACHE_TTL_MS,
      });
      return null;
    }

    const healthyBase = srcResp.base;
    const list = Array.isArray(srcResp.data?.sources) ? srcResp.data.sources : [];

    const liveSources = list.filter((s) => s && s.live && typeof s.url === 'string' && s.url);
    if (liveSources.length === 0) {
      strmFreeCache.set(cleanKey, {
        data: null,
        at: Date.now(),
        ttl: STRMFREE_CACHE_TTL_MS,
      });
      return null;
    }

    const best =
      liveSources.find((s) => /1080|FHD/i.test(String(s.quality || s.url))) ||
      liveSources.find((s) => /720|HD/i.test(String(s.quality || s.url))) ||
      liveSources[0];

    const rawEmbedUrl = best.url!;
    const embedUrl = rawEmbedUrl.startsWith('/')
      ? `${healthyBase}${rawEmbedUrl}`
      : rewriteStrmFreeUrlToActiveMirror(rawEmbedUrl);
    let hlsUrl: string | undefined;

    // Extract direct .m3u8 URL to bypass JWPlayer, SwarmCloud P2P, and popunder ads
    try {
      const [pageRes, keyRes] = await Promise.all([
        fetchHtmlOrJson(embedUrl, 2400, { Referer: 'https://vinegret.net/' }),
        fetchHtmlOrJson(
          `${healthyBase}/get-stream-key/${encodeURIComponent(cleanKey)}`,
          2300,
          { Referer: 'https://vinegret.net/' }
        ),
      ]);

      if (keyRes.status === 200 && keyRes.text) {
        const keyJson = JSON.parse(keyRes.text);
        if (keyJson.is_external && typeof keyJson.external_url === 'string') {
          hlsUrl = keyJson.external_url;
        } else if (pageRes.status === 200 && pageRes.text) {
          const oxMatch = pageRes.text.match(/const\s+_0x\s*=\s*(\{[\s\S]*?\});/);
          const variant = embedUrl.split('/').pop()?.split('?')[0] || '';
          if (oxMatch && variant) {
            const ox = JSON.parse(oxMatch[1]);
            const p = ox[variant];
            if (p && p._t && p._e) {
              const serverName = keyJson.server_name || 'origin';
              const prefix =
                serverName === 'externalcdn'
                  ? '/live-externalcdn/'
                  : serverName !== 'origin'
                    ? '/live-cdn/'
                    : '/live/';
              hlsUrl = `${healthyBase}${prefix}${variant}/index.m3u8?_t=${encodeURIComponent(
                p._t
              )}&_ta=${encodeURIComponent(p._ta || '')}&_e=${encodeURIComponent(
                String(p._e)
              )}&_s=${encodeURIComponent(p._s || '')}&_sa=${encodeURIComponent(p._sa || '')}`;
            }
          }
        }
      }
    } catch {
      // Fallback cleanly to verified live embedUrl
    }

    const result = { hlsUrl, embedUrl };
    strmFreeCache.set(cleanKey, { data: result, at: Date.now(), ttl: STRMFREE_CACHE_TTL_MS });
    return result;
  } catch {
    return null;
  }
}
