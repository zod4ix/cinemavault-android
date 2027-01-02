import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Tv,
  Smartphone,
  Monitor,
  MousePointer,
  Sparkles,
  Check,
  Sliders,
  Play,
  Film,
} from 'lucide-react';
import {
  DeviceControlProfile,
  CardOpenBehavior,
  AndroidPlayerEngine,
  VideoQualityPref,
  storageService,
} from '../services/storage';
import {
  getDeviceControlSettings,
  getDeviceProfileLabel,
  updateDeviceControlSettings,
  subscribeDeviceProfile,
} from '../services/deviceProfile';

interface DeviceSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const DeviceSettingsModal: React.FC<DeviceSettingsModalProps> = ({ isOpen, onClose }) => {
  const [settings, setSettings] = useState(getDeviceControlSettings);
  const [defaultQuality, setDefaultQuality] = useState<VideoQualityPref>(
    () => storageService.getSettings().defaultQuality || 'auto'
  );
  const firstBtnRef = useRef<HTMLButtonElement>(null);

  const isDesktop =
    typeof window !== 'undefined' && Boolean((window as any).AndroidCinemaBridge?.isDesktop);

  useEffect(() => {
    setSettings(getDeviceControlSettings());
    setDefaultQuality(storageService.getSettings().defaultQuality || 'auto');
    return subscribeDeviceProfile(() => {
      setSettings(getDeviceControlSettings());
    });
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const tId = setTimeout(() => {
      firstBtnRef.current?.focus({ preventScroll: true });
    }, 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(tId);
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const profileOptions: Array<{
    id: DeviceControlProfile;
    title: string;
    desc: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'auto',
      title: 'Автовизначення',
      desc: `Зараз активно: ${getDeviceProfileLabel(settings.effectiveProfile)}`,
      icon: <Sparkles className="w-4 h-4 text-amber-400" />,
    },
    {
      id: 'tv_remote',
      title: 'Проєктор / Smart TV (Пульт)',
      desc: 'Звичайний пульт D-Pad: картки відкривають меню фільму, плавний скрол без сіпання, великий фокус',
      icon: <Tv className="w-4 h-4 text-red-400" />,
    },
    {
      id: 'air_mouse',
      title: 'Указка / Аеромиша',
      desc: 'Аеропульт або миша на ТВ/проєкторі: hover-підсвітка і зручні великі кнопки',
      icon: <MousePointer className="w-4 h-4 text-blue-400" />,
    },
    {
      id: 'touch',
      title: 'Сенсор (Телефон / Планшет)',
      desc: 'Швидкі жести, подвійний тап у плеєрі, налаштування прямо під час перегляду',
      icon: <Smartphone className="w-4 h-4 text-emerald-400" />,
    },
    {
      id: 'desktop',
      title: 'ПК / Ноутбук (Windows)',
      desc: 'Клавіатура, миша, колесо прокрутки та гарячі клавіші плеєра (A/Q/S/F)',
      icon: <Monitor className="w-4 h-4 text-cyan-400" />,
    },
  ];

  return (
    <div
      data-modal-scope="true"
      data-modal-backdrop="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/85 animate-fadeIn select-none"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-2xl bg-[#0b101d] border border-white/15 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-white/10 flex items-center justify-between bg-gradient-to-r from-red-950/40 via-slate-900/60 to-amber-950/30 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-2xl bg-red-600/20 border border-red-500/40 text-red-400 shrink-0">
              <Sliders className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-black text-white truncate">
                Налаштування керування та пристрою
              </h2>
              <p className="text-xs text-slate-400 truncate">
                Гнучка адаптація під проєктор, Smart TV, пульт, сенсор або Windows
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            tabIndex={0}
            className="p-2 rounded-full bg-white/10 hover:bg-red-600 text-slate-200 hover:text-white transition-all tv-btn-focus focus:outline-none shrink-0"
            aria-label="Закрити"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 custom-scrollbar">
          {/* 1. Device / Input Profile */}
          <div className="space-y-2.5">
            <p className="text-xs font-extrabold text-amber-400 uppercase tracking-wider">
              1. Тип пристрою та керування:
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {profileOptions.map((opt, idx) => {
                const active = settings.deviceProfile === opt.id;
                return (
                  <button
                    key={opt.id}
                    ref={idx === 0 ? firstBtnRef : undefined}
                    type="button"
                    tabIndex={0}
                    onClick={() => updateDeviceControlSettings({ deviceProfile: opt.id })}
                    className={`p-3 rounded-2xl border text-left flex items-start justify-between gap-2.5 transition-all tv-btn-focus focus:outline-none ${
                      active
                        ? 'bg-red-600/20 border-red-500 text-white shadow-lg shadow-red-600/15'
                        : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="mt-0.5 shrink-0">{opt.icon}</div>
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-extrabold text-white">
                          {opt.title}
                        </div>
                        <div className="text-[11px] text-slate-400 leading-snug mt-0.5">
                          {opt.desc}
                        </div>
                      </div>
                    </div>
                    {active && <Check className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Movie Card Click Behavior */}
          <div className="space-y-2.5 pt-3 border-t border-white/10">
            <p className="text-xs font-extrabold text-emerald-400 uppercase tracking-wider">
              2. Що відкривати при виборі фільму / серіалу:
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'auto' as CardOpenBehavior,
                    title: 'Авто (Меню фільму)',
                    desc: 'Відкриває звичне меню з налаштуваннями, озвучкою, серіями і торрентами',
                    icon: <Film className="w-4 h-4 text-emerald-400" />,
                  },
                  {
                    id: 'menu' as CardOpenBehavior,
                    title: 'Завжди меню фільму',
                    desc: 'Ідеально для пульта: спочатку меню, кнопка «Назад» завжди вертає в меню',
                    icon: <Sliders className="w-4 h-4 text-amber-400" />,
                  },
                  {
                    id: 'player' as CardOpenBehavior,
                    title: 'Швидкий запуск',
                    desc: 'Одразу запускає плеєр при натисканні Play, «Назад» відкриває меню',
                    icon: <Play className="w-4 h-4 text-red-400" />,
                  },
                ]
              ).map((item) => {
                const active = settings.cardOpenBehavior === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    tabIndex={0}
                    onClick={() => updateDeviceControlSettings({ cardOpenBehavior: item.id })}
                    className={`p-3 rounded-2xl border text-left space-y-1 transition-all tv-btn-focus focus:outline-none ${
                      active
                        ? 'bg-emerald-600/20 border-emerald-400 text-white'
                        : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                        {item.icon}
                        <span>{item.title}</span>
                      </span>
                      {active && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-slate-400 leading-snug">{item.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Android Player Engine (shown on Android / non-desktop) */}
          {!isDesktop && (
            <div className="space-y-2.5 pt-3 border-t border-white/10">
              <p className="text-xs font-extrabold text-cyan-400 uppercase tracking-wider">
                3. Програвач на Android / Проєкторі / Smart TV:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'auto' as AndroidPlayerEngine,
                      title: 'Авто (ExoPlayer 60 FPS)',
                      desc: 'Нативний ExoPlayer з ТВ-меню, кнопкою «Меню фільму» та миттєвим стартом',
                    },
                    {
                      id: 'native' as AndroidPlayerEngine,
                      title: 'Нативний ExoPlayer',
                      desc: 'Апаратне декодування 4K/1080p з мінімальним навантаженням на процесор',
                    },
                    {
                      id: 'web' as AndroidPlayerEngine,
                      title: 'Веб-плеєр (повне меню)',
                      desc: 'Усі налаштування (озвучка, якість, HDR-фільтри, буст звуку, торренти) прямо на відео',
                    },
                  ]
                ).map((eng) => {
                  const active = settings.androidPlayerEngine === eng.id;
                  return (
                    <button
                      key={eng.id}
                      type="button"
                      tabIndex={0}
                      onClick={() => updateDeviceControlSettings({ androidPlayerEngine: eng.id })}
                      className={`p-3 rounded-2xl border text-left space-y-1 transition-all tv-btn-focus focus:outline-none ${
                        active
                          ? 'bg-cyan-600/20 border-cyan-400 text-white'
                          : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-extrabold text-white">{eng.title}</span>
                        {active && <Check className="w-4 h-4 text-cyan-400 shrink-0" />}
                      </div>
                      <p className="text-[11px] text-slate-400 leading-snug">{eng.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. Default Quality & Focus Highlight */}
          <div className="space-y-3 pt-3 border-t border-white/10">
            <p className="text-xs font-extrabold text-purple-400 uppercase tracking-wider">
              {isDesktop ? '3' : '4'}. Стартова якість та підсвітка фокусу:
            </p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'auto', label: '⚡ Авто (Макс.)' },
                  { id: '4K', label: '💎 Макс. якість' },
                  { id: '1080p', label: '📺 1080p FHD' },
                  { id: '720p', label: '⚡ 720p HD' },
                  { id: '480p', label: '📱 480p SD' },
                ] as const
              ).map((q) => (
                <button
                  key={q.id}
                  type="button"
                  tabIndex={0}
                  onClick={() => {
                    setDefaultQuality(q.id);
                    storageService.saveSettings({ defaultQuality: q.id });
                  }}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all tv-btn-focus focus:outline-none ${
                    defaultQuality === q.id
                      ? 'bg-purple-600 text-white border-purple-400'
                      : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/15'
                  }`}
                >
                  {q.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              tabIndex={0}
              onClick={() =>
                updateDeviceControlSettings({ tvLargeFocus: !settings.tvLargeFocus })
              }
              className={`w-full p-3 rounded-2xl border flex items-center justify-between transition-all tv-btn-focus focus:outline-none ${
                settings.tvLargeFocus
                  ? 'bg-amber-500/15 border-amber-400/50 text-white'
                  : 'bg-white/5 border-white/10 text-slate-300'
              }`}
            >
              <div className="text-left">
                <div className="text-xs font-extrabold text-white">
                  Підсилена рамка фокусу для проєктора й ТВ
                </div>
                <div className="text-[11px] text-slate-400">
                  Яскраве червоне виділення активного пункту, щоб завжди було видно курсор пульта
                </div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-lg text-[11px] font-black ${
                  settings.tvLargeFocus ? 'bg-emerald-600 text-white' : 'bg-white/10 text-slate-400'
                }`}
              >
                {settings.tvLargeFocus ? 'УВІМК' : 'ВИМК'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
