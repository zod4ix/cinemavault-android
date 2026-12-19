import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { MediaItem, MediaSource, TorrentItem } from '../types/movie';
import { createPosterFallback, httpGetJson } from './tmdb';
import { magnetFor } from './torrent';

const MASTER_KEY_SHA256 = '8e7f2726d07f30b311eff188461a5efc1abfca34944186244eb5d25d0a87dc6e';
const VIP_SESSION_KEY = 'cv_velvet_vip_session_v1';
const VIP_WORKER_URL_KEY = 'cv_velvet_worker_url_v1';
const VIP_DEVICE_ID_KEY = 'cv_velvet_device_id_v1';

// Default Worker URL
export const DEFAULT_VELVET_WORKER_URL = 'https://cinemavault-velvet-hub.zod4ix.workers.dev';

export interface VipPaymentConfig {
  card1: string;
  card2: string;
  supportTelegramUrl: string;
}

export interface VipPaymentRequestStatus {
  ok: boolean;
  status: 'pending' | 'approved' | 'rejected' | 'not_found';
  issuedKey?: string | null;
  planId?: '2m' | '1y';
}

export interface VelvetVipSession {
  key: string;
  planId: '2m' | '1y' | 'master';
  planLabel: string;
  isPerpetual: boolean;
  expiresAt: number | null;
  daysRemaining: number;
  verifiedAt: number;
}

export type VelvetGenreId =
  | 'all'
  | 'novelties'
  | 'feature'
  | 'hentai'
  | 'animation3d'
  | 'romance'
  | 'classic'
  | '4k';

export const VELVET_GENRES: Array<{ id: VelvetGenreId; label: string; icon: string }> = [
  { id: 'all', label: 'Топ популярні', icon: '🔥' },
  { id: 'novelties', label: 'Новинки', icon: '🆕' },
  { id: 'feature', label: 'Повні картини', icon: '🎬' },
  { id: 'hentai', label: 'Мультики / Хентай 18+', icon: '⛩️' },
  { id: 'animation3d', label: '3D Анімація 18+', icon: '✨' },
  { id: 'romance', label: 'Еротика / Романтика', icon: '💋' },
  { id: '4k', label: '4K Ultra HD', icon: '💎' },
  { id: 'classic', label: 'Класика жанру', icon: '🏛️' },
];

export function getVelvetWorkerUrl(): string {
  try {
    const custom = localStorage.getItem(VIP_WORKER_URL_KEY);
    if (custom && /^https?:\/\//i.test(custom)) return custom.replace(/\/+$/, '');
  } catch {}
  return DEFAULT_VELVET_WORKER_URL;
}

export function setVelvetWorkerUrl(url: string): void {
  try {
    if (!url.trim()) localStorage.removeItem(VIP_WORKER_URL_KEY);
    else localStorage.setItem(VIP_WORKER_URL_KEY, url.trim().replace(/\/+$/, ''));
  } catch {}
}

export function getVelvetDeviceId(): string {
  try {
    let id = localStorage.getItem(VIP_DEVICE_ID_KEY);
    if (!id) {
      id = `cvd_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
      localStorage.setItem(VIP_DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return 'cvd_default';
  }
}

// Pure-JS SHA-256 fallback so hash verification never fails even in non-secure contexts
function sha256FallbackHex(ascii: string): string {
  const rightRotate = (value: number, amount: number) =>
    (value >>> amount) | (value << (32 - amount));
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = '';
  const words: number[] = [];
  const asciiBitLength = ascii.length * 8;
  const hash: number[] = [];
  const k: number[] = [];
  let primeCounter = 0;
  const isComposite: Record<number, boolean> = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = true;
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  ascii += '\x80';
  while ((ascii.length % 64) - 56) ascii += '\x00';
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;
  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15],
        w2 = w[i - 2];
      const a = hash[0],
        e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash[7] = hash[6];
      hash[6] = hash[5];
      hash[5] = hash[4];
      hash[4] = (hash[3] + temp1) | 0;
      hash[3] = hash[2];
      hash[2] = hash[1];
      hash[1] = hash[0];
      hash[0] = (temp1 + temp2) | 0;
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

async function computeSha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    try {
      const buf = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {}
  }
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return sha256FallbackHex(bin);
}

export function getSavedVelvetSession(): VelvetVipSession | null {
  try {
    const raw = localStorage.getItem(VIP_SESSION_KEY);
    if (!raw) return null;
    const sess: VelvetVipSession = JSON.parse(raw);
    if (!sess || !sess.key) return null;
    if (!sess.isPerpetual && sess.expiresAt && Date.now() > sess.expiresAt) {
      localStorage.removeItem(VIP_SESSION_KEY);
      return null;
    }
    if (!sess.isPerpetual && sess.expiresAt) {
      sess.daysRemaining = Math.max(1, Math.ceil((sess.expiresAt - Date.now()) / 86400000));
    }
    return sess;
  } catch {
    return null;
  }
}

export function clearVelvetSession(): void {
  try {
    localStorage.removeItem(VIP_SESSION_KEY);
  } catch {}
}

function saveVelvetSession(sess: VelvetVipSession): void {
  try {
    localStorage.setItem(VIP_SESSION_KEY, JSON.stringify(sess));
  } catch {}
}

export async function activateVelvetKey(
  rawKey: string
): Promise<{ ok: boolean; session?: VelvetVipSession; error?: string }> {
  const key = rawKey.trim();
  if (!key) return { ok: false, error: 'Введіть ключ доступу.' };

  // 1. Verify Owner Perpetual Master Key via SHA-256
  const hash = await computeSha256Hex(key);
  if (hash === MASTER_KEY_SHA256) {
    const session: VelvetVipSession = {
      key,
      planId: 'master',
      planLabel: 'ROYAL MASTER • Вічний доступ',
      isPerpetual: true,
      expiresAt: null,
      daysRemaining: 99999,
      verifiedAt: Date.now(),
    };
    saveVelvetSession(session);
    return { ok: true, session };
  }

  // 2. Verify subscription key on Cloudflare Worker
  const workerUrl = getVelvetWorkerUrl();
  try {
    const res = await fetch(`${workerUrl}/api/vip/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key,
        deviceId: getVelvetDeviceId(),
        deviceName: navigator.userAgent.slice(0, 50),
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok && data?.valid) {
      const session: VelvetVipSession = {
        key: key.toUpperCase(),
        planId: data.planId === '1y' ? '1y' : '2m',
        planLabel: data.planLabel || (data.planId === '1y' ? 'ROYAL • 1 Рік' : 'VIP • 2 Місяці'),
        isPerpetual: Boolean(data.isPerpetual),
        expiresAt: data.expiresAt || null,
        daysRemaining: Number(data.daysRemaining || 60),
        verifiedAt: Date.now(),
      };
      saveVelvetSession(session);
      return { ok: true, session };
    }
    return {
      ok: false,
      error: data?.error || 'Недійсний або протермінований ключ доступу.',
    };
  } catch {
    return {
      ok: false,
      error:
        'Не вдалося підключитися до сервера перевірки ключів. Перевірте інтернет або адресу Cloudflare Worker.',
    };
  }
}

export async function verifyCurrentVelvetSession(): Promise<VelvetVipSession | null> {
  const current = getSavedVelvetSession();
  if (!current) return null;
  if (current.isPerpetual) return current;

  // Re-verify with server at most once per 6 hours
  if (Date.now() - current.verifiedAt < 6 * 60 * 60 * 1000) {
    return current;
  }

  try {
    const res = await fetch(`${getVelvetWorkerUrl()}/api/vip/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: current.key,
        deviceId: getVelvetDeviceId(),
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.valid) {
      const updated: VelvetVipSession = {
        ...current,
        daysRemaining: Number(data.daysRemaining || current.daysRemaining),
        expiresAt: data.expiresAt || current.expiresAt,
        verifiedAt: Date.now(),
      };
      saveVelvetSession(updated);
      return updated;
    }
    if (res.status === 403 || res.status === 404 || data?.expired) {
      clearVelvetSession();
      return null;
    }
  } catch {
    // Keep offline grace if server unreachable & not expired locally
  }
  return current;
}

export async function fetchVipPaymentConfig(): Promise<VipPaymentConfig> {
  try {
    const data = await httpGetJson(`${getVelvetWorkerUrl()}/api/vip/config`, 4500);
    if (data?.ok) {
      return {
        card1: String(data.card1 || '').trim(),
        card2: String(data.card2 || '').trim(),
        supportTelegramUrl: String(data.supportTelegramUrl || '').trim(),
      };
    }
  } catch {}
  return { card1: '', card2: '', supportTelegramUrl: '' };
}

export async function submitVipPaymentRequest(params: {
  planId: '2m' | '1y';
  cardVariant: 'card1' | 'card2';
  contact: string;
  note?: string;
}): Promise<{ ok: boolean; requestId?: string; error?: string }> {
  try {
    const res = await fetch(`${getVelvetWorkerUrl()}/api/vip/request-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...params,
        deviceId: getVelvetDeviceId(),
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok && data?.requestId) {
      return { ok: true, requestId: data.requestId };
    }
    return { ok: false, error: data?.error || 'Не вдалося надіслати заявку.' };
  } catch {
    return { ok: false, error: 'Помилка мережі. Спробуйте ще раз.' };
  }
}

export async function checkVipPaymentRequestStatus(
  requestId: string
): Promise<VipPaymentRequestStatus> {
  try {
    const data = await httpGetJson(
      `${getVelvetWorkerUrl()}/api/vip/request-status?id=${encodeURIComponent(requestId)}`,
      4000
    );
    if (data?.ok) return data;
  } catch {}
  return { ok: false, status: 'pending' };
}

// ─────────────────────── DIRECT FULL-LENGTH 18+ SOURCES & CATALOG ───────────────────────

const GENRE_QUERIES: Record<VelvetGenreId, string> = {
  all: 'full movie feature',
  novelties: 'full movie 2025 2026',
  feature: 'full movie feature film',
  hentai: 'hentai uncensored anime',
  animation3d: '3d animation hentai full',
  romance: 'romantic erotic full movie',
  classic: 'classic retro full movie',
  '4k': '4k full movie',
};

const velvetCache = new Map<string, { at: number; items: MediaItem[] }>();
const VELVET_CACHE_TTL = 8 * 60 * 1000;

function mapEpornerEntry(v: any, forceAnim = false): MediaItem {
  const sec = Number(v.length_sec || 0);
  const min = Math.max(1, Math.round(sec / 60));
  const title = String(v.title || 'Feature Film').trim();
  const poster =
    v.default_thumb?.src ||
    (Array.isArray(v.thumbs) && v.thumbs[0]?.src) ||
    createPosterFallback(title, 2025, 8.4);
  const keywords = String(v.keywords || '');
  const isAnim =
    forceAnim || /hentai|anime|3d|cartoon|sfm|blender|toon/i.test(`${title} ${keywords}`);
  const tags = keywords
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3);

  const rating = Math.min(9.9, Math.max(7.2, Number(v.rate || 4.4) * 2));
  const yearMatch = String(v.added || '').match(/(\d{4})/);
  const year = yearMatch ? parseInt(yearMatch[1], 10) : 2025;

  return {
    id: `vip-ep-${v.id}`,
    title,
    originalTitle: title,
    overview: `Повнометражна картина (${min} хв) • Пряме високошвидкісне джерело без рекламних пауз.${
      tags.length ? ` Теги: ${tags.join(', ')}.` : ''
    }`,
    posterPath: poster,
    backdropPath: poster,
    releaseDate: v.added ? String(v.added).slice(0, 10) : '2025-01-01',
    year,
    rating: Math.round(rating * 10) / 10,
    voteCount: Number(v.views || 15000),
    mediaType: isAnim ? 'cartoon' : 'movie',
    genres: isAnim
      ? ['Анімація 18+', 'Хентай', ...tags.slice(0, 1)]
      : ['Повний фільм 18+', ...tags.slice(0, 2)],
    duration: min,
    quality: /4k|2160/i.test(title) ? '4K HDR' : '1080p Ultra',
    externalUrl: v.embed || `https://www.eporner.com/embed/${v.id}/`,
    isVelvetVip: true,
  };
}

export async function fetchVelvetCatalog(options: {
  genre?: VelvetGenreId;
  query?: string;
  page?: number;
  sortBy?: 'popularity' | 'rating' | 'year';
}): Promise<MediaItem[]> {
  const genre = options.genre || 'all';
  const query = (options.query || '').trim();
  const page = Math.max(1, options.page || 1);
  const sortBy = options.sortBy || 'popularity';

  const cacheKey = `${genre}:${query}:${page}:${sortBy}`;
  const hit = velvetCache.get(cacheKey);
  if (hit && Date.now() - hit.at < VELVET_CACHE_TTL) {
    return hit.items;
  }

  const isAnim = genre === 'hentai' || genre === 'animation3d';
  const minLengthSec = isAnim ? 600 : 2400; // Full-length ONLY (>=40 min feature films, >=10 min adult animation/hentai)

  // Fetch Cloudflare Worker Edge Catalog AND direct client Eporner v2 API in parallel for maximum stability & speed
  const workerEndpoint = query
    ? `${getVelvetWorkerUrl()}/api/vip/search?q=${encodeURIComponent(query)}&genre=${genre}&page=${page}`
    : `${getVelvetWorkerUrl()}/api/vip/catalog?genre=${genre}&page=${page}&order=${sortBy}`;

  const effectiveQuery = query
    ? isAnim
      ? `${query} hentai`
      : query
    : GENRE_QUERIES[genre] || GENRE_QUERIES.all;

  const apiOrder =
    sortBy === 'year' || genre === 'novelties'
      ? 'latest'
      : sortBy === 'rating'
        ? 'top-rated'
        : 'most-popular';

  const epornerUrl = `https://www.eporner.com/api/v2/video/search/?query=${encodeURIComponent(
    effectiveQuery
  )}&per_page=40&page=${page}&thumbsize=big&order=${apiOrder}&gay=0&lq=0&format=json`;

  const [workerItems, epornerItems] = await Promise.all([
    httpGetJson(workerEndpoint, 4800)
      .then((workerData) =>
        workerData?.ok && Array.isArray(workerData.items)
          ? workerData.items.map((it: any) => ({
              ...it,
              externalUrl: it.embedUrl || it.externalUrl,
              isVelvetVip: true,
            }))
          : []
      )
      .catch(() => [] as MediaItem[]),
    httpGetJson(epornerUrl, 6000)
      .then((data) => {
        const rawList: any[] = Array.isArray(data?.videos) ? data.videos : [];
        const filtered = rawList
          .filter((v) => Number(v.length_sec || 0) >= minLengthSec)
          .map((v) => mapEpornerEntry(v, isAnim));
        return filtered.length >= 3 || !query
          ? filtered
          : rawList
              .filter((v) => Number(v.length_sec || 0) >= 900)
              .map((v) => mapEpornerEntry(v, isAnim));
      })
      .catch(() => [] as MediaItem[]),
  ]);

  const seen = new Set<string>();
  const merged: MediaItem[] = [];
  for (const item of [...epornerItems, ...workerItems]) {
    const key = String(item.title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 32);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    merged.push(item);
  }

  if (merged.length > 0) {
    velvetCache.set(cacheKey, { at: Date.now(), items: merged });
  }
  return merged;
}

/**
 * Resolves direct fast MP4/HLS streams + clean embed for any Velvet Royale movie.
 */
export async function resolveVelvetSources(item: MediaItem): Promise<MediaSource[]> {
  const rawId = String(item.id);
  const isRedTube = rawId.startsWith('vip-rt-');
  const cleanId = rawId.replace(/^vip-(ep|rt)-/, '');
  const workerStreamId = isRedTube ? `rt-${cleanId}` : cleanId;
  const embedUrl =
    item.externalUrl ||
    (isRedTube
      ? `https://embed.redtube.com/?id=${cleanId}`
      : `https://www.eporner.com/embed/${cleanId}/`);
  const directQualities: MediaSource['qualities'] = [];

  // 1. Try Cloudflare Worker direct MP4/HLS stream extractor
  try {
    const res = await httpGetJson(
      `${getVelvetWorkerUrl()}/api/vip/stream?id=${encodeURIComponent(workerStreamId)}`,
      4500
    );
    if (res?.ok && Array.isArray(res.streams) && res.streams.length > 0) {
      for (const s of res.streams) {
        if (s?.url) {
          directQualities.push({
            label: (s.quality === '4K' ? '4K' : s.quality === '720p' ? '720p' : '1080p') as any,
            url: s.url,
          });
        }
      }
    }
  } catch {
    // try client-side extraction on native / Electron
  }

  // 2. Native / Electron fallback direct MP4 extraction from embed page
  if (directQualities.length === 0 && (Capacitor.isNativePlatform() || (window as any).AndroidCinemaBridge?.isDesktop)) {
    try {
      let html = '';
      if (Capacitor.isNativePlatform()) {
        const r = await CapacitorHttp.get({
          url: embedUrl,
          headers: { Referer: 'https://www.eporner.com/' },
          connectTimeout: 4500,
          readTimeout: 4500,
        });
        html = typeof r.data === 'string' ? r.data : '';
      } else {
        const r = await fetch(embedUrl);
        if (r.ok) html = await r.text();
      }
      const mp4s = html.match(/https?:\/\/[^"'\\\s]+\.mp4[^"'\\\s]*/gi) || [];
      for (const u of Array.from(new Set(mp4s)).slice(0, 3)) {
        const clean = u.replace(/\\\//g, '/');
        directQualities.push({
          label: /1080/.test(clean) ? '1080p' : /720/.test(clean) ? '720p' : '480p',
          url: clean,
        });
      }
    } catch {
      // keep embed fallback
    }
  }

  const sources: MediaSource[] = [];

  if (directQualities.length > 0) {
    sources.push({
      id: `velvet-direct-${cleanId}`,
      provider: 'Velvet Direct CDN',
      title: '👑 Velvet Direct HD/4K (Прямий потік)',
      type: 'online',
      audioTracks: [{ id: 'orig', name: 'Original Audio', language: 'en', isDefault: true }],
      qualities: directQualities,
      status: 'working',
      servers: [
        {
          id: `velvet-direct-${cleanId}`,
          name: '👑 Velvet Direct CDN (Прямий потік)',
          badge: 'Direct 1080p/4K',
          url: directQualities[0].url,
          mode: 'native',
          langs: ['EN'],
        },
        {
          id: `velvet-embed-${cleanId}`,
          name: '⚡ Velvet Fast Mirror (Embed)',
          badge: 'CDN Mirror',
          url: embedUrl,
          mode: 'embed',
          langs: ['EN'],
        },
      ],
    });
  }

  sources.push({
    id: `velvet-embed-${cleanId}`,
    provider: 'Velvet CDN Mirror',
    title: '⚡ Velvet CDN Player (Стабільне дзеркало)',
    type: 'embed',
    embedUrl,
    audioTracks: [{ id: 'orig', name: 'Original Audio', language: 'en', isDefault: true }],
    qualities: [{ label: '1080p', url: embedUrl, isEmbed: true }],
    status: 'working',
    servers: [
      {
        id: `velvet-embed-${cleanId}`,
        name: '⚡ Velvet CDN Player (Стабільне дзеркало)',
        badge: 'HD/4K',
        url: embedUrl,
        mode: 'embed',
        langs: ['EN'],
      },
    ],
  });

  return sources;
}

/**
 * Searches stable full-length P2P torrents (>= 1.0 GB, excluding short clips/samples) for a Velvet title.
 */
export async function searchVelvetTorrents(titleQuery: string): Promise<TorrentItem[]> {
  const cleanTitle = titleQuery
    .replace(/\[[^\]]*\]|\([^)]*\)/g, '')
    .split(/[:|\-–]/)[0]
    .trim()
    .split(/\s+/)
    .slice(0, 4)
    .join(' ');
  if (cleanTitle.length < 3) return [];

  const tasks: Promise<TorrentItem[]>[] = [];

  // 1. Knaben stable multi-tracker XXX/Hentai full-movie search (>= 1.0 GB filter!)
  tasks.push(
    (async () => {
      try {
        const res = await fetch('https://api.knaben.org/v1', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: cleanTitle, size: 20, order_by: 'seeders' }),
        });
        if (!res.ok) return [];
        const json = await res.json();
        const hits: any[] = Array.isArray(json?.hits) ? json.hits : [];
        return hits
          .filter((h) => {
            const bytes = Number(h?.bytes || 0);
            const name = String(h?.title || '').toLowerCase();
            if (bytes < 950 * 1024 * 1024) return false; // Exclude small clips (< ~950MB)
            if (/\b(sample|clip|trailer|pack|imageset|photoset)\b/i.test(name)) return false;
            return Number(h?.seeders || 0) >= 2 && (h.magnetUrl || h.hash);
          })
          .map((h): TorrentItem => ({
            id: `vkn-${h.id || h.hash}`,
            title: String(h.title),
            tracker: String(h.cachedOrigin || 'Knaben VIP').slice(0, 18),
            size: `${(Number(h.bytes) / 1024 ** 3).toFixed(2)} GB`,
            seeds: Number(h.seeders) || 0,
            peers: Number(h.peers) || 0,
            magnet: h.magnetUrl || magnetFor(String(h.hash), String(h.title)),
            quality: /2160|4k/i.test(h.title) ? '4K' : /1080/i.test(h.title) ? '1080p' : '720p',
            audio: '🇬🇧 EN • Original',
            dateAdded: h.date ? String(h.date).slice(0, 10) : '',
          }));
      } catch {
        return [];
      }
    })()
  );

  // 2. Apibay XXX category (cat=500) filtered >= 1.0 GB
  tasks.push(
    (async () => {
      try {
        const data = await httpGetJson(
          `https://apibay.org/q.php?q=${encodeURIComponent(cleanTitle)}&cat=500`,
          4500
        );
        if (!Array.isArray(data)) return [];
        return data
          .filter((t) => {
            const bytes = Number(t?.size || 0);
            return (
              t?.info_hash &&
              !/^0+$/.test(t.info_hash) &&
              t.name !== 'No results returned' &&
              bytes >= 950 * 1024 * 1024 &&
              Number(t?.seeders || 0) >= 2
            );
          })
          .map((t): TorrentItem => ({
            id: `vtpb-${t.id || t.info_hash}`,
            title: String(t.name),
            tracker: 'TPB Full HD',
            size: `${(Number(t.size) / 1024 ** 3).toFixed(2)} GB`,
            seeds: Number(t.seeders) || 0,
            peers: Number(t.leechers) || 0,
            magnet: magnetFor(String(t.info_hash), String(t.name)),
            quality: /2160|4k/i.test(t.name) ? '4K' : /1080/i.test(t.name) ? '1080p' : '720p',
            audio: '🇬🇧 EN • Original',
            dateAdded: '',
          }));
      } catch {
        return [];
      }
    })()
  );

  const list = (await Promise.all(tasks)).flat();
  return list.sort((a, b) => b.seeds - a.seeds).slice(0, 20);
}
