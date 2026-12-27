import React, { useState, useEffect, useRef } from 'react';
import { 
  X, Play, Heart, Download, Check, Wifi, HardDrive, 
  Layers, Clock, Copy, Sparkles, Globe, Youtube, Loader2, Users, ExternalLink,
  ChevronLeft, ChevronRight, Share2
} from 'lucide-react';
import { MediaItem, Season, Episode, MediaSource, TorrentItem } from '../types/movie';
import { storageService, VideoQualityPref } from '../services/storage';
import { tmdbService, createPosterFallback } from '../services/tmdb';
import { formatRating } from '../services/rating';
import { rezkaService } from '../services/rezka';
import { getCinemetaSeasons, getCinemetaMeta } from '../services/cinemeta';
import {
  ActorProfile,
  createActorAvatarFallback,
  resolveActorProfile,
} from '../services/actors';
import { torrentService, matchesTorrentFilter } from '../services/torrent';
import { useLanguage } from '../i18n/LanguageContext';
import { useOverview } from '../i18n/useOverview';
import { ServerHealth, isSeriesLike, getCachedIds } from '../services/servers';
import { extractDirectStreamByImdb } from '../services/streamExtractor';
import { openExternalDownload } from '../services/updater';
import { RatingFeedback } from './RatingFeedback';
import { MediaCard } from './MediaCard';
import { getSimilarMedia, SimilarMediaItem } from '../services/recommendations';
import { buildShareMovieUrl } from '../services/deepLink';
import { ShareModal } from './ShareModal';

interface MediaModalProps {
  media: MediaItem | null;
  isSuspended?: boolean;
  onClose: () => void;
  onPlayOnline: (media: MediaItem, source: MediaSource, episode?: Episode, quality?: VideoQualityPref) => void;
  isFavorite: boolean;
  onToggleFavorite: (media: MediaItem) => void;
  onSelectMedia?: (media: MediaItem) => void;
  onSelectActor?: (actorName: string, profile?: ActorProfile) => void;
  favorites?: MediaItem[];
}

export const MediaModal: React.FC<MediaModalProps> = ({
  media,
  isSuspended = false,
  onClose,
  onPlayOnline,
  isFavorite,
  onToggleFavorite,
  onSelectMedia,
  onSelectActor,
  favorites = [],
}) => {
  const { language, t, tg, title } = useLanguage();
  const overview = useOverview(media);
  const [activeTab, setActiveTab] = useState<'online' | 'torrents' | 'episodes'>('online');
  const [sources, setSources] = useState<MediaSource[]>([]);
  const [torrents, setTorrents] = useState<TorrentItem[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState<boolean>(false);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [selectedEpisode, setSelectedEpisode] = useState<Episode | undefined>();
  const [copiedMagnet, setCopiedMagnet] = useState<string | null>(null);
  const [backdropSrc, setBackdropSrc] = useState<string>('');
  const [serverHealth, setServerHealth] = useState<Record<string, ServerHealth>>({});
  const [sourceLangFilter, setSourceLangFilter] = useState<string>('all');
  const [torrentFilter, setTorrentFilter] = useState<string>('all');
  const [similarItems, setSimilarItems] = useState<SimilarMediaItem[]>([]);
  const [loadingSimilar, setLoadingSimilar] = useState<boolean>(false);
  const [actorCards, setActorCards] = useState<ActorProfile[]>([]);
  const [resolvedDirector, setResolvedDirector] = useState<string>('');
  const [showShareModal, setShowShareModal] = useState<boolean>(false);
  const [preferredQuality, setPreferredQuality] = useState<VideoQualityPref>(
    () => storageService.getSettings().defaultQuality || 'auto'
  );
  const watchNowBtnRef = useRef<HTMLButtonElement>(null);
  const modalScrollRef = useRef<HTMLDivElement>(null);
  const similarRowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!media || isSuspended) return;
    const tId = setTimeout(() => {
      watchNowBtnRef.current?.focus({ preventScroll: true });
    }, 100);
    return () => clearTimeout(tId);
  }, [media?.id, isSuspended]);

  useEffect(() => {
    if (!media) return;
    let active = true;
    setBackdropSrc(media.backdropPath || media.posterPath || createPosterFallback(media.title, media.year, media.rating));

    // Instantly populate synchronous sources sorted by active app language so "Watch Now" opens in 0ms
    setSources(rezkaService.buildSourcesSync(media, 1, 1, language));
    setServerHealth({});

    // Pre-warm direct HLS (.m3u8) stream in background so clicking "Watch Now" starts in 0ms!
    const initImdb = media.imdbId || getCachedIds(media).imdb;
    if (initImdb) {
      extractDirectStreamByImdb(initImdb, 1, 1, isSeriesLike(media), language).catch(() => null);
    }

    // Resolve IDs & UA dubbing in background without hammering all external embed hosts
    rezkaService.resolveSources(media, 1, 1, {
      withHealth: false,
      language,
    }).then((resolved) => {
      if (!active) return;
      if (resolved.length > 0) setSources(resolved);
      const resolvedImdb = media.imdbId || getCachedIds(media).imdb;
      if (resolvedImdb && resolvedImdb !== initImdb) {
        extractDirectStreamByImdb(resolvedImdb, 1, 1, isSeriesLike(media), language).catch(() => null);
      }
    });

    // Live search torrents prioritized by active app language
    torrentService.searchTorrents(media, undefined, undefined, language).then((tList) => {
      if (active) setTorrents(tList);
    });

    // Load real seasons & episodes: first try Cinemeta (if IMDb id is available), else TVMaze / tmdbService
    if (media.mediaType === 'tv' || media.mediaType === 'anime') {
      setActiveTab('episodes');
      setLoadingEpisodes(true);

      const loadSeasons = async () => {
        let loaded: Season[] = [];
        if (media.imdbId) {
          try {
            loaded = await getCinemetaSeasons(media.imdbId);
          } catch {
            loaded = [];
          }
        }
        if (loaded.length === 0) {
          loaded = await tmdbService.getSeasonsLive(media);
        }
        if (!active) return;
        setSeasons(loaded);
        if (loaded.length > 0) {
          setSelectedSeason(loaded[0].seasonNumber);
          setSelectedEpisode(loaded[0].episodes[0]);
        }
        setLoadingEpisodes(false);
      };

      loadSeasons();
    } else {
      setSeasons([]);
      setSelectedEpisode(undefined);
      setActiveTab('online');
    }

    return () => {
      active = false;
    };
  }, [media, language]);

  // Update sources when selected episode changes
  useEffect(() => {
    if (!media || !selectedEpisode) return;
    let active = true;
    setSources(
      rezkaService.buildSourcesSync(
        media,
        selectedEpisode.seasonNumber,
        selectedEpisode.episodeNumber,
        language
      )
    );
    if (media.imdbId) {
      extractDirectStreamByImdb(
        media.imdbId,
        selectedEpisode.seasonNumber,
        selectedEpisode.episodeNumber,
        true,
        language
      ).catch(() => null);
    }
    rezkaService.resolveSources(media, selectedEpisode.seasonNumber, selectedEpisode.episodeNumber, {
      withHealth: false,
      language,
    }).then((resolved) => {
      if (active && resolved.length > 0) setSources(resolved);
    });
    return () => {
      active = false;
    };
  }, [media, selectedEpisode, language]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Handle remote control Escape / Back key inside Modal
  useEffect(() => {
    if (!media || isSuspended) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (showShareModal) return;
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [media, isSuspended, showShareModal]);

  // Load similar movies & recommendations based on genre, plot, director and cast
  useEffect(() => {
    if (!media) {
      setSimilarItems([]);
      return;
    }
    // Load similar movies & recommendations based on genre, plot, director and cast
    let isCancelled = false;
    setLoadingSimilar(true);
    getSimilarMedia(media, 20)
      .then((items) => {
        if (!isCancelled) {
          setSimilarItems(items);
          setLoadingSimilar(false);
        }
      })
      .catch(() => {
        if (!isCancelled) setLoadingSimilar(false);
      });

    // Enrich cast & director + load clickable actor cards with portraits
    setResolvedDirector(media.director || '');
    const initialCast = Array.isArray(media.cast) ? media.cast.slice(0, 10) : [];
    setActorCards(
      initialCast.map((name) => ({
        id: `cast-${name}`,
        name,
        englishName: name,
        photoUrl: createActorAvatarFallback(name),
      }))
    );

    const loadCastProfiles = async () => {
      let castNames = initialCast;
      if (castNames.length === 0 && media.imdbId) {
        try {
          const meta = await getCinemetaMeta(
            media.imdbId,
            media.mediaType === 'tv' ? 'series' : 'movie'
          );
          if (!isCancelled && meta) {
            if (meta.director && !media.director) setResolvedDirector(meta.director);
            if (meta.cast?.length) castNames = meta.cast.slice(0, 10);
          }
        } catch {
          // ignore
        }
      }
      if (isCancelled || castNames.length === 0) return;

      setActorCards(
        castNames.map((name) => ({
          id: `cast-${name}`,
          name,
          englishName: name,
          photoUrl: createActorAvatarFallback(name),
        }))
      );

      const resolved = await Promise.all(
        castNames.slice(0, 8).map((n) => resolveActorProfile(n).catch(() => null))
      );
      if (isCancelled) return;
      setActorCards(
        castNames.map((name, idx) => {
          const hit = resolved[idx];
          return (
            hit || {
              id: `cast-${name}`,
              name,
              englishName: name,
              photoUrl: createActorAvatarFallback(name),
            }
          );
        })
      );
    };
    loadCastProfiles();

    return () => {
      isCancelled = true;
    };
  }, [media]);

  const scrollSimilar = (direction: 'left' | 'right') => {
    if (!similarRowRef.current) return;
    const scrollStep = Math.max(220, Math.round(similarRowRef.current.clientWidth * 0.7));
    similarRowRef.current.scrollBy({
      left: direction === 'left' ? -scrollStep : scrollStep,
      behavior: 'smooth',
    });
  };

  const handleSelectQuality = (q: VideoQualityPref) => {
    setPreferredQuality(q);
    storageService.saveSettings({ defaultQuality: q });
  };

  if (!media) return null;

  const handleShareMovie = () => {
    setShowShareModal(true);
  };

  const handleCopyMagnet = (magnet: string, id: string) => {
    navigator.clipboard.writeText(magnet);
    setCopiedMagnet(id);
    setTimeout(() => setCopiedMagnet(null), 2500);
  };

  const handleOpenTorrentApp = (magnet: string) => {
    openExternalDownload(magnet);
  };

  const handlePlayTorrent = (tItem: TorrentItem) => {
    const torrentSource: MediaSource = {
      id: `torrent-${tItem.id}`,
      provider: 'Webtor P2P',
      title: `${tItem.tracker} • ${tItem.quality}`,
      type: 'torrent',
      audioTracks: [{ id: 'torrent-audio', name: tItem.audio || 'Original', language: 'uk' }],
      qualities: [{ label: (tItem.quality.includes('4K') ? '4K' : '1080p') as any, url: tItem.magnet }],
      magnet: tItem.magnet,
      embedUrl: tItem.magnet,
      servers: [{
        id: `torrent-${tItem.id}`,
        name: `⚡ P2P ${tItem.tracker} (${tItem.quality})`,
        badge: `${tItem.seeds} seeds`,
        url: tItem.magnet,
        mode: 'torrent',
        magnet: tItem.magnet,
      }],
      status: 'working',
    };
    onPlayOnline(media, torrentSource, selectedEpisode, preferredQuality);
  };

  const handleDownloadDirectOrTorrents = () => {
    if (media.streamUrl) {
      openExternalDownload(media.streamUrl);
      return;
    }
    if (torrents.length > 0 && torrents[0]?.magnet) {
      setActiveTab('torrents');
      return;
    }
    setActiveTab('torrents');
  };

  const getMediaLabel = () => {
    switch (media.mediaType) {
      case 'tv': return t('tvSeries');
      case 'cartoon': return t('cartoon');
      case 'anime': return t('animeLabel');
      default: return t('movie');
    }
  };

  const displayTitle = title(media);
  const localizedGenres = media.genres && media.genres.length > 0
    ? media.genres.map(tg).join(', ')
    : t('genreFilm');

  return (
    <>
      <div
        data-modal-scope="true"
        data-modal-backdrop="true"
        className={`fixed inset-0 z-50 ${
          isSuspended ? 'hidden' : 'flex'
        } items-end sm:items-center justify-center p-0 sm:p-6 bg-black/90 animate-fadeIn`}
        onClick={onClose}
      >
      <div 
        className="relative w-full max-w-4xl bg-[#0c101a] border-t sm:border border-white/15 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col h-[94dvh] sm:h-auto sm:max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Pull / Drag Indicator Pill */}
        <div className="w-12 h-1 bg-white/30 rounded-full mx-auto my-2 sm:hidden shrink-0" />

        {/* Backdrop Banner Header */}
        <div className="relative h-44 sm:h-64 w-full shrink-0 overflow-hidden bg-slate-900">
          <img
            src={backdropSrc}
            alt={displayTitle}
            onError={() => setBackdropSrc(createPosterFallback(media.title, media.year, media.rating))}
            className="w-full h-full object-cover object-center filter brightness-75"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0c101a] via-[#0c101a]/50 to-transparent" />
          
          {/* Close button */}
          <button
            onClick={onClose}
            tabIndex={0}
            className="absolute top-4 right-4 p-2.5 rounded-full bg-black/60 hover:bg-red-600 text-white border border-white/15 transition-all z-20 tv-btn-focus focus:outline-none"
            aria-label={t('closePlayer')}
          >
            <X className="w-5 h-5" />
          </button>

          {/* Quick Header Overlay */}
          <div className="absolute bottom-4 left-4 right-4 sm:left-6 sm:right-6 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-red-600 text-white uppercase">
                  {getMediaLabel()}
                </span>
                {media.quality && (
                  <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    {media.quality}
                  </span>
                )}
                {media.hasUkrainianAudio && (
                  <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                    🇺🇦 {t('voiced')}
                  </span>
                )}
                {media.imdbId && (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-white/10 text-slate-300">
                    IMDb: {media.imdbId}
                  </span>
                )}
              </div>
              <h2 className="text-xl sm:text-3xl font-black text-white drop-shadow-md leading-tight line-clamp-2">
                {displayTitle}
              </h2>
              {media.originalTitle && media.originalTitle !== displayTitle && (
                <p className="text-xs text-slate-400 font-medium truncate">{media.originalTitle}</p>
              )}
            </div>

            <div data-nav-row="modal-hero-actions" className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                ref={watchNowBtnRef}
                type="button"
                onClick={() => {
                  if (sources[0]) onPlayOnline(media, sources[0], selectedEpisode, preferredQuality);
                }}
                tabIndex={0}
                className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs sm:text-sm flex items-center gap-2 shadow-xl shadow-red-600/40 active:scale-95 transition-all tv-btn-focus focus:outline-none"
              >
                <Play className="w-4 h-4 fill-white" />
                <span>{t('watchNow')}</span>
              </button>

              <button
                type="button"
                onClick={() => onToggleFavorite(media)}
                tabIndex={0}
                className={`p-2.5 rounded-xl border backdrop-blur-md transition-all shrink-0 tv-btn-focus focus:outline-none ${
                  isFavorite 
                    ? 'bg-red-600 text-white border-red-500' 
                    : 'bg-black/60 text-slate-300 hover:text-white border-white/20'
                }`}
                title={t('inFavorites')}
              >
                <Heart className={`w-5 h-5 ${isFavorite ? 'fill-white' : ''}`} />
              </button>

              <button
                type="button"
                onClick={handleShareMovie}
                tabIndex={0}
                className="px-3.5 py-2.5 rounded-xl border backdrop-blur-md font-bold text-xs flex items-center gap-1.5 transition-all shrink-0 tv-btn-focus focus:outline-none bg-black/60 hover:bg-blue-600 text-slate-200 hover:text-white border-white/20 hover:border-blue-400"
                title={`Поділитися фільмом (${buildShareMovieUrl(media)})`}
              >
                <Share2 className="w-4 h-4 shrink-0 text-blue-400" />
                <span>Поділитися</span>
              </button>

              <RatingFeedback media={media} size="md" />
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div
          data-nav-row="modal-tabs"
          className="flex items-center gap-2 px-4 sm:px-6 pt-3 border-b border-white/10 bg-[#0c101a] shrink-0 overflow-x-auto scrollbar-none"
        >
          {(media.mediaType === 'tv' || media.mediaType === 'anime') && (
            <button
              onClick={() => setActiveTab('episodes')}
              tabIndex={0}
              className={`flex items-center gap-2 pb-3 px-3 text-xs sm:text-sm font-bold border-b-2 whitespace-nowrap transition-all tv-btn-focus focus:outline-none ${
                activeTab === 'episodes'
                  ? 'border-red-500 text-red-500'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              <Layers className="w-4 h-4" />
              <span>{t('tabEpisodes')} ({seasons.reduce((acc, s) => acc + s.episodes.length, 0)})</span>
            </button>
          )}

          <button
            onClick={() => setActiveTab('online')}
            tabIndex={0}
            className={`flex items-center gap-2 pb-3 px-3 text-xs sm:text-sm font-bold border-b-2 whitespace-nowrap transition-all tv-btn-focus focus:outline-none ${
              activeTab === 'online'
                ? 'border-red-500 text-red-500'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <Wifi className="w-4 h-4" />
            <span>{t('tabOnline')} ({sources.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('torrents')}
            tabIndex={0}
            className={`flex items-center gap-2 pb-3 px-3 text-xs sm:text-sm font-bold border-b-2 whitespace-nowrap transition-all tv-btn-focus focus:outline-none ${
              activeTab === 'torrents'
                ? 'border-red-500 text-red-500'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <HardDrive className="w-4 h-4" />
            <span>{t('tabTorrents')} ({torrents.length})</span>
          </button>
        </div>

        {/* Modal Scrollable Body */}
        <div ref={modalScrollRef} className="p-4 sm:p-6 overflow-y-auto space-y-5 custom-scrollbar">
          {/* Metadata info */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs sm:text-sm text-slate-400">
            <div className="flex items-center gap-1.5 text-amber-400 font-bold">
              {media.imdbId ? (
                <a
                  href={`https://www.imdb.com/title/${media.imdbId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[#f5c518] hover:bg-yellow-400 text-black text-[10px] font-black tracking-tight transition-colors shadow-sm"
                  title="Відкрити сторінку IMDb"
                >
                  <span>IMDb</span>
                  <ExternalLink className="w-2.5 h-2.5 opacity-75" />
                </a>
              ) : (
                <span className="px-1.5 py-0.5 rounded-[4px] bg-[#f5c518] text-black text-[10px] font-black tracking-tight leading-none">
                  IMDb
                </span>
              )}
              <span>{formatRating(media.rating)} / 10 {media.voteCount ? `(${media.voteCount.toLocaleString()} ${t('votes')})` : ''}</span>
            </div>
            <span>•</span>
            <span className="text-slate-200 font-semibold">{media.year} {t('year')}</span>
            <span>•</span>
            <span className="text-slate-300">{localizedGenres}</span>
            {media.duration && (
              <>
                <span>•</span>
                <span className="flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> {media.duration} {t('min')}
                </span>
              </>
            )}
          </div>

          {overview ? (
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{overview}</p>
          ) : (
            <div className="space-y-2 py-1 animate-pulse">
              <div className="h-3.5 bg-white/10 rounded w-full"></div>
              <div className="h-3.5 bg-white/10 rounded w-5/6"></div>
              <div className="h-3.5 bg-white/10 rounded w-4/6"></div>
            </div>
          )}

          {(resolvedDirector || actorCards.length > 0) && (
            <div className="p-3 sm:p-4 rounded-2xl bg-white/5 border border-white/10 text-xs space-y-3 text-slate-300">
              {resolvedDirector && (
                <div>
                  <span className="text-slate-400 font-semibold">{t('director')}</span>{' '}
                  <span className="text-white font-bold">{resolvedDirector}</span>
                </div>
              )}
              {actorCards.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="text-slate-300 font-extrabold uppercase tracking-wider text-[11px]">
                        {t('cast')}
                      </span>
                    </div>
                    <span className="text-[10px] text-amber-300/80 font-semibold">
                      Натисніть на актора для фільмографії
                    </span>
                  </div>
                  <div
                    data-nav-row="modal-cast-row"
                    className="flex items-stretch gap-2.5 overflow-x-auto scrollbar-none pb-1"
                  >
                    {actorCards.map((actor) => (
                      <button
                        key={actor.name}
                        type="button"
                        tabIndex={0}
                        onClick={() => onSelectActor?.(actor.name, actor)}
                        className="group w-20 sm:w-24 shrink-0 rounded-xl bg-black/40 border border-white/10 hover:border-amber-400/70 p-1.5 text-left transition-all tv-btn-focus focus:outline-none flex flex-col"
                      >
                        <div className="aspect-[3/4] w-full rounded-lg overflow-hidden bg-slate-900 mb-1.5">
                          <img
                            src={actor.photoUrl}
                            alt={actor.name}
                            loading="lazy"
                            onError={(e) => {
                              (e.target as HTMLImageElement).src = createActorAvatarFallback(actor.name);
                            }}
                            className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform"
                          />
                        </div>
                        <span className="text-[11px] font-bold text-white group-hover:text-amber-300 line-clamp-2 leading-tight">
                          {actor.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Pre-watch Quality Selector (applies immediately to ExoPlayer, HLS.js & Web Player) */}
          <div className="p-3 rounded-xl bg-emerald-950/25 border border-emerald-500/25 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-emerald-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                <span>Якість відео перед переглядом:</span>
              </span>
              <span className="text-[11px] font-bold text-slate-400">
                {preferredQuality === 'auto' ? 'Авто (Макс.)' : preferredQuality}
              </span>
            </div>
            <div data-nav-row="modal-quality-row" className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
              {(
                [
                  { id: 'auto', label: '⚡ Авто (Макс.)' },
                  { id: '4K', label: '💎 4K (2160p)' },
                  { id: '1080p', label: '📺 1080p FHD' },
                  { id: '720p', label: '⚡ 720p HD' },
                  { id: '480p', label: '📱 480p SD' },
                ] as const
              ).map((qOpt) => (
                <button
                  key={qOpt.id}
                  type="button"
                  tabIndex={0}
                  onClick={() => handleSelectQuality(qOpt.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border transition-all tv-btn-focus focus:outline-none ${
                    preferredQuality === qOpt.id
                      ? 'bg-emerald-600 text-white border-emerald-400 shadow-md shadow-emerald-600/30'
                      : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/15'
                  }`}
                >
                  {qOpt.label}
                </button>
              ))}
            </div>
          </div>

          {/* TAB 1: EPISODES SELECTOR */}
          {activeTab === 'episodes' && (
            <div className="space-y-4">
              {loadingEpisodes ? (
                <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-400">
                  <Loader2 className="w-8 h-8 text-red-500 animate-spin" />
                  <span className="text-xs">{t('loadingEpisodes')}</span>
                </div>
              ) : (
                <>
                  {/* Season Selector */}
                  {seasons.length > 1 && (
                    <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                      {seasons.map((s) => (
                        <button
                          key={s.seasonNumber}
                          tabIndex={0}
                          onClick={() => {
                            setSelectedSeason(s.seasonNumber);
                            setSelectedEpisode(s.episodes[0]);
                          }}
                          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition-all tv-btn-focus focus:outline-none ${
                            selectedSeason === s.seasonNumber
                              ? 'bg-red-600 text-white shadow-md shadow-red-600/30'
                              : 'bg-white/5 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          {s.name || `${t('seasonWord')} ${s.seasonNumber}`} ({s.episodes.length} {t('episodesShort')})
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Episodes List */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-80 overflow-y-auto pr-1 custom-scrollbar">
                    {seasons
                      .find((s) => s.seasonNumber === selectedSeason)
                      ?.episodes.map((ep) => {
                        const isSelected = selectedEpisode?.id === ep.id;
                        return (
                          <div
                            key={ep.id}
                            tabIndex={0}
                            role="button"
                            aria-label={`Серія ${ep.episodeNumber}: ${ep.title}`}
                            onClick={() => setSelectedEpisode(ep)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedEpisode(ep);
                                if (sources[0]) onPlayOnline(media, sources[0], ep, preferredQuality);
                              }
                            }}
                            className={`p-3 rounded-xl border cursor-pointer flex items-center justify-between gap-3 transition-all tv-btn-focus focus:outline-none ${
                              isSelected
                                ? 'bg-red-600/20 border-red-500 shadow-md shadow-red-600/10'
                                : 'bg-white/5 border-white/10 hover:bg-white/10 hover:border-white/20'
                            }`}
                          >
                            <div className="space-y-1 min-w-0">
                              <span className="text-xs font-bold text-white block truncate">
                                {t('seasonLetter')}{ep.seasonNumber}:{t('episodeLetter')}{ep.episodeNumber.toString().padStart(2, '0')} — {ep.title}
                              </span>
                              {ep.overview && (
                                <span className="text-[11px] text-slate-400 block line-clamp-1">{ep.overview}</span>
                              )}
                              {ep.airDate && (
                                <span className="text-[10px] text-amber-400/80 block">{ep.airDate}</span>
                              )}
                            </div>
                            <button
                              tabIndex={0}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedEpisode(ep);
                                if (sources[0]) onPlayOnline(media, sources[0], ep, preferredQuality);
                              }}
                              className="p-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white shrink-0 active:scale-95 transition-transform shadow-md shadow-red-600/30 tv-btn-focus focus:outline-none"
                              title={t('watchNow')}
                            >
                              <Play className="w-4 h-4 fill-white ml-0.5" />
                            </button>
                          </div>
                        );
                      })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: ONLINE SOURCES (MULTI-LANGUAGE CHANNELS) */}
          {activeTab === 'online' && (
            <div className="space-y-4">
              {/* Language Filter Carousel for Channels */}
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-1">
                {[
                  { id: 'all', label: '🌐 Усі канали' },
                  { id: 'ua', label: '🇺🇦 Українська (Декілька каналів)' },
                  { id: 'en', label: '🇬🇧 English (4K / 1080p)' },
                  { id: 'ru', label: '🎙️ Русский (Озвучка)' },
                  { id: 'multi', label: '🎭 Multi-Audio & Студії' },
                ].map((lf) => (
                  <button
                    key={lf.id}
                    onClick={() => setSourceLangFilter(lf.id)}
                    tabIndex={0}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border transition-all tv-btn-focus focus:outline-none ${
                      sourceLangFilter === lf.id
                        ? 'bg-red-600 text-white border-red-500 shadow-md shadow-red-600/30'
                        : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/15'
                    }`}
                  >
                    {lf.label}
                  </button>
                ))}
              </div>

              <div className="text-xs text-slate-400 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{t('autoSearchNotice')}</span>
              </div>

              <div className="space-y-3">
                {sources
                  .filter((src) => {
                    if (sourceLangFilter === 'all') return true;
                    const idLow = src.id.toLowerCase();
                    if (sourceLangFilter === 'ua') {
                      return idLow.includes('ua-') || idLow.includes('ashdi') || idLow.includes('rezka') || idLow.includes('kinobox');
                    }
                    if (sourceLangFilter === 'en') {
                      return (
                        !idLow.includes('rezka') &&
                        !idLow.includes('kinobox') &&
                        !idLow.startsWith('ua-') &&
                        (idLow.includes('vidlink') ||
                          idLow.includes('vidsrc') ||
                          idLow.includes('vidzee') ||
                          idLow.includes('vidrock') ||
                          idLow.includes('2embed'))
                      );
                    }
                    if (sourceLangFilter === 'ru') {
                      return (
                        idLow.includes('rezka') ||
                        idLow.includes('kinobox') ||
                        idLow.includes('alloha') ||
                        idLow.includes('kodik')
                      );
                    }
                    if (sourceLangFilter === 'multi') {
                      return (
                        idLow.includes('rezka') ||
                        idLow.includes('kinobox') ||
                        idLow.includes('multiembed') ||
                        idLow.includes('vidsrc-wtf') ||
                        idLow.includes('vidnest') ||
                        idLow.includes('veoveo') ||
                        idLow.includes('alloha') ||
                        idLow.includes('kodik')
                      );
                    }
                    return true;
                  })
                  .map((src) => {
                  const srvId = src.id.split('-s')[0];
                  const health = serverHealth[srvId] || (src.status === 'working' ? 'ok' : 'unknown');
                  const isOk = health === 'ok';
                  const idLow = src.id.toLowerCase();

                  const getChannelLangDesc = () => {
                    if (idLow.includes('rezka-embess')) return '🇺🇦 HDRezka #1 (Головний сервер) • Українська озвучка в пріоритеті + усі студії та оригінал 1080p';
                    if (idLow.includes('rezka-namy')) return '🇺🇦 HDRezka #2 (Пряме дзеркало) • Український переклад, дубляж та студії 1080p';
                    if (idLow.includes('rezka-kinogram')) return '🇺🇦 HDRezka #3 (Kinogram VIP) • Український дубляж та багатозвучка 1080p';
                    if (idLow.includes('rezka')) return '🎬 HDRezka CDN • Усі студії озвучки, українська та оригінал';
                    if (idLow.includes('ashdi')) return '🇺🇦 Повний український дубляж (UAKino • Ashdi VIP 1080p)';
                    if (idLow.includes('kinobox')) return '🇺🇦 Каскадний балансер: HDRezka • UAKino • VidLink (Українська / Multi)';
                    return '🇬🇧 English Original 4K/1080p + Multi Subtitles';
                  };

                  return (
                    <div
                      key={src.id}
                      className="p-4 rounded-xl bg-white/5 border border-white/10 hover:border-white/25 transition-all space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-3">
                          {src.type === 'embed' ? (
                            <Globe className="w-5 h-5 text-amber-400 shrink-0" />
                          ) : src.type === 'trailer' ? (
                            <Youtube className="w-5 h-5 text-red-500 shrink-0" />
                          ) : (
                            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                          )}
                          <div>
                            <div className="flex items-center gap-2">
                              <h4 className="font-bold text-white text-sm sm:text-base">{src.title}</h4>
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                                  isOk
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                    : 'bg-white/10 text-slate-300'
                                }`}
                              >
                                {isOk ? t('statusOk') : t('statusUnknown')}
                              </span>
                            </div>
                            <span className="text-xs text-slate-400">
                              {t('playbackLanguages')}{' '}
                              <span className="text-slate-200 font-semibold">
                                {getChannelLangDesc()}
                              </span>
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {src.type === 'online' && (
                            <button
                              type="button"
                              tabIndex={0}
                              onClick={handleDownloadDirectOrTorrents}
                              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors tv-btn-focus focus:outline-none"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>{t('download')}</span>
                            </button>
                          )}

                          <button
                            onClick={() => onPlayOnline(media, src, selectedEpisode, preferredQuality)}
                            tabIndex={0}
                            className="px-5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs sm:text-sm flex items-center gap-2 shadow-lg shadow-red-600/30 active:scale-95 transition-all tv-btn-focus focus:outline-none"
                          >
                            <Play className="w-4 h-4 fill-white" />
                            <span>{t('watchNow')}</span>
                          </button>
                        </div>
                      </div>

                      {/* Info & Hints */}
                      <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-3 pt-1 border-t border-white/5">
                        <span>{t('qualityHint')}</span>
                        <span>•</span>
                        <span>{t('langHintMulti')}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: TORRENTS */}
          {activeTab === 'torrents' && (
            <div className="space-y-4">
              {/* Language & Quality Filter Pills for Torrents */}
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-1">
                {[
                  { id: 'all', label: `⚡ Усі роздачі (${torrents.length})` },
                  { id: 'ua', label: '🇺🇦 Українською' },
                  { id: '4k', label: '💎 4K HDR / UHD' },
                  { id: 'en', label: '🇬🇧 English' },
                  { id: 'ru', label: '🎙️ Русский' },
                  { id: 'multi', label: '🌐 Multi-Audio' },
                ].map((tf) => (
                  <button
                    key={tf.id}
                    onClick={() => setTorrentFilter(tf.id)}
                    tabIndex={0}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border transition-all tv-btn-focus focus:outline-none ${
                      torrentFilter === tf.id
                        ? 'bg-purple-600 text-white border-purple-400 shadow-md shadow-purple-600/30'
                        : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/15'
                    }`}
                  >
                    {tf.label}
                  </button>
                ))}
              </div>

              <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/25 text-xs text-purple-200 leading-relaxed">
                ⚡ Вбудований P2P Торрент-плеєр: натисніть <strong>«Дивитися онлайн»</strong>, щоб миттєво запустити будь-який торрент прямо всередині додатку без очікування повного завантаження!
              </div>

              {torrents.length === 0 ? (
                <div className="py-12 text-center text-slate-400 space-y-2">
                  <HardDrive className="w-8 h-8 mx-auto text-slate-500" />
                  <p className="text-xs">{t('torrentsNone')}</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {torrents
                    .filter((tItem) => matchesTorrentFilter(tItem, torrentFilter))
                    .map((tItem) => (
                    <div
                      key={tItem.id}
                      className="p-4 rounded-xl bg-white/5 border border-white/10 hover:border-white/20 transition-all space-y-2.5"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-red-600/20 text-red-400 border border-red-600/30">
                              {tItem.tracker}
                            </span>
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                              {tItem.quality}
                            </span>
                            <span className="text-xs font-mono text-emerald-400 font-bold">
                              ▲ {tItem.seeds} {t('seeds')}
                            </span>
                            <span className="text-xs font-mono text-slate-400">
                              {t('size')} {tItem.size}
                            </span>
                          </div>
                          <h4 className="font-semibold text-white text-xs sm:text-sm line-clamp-2">{tItem.title}</h4>
                          <p className="text-xs text-slate-400">{tItem.audio}</p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 pt-2 sm:pt-0">
                          <button
                            type="button"
                            tabIndex={0}
                            onClick={() => handleCopyMagnet(tItem.magnet, tItem.id)}
                            className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors tv-btn-focus focus:outline-none"
                            title={t('copyMagnetTitle')}
                          >
                            {copiedMagnet === tItem.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                <span className="text-emerald-400">{t('copied')}</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Magnet</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            tabIndex={0}
                            onClick={() => handleOpenTorrentApp(tItem.magnet)}
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-emerald-600/30 active:scale-95 transition-all tv-btn-focus focus:outline-none"
                            title="Відкрити в торент-клієнті (Flud, LibreTorrent)"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>{t('openTorrent')}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handlePlayTorrent(tItem)}
                            tabIndex={0}
                            className="px-4 py-2 rounded-xl bg-gradient-to-r from-red-600 to-amber-600 hover:from-red-500 hover:to-amber-500 text-white font-bold text-xs sm:text-sm flex items-center gap-1.5 shadow-lg shadow-red-600/30 active:scale-95 transition-all tv-btn-focus focus:outline-none"
                            title="Дивитися торрент онлайн без завантаження"
                          >
                            <Play className="w-4 h-4 fill-white" />
                            <span>Дивитися онлайн</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ========================================================
              СХОЖІ КАРТИНИ (ЗА ЖАНРОМ, СЮЖЕТОМ, РЕЖИСЕРОМ ТА АКТОРАМИ)
              ======================================================== */}
          {(loadingSimilar || similarItems.length > 0) && (
            <div className="pt-6 border-t border-white/10 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                    <h3 className="text-sm sm:text-base font-extrabold text-white tracking-tight truncate">
                      {t('similarMovies')}
                    </h3>
                    {similarItems.length > 0 && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0">
                        {similarItems.length}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 truncate">
                    {t('similarMoviesSubtitle')}
                  </p>
                </div>

                {/* Navigation Carousel Buttons */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    data-dpad-skip="true"
                    onClick={() => scrollSimilar('left')}
                    tabIndex={0}
                    aria-label="Попередні схожі"
                    className="p-1.5 rounded-xl bg-white/5 hover:bg-red-600 active:bg-red-600 text-slate-300 hover:text-white transition-all tv-btn-focus focus:outline-none border border-white/10"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    data-dpad-skip="true"
                    onClick={() => scrollSimilar('right')}
                    tabIndex={0}
                    aria-label="Наступні схожі"
                    className="p-1.5 rounded-xl bg-white/5 hover:bg-red-600 active:bg-red-600 text-slate-300 hover:text-white transition-all tv-btn-focus focus:outline-none border border-white/10"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Carousel container */}
              <div
                ref={similarRowRef}
                data-nav-row="modal-similar-row"
                className="flex items-start gap-3 sm:gap-3.5 overflow-x-auto pb-2 pt-1 scrollbar-none"
              >
                {loadingSimilar && similarItems.length === 0 ? (
                  Array.from({ length: 5 }).map((_, idx) => (
                    <div
                      key={`similar-skel-${idx}`}
                      className="w-32 sm:w-40 shrink-0 space-y-2 animate-pulse"
                    >
                      <div className="aspect-[2/3] rounded-2xl bg-white/10" />
                      <div className="h-3 bg-white/10 rounded w-4/5" />
                      <div className="h-2.5 bg-white/5 rounded w-1/2" />
                    </div>
                  ))
                ) : (
                  similarItems.map((simItem) => {
                    const isFav =
                      favorites.some((f) => f.id.toString() === simItem.id.toString()) || false;
                    return (
                      <div
                        key={simItem.id}
                        className="w-32 sm:w-40 shrink-0 snap-start space-y-1.5"
                      >
                        <div className="relative group/card">
                          <MediaCard
                            media={simItem}
                            onClick={(clicked) => {
                              if (onSelectMedia) {
                                onSelectMedia(clicked);
                              }
                              modalScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            onPlay={(clicked) => {
                              rezkaService.resolveSources(clicked, 1, 1, { language }).then((resolvedSources) => {
                                if (resolvedSources[0]) {
                                  onPlayOnline(clicked, resolvedSources[0], undefined, preferredQuality);
                                }
                              });
                            }}
                            isFavorite={isFav}
                            onToggleFavorite={onToggleFavorite}
                          />
                        </div>
                        {simItem.matchReason && (
                          <div
                            className="px-2 py-0.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] font-bold text-amber-300/90 flex items-center gap-1 shadow-sm"
                            title={simItem.matchReason}
                          >
                            <Sparkles className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                            <span className="truncate">{simItem.matchReason}</span>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      </div>

      {showShareModal && (
        <ShareModal
          media={media}
          isOpen={showShareModal}
          onClose={() => setShowShareModal(false)}
        />
      )}
    </>
  );
};
