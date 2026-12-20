import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Users,
  Film,
  Loader2,
  ExternalLink,
  MapPin,
  CalendarClock,
  Video,
  ThumbsUp,
  Play,
  Sparkles,
} from 'lucide-react';
import { MediaItem } from '../types/movie';
import {
  ActorProfile,
  createActorAvatarFallback,
  fetchActorFilmography,
} from '../services/actors';
import {
  AiActorDossier,
  AiTopRecommendation,
  fetchAiActorDossier,
} from '../services/aiSearch';
import { MediaCard } from './MediaCard';
import { useLanguage } from '../i18n/LanguageContext';

interface ActorModalProps {
  actorName: string | null;
  initialProfile?: ActorProfile | null;
  onClose: () => void;
  onSelectMedia: (media: MediaItem) => void;
  onPlayMedia: (media: MediaItem) => void;
  favorites: MediaItem[];
  onToggleFavorite: (media: MediaItem) => void;
}

export const ActorModal: React.FC<ActorModalProps> = ({
  actorName,
  initialProfile,
  onClose,
  onSelectMedia,
  onPlayMedia,
  favorites,
  onToggleFavorite,
}) => {
  const { t, language } = useLanguage();
  const [profile, setProfile] = useState<ActorProfile | null>(initialProfile || null);
  const [movies, setMovies] = useState<MediaItem[]>([]);
  const [dossier, setDossier] = useState<AiActorDossier | null>(null);
  const [aiTopRec, setAiTopRec] = useState<AiTopRecommendation | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!actorName) return;
    let active = true;
    setProfile(initialProfile || null);
    setMovies([]);
    setDossier(null);
    setAiTopRec(null);
    setLoading(true);

    const tId = setTimeout(() => closeBtnRef.current?.focus({ preventScroll: true }), 80);

    Promise.all([
      fetchActorFilmography(actorName).then((res) => {
        if (!active) return;
        setProfile(res.profile);
        setMovies(res.movies);
      }),
      fetchAiActorDossier(actorName, language).then((aiRes) => {
        if (!active) return;
        if (aiRes.dossier) setDossier(aiRes.dossier);
        if (aiRes.topRec) setAiTopRec(aiRes.topRec);
      }),
    ]).finally(() => {
      if (active) setLoading(false);
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      active = false;
      clearTimeout(tId);
      window.removeEventListener('keydown', onKey);
    };
  }, [actorName, initialProfile, language, onClose]);

  const recommendedMovie = useMemo<MediaItem | null>(() => {
    if (movies.length === 0) return null;
    if (aiTopRec) {
      const targetEn = aiTopRec.englishTitle.toLowerCase();
      const targetLoc = aiTopRec.localTitle.toLowerCase();
      const matched = movies.find(
        (m) =>
          (m.originalTitle || '').toLowerCase() === targetEn ||
          m.title.toLowerCase() === targetLoc ||
          m.title.toLowerCase() === targetEn
      );
      if (matched) return matched;
    }
    return [...movies].sort((a, b) => (b.rating || 0) - (a.rating || 0))[0];
  }, [movies, aiTopRec]);

  if (!actorName) return null;

  const bioText = dossier?.bio || profile?.bio || profile?.knownFor;

  return (
    <div
      data-modal-scope="true"
      data-modal-backdrop="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6 bg-black/85 backdrop-blur-md animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-5xl bg-[#080a11] border-t sm:border border-amber-500/30 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]"
      >
        {/* Top Profile Header */}
        <div className="p-4 sm:p-6 bg-gradient-to-r from-[#17121e] via-[#101626] to-[#090c14] border-b border-white/10 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3.5 sm:gap-5 min-w-0">
            <img
              src={profile?.photoUrl || createActorAvatarFallback(actorName)}
              alt={actorName}
              onError={(e) => {
                (e.target as HTMLImageElement).src = createActorAvatarFallback(actorName);
              }}
              className="w-16 h-20 sm:w-20 sm:h-24 rounded-2xl object-cover object-top border-2 border-amber-400/50 shadow-lg shrink-0 bg-slate-900"
            />
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[10px] font-extrabold uppercase tracking-wider">
                  <Users className="w-3 h-3" />
                  {t('actorFilmography')}
                </span>
                {profile?.imdbPersonId && (
                  <a
                    href={`https://www.imdb.com/name/${profile.imdbPersonId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#f5c518] text-black text-[10px] font-black"
                  >
                    IMDb <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg sm:text-2xl font-black text-white truncate">
                  {dossier?.name || profile?.name || actorName}
                </h2>
                {(dossier?.lifeDates || profile?.lifeDates) && (
                  <span
                    className={`px-2 py-0.5 rounded-lg text-[10px] sm:text-xs font-bold border ${
                      dossier?.isDeceased || profile?.isDeceased
                        ? 'bg-slate-800/90 text-slate-300 border-slate-500/40'
                        : 'bg-sky-500/10 text-sky-300 border-sky-400/30'
                    }`}
                  >
                    {dossier?.isDeceased || profile?.isDeceased ? '🕯️ ' : '🎂 '}
                    {dossier?.lifeDates || profile?.lifeDates}
                  </span>
                )}
              </div>
              {profile?.knownFor && (
                <p className="text-xs text-slate-400 line-clamp-1">{profile.knownFor}</p>
              )}
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            tabIndex={0}
            onClick={onClose}
            className="p-2.5 rounded-full bg-white/10 hover:bg-red-600 text-slate-200 hover:text-white transition-colors shrink-0 tv-btn-focus focus:outline-none"
            aria-label="Закрити"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content: 1. About Actor -> 2. Filmography -> 3. Recommendation */}
        <div className="p-4 sm:p-6 overflow-y-auto custom-scrollbar flex-1 space-y-5">
          {/* 1. ABOUT ACTOR */}
          {(bioText || dossier?.residence || dossier?.latestMovie || dossier?.upcomingProject) && (
            <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-br from-[#131827] to-[#0b0e18] border border-amber-400/25 space-y-3">
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-amber-300 uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5" /> Про актора
              </div>
              {bioText && (
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">{bioText}</p>
              )}
              {(dossier?.residence || profile?.residence || dossier?.latestMovie || (dossier?.upcomingProject && !dossier?.isDeceased && !profile?.isDeceased) || dossier?.isDeceased || profile?.isDeceased) && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(dossier?.residence || profile?.residence) && (
                    <div className="px-3 py-2 rounded-xl bg-black/35 border border-white/10 space-y-0.5">
                      <div className="text-[10px] font-extrabold text-amber-300 uppercase flex items-center gap-1">
                        <MapPin className="w-3 h-3" />{' '}
                        {dossier?.isDeceased || profile?.isDeceased ? 'Місце / походження' : 'Де живе'}
                      </div>
                      <p className="text-xs text-slate-200 font-medium">
                        {dossier?.residence || profile?.residence}
                      </p>
                    </div>
                  )}
                  {dossier?.latestMovie && (
                    <div className="px-3 py-2 rounded-xl bg-black/35 border border-white/10 space-y-0.5">
                      <div className="text-[10px] font-extrabold text-sky-300 uppercase flex items-center gap-1">
                        <CalendarClock className="w-3 h-3" /> Останній фільм
                      </div>
                      <p className="text-xs text-slate-200 font-medium">{dossier.latestMovie}</p>
                    </div>
                  )}
                  {dossier?.upcomingProject && !dossier?.isDeceased && !profile?.isDeceased ? (
                    <div className="px-3 py-2 rounded-xl bg-black/35 border border-white/10 space-y-0.5">
                      <div className="text-[10px] font-extrabold text-emerald-300 uppercase flex items-center gap-1">
                        <Video className="w-3 h-3" /> Зараз знімається
                      </div>
                      <p className="text-xs text-slate-200 font-medium">{dossier.upcomingProject}</p>
                    </div>
                  ) : (dossier?.isDeceased || profile?.isDeceased) && (dossier?.lifeDates || profile?.lifeDates) ? (
                    <div className="px-3 py-2 rounded-xl bg-black/35 border border-white/10 space-y-0.5">
                      <div className="text-[10px] font-extrabold text-slate-400 uppercase flex items-center gap-1">
                        🕯️ Роки життя
                      </div>
                      <p className="text-xs text-slate-200 font-medium">
                        {dossier?.lifeDates || profile?.lifeDates}
                      </p>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          )}

          {/* 2. FILMOGRAPHY */}
          {loading && movies.length === 0 ? (
            <div className="py-14 flex flex-col items-center justify-center gap-3 text-slate-400">
              <Loader2 className="w-9 h-9 text-amber-400 animate-spin" />
              <p className="text-xs sm:text-sm font-semibold">
                Завантажуємо фільмографію {actorName}...
              </p>
            </div>
          ) : movies.length > 0 ? (
            <div className="space-y-3">
              <h3 className="text-xs sm:text-sm font-extrabold text-white uppercase tracking-wider flex items-center gap-2">
                <Film className="w-4 h-4 text-red-500" />
                <span>Фільмографія ({movies.length})</span>
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
                {movies.map((m) => (
                  <MediaCard
                    key={`actor-mov-${m.id}`}
                    media={m}
                    onClick={(clicked) => {
                      onClose();
                      onSelectMedia(clicked);
                    }}
                    onPlay={(clicked) => {
                      onClose();
                      onPlayMedia(clicked);
                    }}
                    isFavorite={favorites.some((f) => f.id.toString() === m.id.toString())}
                    onToggleFavorite={onToggleFavorite}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className="py-14 text-center space-y-2 text-slate-400">
              <Film className="w-10 h-10 mx-auto text-slate-600" />
              <p className="text-sm">{t('nothingFound')}</p>
            </div>
          )}

          {/* 3. RECOMMENDATION: WHAT TO WATCH */}
          {recommendedMovie && (
            <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-amber-500/15 via-[#18151f] to-rose-950/30 border border-amber-400/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-1.5 text-amber-300 text-[11px] font-black uppercase tracking-wider">
                  <ThumbsUp className="w-3.5 h-3.5" />
                  <span>Рекомендація: що подивитись</span>
                </div>
                <h4 className="text-sm sm:text-base font-extrabold text-white">
                  {aiTopRec?.localTitle || recommendedMovie.title}
                  {recommendedMovie.year ? ` (${recommendedMovie.year})` : ''}
                </h4>
                <p className="text-xs text-slate-200 leading-relaxed">
                  {aiTopRec?.whyWatch ||
                    `Один із найрейтинговіших проєктів за участю ${dossier?.name || profile?.name || actorName}.`}
                </p>
              </div>
              <button
                type="button"
                tabIndex={0}
                onClick={() => {
                  onClose();
                  onPlayMedia(recommendedMovie);
                }}
                className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 text-slate-950 text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 shrink-0 shadow-lg shadow-amber-500/20 tv-btn-focus focus:outline-none"
              >
                <Play className="w-4 h-4 fill-slate-950" /> Дивитись зараз
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
