import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Users, Sparkles } from 'lucide-react';
import { MediaItem } from '../types/movie';
import {
  ActorProfile,
  createActorAvatarFallback,
  getInitialSpotlightActors,
  resolveActorProfile,
} from '../services/actors';
import { useLanguage } from '../i18n/LanguageContext';

interface ActorsSpotlightSectionProps {
  catalogPool: MediaItem[];
  onSelectActor: (actorName: string, profile?: ActorProfile) => void;
}

export const ActorsSpotlightSection: React.FC<ActorsSpotlightSectionProps> = ({
  catalogPool,
  onSelectActor,
}) => {
  const { t } = useLanguage();
  const rowRef = useRef<HTMLDivElement>(null);
  const [actors, setActors] = useState<ActorProfile[]>(() => getInitialSpotlightActors(catalogPool));

  useEffect(() => {
    setActors((prev) => {
      const base = getInitialSpotlightActors(catalogPool);
      return base.map((b) => {
        const existing = prev.find((p) => p.name === b.name);
        return existing && !existing.photoUrl.startsWith('data:image')
          ? { ...b, photoUrl: existing.photoUrl, imdbPersonId: existing.imdbPersonId }
          : b;
      });
    });
  }, [catalogPool]);

  // Progressive background portrait loading (batched gently so we don't spam requests)
  useEffect(() => {
    let active = true;
    const loadPortraits = async () => {
      const initial = getInitialSpotlightActors(catalogPool);
      for (let i = 0; i < initial.length; i += 4) {
        if (!active) return;
        const batch = initial.slice(i, i + 4);
        const resolved = await Promise.all(
          batch.map((a) => resolveActorProfile(a.name, a.englishName, a.knownFor).catch(() => a))
        );
        if (!active) return;
        setActors((prev) =>
          prev.map((p) => {
            const match = resolved.find((r) => r.name === p.name);
            return match ? { ...p, ...match, moviesCount: p.moviesCount } : p;
          })
        );
      }
    };
    loadPortraits();
    return () => {
      active = false;
    };
  }, []);

  const scroll = (dir: 'left' | 'right') => {
    if (!rowRef.current) return;
    const step = Math.max(220, rowRef.current.clientWidth * 0.72);
    rowRef.current.scrollBy({
      left: dir === 'left' ? -step : step,
      behavior: 'smooth',
    });
  };

  return (
    <section className="max-w-[1700px] mx-auto px-3.5 sm:px-6 lg:px-8 py-3 space-y-3 tv-safe-container">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Users className="w-5 h-5 text-amber-400 shrink-0" />
          <h2 className="text-base sm:text-xl font-extrabold text-white tracking-tight truncate">
            {t('actorsRowTitle')}
          </h2>
          <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
            <Sparkles className="w-3 h-3" />
            {t('actorsRowBadge')}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-dpad-skip="true"
            onClick={() => scroll('left')}
            tabIndex={0}
            aria-label="Попередні актори"
            className="p-1.5 rounded-xl bg-white/5 hover:bg-amber-500 hover:text-slate-950 text-slate-300 transition-colors border border-white/10 tv-btn-focus focus:outline-none"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            data-dpad-skip="true"
            onClick={() => scroll('right')}
            tabIndex={0}
            aria-label="Наступні актори"
            className="p-1.5 rounded-xl bg-white/5 hover:bg-amber-500 hover:text-slate-950 text-slate-300 transition-colors border border-white/10 tv-btn-focus focus:outline-none"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        ref={rowRef}
        data-nav-row="actors-spotlight-row"
        className="flex items-stretch gap-3 sm:gap-4 overflow-x-auto pb-2 pt-1 scrollbar-none"
      >
        {actors.map((actor) => (
          <button
            key={actor.name}
            type="button"
            tabIndex={0}
            onClick={() => onSelectActor(actor.name, actor)}
            className="group w-28 sm:w-36 shrink-0 rounded-2xl bg-[#101624] border border-white/10 hover:border-amber-400/70 p-2 text-left transition-all hover:-translate-y-0.5 shadow-lg tv-card-focus focus:outline-none flex flex-col"
          >
            <div className="relative aspect-[3/4] w-full rounded-xl overflow-hidden bg-slate-900 mb-2">
              <img
                src={actor.photoUrl}
                alt={actor.name}
                loading="lazy"
                onError={(e) => {
                  (e.target as HTMLImageElement).src = createActorAvatarFallback(actor.name);
                }}
                className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-300"
              />
              <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/90 to-transparent" />
            </div>
            <div className="text-xs sm:text-sm font-extrabold text-white group-hover:text-amber-300 transition-colors line-clamp-1">
              {actor.name}
            </div>
            {actor.knownFor && (
              <div className="text-[10px] text-slate-400 line-clamp-1 mt-0.5">
                {actor.knownFor}
              </div>
            )}
          </button>
        ))}
      </div>
    </section>
  );
};
