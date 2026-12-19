import React, { useEffect, useState } from 'react';
import {
  X,
  Sparkles,
  Film,
  Play,
  Info,
  Loader2,
  Users,
  Clapperboard,
  Send,
  Settings2,
  AlertCircle,
  Star,
} from 'lucide-react';
import { AiPlotSearchResult, getAiSearchConfig } from '../services/aiSearch';
import { ResolvedAiSuggestionCard } from '../services/search';
import { MediaItem } from '../types/movie';
import { formatRating } from '../services/rating';

interface AiResultsModalProps {
  isOpen: boolean;
  query: string;
  loading: boolean;
  error?: string;
  result: AiPlotSearchResult | null;
  cards: ResolvedAiSuggestionCard[];
  onClose: () => void;
  onSelectMedia: (media: MediaItem) => void;
  onPlayMedia: (media: MediaItem) => void;
  onSelectActor: (actorName: string) => void;
  onRunFollowUp: (query: string) => void;
  onOpenAiSetup: () => void;
}

export const AiResultsModal: React.FC<AiResultsModalProps> = ({
  isOpen,
  query,
  loading,
  error,
  result,
  cards,
  onClose,
  onSelectMedia,
  onPlayMedia,
  onSelectActor,
  onRunFollowUp,
  onOpenAiSetup,
}) => {
  const [followInput, setFollowInput] = useState(query);

  useEffect(() => {
    setFollowInput(query);
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const cfg = getAiSearchConfig();
  const activeEngine = cfg.model
    ? `${cfg.provider.toUpperCase()} • ${cfg.model}`
    : cfg.provider.toUpperCase();

  const handleFollowSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = followInput.trim();
    if (!clean || loading) return;
    onRunFollowUp(clean);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/85 backdrop-blur-md p-0 sm:p-4 animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-5xl h-[94dvh] sm:h-auto sm:max-h-[90dvh] bg-[#0c111d] border-t sm:border border-purple-500/35 rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Sticky Adaptive Header */}
        <div className="shrink-0 bg-gradient-to-r from-[#17112b] via-[#121629] to-[#1f1024] border-b border-white/10 px-3.5 sm:px-6 py-3 sm:py-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br from-purple-500 to-pink-600 flex items-center justify-center text-white shadow-lg shadow-purple-500/30 shrink-0">
                <Sparkles className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm sm:text-lg font-extrabold text-white truncate">
                    {result?.queryIntent || 'ШІ-Кіноенциклопедія'}
                  </h2>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-200 border border-purple-400/30 truncate max-w-[180px] sm:max-w-none">
                    {activeEngine}
                  </span>
                </div>
                <p className="text-[11px] sm:text-xs text-slate-300 truncate">
                  Запит: <span className="text-amber-300 font-semibold">«{query}»</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                tabIndex={0}
                onClick={onOpenAiSetup}
                title="Налаштування ШІ"
                className="p-2 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white border border-white/10 transition-colors tv-btn-focus focus:outline-none"
              >
                <Settings2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                tabIndex={0}
                onClick={onClose}
                aria-label="Закрити"
                className="p-2 rounded-xl bg-white/10 hover:bg-red-600 text-slate-200 hover:text-white transition-colors tv-btn-focus focus:outline-none"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>
          </div>

          {/* Interactive Follow-Up Input inside Modal */}
          <form onSubmit={handleFollowSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={followInput}
              onChange={(e) => setFollowInput(e.target.value)}
              placeholder="Уточніть запит (напр.: цікаві факти про Титанік, комедії з Піттом)..."
              className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-black/40 border border-white/15 focus:border-purple-400 text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !followInput.trim()}
              tabIndex={0}
              className="px-3 sm:px-4 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 disabled:opacity-50 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 shrink-0 tv-btn-focus focus:outline-none"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Запитати ШІ</span>
            </button>
          </form>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3.5 sm:p-6 space-y-4 sm:space-y-5">
          {loading ? (
            <div className="py-12 sm:py-16 flex flex-col items-center justify-center text-center space-y-4">
              <div className="relative">
                <div className="w-14 h-14 rounded-2xl bg-purple-600/20 border border-purple-500/40 flex items-center justify-center">
                  <Loader2 className="w-7 h-7 text-purple-400 animate-spin" />
                </div>
              </div>
              <div className="space-y-1 max-w-md px-4">
                <p className="text-sm sm:text-base font-bold text-white">
                  ШІ аналізує ваш запит...
                </p>
                <p className="text-xs sm:text-sm text-slate-400">
                  Підбираємо точні фільми, акторів, цікаві факти про зйомки та перевіряємо наявність у каталозі.
                </p>
              </div>
            </div>
          ) : error ? (
            <div className="p-4 sm:p-5 rounded-2xl bg-red-950/40 border border-red-500/40 space-y-3">
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h3 className="text-sm sm:text-base font-bold text-red-200">
                    Не вдалося виконати ШІ-пошук
                  </h3>
                  <p className="text-xs sm:text-sm text-red-300/90 leading-relaxed">{error}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onOpenAiSetup}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold transition-colors"
                >
                  Перевірити або змінити ключ ШІ
                </button>
                <button
                  type="button"
                  onClick={() => onRunFollowUp(query)}
                  className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors"
                >
                  Спробувати ще раз
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* AI Answer & Behind-the-Scenes Deep Dive */}
              {result && (
                <div className="space-y-3 sm:space-y-4">
                  {result.summary && (
                    <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-br from-purple-950/50 via-[#14172a] to-indigo-950/40 border border-purple-500/30 space-y-2">
                      <div className="flex items-center gap-2 text-purple-300 text-xs font-extrabold uppercase tracking-wider">
                        <Sparkles className="w-3.5 h-3.5" /> Відповідь та підбір ШІ
                      </div>
                      <p className="text-xs sm:text-sm text-slate-100 leading-relaxed">
                        {result.summary}
                      </p>
                    </div>
                  )}

                  {result.filmingDeepDive && (
                    <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                      <div className="flex items-center gap-2 text-amber-300 text-xs font-extrabold uppercase tracking-wider">
                        <Clapperboard className="w-4 h-4" /> Як знімалося кіно та цікаві факти
                      </div>
                      <p className="text-xs sm:text-sm text-amber-50/95 leading-relaxed whitespace-pre-line">
                        {result.filmingDeepDive}
                      </p>
                    </div>
                  )}

                  {/* Clickable Actors Row */}
                  {result.featuredActors && result.featuredActors.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-bold text-slate-400">
                        <Users className="w-3.5 h-3.5 text-sky-400" />
                        <span>Актори та творці (натисніть для фільмографії):</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 sm:gap-2">
                        {result.featuredActors.map((actor) => (
                          <button
                            key={actor}
                            type="button"
                            tabIndex={0}
                            onClick={() => onSelectActor(actor)}
                            className="px-2.5 sm:px-3 py-1 rounded-full bg-sky-500/15 hover:bg-sky-500/30 border border-sky-400/35 text-sky-200 text-xs font-bold transition-colors tv-btn-focus focus:outline-none"
                          >
                            ★ {actor}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Matched Playable Movies Grid */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs sm:text-sm font-extrabold text-white uppercase tracking-wider flex items-center gap-2">
                    <Film className="w-4 h-4 text-red-500" />
                    <span>Знайдені фільми та серіали ({cards.length})</span>
                  </h3>
                </div>

                {cards.length > 0 ? (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
                    {cards.map(({ suggestion, media }) => (
                      <div
                        key={media.id}
                        className="flex gap-3 sm:gap-3.5 p-2.5 sm:p-3.5 rounded-2xl bg-[#131929] hover:bg-[#182035] border border-white/10 hover:border-purple-400/40 transition-all"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectMedia(media)}
                          className="w-20 sm:w-24 aspect-[2/3] rounded-xl overflow-hidden bg-slate-900 shrink-0 relative group focus:outline-none"
                        >
                          <img
                            src={media.posterPath}
                            alt={media.title}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            loading="lazy"
                          />
                          <div className="absolute top-1 left-1 px-1.5 py-0.5 rounded-md bg-black/75 text-amber-400 text-[10px] font-bold flex items-center gap-0.5">
                            <Star className="w-2.5 h-2.5 fill-amber-400" />
                            {formatRating(media.rating)}
                          </div>
                        </button>

                        <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex items-start justify-between gap-2">
                              <h4 className="text-sm sm:text-base font-extrabold text-white leading-tight line-clamp-2">
                                {media.title}
                              </h4>
                              <span className="text-[11px] font-bold text-slate-300 bg-white/10 px-1.5 py-0.5 rounded shrink-0">
                                {media.year || suggestion.year || ''}
                              </span>
                            </div>

                            {media.originalTitle &&
                              media.originalTitle.toLowerCase() !== media.title.toLowerCase() && (
                                <p className="text-[11px] text-slate-400 truncate">
                                  {media.originalTitle}
                                </p>
                              )}

                            {suggestion.reason && (
                              <p className="text-[11.5px] sm:text-xs text-slate-200 leading-snug line-clamp-2">
                                {suggestion.reason}
                              </p>
                            )}

                            {suggestion.castHighlight && (
                              <p className="text-[11px] text-sky-300/90 leading-snug line-clamp-1">
                                <span className="font-bold">У ролях:</span> {suggestion.castHighlight}
                              </p>
                            )}

                            {suggestion.filmingFacts && (
                              <p className="text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2 py-1 leading-snug line-clamp-2">
                                🎬 {suggestion.filmingFacts}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              tabIndex={0}
                              onClick={() => onPlayMedia(media)}
                              className="flex-1 sm:flex-initial px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors tv-btn-focus focus:outline-none"
                            >
                              <Play className="w-3.5 h-3.5 fill-white" /> Дивитись
                            </button>
                            <button
                              type="button"
                              tabIndex={0}
                              onClick={() => onSelectMedia(media)}
                              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-bold flex items-center justify-center gap-1 transition-colors tv-btn-focus focus:outline-none"
                            >
                              <Info className="w-3.5 h-3.5" /> Деталі
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs sm:text-sm text-slate-400 py-4 text-center">
                    Спробуйте уточнити запит вище або відкрийте звичайні результати пошуку позаду вікна.
                  </p>
                )}
              </div>

              {/* Related Follow-up Suggestions */}
              {result?.followUpQueries && result.followUpQueries.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    Схожі ШІ-запити в 1 дотик:
                  </div>
                  <div className="flex flex-wrap gap-1.5 sm:gap-2">
                    {result.followUpQueries.map((fq) => (
                      <button
                        key={fq}
                        type="button"
                        tabIndex={0}
                        onClick={() => onRunFollowUp(fq)}
                        className="px-3 py-1.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/30 border border-purple-400/30 text-purple-100 text-xs font-semibold transition-colors text-left tv-btn-focus focus:outline-none"
                      >
                        ✨ {fq}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
