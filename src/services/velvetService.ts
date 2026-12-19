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
  hasTelegramCardPay?: boolean;
  paymentLink2m?: string;
  paymentLink1y?: string;
  currency?: string;
}

export interface VipCardCheckoutResult {
  ok: boolean;
  mode?: 'telegram_invoice' | 'payment_link' | 'card_request';
  checkoutUrl?: string;
  requestId?: string;
  error?: string;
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
  { id: 'novelties', label: 'Новинки', icon: '🆕' },
  { id: 'all', label: 'Топ популярні', icon: '🔥' },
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
      const cleanCard = (v: unknown) => {
        const s = String(v || '').trim();
        return /налаштуйте через/i.test(s) ? '' : s;
      };
      return {
        card1: cleanCard(data.card1),
        card2: cleanCard(data.card2),
        supportTelegramUrl: String(data.supportTelegramUrl || '').trim(),
        hasTelegramCardPay: Boolean(data.hasTelegramCardPay),
        paymentLink2m: String(data.paymentLink2m || '').trim(),
        paymentLink1y: String(data.paymentLink1y || '').trim(),
        currency: String(data.currency || 'USD').trim(),
      };
    }
  } catch {}
  return { card1: '', card2: '', supportTelegramUrl: '' };
}

export async function createVipCardCheckout(params: {
  planId: '2m' | '1y';
  customerName: string;
  contact: string;
  note?: string;
  cardVariant?: 'card1' | 'card2';
}): Promise<VipCardCheckoutResult> {
  try {
    const res = await fetch(`${getVelvetWorkerUrl()}/api/vip/create-card-checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...params,
        deviceId: getVelvetDeviceId(),
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok) {
      return data;
    }
    return { ok: false, error: data?.error || 'Не вдалося ініціалізувати оплату.' };
  } catch {
    return { ok: false, error: 'Помилка мережі. Спробуйте ще раз.' };
  }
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
  all: 'full movie',
  novelties: 'full movie',
  feature: 'porn movie',
  hentai: 'hentai uncensored',
  animation3d: '3d hentai',
  romance: 'erotic full movie',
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

async function fetchArchiveAdultMovies(query: string, page: number, genre: VelvetGenreId): Promise<MediaItem[]> {
  if (genre === 'hentai' || genre === 'animation3d') return [];
  if (!query && genre !== 'classic' && genre !== 'feature' && genre !== 'all') return [];
  try {
    const qBase = query
      ? `(collection:adult_movies OR subject:"erotic film" OR subject:"adult film") AND mediatype:movies AND title:(${query.replace(/[^\w\sа-яіїєґ]/gi, ' ')})`
      : `(collection:adult_movies OR subject:"erotic film" OR subject:"adult film") AND mediatype:movies`;
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
      qBase
    )}&fl[]=identifier,title,year,downloads&sort[]=downloads+desc&rows=12&page=${page}&output=json`;
    const data = await httpGetJson(url, 4500);
    const docs: any[] = Array.isArray(data?.response?.docs) ? data.response.docs : [];
    return docs
      .filter((d) => d?.identifier && d?.title)
      .map((d): MediaItem => {
        const title = String(d.title).trim();
        const year = d.year ? parseInt(String(d.year), 10) : 1985;
        return {
          id: `vip-arch-${d.identifier}`,
          title,
          originalTitle: title,
          overview: `Класична повнометражна картина (${year}) з прямим високошвидкісним MP4-потоком без реклами.`,
          posterPath: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
          backdropPath: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
          releaseDate: `${year}-01-01`,
          year,
          rating: 8.2,
          voteCount: Number(d.downloads || 12000),
          mediaType: 'movie',
          genres: ['Повний фільм 18+', 'Класика'],
          duration: 78,
          quality: '1080p Ultra',
          externalUrl: `https://archive.org/embed/${encodeURIComponent(d.identifier)}`,
          isVelvetVip: true,
        };
      });
  } catch {
    return [];
  }
}

export async function fetchVelvetCatalog(options: {
  genre?: VelvetGenreId;
  query?: string;
  page?: number;
  sortBy?: 'popularity' | 'rating' | 'year';
}): Promise<MediaItem[]> {
  const genre = options.genre || 'novelties';
  const query = (options.query || '').trim();
  const page = Math.max(1, options.page || 1);
  const sortBy = options.sortBy || (genre === 'novelties' ? 'year' : 'popularity');

  const cacheKey = `${genre}:${query}:${page}:${sortBy}`;
  const hit = velvetCache.get(cacheKey);
  if (hit && Date.now() - hit.at < VELVET_CACHE_TTL) {
    return hit.items;
  }

  const isAnim = genre === 'hentai' || genre === 'animation3d';
  const minLengthSec = isAnim ? 600 : 2400; // Full-length ONLY (>=40 min feature films, >=10 min adult animation/hentai)

  // Fetch Cloudflare Worker Edge Catalog (RedTube + Eporner), direct client Eporner v2 API, and Archive.org in parallel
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

  const [workerItems, epornerItems, archiveItems] = await Promise.all([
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
    fetchArchiveAdultMovies(query, page, genre),
  ]);

  const seen = new Set<string>();
  const merged: MediaItem[] = [];
  for (const item of [...epornerItems, ...workerItems, ...archiveItems]) {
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

async function extractRedTubeClientHls(rtId: string): Promise<Array<{ label: string; url: string; quality: string }>> {
  const embedUrl = `https://embed.redtube.com/?id=${encodeURIComponent(rtId)}`;
  const out: Array<{ label: string; url: string; quality: string }> = [];
  try {
    let html = '';
    if (Capacitor.isNativePlatform()) {
      const r = await CapacitorHttp.get({
        url: embedUrl,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/136.0.0.0 Mobile Safari/537.36',
          Referer: 'https://www.redtube.com/',
        },
        connectTimeout: 5500,
        readTimeout: 5500,
      });
      html = typeof r.data === 'string' ? r.data : '';
    } else {
      const r = await fetch(embedUrl);
      if (r.ok) html = await r.text();
    }

    const fvMatch = html.match(/flashvars_vid\d+\s*=\s*(\{[\s\S]*?\});/);
    if (!fvMatch) return out;
    const obj = JSON.parse(fvMatch[1]);
    const hlsDef = Array.isArray(obj?.mediaDefinitions)
      ? obj.mediaDefinitions.find((d: any) => d?.format === 'hls' && d?.videoUrl)
      : null;
    if (!hlsDef?.videoUrl) return out;

    const defUrl = String(hlsDef.videoUrl).startsWith('/')
      ? `https://embed.redtube.com${hlsDef.videoUrl}`
      : String(hlsDef.videoUrl);

    let defs: any[] = [];
    if (Capacitor.isNativePlatform()) {
      const dr = await CapacitorHttp.get({
        url: defUrl,
        headers: { Referer: embedUrl },
        connectTimeout: 5500,
        readTimeout: 5500,
      });
      defs = typeof dr.data === 'string' ? JSON.parse(dr.data) : Array.isArray(dr.data) ? dr.data : [];
    } else {
      const dr = await fetch(defUrl);
      if (dr.ok) defs = await dr.json();
    }

    if (Array.isArray(defs)) {
      const sorted = [...defs]
        .filter((d) => d?.videoUrl && typeof d.videoUrl === 'string')
        .sort((a, b) => Number(b.quality || 0) - Number(a.quality || 0));
      for (const d of sorted) {
        const qNum = String(d.quality || '720');
        const qLabel = qNum.includes('1080') ? '1080p' : qNum.includes('720') ? '720p' : '480p';
        out.push({
          label: `👑 RedTube HLS ${qNum}p (Швидкий потік)`,
          url: d.videoUrl,
          quality: qLabel,
        });
      }
    }
  } catch {
    // fallback to embed
  }
  return out;
}

async function extractArchiveDirect(identifier: string): Promise<Array<{ label: string; url: string; quality: string }>> {
  try {
    const meta = await httpGetJson(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, 5000);
    const files: any[] = Array.isArray(meta?.files) ? meta.files : [];
    const mp4Files = files
      .filter((f) => f?.name && /\.mp4$/i.test(f.name) && Number(f.size || 0) > 20 * 1024 * 1024)
      .sort((a, b) => Number(b.size || 0) - Number(a.size || 0));
    return mp4Files.slice(0, 3).map((f) => ({
      label: `👑 Archive Direct MP4 (${Math.round(Number(f.size || 0) / 1024 / 1024)} MB)`,
      url: `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(f.name)}`,
      quality: '1080p',
    }));
  } catch {
    return [];
  }
}

/**
 * Resolves the resource's OWN native player first (zero 61s hotlink placeholders) + fast HLS / Archive MP4 mirrors.
 */
export async function resolveVelvetSources(item: MediaItem): Promise<MediaSource[]> {
  const rawId = String(item.id);
  const isRedTube = rawId.startsWith('vip-rt-');
  const isArchive = rawId.startsWith('vip-arch-');
  const cleanId = rawId.replace(/^vip-(ep|rt|arch)-/, '');

  const embedUrl =
    item.externalUrl ||
    (isRedTube
      ? `https://embed.redtube.com/?id=${cleanId}`
      : isArchive
        ? `https://archive.org/embed/${encodeURIComponent(cleanId)}`
        : `https://www.eporner.com/embed/${cleanId}/`);

  const servers: MediaSource['servers'] = [];
  const qualities: MediaSource['qualities'] = [];

  if (isRedTube) {
    // Extract direct RedTube chunked HLS (.m3u8) first, then RedTube native iframe player
    const rtHls = await extractRedTubeClientHls(cleanId);
    for (let i = 0; i < rtHls.length; i++) {
      const ds = rtHls[i];
      qualities.push({ label: ds.quality as any, url: ds.url });
      servers.push({
        id: `velvet-rt-hls-${cleanId}-${i}`,
        name: ds.label,
        badge: `${ds.quality} HLS`,
        url: ds.url,
        mode: 'native',
        langs: ['EN'],
      });
    }
    servers.push({
      id: `velvet-embed-${cleanId}`,
      name: '🎬 Плеєр ресурсу (RedTube)',
      badge: 'Resource Player',
      url: embedUrl,
      mode: 'embed',
      langs: ['EN'],
    });
  } else if (isArchive) {
    // Archive.org's own player first + direct MP4 backup
    servers.push({
      id: `velvet-embed-${cleanId}`,
      name: '🎬 Плеєр ресурсу (Archive.org)',
      badge: 'Resource Player',
      url: embedUrl,
      mode: 'embed',
      langs: ['EN'],
    });
    const archDirect = await extractArchiveDirect(cleanId);
    for (let i = 0; i < archDirect.length; i++) {
      const ds = archDirect[i];
      qualities.push({ label: ds.quality as any, url: ds.url });
      servers.push({
        id: `velvet-direct-${cleanId}-${i}`,
        name: ds.label,
        badge: `${ds.quality} MP4`,
        url: ds.url,
        mode: 'native',
        langs: ['EN'],
      });
    }
  } else {
    // Eporner: launch Eporner's OWN resource player directly (avoids hotlinked MP4 -> 61s na.mp4 redirect!)
    servers.push({
      id: `velvet-embed-${cleanId}`,
      name: '🎬 Плеєр ресурсу (Eporner HD/4K)',
      badge: 'Resource Player',
      url: embedUrl,
      mode: 'embed',
      langs: ['EN'],
    });
  }

  if (qualities.length === 0) {
    qualities.push({ label: '1080p', url: embedUrl, isEmbed: true });
  }

  const primaryIsNative = servers[0].mode === 'native';

  return [
    {
      id: servers[0].id,
      provider: primaryIsNative ? 'Velvet Direct HLS' : 'Resource Player',
      title: servers[0].name,
      type: primaryIsNative ? 'online' : 'embed',
      embedUrl: primaryIsNative ? undefined : embedUrl,
      audioTracks: [{ id: 'orig', name: 'Original Audio', language: 'en', isDefault: true }],
      qualities,
      status: 'working',
      servers,
    },
  ];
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

  const fetchWithTimeout = async (url: string, init?: RequestInit, timeoutMs = 4500): Promise<Response | null> => {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      return await fetch(url, { ...(init || {}), ...(ctrl ? { signal: ctrl.signal } : {}) });
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const parseSizeToBytes = (sizeStr: string): number => {
    const m = sizeStr.match(/([\d.]+)\s*(TiB|TB|GiB|GB|MiB|MB|KiB|KB)/i);
    if (!m) return 0;
    const num = parseFloat(m[1]);
    if (!Number.isFinite(num)) return 0;
    const unit = m[2].toUpperCase();
    if (unit.startsWith('T')) return num * 1024 ** 4;
    if (unit.startsWith('G')) return num * 1024 ** 3;
    if (unit.startsWith('M')) return num * 1024 ** 2;
    return num * 1024;
  };

  const decodeXml = (s: string) =>
    s
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim();

  const tasks: Promise<TorrentItem[]>[] = [];

  // 1. Knaben stable multi-tracker XXX/Hentai full-movie search (>= 950 MB filter)
  tasks.push(
    (async () => {
      try {
        const res = await fetchWithTimeout(
          'https://api.knaben.org/v1',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: cleanTitle, size: 20, order_by: 'seeders' }),
          },
          4500
        );
        if (!res || !res.ok) return [];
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

  // 2. Apibay XXX category (cat=500) filtered >= 950 MB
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

  // 3. Sukebei Nyaa RSS (full-length adult films & uncensored hentai >= 950 MB)
  tasks.push(
    (async () => {
      try {
        const rssUrl = `https://sukebei.nyaa.si/?page=rss&q=${encodeURIComponent(cleanTitle)}&c=0_0&s=seeders&o=desc`;
        let xml = '';
        if (Capacitor.isNativePlatform()) {
          const r = await CapacitorHttp.get({
            url: rssUrl,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/136.0.0.0 Mobile Safari/537.36',
            },
            connectTimeout: 4500,
            readTimeout: 4500,
          });
          xml = typeof r.data === 'string' ? r.data : '';
        } else {
          const r = await fetchWithTimeout(rssUrl, undefined, 4500);
          if (r && r.ok) xml = await r.text();
        }
        if (!xml || !xml.includes('<item>')) return [];

        const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
        const out: TorrentItem[] = [];
        for (const block of itemMatches.slice(0, 20)) {
          const getTag = (tag: string) => {
            const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
            return m ? decodeXml(m[1]) : '';
          };
          const title = getTag('title');
          const infoHash = getTag('nyaa:infoHash');
          const sizeStr = getTag('nyaa:size');
          const seeds = parseInt(getTag('nyaa:seeders') || '0', 10);
          const peers = parseInt(getTag('nyaa:leechers') || '0', 10);
          const pubDate = getTag('pubDate');
          if (!title || !infoHash || !Number.isFinite(seeds) || seeds < 1) continue;
          if (/\b(sample|clip|trailer|pack|imageset|photoset|cg|doujin)\b/i.test(title)) continue;
          const bytes = parseSizeToBytes(sizeStr);
          if (bytes < 950 * 1024 * 1024) continue;

          out.push({
            id: `vnyaa-${infoHash.slice(0, 14)}`,
            title,
            tracker: 'Sukebei VIP',
            size: sizeStr || `${(bytes / 1024 ** 3).toFixed(2)} GB`,
            seeds,
            peers: Number.isFinite(peers) ? peers : 0,
            magnet: magnetFor(infoHash, title),
            quality: /2160|4k/i.test(title) ? '4K' : /1080/i.test(title) ? '1080p' : '720p',
            audio: '🌐 Original / Sub',
            dateAdded: pubDate ? pubDate.slice(0, 16) : '',
          });
        }
        return out;
      } catch {
        return [];
      }
    })()
  );

  const list = (await Promise.all(tasks)).flat();
  const seen = new Set<string>();
  const deduped: TorrentItem[] = [];
  for (const t of list.sort((a, b) => b.seeds - a.seeds)) {
    const k = t.magnet.match(/btih:([a-f0-9]+)/i)?.[1]?.toLowerCase() || t.title.toLowerCase().slice(0, 40);
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(t);
  }
  return deduped.slice(0, 20);
}
