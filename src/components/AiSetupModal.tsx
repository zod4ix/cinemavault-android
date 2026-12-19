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
} from 'lucide-react';
import {
  AiProvider,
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
    setStatus(cfg.apiKey ? { ok: true, message: 'Ключ збережено і готовий до роботи.' } : null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const providerUrl =
    provider === 'gemini'
      ? 'https://aistudio.google.com/apikey'
      : 'https://console.groq.com/keys';

  const handleTestAndSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanKey = apiKey.trim();
    setTesting(true);
    setStatus(null);
    const res = await testAiConnection(provider, cleanKey);
    setTesting(false);
    setStatus(res);
    if (res.ok) {
      saveAiSearchConfig({ provider, apiKey: cleanKey });
      onConfigured?.();
    }
  };

  const handleClear = () => {
    setApiKey('');
    saveAiSearchConfig({ apiKey: '' });
    setStatus(null);
    onConfigured?.();
  };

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
                Шукайте фільми за сюжетом або голосом (УКР / ENG / РУС)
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
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5 custom-scrollbar">
          {/* Capabilities */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-2xl bg-purple-500/10 border border-purple-500/25 flex items-start gap-2.5">
              <Search className="w-4 h-4 text-purple-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-white">Пошук за описом сюжету</div>
                <div className="text-slate-300 mt-0.5">
                  Напишіть або скажіть: «фільм, де сни всередині снів» — ШІ миттєво знайде точну назву.
                </div>
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5">
              <Mic className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-white">Студійне розпізнавання голосу</div>
                <div className="text-slate-300 mt-0.5">
                  Працює українською, англійською та російською через мікрофон або AI Whisper.
                </div>
              </div>
            </div>
          </div>

          {/* Step 1: Choose Provider */}
          <div className="space-y-2">
            <label className="text-xs font-extrabold text-slate-300 uppercase tracking-wider">
              Крок 1. Оберіть безкоштовний ШІ-провайдер:
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setProvider('gemini');
                  setStatus(null);
                }}
                className={`p-3 rounded-2xl border text-left transition-all tv-btn-focus focus:outline-none ${
                  provider === 'gemini'
                    ? 'bg-purple-600/20 border-purple-400 text-white shadow-lg'
                    : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-black text-sm">Google Gemini 2.5 Flash</span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">
                    Безкоштовно
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Найкраще розуміє українську, сюжет фільмів та аудіозапис голосу.
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setProvider('groq');
                  setStatus(null);
                }}
                className={`p-3 rounded-2xl border text-left transition-all tv-btn-focus focus:outline-none ${
                  provider === 'groq'
                    ? 'bg-purple-600/20 border-purple-400 text-white shadow-lg'
                    : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-black text-sm">Groq (Whisper + Llama)</span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">
                    Швидкий
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Ультрашвидке розпізнавання мовлення Whisper v3 Turbo + Llama 3.3.
                </p>
              </button>
            </div>
          </div>

          {/* Step 2: Get API Key */}
          <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
            <div className="text-xs font-extrabold text-amber-300 uppercase tracking-wider">
              Крок 2. Отримайте особистий ключ за 30 секунд:
            </div>
            <ol className="text-xs text-slate-300 space-y-1.5 list-decimal list-inside leading-relaxed">
              <li>
                Натисніть кнопку нижче, щоб відкрити{' '}
                <strong>{provider === 'gemini' ? 'Google AI Studio' : 'Groq Console'}</strong>.
              </li>
              <li>Увійдіть через Google-акаунт та натисніть <strong>Create API Key</strong>.</li>
              <li>Скопіюйте ключ та вставте його в поле нижче.</li>
            </ol>
            <button
              type="button"
              onClick={() => openExternalDownload(providerUrl)}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black text-xs flex items-center justify-center gap-2 shadow-lg transition-all tv-btn-focus focus:outline-none"
            >
              <ExternalLink className="w-4 h-4" />
              <span>
                Отримати ключ у {provider === 'gemini' ? 'Google AI Studio' : 'Groq Console'}
              </span>
            </button>
          </div>

          {/* Step 3: Paste & Verify Key */}
          <form onSubmit={handleTestAndSave} className="space-y-3">
            <label className="text-xs font-extrabold text-slate-300 uppercase tracking-wider block">
              Крок 3. Вставте API ключ і перевірте роботу:
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex-1 flex items-center gap-2 bg-[#0d1322] border border-white/15 focus-within:border-purple-400 rounded-xl px-3 py-2">
                <KeyRound className="w-4 h-4 text-purple-400 shrink-0" />
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={provider === 'gemini' ? 'AIzaSy...' : 'gsk_...'}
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
                <div className="flex items-center gap-2">
                  {status.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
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
