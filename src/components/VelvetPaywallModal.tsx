import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Crown,
  KeyRound,
  Sparkles,
  Check,
  ShieldCheck,
  Send,
  CreditCard,
  Loader2,
  Film,
  Flame,
  Lock,
} from 'lucide-react';
import {
  activateVelvetKey,
  buildTelegramPaymentUrl,
  VelvetVipSession,
} from '../services/velvetService';
import { openExternalDownload } from '../services/updater';

interface VelvetPaywallModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUnlocked: (session: VelvetVipSession) => void;
}

export const VelvetPaywallModal: React.FC<VelvetPaywallModalProps> = ({
  isOpen,
  onClose,
  onUnlocked,
}) => {
  const [selectedPlan, setSelectedPlan] = useState<'2m' | '1y'>('1y');
  const [keyInput, setKeyInput] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    const tId = setTimeout(() => closeBtnRef.current?.focus({ preventScroll: true }), 80);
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

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyInput.trim()) return;
    setLoading(true);
    setError('');
    const res = await activateVelvetKey(keyInput);
    setLoading(false);
    if (res.ok && res.session) {
      setKeyInput('');
      onUnlocked(res.session);
    } else {
      setError(res.error || 'Невірний ключ доступу.');
    }
  };

  const handleOpenTelegramPay = (plan: '2m' | '1y') => {
    setSelectedPlan(plan);
    openExternalDownload(buildTelegramPaymentUrl(plan));
  };

  return (
    <div
      data-modal-scope="true"
      data-modal-backdrop="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-5 bg-black/90 backdrop-blur-lg animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-3xl bg-gradient-to-b from-[#1e0812] via-[#10060c] to-[#070408] border-t sm:border border-amber-400/45 rounded-t-3xl sm:rounded-3xl shadow-[0_0_60px_rgba(217,119,6,0.22)] overflow-hidden flex flex-col max-h-[94dvh]"
      >
        {/* Top Casino-Gold Shimmer Bar */}
        <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 via-yellow-300 to-rose-600" />

        {/* Header */}
        <div className="p-4 sm:p-6 border-b border-amber-500/20 flex items-center justify-between gap-3 bg-gradient-to-r from-rose-950/50 via-[#190812] to-amber-950/30">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-400 via-yellow-500 to-rose-600 p-0.5 shadow-lg shadow-amber-500/25 shrink-0">
              <div className="w-full h-full rounded-[14px] bg-[#14060c] flex items-center justify-center">
                <Crown className="w-6 h-6 text-amber-400" />
              </div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-black uppercase tracking-[0.2em] px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/40">
                  PRIVATE CLUB 18+
                </span>
                <span className="text-[10px] font-bold text-rose-300">VIP КАЗІНО-КІНОЗАЛ</span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-transparent bg-clip-text bg-gradient-to-r from-amber-200 via-yellow-400 to-rose-300 truncate mt-0.5">
                Velvet Royale 18+
              </h2>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            tabIndex={0}
            onClick={onClose}
            className="p-2.5 rounded-full bg-white/10 hover:bg-rose-600 text-slate-200 hover:text-white transition-colors tv-btn-focus focus:outline-none shrink-0"
            aria-label="Закрити"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto custom-scrollbar space-y-5">
          {/* Exclusive Features Banner */}
          <div className="p-4 rounded-2xl bg-gradient-to-br from-rose-950/60 via-[#180812] to-amber-950/35 border border-amber-500/30 space-y-3">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-black text-amber-300">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Закрита VIP-кімната всередині CinemaVault PRO — додаток у додатку:</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-200">
              <div className="flex items-center gap-2">
                <Film className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Тільки <strong>повні картини</strong> (40–120+ хв), ніяких уривків</span>
              </div>
              <div className="flex items-center gap-2">
                <Flame className="w-4 h-4 text-rose-400 shrink-0" />
                <span>Щоденні <strong>новинки</strong>, топи, жанри + <strong>18+ мультики</strong></span>
              </div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span><strong>Прямі швидкі потоки</strong> 1080p/4K + стабільні торренти</span>
              </div>
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Приватний <strong>пошук по назві</strong> суто всередині кімнати</span>
              </div>
            </div>
          </div>

          {/* Tariffs */}
          <div className="space-y-2.5">
            <p className="text-xs font-extrabold uppercase tracking-wider text-amber-300/90">
              1. Оберіть абонемент та перейдіть у Telegram для оплати карткою (2 варіанти):
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* 2 Months Plan */}
              <div
                onClick={() => setSelectedPlan('2m')}
                className={`p-4 rounded-2xl border cursor-pointer transition-all flex flex-col justify-between gap-3 ${
                  selectedPlan === '2m'
                    ? 'bg-gradient-to-br from-rose-900/50 to-[#190913] border-amber-400 shadow-lg shadow-amber-500/15'
                    : 'bg-white/5 border-white/10 hover:border-amber-500/40'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-amber-300 uppercase">VIP Старт</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-slate-200 font-bold">
                      60 днів
                    </span>
                  </div>
                  <div className="text-2xl font-black text-white">
                    $10 <span className="text-xs font-semibold text-slate-400">/ 2 місяці</span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Повний доступ до всіх повнометражних 18+ фільмів, мультиків і прямих потоків.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenTelegramPay('2m');
                  }}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-black text-xs flex items-center justify-center gap-2 shadow-md transition-all tv-btn-focus focus:outline-none"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Оплатити $10 в Telegram</span>
                </button>
              </div>

              {/* 1 Year Plan */}
              <div
                onClick={() => setSelectedPlan('1y')}
                className={`relative p-4 rounded-2xl border cursor-pointer transition-all flex flex-col justify-between gap-3 ${
                  selectedPlan === '1y'
                    ? 'bg-gradient-to-br from-amber-900/40 via-rose-950/50 to-[#190913] border-amber-400 shadow-lg shadow-amber-500/20'
                    : 'bg-white/5 border-white/10 hover:border-amber-500/40'
                }`}
              >
                <span className="absolute -top-2.5 right-4 px-2.5 py-0.5 rounded-full bg-gradient-to-r from-amber-400 to-rose-500 text-slate-950 text-[10px] font-black shadow">
                  ВИГІДНО • 12 МІС.
                </span>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-amber-300 uppercase">ROYAL Річний</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-bold">
                      365 днів
                    </span>
                  </div>
                  <div className="text-2xl font-black text-white">
                    $50 <span className="text-xs font-semibold text-slate-400">/ 1 рік</span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Цілий рік безлімітного доступу (економія $10), пріоритет 4K серверів + до 2 пристроїв.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenTelegramPay('1y');
                  }}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-rose-600 via-amber-500 to-yellow-500 hover:brightness-110 text-white font-black text-xs flex items-center justify-center gap-2 shadow-lg transition-all tv-btn-focus focus:outline-none"
                >
                  <Crown className="w-3.5 h-3.5" />
                  <span>Оплатити $50 в Telegram</span>
                </button>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-white/5 border border-white/10 flex items-center gap-2.5 text-[11px] text-slate-300">
              <CreditCard className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                У Telegram-боті доступні <strong>2 варіанти реквізитів для оплати карткою</strong>{' '}
                (щоб клієнт із будь-якого банку зміг оплатити). Після надсилання чека бот миттєво видасть вам ключ!
              </span>
            </div>
          </div>

          {/* Access Key Activation */}
          <form onSubmit={handleActivate} className="p-4 rounded-2xl bg-black/50 border border-amber-500/35 space-y-3">
            <label className="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-2">
              <KeyRound className="w-4 h-4" />
              <span>2. Вже маєте ключ? Введіть його для входу в кімнату:</span>
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder="Наприклад: CV-VIP-XXXX-XXXX"
                className="flex-1 bg-[#140910] border border-amber-500/30 focus:border-amber-400 rounded-xl px-3.5 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading || !keyInput.trim()}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 disabled:opacity-50 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg transition-all tv-btn-focus focus:outline-none shrink-0"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Перевірка...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Увійти в кімнату</span>
                  </>
                )}
              </button>
            </div>
            {error && <p className="text-xs text-rose-400 font-semibold">{error}</p>}
          </form>
        </div>
      </div>
    </div>
  );
};
