import React, { useEffect, useRef, useState } from 'react';
import { X, Users, Film, Loader2, ExternalLink } from 'lucide-react';
import { MediaItem } from '../types/movie';
import {
  ActorProfile,
  createActorAvatarFallback,
  fetchActorFilmography,
} from '../services/actors';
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
  const { t } = useLanguage();
  const [profile, setProfile] = useState<ActorProfile | null>(initialProfile || null);
  const [movies, setMovies] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!actorName) return;
    let active = true;
    setProfile(initialProfile || null);
    setMovies([]);
    setLoading(true);

    const tId = setTimeout(() => closeBtnRef.current?.focus({ preventScroll: true }), 80);

    fetchActorFilmography(actorName)
      .then((res) => {
        if (!active) return;
        setProfile(res.profile);
        setMovies(res.movies);
      })
      .finally(() => {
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
  }, [actorName, initialProfile, onClose]);

  if (!actorName) return null;

  return (
    <div
      data-modal-scope="true"
      data-modal-backdrop="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6 bg-black/85 backdrop-blur-md animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-5xl bg-[#0b101b] border-t sm:border border-amber-500/25 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]"
      >
        {/* Top Profile Header */}
        <div className="p-4 sm:p-6 bg-gradient-to-r from-[#17111d] via-[#101726] to-[#0b101b] border-b border-white/10 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3.5 sm:gap-5 min-w-0">
            <img
              src={profile?.photoUrl || createActorAvatarFallback(actorName)}
              alt={actorName}
              onError={(e) => {
                (e.target as HTMLImageElement).src = createActorAvatarFallback(actorName);
              }}
              className="w-16 h-20 sm:w-20 sm:h-24 rounded-2xl object-cover object-top border-2 border-amber-400/40 shadow-lg shrink-0 bg-slate-900"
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
              <h2 className="text-lg sm:text-2xl font-black text-white truncate">
                {profile?.name || actorName}
              </h2>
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

        {/* Filmography Grid */}
        <div className="p-4 sm:p-6 overflow-y-auto custom-scrollbar flex-1">
          {loading && movies.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-400">
              <Loader2 className="w-9 h-9 text-amber-400 animate-spin" />
              <p className="text-xs sm:text-sm font-semibold">
                Завантажуємо фільмографію {actorName}...
              </p>
            </div>
          ) : movies.length > 0 ? (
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
          ) : (
            <div className="py-16 text-center space-y-2 text-slate-400">
              <Film className="w-10 h-10 mx-auto text-slate-600" />
              <p className="text-sm">{t('nothingFound')}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
