import { remoteConfigService } from './remoteConfig';

export interface OtaBundleStatus {
  hasOtaBundle: boolean;
  bundleId: string;
  updatedAt: number;
  filesCount: number;
  appVersion: string;
}

export interface OtaBundleSyncResult {
  ok: boolean;
  updated: boolean;
  bundleId: string;
  changedFiles: number;
  totalFiles?: number;
  error?: string;
}

const DEFAULT_EMPTY_STATUS: OtaBundleStatus = {
  hasOtaBundle: false,
  bundleId: '',
  updatedAt: 0,
  filesCount: 0,
  appVersion: '',
};

let startupInitialized = false;
let inflightSync: Promise<OtaBundleSyncResult> | null = null;

function getBridge(): any {
  return typeof window !== 'undefined' ? (window as any).AndroidCinemaBridge : undefined;
}

const GITHUB_LATEST_COMMIT_API =
  'https://api.github.com/repos/zod4ix/cinemavault-android/commits/main';

const DEFAULT_OTA_MANIFEST_URLS = [
  'https://raw.githubusercontent.com/zod4ix/cinemavault-android/main/ota-bundle/manifest.json',
  'https://cdn.jsdelivr.net/gh/zod4ix/cinemavault-android@main/ota-bundle/manifest.json',
];

async function resolveLatestCommitOtaBaseUrl(): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${GITHUB_LATEST_COMMIT_API}?t=${Date.now()}`, {
      headers: { Accept: 'application/vnd.github.sha' },
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const sha = (await res.text()).trim();
    if (/^[0-9a-f]{40}$/i.test(sha)) {
      return `https://raw.githubusercontent.com/zod4ix/cinemavault-android/${sha}/ota-bundle`;
    }
  } catch {
    // ignore and fall back to main/jsdelivr
  }
  return null;
}

export interface OtaRemoteManifest {
  bundleId: string;
  appVersion: string;
  createdAt: string;
  changelog: string[];
}

export const otaBundleService = {
  isSupported(): boolean {
    const bridge = getBridge();
    return Boolean(bridge && typeof bridge.syncOtaBundle === 'function');
  },

  getStatus(): OtaBundleStatus {
    try {
      const bridge = getBridge();
      if (!bridge || typeof bridge.getOtaBundleStatus !== 'function') {
        return DEFAULT_EMPTY_STATUS;
      }
      const raw = bridge.getOtaBundleStatus();
      const parsed = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw;
      return {
        hasOtaBundle: Boolean(parsed?.hasOtaBundle),
        bundleId: String(parsed?.bundleId || ''),
        updatedAt: Number(parsed?.updatedAt || 0),
        filesCount: Number(parsed?.filesCount || 0),
        appVersion: String(parsed?.appVersion || ''),
      };
    } catch {
      return DEFAULT_EMPTY_STATUS;
    }
  },

  reloadApp(): void {
    try {
      const bridge = getBridge();
      if (bridge && typeof bridge.reloadApp === 'function') {
        bridge.reloadApp();
        return;
      }
    } catch {
      // fallback
    }
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  },

  async syncNow(customBaseUrls?: string[]): Promise<OtaBundleSyncResult> {
    if (inflightSync) return inflightSync;

    const bridge = getBridge();
    if (!bridge || typeof bridge.syncOtaBundle !== 'function') {
      return {
        ok: false,
        updated: false,
        bundleId: '',
        changedFiles: 0,
        error: 'OTA bundle bridge unavailable in browser mode',
      };
    }

    const manifestUrl = remoteConfigService.getManifest()?.otaBundleBaseUrl;
    const latestCommitBaseUrl = await resolveLatestCommitOtaBaseUrl();
    const urls = Array.from(
      new Set([
        ...(latestCommitBaseUrl ? [latestCommitBaseUrl] : []),
        ...(Array.isArray(customBaseUrls) ? customBaseUrls : []),
        ...(manifestUrl ? [manifestUrl] : []),
      ].filter(Boolean))
    );

    inflightSync = new Promise<OtaBundleSyncResult>((resolve) => {
      let settled = false;
      const finish = (res: OtaBundleSyncResult) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('cinema-ota-bundle-result', onNativeEvent as EventListener);
        clearTimeout(timer);
        resolve(res);
      };

      const onNativeEvent = (ev: CustomEvent<OtaBundleSyncResult>) => {
        if (ev?.detail) {
          finish(ev.detail);
        }
      };

      const timer = setTimeout(() => {
        finish({
          ok: false,
          updated: false,
          bundleId: this.getStatus().bundleId,
          changedFiles: 0,
          error: 'OTA sync timeout',
        });
      }, 25000);

      window.addEventListener('cinema-ota-bundle-result', onNativeEvent as EventListener);

      try {
        const ret = bridge.syncOtaBundle(
          bridge.isDesktop ? urls : JSON.stringify(urls)
        );
        if (ret && typeof ret.then === 'function') {
          ret
            .then((res: OtaBundleSyncResult) => finish(res))
            .catch((err: any) =>
              finish({
                ok: false,
                updated: false,
                bundleId: this.getStatus().bundleId,
                changedFiles: 0,
                error: String(err?.message || 'OTA sync error'),
              })
            );
        }
      } catch (err: any) {
        finish({
          ok: false,
          updated: false,
          bundleId: this.getStatus().bundleId,
          changedFiles: 0,
          error: String(err?.message || 'OTA sync error'),
        });
      }
    }).finally(() => {
      inflightSync = null;
    });

    return inflightSync;
  },

  async fetchRemoteManifest(): Promise<OtaRemoteManifest | null> {
    const baseUrl = remoteConfigService.getManifest()?.otaBundleBaseUrl;
    const latestCommitBaseUrl = await resolveLatestCommitOtaBaseUrl();
    const urls = Array.from(
      new Set([
        ...(latestCommitBaseUrl ? [`${latestCommitBaseUrl}/manifest.json`] : []),
        ...(baseUrl ? [`${baseUrl.replace(/\/+$/, '')}/manifest.json`] : []),
        ...DEFAULT_OTA_MANIFEST_URLS,
      ])
    );
    for (const url of urls) {
      try {
        const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, {
          cache: 'no-store',
        });
        if (!res.ok) continue;
        const json = await res.json();
        if (json && typeof json.bundleId === 'string') {
          return {
            bundleId: json.bundleId,
            appVersion: String(json.appVersion || ''),
            createdAt: String(json.createdAt || ''),
            changelog: Array.isArray(json.changelog) ? json.changelog.map(String) : [],
          };
        }
      } catch {
        // try next mirror
      }
    }
    return null;
  },

  initStartupAutoSync(): void {
    if (startupInitialized || typeof window === 'undefined') return;
    startupInitialized = true;

    if (!this.isSupported()) return;

    const handleAutoResult = (res: OtaBundleSyncResult) => {
      // If a fresh OTA bundle was downloaded right after startup, reload cleanly once
      if (res?.ok && res?.updated && typeof performance !== 'undefined' && performance.now() < 20000) {
        const lastReloadKey = 'cv_ota_last_auto_reload_bundle';
        try {
          if (sessionStorage.getItem(lastReloadKey) === res.bundleId) return;
          sessionStorage.setItem(lastReloadKey, res.bundleId);
        } catch {
          // ignore
        }
        this.reloadApp();
      }
    };

    window.addEventListener('cinema-ota-bundle-result', ((ev: CustomEvent<OtaBundleSyncResult>) => {
      if (ev?.detail) handleAutoResult(ev.detail);
    }) as EventListener);

    // Also trigger sync from JS side (uses remoteConfig.otaBundleBaseUrl if configured)
    setTimeout(() => {
      this.syncNow().then(handleAutoResult).catch(() => {});
    }, 2000);
  },
};
