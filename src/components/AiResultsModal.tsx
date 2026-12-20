import React, { useEffect, useMemo, useState } from 'react';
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
  Award,
  MapPin,
  CalendarClock,
  Video,
  ThumbsUp,
} from 'lucide-react';
import { AiFilmingHighlight, AiPlotSearchResult, getAiSearchConfig } from '../services/aiSearch';
import { ResolvedAiSuggestionCard } from '../services/search';
import { ActorProfile, createActorAvatarFallback, resolveActorProfile } from '../services/actors';
import { MediaItem } from '../types/movie';
import { formatRating } from '../services/rating';

interface AiResultsModalProps {
  isOpen: boolean;
  query: string;
  loading: boolean;
  error?: string;
  result: AiPlotSearchResult | null;
  cards: ResolvedAiSuggestionCard[];
  topRecMedia?: MediaItem;
  onClose: () => void;
  onSelectMedia: (media: MediaItem) => void;
  onPlayMedia: (media: MediaItem) => void;
  onSelectActor: (actorName: string) => void;
  onRunFollowUp: (query: string) => void;
  onOpenAiSetup: () => void;
}

type ModalTab = 'overview' | 'facts';

export const AiResultsModal: React.FC<AiResultsModalProps> = ({
  isOpen,
  query,
  loading,
  error,
  result,
  cards,
  topRecMedia,
  onClose,
  onSelectMedia,
  onPlayMedia,
  onSelectActor,
  onRunFollowUp,
  onOpenAiSetup,
}) => {
  const [followInput, setFollowInput] = useState(query);
  const [activeTab, setActiveTab] = useState<ModalTab>('overview');
  const [actorProfile, setActorProfile] = useState<ActorProfile | null>(null);

  useEffect(() => {
    setFollowInput(query);
    setActiveTab('overview');
  }, [query]);

  useEffect(() => {
    if (!isOpen || !result?.actorInfo) {
      setActorProfile(null);
      return;
    }
    let active = true;
    resolveActorProfile(result.actorInfo.name, result.actorInfo.englishName)
      .then((p) => {
        if (active) setActorProfile(p);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, result?.actorInfo]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const structuredFacts = useMemo<AiFilmingHighlight[]>(() => {
    if (result?.filmingHighlights && result.filmingHighlights.length > 0) {
      return result.filmingHighlights;
    }
    const items: AiFilmingHighlight[] = [];
    for (const c of cards) {
      if (c.suggestion.filmingFacts) {
        items.push({
          title: `${c.media.title}${c.media.year ? ` (${c.media.year})` : ''}`,
          detail: c.suggestion.filmingFacts,
        });
      }
    }
    return items.slice(0, 6);
  }, [result, cards]);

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

  const actor = result?.actorInfo;
  const topRec = result?.topRecommendation;
  const recTargetMedia = topRecMedia || cards[0]?.media;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/85 backdrop-blur-lg p-0 sm:p-4 animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-5xl h-[93dvh] sm:h-auto sm:max-h-[90dvh] bg-[#080a11] border-t sm:border border-amber-400/25 rounded-t-3xl sm:rounded-3xl shadow-[0_24px_80px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden">
        {/* Luxury Concierge Sticky Header */}
        <div className="shrink-0 bg-gradient-to-b from-[#131726] via-[#0d101b] to-[#090b12] border-b border-white/10 px-3.5 sm:px-6 pt-3.5 pb-3 sm:py-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br from-amber-400 via-amber-500 to-yellow-600 flex items-center justify-center text-slate-950 shadow-lg shadow-amber-500/25 shrink-0">
                <Sparkles className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm sm:text-lg font-extrabold text-white tracking-tight truncate">
                    {result?.queryIntent || 'ШІ-Кіноконсьєрж PRO'}
                  </h2>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-400/10 text-amber-300 border border-amber-400/30 truncate max-w-[165px] sm:max-w-none">
                    {activeEngine}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 truncate mt-0.5">
                  Запит: <span className="text-slate-200 font-medium">«{query}»</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                tabIndex={0}
                onClick={onOpenAiSetup}
                title="Налаштування ШІ"
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 hover:text-amber-300 border border-white/10 transition-colors tv-btn-focus focus:outline-none"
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

          {/* Interactive Search Input */}
          <form onSubmit={handleFollowSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={followInput}
              onChange={(e) => setFollowInput(e.target.value)}
              placeholder="Запитайте про актора, фільм або підбірку..."
              className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-black/50 border border-white/15 focus:border-amber-400/70 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none transition-colors"
            />
            <button
              type="submit"
              disabled={loading || !followInput.trim()}
              tabIndex={0}
              className="px-3.5 sm:px-4 py-2 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 disabled:opacity-50 text-slate-950 text-xs sm:text-sm font-extrabold flex items-center gap-1.5 shrink-0 shadow-md shadow-amber-500/20 tv-btn-focus focus:outline-none"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Знайти</span>
            </button>
          </form>

          {/* Clean Segmented Navigation Tabs */}
          {!loading && !error && result && (
            <div className="flex items-center gap-1.5 pt-0.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                tabIndex={0}
                onClick={() => setActiveTab('overview')}
                className={`px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold flex items-center gap-1.5 shrink-0 transition-all tv-btn-focus focus:outline-none ${
                  activeTab === 'overview'
                    ? 'bg-gradient-to-r from-amber-400/20 to-amber-500/10 text-amber-300 border border-amber-400/50'
                    : 'bg-white/5 text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                <span>{actor ? `Про актора та фільми (${cards.length})` : `Підбірка (${cards.length})`}</span>
              </button>
              {structuredFacts.length > 0 && (
                <button
                  type="button"
                  tabIndex={0}
                  onClick={() => setActiveTab('facts')}
                  className={`px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold flex items-center gap-1.5 shrink-0 transition-all tv-btn-focus focus:outline-none ${
                    activeTab === 'facts'
                      ? 'bg-gradient-to-r from-amber-400/20 to-amber-500/10 text-amber-300 border border-amber-400/50'
                      : 'bg-white/5 text-slate-400 hover:text-white border border-transparent'
                  }`}
                >
                  <Clapperboard className="w-3.5 h-3.5" />
                  <span>Цікаві факти ({structuredFacts.length})</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Scrollable Luxury Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3.5 sm:p-6 space-y-4">
          {loading ? (
            <div className="py-14 flex flex-col items-center justify-center text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-amber-400/10 border border-amber-400/35 flex items-center justify-center shadow-lg shadow-amber-500/10">
                <Loader2 className="w-7 h-7 text-amber-400 animate-spin" />
              </div>
              <div className="space-y-1.5 max-w-md px-4">
                <p className="text-sm sm:text-base font-extrabold text-white">
                  ШІ готує добірку та досьє...
                </p>
                <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                  Перевіряємо факти, фільмографію, останні релізи та підбираємо найкращий фільм для старту.
                </p>
              </div>
            </div>
          ) : error ? (
            <div className="p-4 sm:p-5 rounded-2xl bg-red-950/30 border border-red-500/35 space-y-3">
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h3 className="text-sm sm:text-base font-bold text-red-200">
                    Не вдалося завершити ШІ-підбір
                  </h3>
                  <p className="text-xs sm:text-sm text-red-300/90 leading-relaxed">{error}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onOpenAiSetup}
                  className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold transition-colors"
                >
                  Перевірити ключ ШІ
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
          ) : activeTab === 'facts' ? (
            /* Dedicated Behind-The-Scenes Structured Cards View */
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {structuredFacts.map((item, idx) => (
                <div
                  key={`${item.title}-${idx}`}
                  className="p-4 rounded-2xl bg-gradient-to-br from-[#141928] to-[#0c0f18] border border-amber-400/25 space-y-2 shadow-md"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-lg bg-gradient-to-br from-amber-400 to-yellow-500 text-slate-950 text-[11px] font-black flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <h4 className="text-xs sm:text-sm font-extrabold text-amber-200 leading-snug">
                      {item.title}
                    </h4>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                    {item.detail}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <>
              {/* 1. ACTOR DOSSIER FIRST (Bio + Residence + Latest Movie + Current/Upcoming Project) */}
              {actor && (
                <div className="p-3.5 sm:p-5 rounded-2xl bg-gradient-to-br from-[#15192a] via-[#101422] to-[#0b0e18] border border-amber-400/30 shadow-xl space-y-3.5">
                  <div className="flex items-start gap-3.5 sm:gap-4">
                    <img
                      src={actorProfile?.photoUrl || createActorAvatarFallback(actor.name)}
                      alt={actor.name}
                      onError={(e) => {
                        (e.target as HTMLImageElement).src = createActorAvatarFallback(actor.name);
                      }}
                      className="w-16 h-20 sm:w-20 sm:h-24 rounded-2xl object-cover object-top border-2 border-amber-400/50 shrink-0 bg-slate-900"
                    />
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-base sm:text-xl font-black text-white leading-tight">
                            {actor.name}
                          </h3>
                          {(actor.lifeDates || actorProfile?.lifeDates) && (
                            <span
                              className={`px-2 py-0.5 rounded-lg text-[10px] sm:text-[11px] font-bold border ${
                                actor.isDeceased || actorProfile?.isDeceased
                                  ? 'bg-slate-800/90 text-slate-300 border-slate-500/40'
                                  : 'bg-sky-500/10 text-sky-300 border-sky-400/30'
                              }`}
                            >
                              {actor.isDeceased || actorProfile?.isDeceased ? '🕯️ ' : '🎂 '}
                              {actor.lifeDates || actorProfile?.lifeDates}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectActor(actor.englishName || actor.name)}
                          className="px-2.5 py-1 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-amber-300 text-[11px] font-bold transition-colors shrink-0"
                        >
                          Повне досьє ★
                        </button>
                      </div>
                      {actor.bio && (
                        <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                          {actor.bio}
                        </p>
                      )}
                    </div>
                  </div>

                  {(actor.residence || actor.latestMovie || (actor.upcomingProject && !actor.isDeceased && !actorProfile?.isDeceased) || actor.isDeceased || actorProfile?.isDeceased) && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                      {actor.residence && (
                        <div className="px-3 py-2 rounded-xl bg-black/35 border border-white/10 space-y-0.5">
                          <div className="text-[10px] font-extrabold text-amber-300 uppercase flex items-center gap-1">
                            <MapPin className="w-3 h-3" />{' '}
                            {actor.isDeceased || actorProfile?.isDeceased ? 'Місце / походження' : 'Де живе'}
                          </div>
                          <p className="text-xs text-slate-200 font-medium">{actor.residence}</p>
                        </div>
                      )}
                      {actor.latestMovie && (
                        <div className="px-3 py-2 rounded-xl bg-black/35 border border-white/10 space-y-0.5">
                          <div className="text-[10px] font-extrabold text-sky-300 uppercase flex items-center gap-1">
                            <CalendarClock className="w-3 h-3" /> Останній фільм
                          </div>
                          <p className="text-xs text-slate-200 font-medium">{actor.latestMovie}</p>
                        </div>
                      )}
                      {actor.upcomingProject && !actor.isDeceased && !actorProfile?.isDeceased ? (
                        <div className="px-3 py-2 rounded-xl bg-black/35 border border-white/10 space-y-0.5">
                          <div className="text-[10px] font-extrabold text-emerald-300 uppercase flex items-center gap-1">
                            <Video className="w-3 h-3" /> Зараз знімається
                          </div>
                          <p className="text-xs text-slate-200 font-medium">{actor.upcomingProject}</p>
                        </div>
                      ) : (actor.isDeceased || actorProfile?.isDeceased) && (actor.lifeDates || actorProfile?.lifeDates) ? (
                        <div className="px-3 py-2 rounded-xl bg-black/35 border border-white/10 space-y-0.5">
                          <div className="text-[10px] font-extrabold text-slate-400 uppercase flex items-center gap-1">
                            🕯️ Роки життя
                          </div>
                          <p className="text-xs text-slate-200 font-medium">
                            {actor.lifeDates || actorProfile?.lifeDates}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              )}

              {/* Compact Executive Lead (when not an actor dossier or when extra summary helps) */}
              {!actor && result?.summary && (
                <div className="px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-2xl bg-white/[0.03] border border-white/10 border-l-2 border-l-amber-400">
                  <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                    {result.summary}
                  </p>
                </div>
              )}

              {/* 2. FILMOGRAPHY / PLAYABLE MOVIES GRID */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs sm:text-sm font-extrabold text-white uppercase tracking-wider flex items-center gap-2">
                    <Film className="w-4 h-4 text-red-500" />
                    <span>{actor ? `Фільмографія (${cards.length})` : `Підбірка контенту (${cards.length})`}</span>
                  </h3>
                </div>

                {cards.length > 0 ? (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
                    {cards.map(({ suggestion, media }) => (
                      <div
                        key={media.id}
                        className="group flex gap-3 sm:gap-3.5 p-3 rounded-2xl bg-gradient-to-br from-[#121725] to-[#0b0e18] hover:from-[#161c2e] hover:to-[#0e1220] border border-white/10 hover:border-amber-400/45 shadow-lg transition-all"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectMedia(media)}
                          className="w-20 sm:w-24 aspect-[2/3] rounded-xl overflow-hidden bg-slate-900 shrink-0 relative border border-white/10 focus:outline-none"
                        >
                          <img
                            src={media.posterPath}
                            alt={media.title}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            loading="lazy"
                          />
                          <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/80 backdrop-blur-sm text-amber-400 text-[10px] font-extrabold flex items-center gap-0.5 border border-amber-400/30">
                            <Star className="w-2.5 h-2.5 fill-amber-400" />
                            {formatRating(media.rating)}
                          </div>
                        </button>

                        <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                          <div className="space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <h4 className="text-sm sm:text-base font-extrabold text-white leading-tight line-clamp-2">
                                  {media.title}
                                </h4>
                                {media.originalTitle &&
                                  media.originalTitle.toLowerCase() !== media.title.toLowerCase() && (
                                    <p className="text-[11px] text-slate-400 truncate mt-0.5">
                                      {media.originalTitle}
                                    </p>
                                  )}
                              </div>
                              <span className="text-[11px] font-bold text-amber-300 bg-amber-400/10 border border-amber-400/25 px-2 py-0.5 rounded-lg shrink-0">
                                {media.year || suggestion.year || ''}
                              </span>
                            </div>

                            {suggestion.reason && (
                              <p className="text-[11.5px] sm:text-xs text-slate-300 leading-snug line-clamp-2">
                                {suggestion.reason}
                              </p>
                            )}

                            {suggestion.castHighlight && (
                              <p className="text-[11px] text-sky-300/90 truncate">
                                <span className="text-slate-400 font-medium">У ролях:</span>{' '}
                                {suggestion.castHighlight}
                              </p>
                            )}

                            {suggestion.filmingFacts && (
                              <p className="text-[11px] text-amber-200/90 bg-amber-400/[0.07] border border-amber-400/20 rounded-xl px-2.5 py-1.5 leading-snug line-clamp-2">
                                🎬 {suggestion.filmingFacts}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              tabIndex={0}
                              onClick={() => onPlayMedia(media)}
                              className="flex-1 sm:flex-initial px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-md shadow-red-600/25 transition-all tv-btn-focus focus:outline-none"
                            >
                              <Play className="w-3.5 h-3.5 fill-white" /> Дивитись
                            </button>
                            <button
                              type="button"
                              tabIndex={0}
                              onClick={() => onSelectMedia(media)}
                              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-slate-200 text-xs font-bold flex items-center justify-center gap-1 transition-colors tv-btn-focus focus:outline-none"
                            >
                              <Info className="w-3.5 h-3.5" /> Деталі
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs sm:text-sm text-slate-400 py-6 text-center">
                    Уточніть запит вище або відкрийте повне досьє актора.
                  </p>
                )}
              </div>

              {/* 3. TOP RECOMMENDATION: WHAT TO WATCH FIRST */}
              {topRec && recTargetMedia && (
                <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-amber-500/15 via-[#18151f] to-rose-950/30 border border-amber-400/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-1.5 text-amber-300 text-[11px] font-black uppercase tracking-wider">
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>Рекомендація: що подивитись першим</span>
                    </div>
                    <h4 className="text-sm sm:text-base font-extrabold text-white">
                      {topRec.localTitle || recTargetMedia.title}
                      {topRec.year ? ` (${topRec.year})` : ''}
                    </h4>
                    {topRec.whyWatch && (
                      <p className="text-xs text-slate-200 leading-relaxed">{topRec.whyWatch}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    tabIndex={0}
                    onClick={() => onPlayMedia(recTargetMedia)}
                    className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 text-slate-950 text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 shrink-0 shadow-lg shadow-amber-500/20 tv-btn-focus focus:outline-none"
                  >
                    <Play className="w-4 h-4 fill-slate-950" /> Дивитись зараз
                  </button>
                </div>
              )}

              {/* Clickable Related Actors Strip */}
              {result?.featuredActors && result.featuredActors.length > 0 && (
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                  <span className="text-[11px] font-bold text-amber-300/90 flex items-center gap-1 shrink-0">
                    <Users className="w-3.5 h-3.5" /> Актори у підбірці:
                  </span>
                  {result.featuredActors.map((a) => (
                    <button
                      key={a}
                      type="button"
                      tabIndex={0}
                      onClick={() => onSelectActor(a)}
                      className="px-3 py-1 rounded-full bg-[#131827] hover:bg-amber-400/20 border border-white/15 hover:border-amber-400/60 text-slate-100 hover:text-amber-200 text-xs font-semibold shrink-0 transition-all tv-btn-focus focus:outline-none"
                    >
                      ★ {a}
                    </button>
                  ))}
                </div>
              )}

              {/* Compact Structured Facts Teaser */}
              {structuredFacts.length > 0 && (
                <div className="pt-1 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs sm:text-sm font-extrabold text-amber-300 uppercase tracking-wider flex items-center gap-2">
                      <Award className="w-4 h-4" />
                      <span>Цікаві факти зі зйомок</span>
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveTab('facts')}
                      className="text-[11px] font-bold text-slate-300 hover:text-amber-300 underline"
                    >
                      Усі факти ({structuredFacts.length})
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {structuredFacts.slice(0, 4).map((item, idx) => (
                      <div
                        key={`${item.title}-${idx}`}
                        className="p-3 rounded-2xl bg-gradient-to-br from-[#141826] to-[#0d1019] border border-amber-400/20 space-y-1"
                      >
                        <div className="flex items-center gap-2">
                          <span className="w-5 h-5 rounded-md bg-amber-400/15 text-amber-300 text-[10px] font-black flex items-center justify-center shrink-0">
                            0{idx + 1}
                          </span>
                          <h4 className="text-xs font-extrabold text-amber-200 truncate">
                            {item.title}
                          </h4>
                        </div>
                        <p className="text-[11.5px] sm:text-xs text-slate-300 leading-relaxed">
                          {item.detail}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 1-Tap Follow-Up Prompts */}
              {result?.followUpQueries && result.followUpQueries.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    Запитати ще в 1 дотик:
                  </div>
                  <div className="flex flex-wrap gap-1.5 sm:gap-2">
                    {result.followUpQueries.map((fq) => (
                      <button
                        key={fq}
                        type="button"
                        tabIndex={0}
                        onClick={() => onRunFollowUp(fq)}
                        className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-amber-400/15 border border-white/10 hover:border-amber-400/40 text-slate-200 hover:text-amber-200 text-xs font-semibold transition-all text-left tv-btn-focus focus:outline-none"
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
