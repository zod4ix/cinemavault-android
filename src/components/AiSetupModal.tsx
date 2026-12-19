import React, { useEffect, useState } from 'react';
import {
  X,
  Sparkles,
  KeyRound,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Mic,
  Search,
  ClipboardPaste,
} from 'lucide-react';
import {
  AiProvider,
  detectProviderFromKey,
  getAiSearchConfig,
  saveAiSearchConfig,
  testAiConnection,
} from '../services/aiSearch';
import { openExternalDownload } from '../services/updater';

interface AiSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfigured?: () => void;
}

const PROVIDER_META: Record<
  AiProvider,
  { label: string; badge: string; desc: string; consoleName: string; consoleUrl: string; placeholder: string }
> = {
  groq: {
    label: 'Groq (Whisper + Qwen/Llama)',
    badge: 'Рекомендовано',
    desc: 'Безкоштовний миттєвий ключ без картки: Whisper v3 Turbo + Qwen / Llama.',
    consoleName: 'Groq Console',
    consoleUrl: 'https://console.groq.com/keys',
    placeholder: 'gsk_...',
  },
  gemini: {
    label: 'Google Gemini (2.5 / 2.0 Flash)',
    badge: 'Безкоштовно',
    desc: 'Автопідбір вільної моделі Gemini для пошуку за сюжетом та аудіо.',
    consoleName: 'Google AI Studio',
    consoleUrl: 'https://aistudio.google.com/apikey',
    placeholder: 'AIzaSy...',
  },
  openrouter: {
    label: 'OpenRouter (Free AI моделі)',
    badge: 'Без картки',
    desc: 'Доступ до безкоштовних моделей Llama 3.3, Qwen, Gemini без білінгу.',
    consoleName: 'OpenRouter Keys',
    consoleUrl: 'https://openrouter.ai/keys',
    placeholder: 'sk-or-v1-...',
  },
  openai: {
    label: 'OpenAI (GPT-4o mini + Whisper)',
    badge: 'PRO',
    desc: 'Офіційний OpenAI API для точного розпізнавання голосу й сюжету.',
    consoleName: 'OpenAI Platform',
    consoleUrl: 'https://platform.openai.com/api-keys',
    placeholder: 'sk-proj-...',
  },
};

export const AiSetupModal: React.FC<AiSetupModalProps> = ({
  isOpen,
  onClose,
  onConfigured,
}) => {
  const [provider, setProvider] = useState<AiProvider>(() => getAiSearchConfig().provider);
  const [apiKey, setApiKey] = useState<string>(() => getAiSearchConfig().apiKey);
  const [testing, setTesting] = useState<boolean>(false);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const cfg = getAiSearchConfig();
    setProvider(cfg.provider);
    setApiKey(cfg.apiKey);
    setStatus(
      cfg.apiKey
        ? {
            ok: true,
            message: `Підключено: ${PROVIDER_META[cfg.provider]?.label || cfg.provider}${
              cfg.model ? ` (${cfg.model})` : ''
            }`,
          }
        : null
    );
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const verifyAndSaveKey = async (rawKey: string, hintProvider: AiProvider) => {
    const cleanKey = rawKey.trim();
    const detected = detectProviderFromKey(cleanKey) || hintProvider;
    setProvider(detected);
    setApiKey(cleanKey);
    setTesting(true);
    setStatus(null);
    const res = await testAiConnection(detected, cleanKey);
    setTesting(false);
    setStatus({ ok: res.ok, message: res.message });
    if (res.ok) {
      saveAiSearchConfig({
        provider: res.provider,
        apiKey: cleanKey,
        model: res.model || '',
      });
      onConfigured?.();
    }
  };

  const handleTestAndSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await verifyAndSaveKey(apiKey, provider);
  };

  const handlePasteAndConnect = async () => {
    try {
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip || clip.length < 12) {
        setStatus({
          ok: false,
          message: 'Буфер обміну порожній або не містить API-ключ. Вставте ключ у поле нижче.',
        });
        return;
      }
      await verifyAndSaveKey(clip, provider);
    } catch {
      setStatus({
        ok: false,
        message: 'Немає доступу до буфера обміну — вставте ключ у поле нижче та натисніть «Перевірити і зберегти».',
      });
    }
  };

  const handleClear = () => {
    setApiKey('');
    saveAiSearchConfig({ apiKey: '', model: '' });
    setStatus(null);
    onConfigured?.();
  };

  const activeMeta = PROVIDER_META[provider];

  return (
    <div
      data-modal-scope="true"
      data-modal-backdrop="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6 bg-black/85 backdrop-blur-md animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-2xl bg-gradient-to-b from-[#13192a] to-[#090d16] border-t sm:border border-purple-500/35 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]"
      >
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-purple-500 via-pink-500 to-amber-500" />

        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-purple-600 to-pink-600 flex items-center justify-center shadow-lg shadow-purple-500/25 shrink-0">
              <Sparkles className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-black text-white truncate">
                ШІ-пошук за описом та голосом (VoxFlow Engine)
              </h3>
              <p className="text-xs text-slate-400 truncate">
                Автоматичний підбір доступної моделі • УКР / ENG / РУС
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            tabIndex={0}
            className="p-2 rounded-xl bg-white/5 hover:bg-red-600 text-slate-400 hover:text-white transition-colors tv-btn-focus focus:outline-none"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 custom-scrollbar">
          {/* 1-Tap VoxFlow Auto Connect */}
          <div className="p-4 rounded-2xl bg-gradient-to-br from-amber-500/10 via-[#151a2e] to-purple-500/10 border border-amber-400/35 space-y-3">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-black text-amber-300">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Миттєве підключення ШІ в 1 дотик</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Скопіюйте будь-який ключ (<strong>Groq</strong> <code className="text-amber-300">gsk_...</code>,{' '}
              <strong>Gemini</strong> <code className="text-amber-300">AIza...</code>,{' '}
              <strong>OpenRouter</strong> <code className="text-amber-300">sk-or-...</code> або{' '}
              <strong>OpenAI</strong> <code className="text-amber-300">sk-...</code>) і натисніть кнопку — програма
              сама розпізнає провайдера та підбере робочу модель!
            </p>
            <button
              type="button"
              onClick={handlePasteAndConnect}
              disabled={testing}
              className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 disabled:opacity-50 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg transition-all tv-btn-focus focus:outline-none"
            >
              {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <ClipboardPaste className="w-4 h-4" />}
              <span>Вставити з буфера і підключити</span>
            </button>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => openExternalDownload('https://console.groq.com/keys')}
                className="py-2 px-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-emerald-300 text-[11px] font-bold flex items-center justify-center gap-1"
              >
                <ExternalLink className="w-3 h-3 shrink-0" />
                <span>Free ключ Groq</span>
              </button>
              <button
                type="button"
                onClick={() => openExternalDownload('https://aistudio.google.com/apikey')}
                className="py-2 px-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-sky-300 text-[11px] font-bold flex items-center justify-center gap-1"
              >
                <ExternalLink className="w-3 h-3 shrink-0" />
                <span>Free Gemini</span>
              </button>
              <button
                type="button"
                onClick={() => openExternalDownload('https://openrouter.ai/keys')}
                className="py-2 px-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-purple-300 text-[11px] font-bold flex items-center justify-center gap-1"
              >
                <ExternalLink className="w-3 h-3 shrink-0" />
                <span>Free OpenRouter</span>
              </button>
            </div>
          </div>

          {/* Capabilities */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="p-3 rounded-2xl bg-purple-500/10 border border-purple-500/25 flex items-start gap-2.5">
              <Search className="w-4 h-4 text-purple-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-white">Пошук за описом сюжету</div>
                <div className="text-slate-300 mt-0.5">
                  «Фільм, де сни всередині снів» — ШІ миттєво знайде точну назву.
                </div>
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5">
              <Mic className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-white">Студійне розпізнавання голосу</div>
                <div className="text-slate-300 mt-0.5">
                  Українська, англійська та російська через мікрофон або AI Whisper.
                </div>
              </div>
            </div>
          </div>

          {/* Provider selector */}
          <div className="space-y-2">
            <label className="text-xs font-extrabold text-slate-300 uppercase tracking-wider">
              Оберіть провайдер вручну (або просто вставте ключ):
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(['groq', 'gemini', 'openrouter', 'openai'] as AiProvider[]).map((pid) => {
                const meta = PROVIDER_META[pid];
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => {
                      setProvider(pid);
                      setStatus(null);
                    }}
                    className={`p-2.5 rounded-2xl border text-left transition-all tv-btn-focus focus:outline-none ${
                      provider === pid
                        ? 'bg-purple-600/20 border-purple-400 text-white shadow-lg'
                        : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-black text-xs sm:text-sm truncate">{meta.label}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold shrink-0">
                        {meta.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">{meta.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Paste & Verify Key Form */}
          <form onSubmit={handleTestAndSave} className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-extrabold text-slate-300 uppercase tracking-wider">
                Вставте API ключ і перевірте зв’язок:
              </label>
              <button
                type="button"
                onClick={() => openExternalDownload(activeMeta.consoleUrl)}
                className="text-[11px] font-bold text-amber-300 hover:underline flex items-center gap-1"
              >
                <ExternalLink className="w-3 h-3" />
                <span>{activeMeta.consoleName}</span>
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex-1 flex items-center gap-2 bg-[#0d1322] border border-white/15 focus-within:border-purple-400 rounded-xl px-3 py-2">
                <KeyRound className="w-4 h-4 text-purple-400 shrink-0" />
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => {
                    const val = e.target.value;
                    setApiKey(val);
                    const det = detectProviderFromKey(val);
                    if (det) setProvider(det);
                  }}
                  placeholder={activeMeta.placeholder}
                  className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={testing || !apiKey.trim()}
                className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors tv-btn-focus focus:outline-none shrink-0"
              >
                {testing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Перевірка...</span>
                  </>
                ) : (
                  <span>Перевірити і зберегти</span>
                )}
              </button>
            </div>

            {status && (
              <div
                className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
                  status.ok
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                    : 'bg-red-500/15 border-red-500/35 text-red-300'
                }`}
              >
                <div className="flex items-start gap-2">
                  {status.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{status.message}</span>
                </div>
                {apiKey && (
                  <button
                    type="button"
                    onClick={handleClear}
                    className="text-[11px] underline text-slate-300 hover:text-white shrink-0"
                  >
                    Видалити
                  </button>
                )}
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};
