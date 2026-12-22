import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  Crown,
  KeyRound,
  Sparkles,
  Check,
  ShieldCheck,
  CreditCard,
  Loader2,
  Film,
  Flame,
  Lock,
  Copy,
  Clock,
  ExternalLink,
  RefreshCw,
  Wallet,
  Star,
} from 'lucide-react';
import {
  activateVelvetKey,
  checkVipPaymentRequestStatus,
  createVipCardCheckout,
  fetchVipPaymentConfig,
  VelvetVipSession,
  VipPaymentConfig,
} from '../services/velvetService';
import { openExternalDownload } from '../services/updater';

interface VelvetPaywallModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUnlocked: (session: VelvetVipSession) => void;
}

interface PendingCheckoutState {
  reqId: string;
  checkoutUrl: string;
  planId: '2m' | '1y';
  mode: string;
  starsAmount?: number;
}

const PENDING_STORAGE_KEY = 'cv_vip_pending_checkout_v2';

export const VelvetPaywallModal: React.FC<VelvetPaywallModalProps> = ({
  isOpen,
  onClose,
  onUnlocked,
}) => {
  const [selectedPlan, setSelectedPlan] = useState<'2m' | '1y'>('1y');
  const [config, setConfig] = useState<VipPaymentConfig>({
    card1: '',
    card2: '',
    supportTelegramUrl: '',
    hasTelegramCardPay: true,
    hasTelegramStarsPay: true,
    hasAutoPayment: true,
    stars2m: 500,
    stars1y: 2500,
  });
  const [loadingConfig, setLoadingConfig] = useState<boolean>(false);

  const [contactInput, setContactInput] = useState<string>('');
  const [submittingReq, setSubmittingReq] = useState<boolean>(false);
  const [checkingNow, setCheckingNow] = useState<boolean>(false);
  const [reqError, setReqError] = useState<string>('');

  const [pendingCheckout, setPendingCheckout] = useState<PendingCheckoutState | null>(() => {
    try {
      // Clean up legacy stuck v1 key without checkoutUrl
      localStorage.removeItem('cv_vip_pending_req_v1');
      const raw = localStorage.getItem(PENDING_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed?.reqId && parsed?.checkoutUrl ? parsed : null;
    } catch {
      return null;
    }
  });

  const [issuedSession, setIssuedSession] = useState<{
    key: string;
    session: VelvetVipSession;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<boolean>(false);

  const [keyInput, setKeyInput] = useState<string>('');
  const [loadingKey, setLoadingKey] = useState<boolean>(false);
  const [keyError, setKeyError] = useState<string>('');
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setKeyError('');
    setReqError('');
    setLoadingConfig(true);
    fetchVipPaymentConfig()
      .then(setConfig)
      .finally(() => setLoadingConfig(false));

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

  const checkPendingStatus = useCallback(
    async (reqId: string, manual = false) => {
      if (manual) setCheckingNow(true);
      try {
        const res = await checkVipPaymentRequestStatus(reqId);
        if (res.status === 'approved' && res.issuedKey) {
          try {
            localStorage.removeItem(PENDING_STORAGE_KEY);
          } catch {}
          setPendingCheckout(null);
          setKeyInput(res.issuedKey);
          const act = await activateVelvetKey(res.issuedKey);
          if (act.ok && act.session) {
            setIssuedSession({ key: res.issuedKey, session: act.session });
          }
        } else if (res.status === 'rejected') {
          try {
            localStorage.removeItem(PENDING_STORAGE_KEY);
          } catch {}
          setPendingCheckout(null);
          setReqError('Платіж було скасовано або відхилено. Спробуйте оформити новий рахунок.');
        }
      } finally {
        if (manual) setCheckingNow(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!isOpen || !pendingCheckout?.reqId) return;
    let active = true;
    const tick = () => {
      if (active) checkPendingStatus(pendingCheckout.reqId, false);
    };
    tick();
    const timer = setInterval(tick, 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isOpen, pendingCheckout?.reqId, checkPendingStatus]);

  if (!isOpen) return null;

  const planPriceUsd = selectedPlan === '1y' ? 50 : 10;
  const planPriceLabel = `$${planPriceUsd}`;
  const starsForPlan = selectedPlan === '1y' ? config.stars1y || 2500 : config.stars2m || 500;

  const startInstantCheckout = async (payMethod: 'auto' | 'tg_stars' | 'crypto') => {
    setSubmittingReq(true);
    setReqError('');
    const res = await createVipCardCheckout({
      planId: selectedPlan,
      payMethod,
      contact: contactInput.trim(),
    });
    setSubmittingReq(false);

    if (res.ok && res.requestId && res.checkoutUrl) {
      const state: PendingCheckoutState = {
        reqId: res.requestId,
        checkoutUrl: res.checkoutUrl,
        planId: selectedPlan,
        mode: res.mode || 'telegram_stars',
        starsAmount: res.starsAmount || starsForPlan,
      };
      setPendingCheckout(state);
      try {
        localStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(state));
      } catch {}
      openExternalDownload(res.checkoutUrl);
    } else {
      setReqError(res.error || 'Не вдалося відкрити платіжний шлюз. Перевірте з’єднання.');
    }
  };

  const resetPendingCheckout = () => {
    setPendingCheckout(null);
    setReqError('');
    try {
      localStorage.removeItem(PENDING_STORAGE_KEY);
    } catch {}
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyInput.trim()) return;
    setLoadingKey(true);
    setKeyError('');
    const res = await activateVelvetKey(keyInput);
    setLoadingKey(false);
    if (res.ok && res.session) {
      setKeyInput('');
      onUnlocked(res.session);
    } else {
      setKeyError(res.error || 'Невірний ключ доступу.');
    }
  };

  const handleCopyIssuedKey = () => {
    if (!issuedSession?.key) return;
    navigator.clipboard.writeText(issuedSession.key);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2500);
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
        className="relative w-full max-w-3xl bg-gradient-to-b from-[#1a0814] via-[#0e060c] to-[#070408] border-t sm:border border-amber-400/45 rounded-t-3xl sm:rounded-3xl shadow-[0_0_60px_rgba(217,119,6,0.2)] overflow-hidden flex flex-col max-h-[94dvh]"
      >
        <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 via-yellow-300 to-rose-600" />

        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-amber-500/20 flex items-center justify-between gap-3 bg-gradient-to-r from-rose-950/50 via-[#160812] to-amber-950/30">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-amber-400 via-yellow-500 to-rose-600 p-0.5 shadow-lg shadow-amber-500/25 shrink-0">
              <div className="w-full h-full rounded-[14px] bg-[#14060c] flex items-center justify-center">
                <Crown className="w-6 h-6 text-amber-400" />
              </div>
            </div>
            <div className="min-w-0">
              <span className="text-[10px] font-black uppercase tracking-[0.18em] px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/40">
                PRIVATE CLUB 18+
              </span>
              <h2 className="text-lg sm:text-2xl font-black text-transparent bg-clip-text bg-gradient-to-r from-amber-200 via-yellow-400 to-rose-300 truncate mt-0.5">
                VIP Кінозал 18+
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
          {/* Instant Success Banner when Auto-Payment completes */}
          {issuedSession ? (
            <div className="p-5 rounded-2xl bg-gradient-to-br from-emerald-950/80 via-[#0b1f17] to-[#081210] border-2 border-emerald-400/60 shadow-2xl space-y-4 text-center">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/20 border border-emerald-400/50 flex items-center justify-center mx-auto text-emerald-300">
                <Check className="w-8 h-8" />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg sm:text-xl font-black text-white">
                  Оплата успішна! Доступ відкрито автоматично
                </h3>
                <p className="text-xs sm:text-sm text-emerald-200/90">
                  Збережіть ваш ключ — він працює одночасно на 2 пристроях (наприклад, смартфон + ПК або Smart TV):
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-2 max-w-md mx-auto">
                <div className="w-full sm:flex-1 px-4 py-3 rounded-xl bg-black/60 border border-emerald-400/40 font-mono text-base sm:text-lg font-black text-amber-300 tracking-wider select-all">
                  {issuedSession.key}
                </div>
                <button
                  type="button"
                  onClick={handleCopyIssuedKey}
                  className="w-full sm:w-auto px-4 py-3 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0"
                >
                  {copiedKey ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedKey ? 'Скопійовано' : 'Копіювати'}</span>
                </button>
              </div>
              <button
                type="button"
                tabIndex={0}
                onClick={() => onUnlocked(issuedSession.session)}
                className="w-full py-3.5 px-6 rounded-2xl bg-gradient-to-r from-emerald-400 to-teal-400 hover:from-emerald-300 hover:to-teal-300 text-slate-950 font-black text-sm sm:text-base shadow-lg shadow-emerald-500/25 transition-all tv-btn-focus focus:outline-none"
              >
                🎬 Увійти в VIP Кінозал 18+
              </button>
            </div>
          ) : (
            <>
              {/* Benefits */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-br from-rose-950/60 via-[#180812] to-amber-950/35 border border-amber-500/30 space-y-2.5">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-black text-amber-300">
                  <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>Закритий VIP Кінозал усередині CinemaVault PRO:</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-200">
                  <div className="flex items-center gap-2">
                    <Film className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>
                      Тільки <strong>повні картини</strong> (40–120+ хв), без уривків
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Flame className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>
                      Свіжі <strong>новинки</strong> щодня, жанри + <strong>18+ мультики</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>
                      <strong>Приватна історія</strong> — не показується на головній
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>
                      <strong>1 ключ = до 2 пристроїв</strong> одночасно (ПК + Android / TV)
                    </span>
                  </div>
                </div>
              </div>

              {/* Step 1: Tariff */}
              <div className="space-y-2">
                <p className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                  1. Оберіть абонемент (діє на 2 пристроях):
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedPlan('2m')}
                    className={`p-3.5 rounded-2xl border text-left transition-all tv-btn-focus focus:outline-none ${
                      selectedPlan === '2m'
                        ? 'bg-rose-900/50 border-amber-400 shadow-lg shadow-amber-500/15'
                        : 'bg-white/5 border-white/10 hover:border-amber-500/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-bold text-amber-300">
                      <span>VIP 2 МІСЯЦІ</span>
                      <span className="hidden sm:inline">60 днів • 2 пристрої</span>
                    </div>
                    <div className="flex items-baseline gap-2 mt-1">
                      <span className="text-xl sm:text-2xl font-black text-white">$10</span>
                      <span className="text-[11px] font-bold text-amber-300/90">
                        ({config.stars2m || 500} ⭐)
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedPlan('1y')}
                    className={`relative p-3.5 rounded-2xl border text-left transition-all tv-btn-focus focus:outline-none ${
                      selectedPlan === '1y'
                        ? 'bg-gradient-to-br from-amber-900/40 to-rose-950/60 border-amber-400 shadow-lg shadow-amber-500/20'
                        : 'bg-white/5 border-white/10 hover:border-amber-500/40'
                    }`}
                  >
                    <span className="absolute -top-2 right-3 px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[9px] font-black">
                      ВИГІДНО
                    </span>
                    <div className="flex items-center justify-between gap-1 text-[11px] font-bold text-amber-300">
                      <span>VIP 1 РІК</span>
                      <span className="hidden sm:inline">365 днів • 2 пристрої</span>
                    </div>
                    <div className="flex items-baseline gap-2 mt-1">
                      <span className="text-xl sm:text-2xl font-black text-white">$50</span>
                      <span className="text-[11px] font-bold text-amber-300/90">
                        ({config.stars1y || 2500} ⭐)
                      </span>
                    </div>
                  </button>
                </div>
              </div>

              {/* Step 2: Instant 1-Click Automatic Checkout */}
              <div className="p-4 rounded-2xl bg-white/5 border border-amber-500/30 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                    <CreditCard className="w-4 h-4" />
                    <span>2. Миттєва авто-оплата ({planPriceLabel}):</span>
                  </p>
                  <span className="text-[11px] text-emerald-300 font-bold">
                    Visa • Mastercard • Apple / Google Pay • Telegram Stars
                    {config.hasCryptoWalletPay ? ' • Crypto (USDT / TON)' : ''}
                  </span>
                </div>

                {loadingConfig ? (
                  <div className="p-3 rounded-xl bg-black/30 flex items-center gap-2 text-xs text-slate-300">
                    <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                    <span>Підключення до платіжного шлюзу Telegram...</span>
                  </div>
                ) : pendingCheckout ? (
                  <div className="p-4 rounded-2xl bg-gradient-to-br from-amber-500/15 via-[#181118] to-black/50 border border-amber-400/50 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs sm:text-sm font-extrabold text-amber-200 flex items-center gap-2">
                        <Clock className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
                        <span>
                          Рахунок #{pendingCheckout.reqId} створено — очікуємо оплату
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={resetPendingCheckout}
                        className="text-[11px] font-bold underline text-slate-300 hover:text-white"
                      >
                        Скасувати / змінити тариф
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row items-center gap-4">
                      <div className="flex-1 w-full space-y-2.5">
                        <p className="text-xs text-slate-200 leading-relaxed">
                          {pendingCheckout.mode === 'crypto_invoice' ? (
                            <>
                              Завершіть переказ у вікні <strong>@CryptoBot</strong> (підтримуються{' '}
                              <strong>USDT, TON, USDC, BTC, ETH</strong>). Одразу після підтвердження
                              транзакції ключ з’явиться тут автоматично!
                            </>
                          ) : (
                            <>
                              Завершіть оплату у вікні Telegram (можна оплатити наявним балансом{' '}
                              <strong>Telegram Stars</strong> або докупити зірочки карткою{' '}
                              <strong>Visa / Mastercard / Apple Pay / Google Pay</strong>). Одразу після
                              оплати ключ з’явиться тут автоматично!
                            </>
                          )}
                        </p>

                        <div className="flex flex-col sm:flex-row gap-2">
                          <button
                            type="button"
                            tabIndex={0}
                            onClick={() => openExternalDownload(pendingCheckout.checkoutUrl)}
                            className="flex-1 py-3 px-4 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 hover:brightness-110 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 tv-btn-focus focus:outline-none"
                          >
                            <ExternalLink className="w-4 h-4" />
                            <span>
                              {pendingCheckout.mode === 'crypto_invoice'
                                ? 'Відкрити @CryptoBot'
                                : 'Відкрити оплату в Telegram'}
                            </span>
                          </button>

                          <button
                            type="button"
                            tabIndex={0}
                            disabled={checkingNow}
                            onClick={() => checkPendingStatus(pendingCheckout.reqId, true)}
                            className="py-3 px-3.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 font-bold text-xs flex items-center justify-center gap-1.5 shrink-0 tv-btn-focus focus:outline-none"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${checkingNow ? 'animate-spin' : ''}`} />
                            <span>Перевірити оплату</span>
                          </button>
                        </div>
                      </div>

                      {/* QR Code for PC & Smart TV users so they can pay from their phone in 3 seconds */}
                      <div className="hidden sm:flex flex-col items-center gap-1 p-2 rounded-xl bg-white shrink-0">
                        <img
                          src={`https://api.qrserver.com/v1/create-qr-code/?size=116x116&margin=2&data=${encodeURIComponent(
                            pendingCheckout.checkoutUrl
                          )}`}
                          alt="QR оплати в Telegram"
                          className="w-24 h-24 rounded"
                        />
                        <span className="text-[9px] font-black text-slate-900 uppercase">
                          Скан з телефону
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Оплата проходить через захищене платіжне вікно <strong>Telegram Stars</strong>{' '}
                      (можна оплатити балансом зірочок або будь-якою карткою{' '}
                      <strong>Visa / Mastercard</strong>, <strong>Apple Pay</strong>,{' '}
                      <strong>Google Pay</strong> через покупку зірок у Telegram). Після підтвердження
                      платежу ключ і доступ видаються <strong>миттєво на автоматі</strong>.
                    </p>

                    <input
                      type="text"
                      value={contactInput}
                      onChange={(e) => setContactInput(e.target.value)}
                      placeholder="Ваш @Telegram або Email (необов’язково — ключ також надійде в чат)"
                      className="w-full bg-[#120810] border border-white/15 focus:border-amber-400 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none"
                    />

                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <button
                        type="button"
                        tabIndex={0}
                        disabled={submittingReq}
                        onClick={() => startInstantCheckout('tg_stars')}
                        className="flex-1 py-3 px-4 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-400 to-rose-500 hover:brightness-110 disabled:opacity-50 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/25 transition-all tv-btn-focus focus:outline-none"
                      >
                        {submittingReq ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Star className="w-4 h-4 fill-slate-950" />
                        )}
                        <span>
                          Оплатити карткою / Stars • {planPriceLabel} ({starsForPlan} ⭐)
                        </span>
                      </button>

                      {config.hasCryptoWalletPay && (
                        <button
                          type="button"
                          tabIndex={0}
                          disabled={submittingReq}
                          onClick={() => startInstantCheckout('crypto')}
                          className="py-3 px-4 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/45 text-sky-100 font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shrink-0 transition-all tv-btn-focus focus:outline-none"
                        >
                          <Wallet className="w-4 h-4 text-sky-300" />
                          <span>Крипто-гаманець ({planPriceLabel} USDT / TON)</span>
                        </button>
                      )}
                    </div>

                    {reqError && <p className="text-xs text-rose-400 font-semibold">{reqError}</p>}
                  </div>
                )}
              </div>
            </>
          )}

          {/* Step 3: Direct Key Input */}
          <form
            onSubmit={handleActivate}
            className="p-3.5 sm:p-4 rounded-2xl bg-black/50 border border-amber-500/35 space-y-2.5"
          >
            <label className="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-2">
              <KeyRound className="w-4 h-4" />
              <span>3. Вже маєте ключ доступу? Введіть його нижче (до 2 пристроїв):</span>
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder="Наприклад: CV-VIP1Y-XXXX-XXXX"
                className="flex-1 bg-[#140910] border border-amber-500/30 focus:border-amber-400 rounded-xl px-3.5 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={loadingKey || !keyInput.trim()}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 disabled:opacity-50 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg transition-all tv-btn-focus focus:outline-none shrink-0"
              >
                {loadingKey ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                <span>Увійти в VIP Кінозал</span>
              </button>
            </div>
            {keyError && <p className="text-xs text-rose-400 font-semibold">{keyError}</p>}
          </form>
        </div>
      </div>
    </div>
  );
};
