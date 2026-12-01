import {
  storageService,
  DeviceControlProfile,
  CardOpenBehavior,
  AndroidPlayerEngine,
} from './storage';

export type EffectiveDeviceProfile = 'tv_remote' | 'air_mouse' | 'touch' | 'desktop';

type ProfileListener = () => void;
const listeners = new Set<ProfileListener>();

let runtimeDpadDetected = false;
let cachedHardwareProfile: EffectiveDeviceProfile | null = null;

export function detectHardwareDeviceProfile(): EffectiveDeviceProfile {
  if (cachedHardwareProfile) return cachedHardwareProfile;
  if (typeof window === 'undefined') return 'desktop';

  try {
    const bridge = (window as any).AndroidCinemaBridge;
    if (bridge?.isDesktop) {
      cachedHardwareProfile = 'desktop';
      return cachedHardwareProfile;
    }

    if (typeof bridge?.isTvOrProjector === 'function' && bridge.isTvOrProjector()) {
      cachedHardwareProfile = 'tv_remote';
      return cachedHardwareProfile;
    }

    if (typeof bridge?.getDeviceTelemetryJson === 'function') {
      const raw = bridge.getDeviceTelemetryJson();
      if (raw) {
        const parsed = JSON.parse(raw);
        const dtype = String(parsed?.deviceType || '').toLowerCase();
        if (dtype.includes('проєктор') || dtype.includes('smart tv') || dtype.includes('android tv')) {
          cachedHardwareProfile = 'tv_remote';
          return cachedHardwareProfile;
        }
      }
    }

    const ua = String(navigator.userAgent || '').toLowerCase();
    if (
      /android tv|googletv|smarttv|smart-tv|leanback|aosp tv|projector|hy300|hy320|xgimi|wanbo|dangbei|formovie|mibox|bravia|aft[a-z]/i.test(
        ua
      )
    ) {
      cachedHardwareProfile = 'tv_remote';
      return cachedHardwareProfile;
    }

    const isCoarsePointer =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const hasTouch = 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0;
    if (isCoarsePointer || (hasTouch && /android|iphone|ipad|ipod|mobile|tablet/i.test(ua))) {
      cachedHardwareProfile = 'touch';
      return cachedHardwareProfile;
    }
  } catch {
    // ignore detection errors
  }

  cachedHardwareProfile = 'desktop';
  return cachedHardwareProfile;
}

export function getDeviceControlSettings(): {
  deviceProfile: DeviceControlProfile;
  effectiveProfile: EffectiveDeviceProfile;
  cardOpenBehavior: CardOpenBehavior;
  androidPlayerEngine: AndroidPlayerEngine;
  tvLargeFocus: boolean;
} {
  const s = storageService.getSettings();
  const configured = s.deviceProfile || 'auto';
  let effectiveProfile: EffectiveDeviceProfile;

  if (configured === 'auto') {
    const hw = detectHardwareDeviceProfile();
    if (hw === 'touch' && runtimeDpadDetected) {
      effectiveProfile = 'tv_remote';
    } else {
      effectiveProfile = hw;
    }
  } else {
    effectiveProfile = configured;
  }

  return {
    deviceProfile: configured,
    effectiveProfile,
    cardOpenBehavior: s.cardOpenBehavior || 'auto',
    androidPlayerEngine: s.androidPlayerEngine || 'auto',
    tvLargeFocus: s.tvLargeFocus !== false,
  };
}

export function isTvOrProjectorRemoteMode(): boolean {
  const { effectiveProfile } = getDeviceControlSettings();
  return effectiveProfile === 'tv_remote';
}

export function isPointerOrMouseMode(): boolean {
  const { effectiveProfile } = getDeviceControlSettings();
  return effectiveProfile === 'air_mouse' || effectiveProfile === 'desktop';
}

export function isTouchDeviceMode(): boolean {
  const { effectiveProfile } = getDeviceControlSettings();
  return effectiveProfile === 'touch';
}

export function shouldCardDirectPlay(): boolean {
  const { cardOpenBehavior } = getDeviceControlSettings();
  return cardOpenBehavior === 'player';
}

export function shouldUseNativeExoPlayer(): boolean {
  const { androidPlayerEngine } = getDeviceControlSettings();
  return androidPlayerEngine === 'native';
}

export function markRuntimeDpadUsed(used: boolean) {
  if (runtimeDpadDetected === used) return;
  runtimeDpadDetected = used;
  syncDocumentProfileAttributes();
  notifyProfileListeners();
}

export function syncDocumentProfileAttributes() {
  if (typeof document === 'undefined') return;
  const { effectiveProfile, tvLargeFocus } = getDeviceControlSettings();
  const root = document.documentElement;
  root.dataset.deviceProfile = effectiveProfile;
  root.dataset.tvFocus = tvLargeFocus ? 'large' : 'standard';
}

export function updateDeviceControlSettings(patch: {
  deviceProfile?: DeviceControlProfile;
  cardOpenBehavior?: CardOpenBehavior;
  androidPlayerEngine?: AndroidPlayerEngine;
  tvLargeFocus?: boolean;
}) {
  storageService.saveSettings(patch);
  syncDocumentProfileAttributes();
  notifyProfileListeners();
}

export function subscribeDeviceProfile(cb: ProfileListener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function notifyProfileListeners() {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore
    }
  });
}

export function getDeviceProfileLabel(profile: EffectiveDeviceProfile): string {
  switch (profile) {
    case 'tv_remote':
      return 'Пульт (Проєктор / ТВ)';
    case 'air_mouse':
      return 'Пульт-указка / Миша';
    case 'touch':
      return 'Сенсорний екран';
    case 'desktop':
      return 'ПК / Windows';
  }
}
