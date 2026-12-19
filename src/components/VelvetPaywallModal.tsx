import React, { useState, useEffect, useRef } from 'react';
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
  User,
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

export const VelvetPaywallModal: React.FC<VelvetPaywallModalProps> = ({
  isOpen,
  onClose,
  onUnlocked,
}) => {
  const [selectedPlan, setSelectedPlan] = useState<'2m' | '1y'>('1y');
  const [selectedCard, setSelectedCard] = useState<'card1' | 'card2'>('card1');
  const [config, setConfig] = useState<VipPaymentConfig>({
    card1: '',
    card2: '',
    supportTelegramUrl: '',
  });
  const [loadingConfig, setLoadingConfig] = useState<boolean>(false);
  const [copiedCard, setCopiedCard] = useState<'card1' | 'card2' | null>(null);

  const [customerName, setCustomerName] = useState<string>('');
  const [contactInput, setContactInput] = useState<string>('');
  const [noteInput, setNoteInput] = useState<string>('');
  const [submittingReq, setSubmittingReq] = useState<boolean>(false);
  const [reqError, setReqError] = useState<string>('');
  const [pendingReqId, setPendingReqId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('cv_vip_pending_req_v1');
    } catch {
      return null;
    }
  });
  const [reqStatusText, setReqStatusText] = useState<string>('');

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

  useEffect(() => {
    if (!isOpen || !pendingReqId) return;
    let active = true;
    const poll = async () => {
      const res = await checkVipPaymentRequestStatus(pendingReqId);
      if (!active) return;
      if (res.status === 'approved' && res.issuedKey) {
        try {
          localStorage.removeItem('cv_vip_pending_req_v1');
        } catch {}
        setPendingReqId(null);
        setKeyInput(res.issuedKey);
        const act = await activateVelvetKey(res.issuedKey);
        if (act.ok && act.session) {
          onUnlocked(act.session);
        }
      } else if (res.status === 'rejected') {
        try {
          localStorage.removeItem('cv_vip_pending_req_v1');
        } catch {}
        setPendingReqId(null);
        setReqError('Оплату не підтверджено. Перевірте платіж або повторіть спробу.');
      } else {
        setReqStatusText('Очікуємо завершення оплати... Щойно кошти надійдуть — VIP-ключ активується автоматично.');
      }
    };
    poll();
    const timer = setInterval(poll, 3500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isOpen, pendingReqId, onUnlocked]);

  if (!isOpen) return null;

  const hasCard1 = Boolean(config.card1 && !/налаштуйте через/i.test(config.card1));
  const hasCard2 = Boolean(config.card2 && !/налаштуйте через/i.test(config.card2));
  const hasOnlineCheckout = Boolean(
    config.hasTelegramCardPay ||
      (selectedPlan === '1y' ? config.paymentLink1y : config.paymentLink2m)
  );

  const handleCopyCard = (which: 'card1' | 'card2', text: string) => {
    if (!text) return;
    const cardMatch = text.match(/(\d[\d\s-]{12,22}\d)/);
    navigator.clipboard.writeText((cardMatch ? cardMatch[1] : text).trim());
    setCopiedCard(which);
    setTimeout(() => setCopiedCard(null), 2200);
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || !contactInput.trim()) {
      setReqError('Введіть ваше ім’я та Telegram (@нік) або Email.');
      return;
    }
    setSubmittingReq(true);
    setReqError('');
    const res = await createVipCardCheckout({
      planId: selectedPlan,
      customerName: customerName.trim(),
      contact: contactInput.trim(),
      note: noteInput.trim(),
      cardVariant: selectedCard,
    });
    setSubmittingReq(false);

    if (res.ok && res.requestId) {
      setPendingReqId(res.requestId);
      try {
        localStorage.setItem('cv_vip_pending_req_v1', res.requestId);
      } catch {}

      if (res.checkoutUrl) {
        openExternalDownload(res.checkoutUrl);
        setReqStatusText(
          res.mode === 'telegram_invoice'
            ? 'Відкрито захищену оплату карткою через Telegram (Visa/Mastercard/GPay/Apple Pay). Після оплати доступ відкриється автоматично!'
            : 'Відкрито сторінку оплати. Після завершення переказу VIP-кімната розблокується автоматично!'
        );
      } else {
        setReqStatusText(
          'Замовлення надіслано адміністратору в Telegram! Щойно платіж буде підтверджено — доступ відкриється автоматично.'
        );
      }
    } else {
      setReqError(res.error || 'Не вдалося оформити оплату.');
    }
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

  const planPriceLabel = selectedPlan === '1y' ? '$50' : '$10';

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
          {/* Benefits */}
          <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-br from-rose-950/60 via-[#180812] to-amber-950/35 border border-amber-500/30 space-y-2.5">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-black text-amber-300">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Закритий VIP Кінозал усередині CinemaVault PRO:</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-200">
              <div className="flex items-center gap-2">
                <Film className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Тільки <strong>повні картини</strong> (40–120+ хв), без уривків</span>
              </div>
              <div className="flex items-center gap-2">
                <Flame className="w-4 h-4 text-rose-400 shrink-0" />
                <span>Свіжі <strong>новинки</strong> щодня, жанри + <strong>18+ мультики</strong></span>
              </div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span><strong>Приватна історія</strong> — не показується на головній</span>
              </div>
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                <span><strong>1 ключ = до 2 пристроїв</strong> одночасно (ПК + Android / TV)</span>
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
                <div className="flex items-center justify-between text-[11px] font-bold text-amber-300">
                  <span>VIP 2 МІСЯЦІ</span>
                  <span>60 днів • 2 пристрої</span>
                </div>
                <div className="text-xl sm:text-2xl font-black text-white mt-1">$10</div>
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
                <div className="flex items-center justify-between text-[11px] font-bold text-amber-300">
                  <span>VIP 1 РІК</span>
                  <span>365 днів • 2 пристрої</span>
                </div>
                <div className="text-xl sm:text-2xl font-black text-white mt-1">$50</div>
              </button>
            </div>
          </div>

          {/* Step 2: Clean Standard Checkout Form */}
          <form
            onSubmit={handleCheckoutSubmit}
            className="p-4 rounded-2xl bg-white/5 border border-amber-500/30 space-y-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <CreditCard className="w-4 h-4" />
                <span>2. Оплата карткою / оформлення ({planPriceLabel}):</span>
              </p>
              <span className="text-[11px] text-emerald-300 font-bold">
                Visa • Mastercard • Telegram Pay
              </span>
            </div>

            {loadingConfig ? (
              <div className="p-3 rounded-xl bg-black/30 flex items-center gap-2 text-xs text-slate-300">
                <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                <span>Завантажуємо платіжний шлюз...</span>
              </div>
            ) : pendingReqId ? (
              <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-400/40 text-xs space-y-2">
                <div className="flex items-center justify-between font-bold text-amber-200">
                  <span className="flex items-center gap-1.5">
                    <Clock className="w-4 h-4 animate-spin" />
                    Замовлення #{pendingReqId} в обробці
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingReqId(null);
                      try {
                        localStorage.removeItem('cv_vip_pending_req_v1');
                      } catch {}
                    }}
                    className="text-[11px] underline text-slate-300 hover:text-white"
                  >
                    Змінити / нове
                  </button>
                </div>
                <p className="text-slate-200 leading-relaxed">{reqStatusText}</p>
              </div>
            ) : (
              <>
                {/* Customer details like standard checkout */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-300 flex items-center gap-1">
                      <User className="w-3 h-3 text-amber-400" /> Ваше ім’я
                    </label>
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Наприклад: Олександр"
                      className="w-full bg-[#120810] border border-white/15 focus:border-amber-400 rounded-xl px-3 py-2 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-300">
                      Telegram (@нік) або Email для чеку та ключа
                    </label>
                    <input
                      type="text"
                      value={contactInput}
                      onChange={(e) => setContactInput(e.target.value)}
                      placeholder="@username або mail@gmail.com"
                      className="w-full bg-[#120810] border border-white/15 focus:border-amber-400 rounded-xl px-3 py-2 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Optional Bank Card variants if configured by admin */}
                {(hasCard1 || hasCard2) && (
                  <div className="space-y-2 pt-1">
                    <p className="text-[11px] font-bold text-slate-300">
                      Або прямий переказ на картку (після переказу вкажіть останні 4 цифри нижче):
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {hasCard1 && (
                        <div
                          onClick={() => setSelectedCard('card1')}
                          className={`p-3 rounded-xl border cursor-pointer transition-all space-y-1.5 ${
                            selectedCard === 'card1'
                              ? 'bg-amber-500/15 border-amber-400'
                              : 'bg-black/35 border-white/10 hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px] font-bold text-amber-300">
                            <span>💳 Картка №1</span>
                            {selectedCard === 'card1' && <Check className="w-3.5 h-3.5" />}
                          </div>
                          <div className="text-xs font-mono text-white break-all">{config.card1}</div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCopyCard('card1', config.card1);
                            }}
                            className="w-full py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500 hover:text-slate-950 text-amber-200 font-bold text-[11px] flex items-center justify-center gap-1 transition-colors"
                          >
                            {copiedCard === 'card1' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedCard === 'card1' ? 'Скопійовано!' : 'Скопіювати картку'}</span>
                          </button>
                        </div>
                      )}
                      {hasCard2 && (
                        <div
                          onClick={() => setSelectedCard('card2')}
                          className={`p-3 rounded-xl border cursor-pointer transition-all space-y-1.5 ${
                            selectedCard === 'card2'
                              ? 'bg-amber-500/15 border-amber-400'
                              : 'bg-black/35 border-white/10 hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px] font-bold text-amber-300">
                            <span>💳 Картка №2</span>
                            {selectedCard === 'card2' && <Check className="w-3.5 h-3.5" />}
                          </div>
                          <div className="text-xs font-mono text-white break-all">{config.card2}</div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCopyCard('card2', config.card2);
                            }}
                            className="w-full py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500 hover:text-slate-950 text-amber-200 font-bold text-[11px] flex items-center justify-center gap-1 transition-colors"
                          >
                            {copiedCard === 'card2' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedCard === 'card2' ? 'Скопійовано!' : 'Скопіювати картку'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {!hasOnlineCheckout && (
                  <input
                    type="text"
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="Коментар (наприклад: час переказу або останні 4 цифри картки, необов’язково)"
                    className="w-full bg-[#120810] border border-white/15 focus:border-amber-400 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
                  />
                )}

                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="submit"
                    disabled={submittingReq}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-amber-500 via-yellow-500 to-rose-500 hover:brightness-110 disabled:opacity-50 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg transition-all tv-btn-focus focus:outline-none"
                  >
                    {submittingReq ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
                    <span>
                      {hasOnlineCheckout
                        ? `Оплатити карткою ${planPriceLabel} (Telegram / Bank Pay)`
                        : hasCard1 || hasCard2
                          ? `Я оплатив(ла) ${planPriceLabel} — отримати ключ`
                          : `Оформити доступ ${planPriceLabel} — надіслати заявку`}
                    </span>
                  </button>

                  {config.supportTelegramUrl && (
                    <button
                      type="button"
                      onClick={() => openExternalDownload(config.supportTelegramUrl)}
                      className="py-2.5 px-3.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 text-xs font-bold flex items-center justify-center gap-1.5 shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Підтримка</span>
                    </button>
                  )}
                </div>

                {reqError && <p className="text-xs text-rose-400 font-semibold">{reqError}</p>}
              </>
            )}
          </form>

          {/* Step 3: Direct Key Input */}
          <form onSubmit={handleActivate} className="p-3.5 sm:p-4 rounded-2xl bg-black/50 border border-amber-500/35 space-y-2.5">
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
