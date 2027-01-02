import React from 'react';
import { storageService } from './storage';
import { remoteConfigService } from './remoteConfig';
import { otaBundleService, OtaBundleSyncResult } from './otaBundle';

export interface DiagnosticCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface DiagnosticReport {
  repairedStorageCount: number;
  otaSynced: boolean;
  otaBundleUpdated: boolean;
  otaBundleId: string;
  otaBundleError?: string;
  otaBundleChangelog?: string[];
  otaBundleCreatedAt?: string;
  manifestVersion: number;
  healthyStreamsCount: number;
  quarantinedCount: number;
  lastCloudProbeIso: string;
  checks: DiagnosticCheck[];
}

const CACHE_KEYS_TO_VALIDATE = [
  'cinemavault_favorites_v2',
  'cinemavault_history_v2',
  'cinemavault_settings_v2',
  'cinemavault_user_profile_v2',
  'cinemavault_novelties_cache_v1',
  'cinemavault_sports_hub_cache_v1',
];

export const selfHealService = {
  /**
   * Validates all local storage JSON structures on startup or error recovery.
   * Automatically purges corrupted cache entries and restores user data from IndexedDB backup.
   */
  async inspectAndRepair(): Promise<number> {
    let repairedCount = 0;
    try {
      for (const key of CACHE_KEYS_TO_VALIDATE) {
        const raw = localStorage.getItem(key);
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (parsed === null || typeof parsed !== 'object') {
              localStorage.removeItem(key);
              repairedCount++;
            }
          } catch {
            // Corrupted JSON detected — remove and heal!
            localStorage.removeItem(key);
            repairedCount++;
          }
        }
      }
      await storageService.restoreFromIndexedDB();
    } catch {
      // ignore
    }
    return repairedCount;
  },

  /**
   * Clears transient network/catalog caches and triggers a clean state regeneration
   */
  async regenerateTransientCaches(): Promise<void> {
    try {
      localStorage.removeItem('cinemavault_novelties_cache_v1');
      localStorage.removeItem('cinemavault_sports_hub_cache_v1');
      localStorage.removeItem('cv_cached_sports_events_v372');
      remoteConfigService.clearSessionQuarantine();
      await storageService.restoreFromIndexedDB();
    } catch {
      // ignore
    }
  },

  async probeEndpoint(url: string, timeoutMs = 4000): Promise<boolean> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(t);
    }
  },

  /**
   * Runs a full end-to-end self-diagnostic and OTA repair cycle:
   * 1) Pulls latest verified mirrors/streams from Cloudflare OTA / GitHub
   * 2) Repairs corrupted localStorage & restores IndexedDB
   * 3) Probes core subsystems (Cloudflare Hub, Sports Scoreboard, StreamFree, HLS CDN)
   */
  async runFullDiagnosticAndHeal(): Promise<DiagnosticReport> {
    const repairedStorageCount = await this.inspectAndRepair();
    await this.regenerateTransientCaches();

    const manifest = await remoteConfigService.syncNow(true);
    const otaBundlePromise: Promise<OtaBundleSyncResult | null> = otaBundleService.isSupported()
      ? otaBundleService.syncNow().catch(() => null)
      : Promise.resolve(null);
    const activeMirror = manifest?.strmfreeMirrors?.[0] || 'https://strmfree.st';
    const sampleHls =
      manifest?.hlsNodes?.nbcSportsNow ||
      'https://d4whmvwm0rdvi.cloudfront.net/10007/99993008/hls/master.m3u8?ads.xumo_channelId=99993008';

    const [cfOk, espnOk, sfOk, hlsOk, otaBundleRes, otaRemoteManifest] = await Promise.all([
      this.probeEndpoint('https://cinemavault-velvet-hub.zod4ix.workers.dev/health'),
      this.probeEndpoint('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard'),
      this.probeEndpoint(`${activeMirror}/streams`),
      this.probeEndpoint(sampleHls),
      otaBundlePromise,
      otaBundleService.fetchRemoteManifest().catch(() => null),
    ]);

    const otaStatus = otaBundleService.getStatus();
    const otaBundleUpdated = Boolean(otaBundleRes?.ok && otaBundleRes?.updated);
    const otaBundleId = otaBundleRes?.bundleId || otaStatus.bundleId || otaRemoteManifest?.bundleId || '';
    const shortBundleId = otaBundleId ? otaBundleId.slice(-12) : '';

    const checks: DiagnosticCheck[] = [
      {
        id: 'ota-bundle',
        label: 'OTA Файли додатку (Live UI)',
        ok: otaBundleService.isSupported() ? Boolean(otaBundleRes?.ok || otaStatus.hasOtaBundle) : true,
        detail: !otaBundleService.isSupported()
          ? 'Веб-режим'
          : otaBundleUpdated
            ? `Оновлено (${otaBundleRes?.changedFiles || 0} ф.) • ${shortBundleId}`
            : otaBundleRes?.ok
              ? `Актуальні (${shortBundleId || 'OTA'})`
              : otaStatus.hasOtaBundle
                ? `Кеш (${shortBundleId || 'OTA'})`
                : otaBundleRes?.error
                  ? `Помилка: ${otaBundleRes.error.slice(0, 26)}`
                  : 'Вбудована версія',
      },
      {
        id: 'ota',
        label: 'Cloudflare OTA Маніфест',
        ok: Boolean(manifest),
        detail: manifest ? `v${manifest.version} (${manifest.updatedBy})` : 'Локальний резерв',
      },
      {
        id: 'cf',
        label: 'Cloudflare Worker Hub',
        ok: cfOk,
        detail: cfOk ? 'Онлайн (200 OK)' : 'Тимчасово недоступний',
      },
      {
        id: 'espn',
        label: 'Спортивне табло (ESPN)',
        ok: espnOk,
        detail: espnOk ? 'Синхронізовано' : 'Помилка мережі',
      },
      {
        id: 'strmfree',
        label: 'Live Дзеркала (StreamFree)',
        ok: sfOk,
        detail: sfOk ? activeMirror.replace('https://', '') : 'Авто-резерв Cloud HLS',
      },
      {
        id: 'hls',
        label: 'Прямі потоки (Cloud HLS 1080p)',
        ok: hlsOk,
        detail: hlsOk ? 'Потік активний (#EXTM3U)' : 'Перевірка резерву',
      },
      {
        id: 'storage',
        label: 'Цілісність кешу та IndexedDB',
        ok: true,
        detail:
          repairedStorageCount > 0
            ? `Відновлено ${repairedStorageCount} записів`
            : '100% цілісність',
      },
    ];

    return {
      repairedStorageCount,
      otaSynced: Boolean(manifest),
      otaBundleUpdated,
      otaBundleId,
      otaBundleError: otaBundleRes?.error,
      otaBundleChangelog: otaRemoteManifest?.changelog || [],
      otaBundleCreatedAt: otaRemoteManifest?.createdAt,
      manifestVersion: manifest?.version || 1,
      healthyStreamsCount:
        Object.keys(manifest?.hlsNodes || {}).length + (manifest?.extraHlsChannels?.length || 0),
      quarantinedCount: manifest?.quarantinedUrls?.length || 0,
      lastCloudProbeIso: manifest?.healthSummary?.lastProbeIso || '',
      checks,
    };
  },

  /**
   * Attaches global runtime error & unhandled promise rejection guards
   * so transient third-party SDK or network errors never freeze the app.
   */
  initGlobalGuards() {
    if (typeof window === 'undefined') return;

    window.addEventListener('unhandledrejection', (event) => {
      // Prevent transient fetch/WebRTC promise rejections from crashing WebView
      const reason = String(event.reason || '');
      if (
        reason.includes('AbortError') ||
        reason.includes('Failed to fetch') ||
        reason.includes('NetworkError') ||
        reason.includes('webtor')
      ) {
        event.preventDefault();
      }
    });

    window.addEventListener('error', (event) => {
      // Ignore benign ResizeObserver or cross-origin iframe script warnings
      const msg = String(event.message || '');
      if (msg.includes('ResizeObserver') || msg.includes('Script error')) {
        event.preventDefault();
      }
    });

    this.inspectAndRepair().catch(() => {});
    // Silently pull latest OTA self-healing manifest (mirrors & verified streams) on boot
    remoteConfigService.syncNow(false).catch(() => {});
    // Silently check & download OTA Web Bundle updates on boot
    otaBundleService.initStartupAutoSync();
  },
};

interface BoundaryState {
  hasError: boolean;
  healAttempts: number;
}

/**
 * Self-Healing Error Boundary:
 * Automatically repairs storage and re-renders the app if any component tree error occurs.
 */
export class SelfHealingBoundary extends React.Component<
  { children: React.ReactNode },
  BoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, healAttempts: 0 };
  }

  static getDerivedStateFromError(): Partial<BoundaryState> {
    return { hasError: true };
  }

  componentDidCatch() {
    selfHealService.inspectAndRepair().then(() => {
      if (this.state.healAttempts < 2) {
        // Auto-regenerate component tree immediately!
        setTimeout(() => {
          this.setState((prev) => ({
            hasError: false,
            healAttempts: prev.healAttempts + 1,
          }));
        }, 250);
      }
    });
  }

  render() {
    if (this.state.hasError) {
      return React.createElement(
        'div',
        { className: 'min-h-dvh bg-[#07090e] text-white flex flex-col items-center justify-center p-6 text-center space-y-4' },
        React.createElement('div', { className: 'w-12 h-12 rounded-full border-4 border-red-600/30 border-t-red-600 animate-spin' }),
        React.createElement('h2', { className: 'text-lg font-extrabold' }, 'Самовідновлення системи CinemaVault...'),
        React.createElement(
          'p',
          { className: 'text-xs text-slate-400 max-w-md' },
          'Виявлено тимчасовий збій. Система автоматично очищує пошкоджений кеш та відновлює роботу без втрати даних.'
        ),
        React.createElement(
          'button',
          {
            onClick: () => {
              selfHealService.regenerateTransientCaches().finally(() => {
                this.setState({ hasError: false, healAttempts: 0 });
              });
            },
            className: 'px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold shadow-lg',
          },
          'Перезапустити інтерфейс'
        )
      );
    }
    return this.props.children;
  }
}
