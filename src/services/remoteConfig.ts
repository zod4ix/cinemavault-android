import { Capacitor, CapacitorHttp } from '@capacitor/core';

export interface ExtraHlsChannel {
  id: string;
  name: string;
  sport: string;
  url: string;
  quality?: string;
}

export interface RemoteSelfHealManifest {
  version: number;
  updatedAt: number;
  updatedBy: string;
  otaBundleBaseUrl?: string;
  strmfreeMirrors: string[];
  rezkaMirrors: string[];
  hlsNodes: Record<string, string>;
  extraHlsChannels: ExtraHlsChannel[];
  quarantinedUrls: string[];
  healthSummary?: {
    totalChecked: number;
    healthyCount: number;
    repairedCount: number;
    lastProbeIso: string;
  };
}

const STORAGE_KEY = 'cv_remote_config_v1';
const SYNC_INTERVAL_MS = 30 * 60 * 1000;
const WORKER_MANIFEST_URL = 'https://cinemavault-velvet-hub.zod4ix.workers.dev/api/self-heal/manifest';
const GITHUB_MANIFEST_URL =
  'https://raw.githubusercontent.com/zod4ix/cinemavault-android/main/public/remote-config.json';

let cachedManifest: RemoteSelfHealManifest | null = null;
let lastSyncAt = 0;
let inflightSync: Promise<RemoteSelfHealManifest | null> | null = null;

// Session-local quarantine for URLs that failed on the current device
const sessionQuarantined = new Set<string>();

function loadStoredManifest(): RemoteSelfHealManifest | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.strmfreeMirrors)) {
      return parsed as RemoteSelfHealManifest;
    }
  } catch {}
  return null;
}

function saveStoredManifest(manifest: RemoteSelfHealManifest): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(manifest));
    }
  } catch {}
}

async function fetchJsonSafe(url: string, timeoutMs = 4500): Promise<any | null> {
  try {
    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.get({
        url,
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
      });
      if (res.status >= 200 && res.status < 300) {
        return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      }
      return null;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) return null;
      return await res.json();
    } finally {
      clearTimeout(t);
    }
  } catch {
    return null;
  }
}

export const remoteConfigService = {
  getManifest(): RemoteSelfHealManifest | null {
    if (!cachedManifest) {
      cachedManifest = loadStoredManifest();
    }
    return cachedManifest;
  },

  async syncNow(force = false): Promise<RemoteSelfHealManifest | null> {
    const now = Date.now();
    if (!force && cachedManifest && now - lastSyncAt < SYNC_INTERVAL_MS) {
      return cachedManifest;
    }
    if (inflightSync) return inflightSync;

    inflightSync = (async () => {
      try {
        const bust = Math.floor(now / 60000);
        // 1. Primary: Cloudflare Worker OTA Manifest (backed by D1 + daily Cron)
        const workerRes = await fetchJsonSafe(`${WORKER_MANIFEST_URL}?t=${bust}`, 4200);
        const workerManifest = workerRes?.manifest || (workerRes?.strmfreeMirrors ? workerRes : null);
        if (workerManifest && Array.isArray(workerManifest.strmfreeMirrors)) {
          cachedManifest = workerManifest as RemoteSelfHealManifest;
          lastSyncAt = Date.now();
          saveStoredManifest(cachedManifest);
          return cachedManifest;
        }

        // 2. Secondary CDN Fallback: GitHub Raw remote-config.json (auto-updated daily by GitHub Actions)
        const ghRes = await fetchJsonSafe(`${GITHUB_MANIFEST_URL}?t=${bust}`, 4500);
        if (ghRes && Array.isArray(ghRes.strmfreeMirrors)) {
          cachedManifest = ghRes as RemoteSelfHealManifest;
          lastSyncAt = Date.now();
          saveStoredManifest(cachedManifest);
          return cachedManifest;
        }
      } finally {
        inflightSync = null;
      }
      return this.getManifest();
    })();

    return inflightSync;
  },

  getStrmFreeMirrors(fallback: readonly string[]): string[] {
    const m = this.getManifest();
    if (m?.strmfreeMirrors && m.strmfreeMirrors.length > 0) {
      const merged = [...m.strmfreeMirrors];
      for (const fb of fallback) {
        if (!merged.includes(fb)) merged.push(fb);
      }
      return merged;
    }
    return [...fallback];
  },

  getRezkaMirrors(fallback: readonly string[]): string[] {
    const m = this.getManifest();
    if (m?.rezkaMirrors && m.rezkaMirrors.length > 0) {
      const merged = [...m.rezkaMirrors];
      for (const fb of fallback) {
        if (!merged.includes(fb)) merged.push(fb);
      }
      return merged;
    }
    return [...fallback];
  },

  getHlsNodeUrl(nodeKey: string, fallbackUrl: string): string {
    const m = this.getManifest();
    const override = m?.hlsNodes?.[nodeKey];
    if (override && typeof override === 'string' && override.startsWith('https://')) {
      return override;
    }
    return fallbackUrl;
  },

  getExtraHlsChannels(): ExtraHlsChannel[] {
    const m = this.getManifest();
    return Array.isArray(m?.extraHlsChannels) ? m!.extraHlsChannels : [];
  },

  isUrlQuarantined(url: string): boolean {
    if (!url) return true;
    if (sessionQuarantined.has(url)) return true;
    const m = this.getManifest();
    if (Array.isArray(m?.quarantinedUrls) && m!.quarantinedUrls.includes(url)) {
      return true;
    }
    return false;
  },

  quarantineSessionUrl(url: string): void {
    if (url) sessionQuarantined.add(url);
  },

  clearSessionQuarantine(): void {
    sessionQuarantined.clear();
  },

  async reportBrokenUrl(url: string, category = 'sports'): Promise<void> {
    if (!url) return;
    sessionQuarantined.add(url);
    try {
      await fetch('https://cinemavault-velvet-hub.zod4ix.workers.dev/api/self-heal/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, category }),
      });
    } catch {
      // non-blocking
    }
  },
};
