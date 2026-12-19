import React, { useEffect, useState, useCallback } from 'react';
import {
  Crown,
  Search,
  X,
  ArrowLeft,
  Play,
  Flame,
  Clock,
  Loader2,
  Sparkles,
  LogOut,
  HardDrive,
  ExternalLink,
  Copy,
  Check,
  Film,
} from 'lucide-react';
import { MediaItem, MediaSource, TorrentItem } from '../types/movie';
import {
  clearVelvetSession,
  fetchVelvetCatalog,
  getVipProxyImageUrl,
  resolveVelvetSources,
  searchVelvetTorrents,
  VELVET_GENRES,
  VelvetGenreId,
  VelvetVipSession,
} from '../services/velvetService';
import { createPosterFallback } from '../services/tmdb';
import { formatRating } from '../services/rating';
import { openExternalDownload } from '../services/updater';

interface VelvetRoomHubProps {
  session: VelvetVipSession;
  onBackHome: () => void;
  onSessionCleared: () => void;
  onPlayMedia: (media: MediaItem, source: MediaSource) => void;
}

export const VelvetRoomHub: React.FC<VelvetRoomHubProps> = ({
  session,
  onBackHome,
  onSessionCleared,
  onPlayMedia,
}) => {
  const [genre, setGenre] = useState<VelvetGenreId>('novelties');
  const [sortBy, setSortBy] = useState<'popularity' | 'rating' | 'year'>('year');
  const [searchInput, setSearchInput] = useState<string>('');
  const [activeSearch, setActiveSearch] = useState<string>('');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [page, setPage] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);

  const [selectedItem, setSelectedItem] = useState<MediaItem | null>(null);
  const [detailSources, setDetailSources] = useState<MediaSource[]>([]);
  const [detailTorrents, setDetailTorrents] = useState<TorrentItem[]>([]);
  const [loadingDetails, setLoadingDetails] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadCatalog = useCallback(
    async (nextPage: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const res = await fetchVelvetCatalog({
          genre,
          query: activeSearch,
          page: nextPage,
          sortBy,
        });
        setItems((prev) => {
          if (!append) return res;
          const seen = new Set(prev.map((p) => p.id));
          return [...prev, ...res.filter((r) => !seen.has(r.id))];
        });
        setPage(nextPage);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [genre, activeSearch, sortBy]
  );

  useEffect(() => {
    loadCatalog(1, false);
  }, [loadCatalog]);

  const handleOpenDetails = async (item: MediaItem) => {
    setSelectedItem(item);
    setDetailSources([]);
    setDetailTorrents([]);
    setLoadingDetails(true);
    try {
      const [srcs, tors] = await Promise.all([
        resolveVelvetSources(item),
        searchVelvetTorrents(item.title),
      ]);
      setDetailSources(srcs);
      setDetailTorrents(tors);
    } finally {
      setLoadingDetails(false);
    }
  };

  const [resolvingPlayId, setResolvingPlayId] = useState<string | number | null>(null);

  const handleQuickPlay = async (item: MediaItem) => {
    setResolvingPlayId(item.id);
    try {
      const srcs = await resolveVelvetSources(item);
      if (srcs[0]) {
        onPlayMedia({ ...item, isVelvetVip: true }, srcs[0]);
      } else {
        handleOpenDetails(item);
      }
    } finally {
      setResolvingPlayId(null);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveSearch(searchInput.trim());
  };

  const handleLogoutRoom = () => {
    clearVelvetSession();
    onSessionCleared();
  };

  const heroItem = items[0];

  return (
    <div className="min-h-[82dvh] bg-gradient-to-b from-[#17050e] via-[#0c0409] to-[#07050a] text-slate-100 pb-14">
      {/* Luxury Velvet Casino Sub-Header */}
      <div className="border-b border-amber-500/25 bg-gradient-to-r from-[#210713] via-[#13060c] to-[#1e0d08]">
        <div className="max-w-[1700px] mx-auto px-3.5 sm:px-6 lg:px-8 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackHome}
              tabIndex={0}
              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-xs font-bold flex items-center gap-1.5 tv-btn-focus focus:outline-none shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>До кінотеатру</span>
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 to-rose-600 flex items-center justify-center shadow-md shadow-amber-500/25 shrink-0">
                <Crown className="w-5 h-5 text-slate-950" />
              </div>
              <div className="min-w-0">
                <h1 className="text-base sm:text-xl font-black text-transparent bg-clip-text bg-gradient-to-r from-amber-200 via-yellow-400 to-rose-300 truncate">
                  VIP Кінозал 18+
                </h1>
                <p className="text-[11px] text-amber-300/85 font-semibold truncate">
                  {session.isPerpetual
                    ? '👑 VIP MASTER • Вічний доступ'
                    : `${session.planLabel} • Залишилось ${session.daysRemaining} дн. • До 2 пристроїв`}
                </p>
              </div>
            </div>
          </div>

          {/* Room-Only Title Search + Exit Key */}
          <div className="flex items-center gap-2 w-full md:w-auto">
            <form
              onSubmit={handleSearchSubmit}
              className="flex-1 md:w-80 flex items-center gap-2 bg-black/55 border border-amber-500/35 focus-within:border-amber-400 rounded-xl pl-3 pr-1.5 py-1.5"
            >
              <Search className="w-4 h-4 text-amber-400 shrink-0" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Пошук повних картин і мультиків 18+..."
                className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setActiveSearch('');
                  }}
                  className="p-1 text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="submit"
                className="px-3 py-1 rounded-lg bg-gradient-to-r from-amber-500 to-yellow-500 text-slate-950 text-xs font-black shrink-0"
              >
                Пошук
              </button>
            </form>

            <button
              type="button"
              onClick={handleLogoutRoom}
              title="Вийти з VIP-ключа"
              className="p-2 rounded-xl bg-white/5 hover:bg-rose-600/30 border border-white/10 text-slate-300 hover:text-rose-200 transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-[1700px] mx-auto px-3.5 sm:px-6 lg:px-8 pt-5 space-y-5">
        {/* Luxury Hero Showcase when not searching */}
        {!activeSearch && heroItem && (
          <div className="relative rounded-3xl overflow-hidden border border-amber-500/30 bg-[#13060d] shadow-2xl">
            <div className="grid grid-cols-1 md:grid-cols-12 items-center">
              <div className="md:col-span-7 p-5 sm:p-8 space-y-3 z-10">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/20 border border-amber-400/40 text-amber-300 text-[11px] font-black uppercase tracking-wider">
                  <Flame className="w-3.5 h-3.5 text-rose-400" />
                  <span>Вибір VIP Кінозалу • Повна картина</span>
                </div>
                <h2 className="text-xl sm:text-3xl font-black text-white leading-tight line-clamp-2">
                  {heroItem.title}
                </h2>
                <div className="flex flex-wrap items-center gap-3 text-xs text-amber-200/90 font-semibold">
                  <span>★ {formatRating(heroItem.rating)}</span>
                  <span>•</span>
                  <span className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" /> {heroItem.duration} хв
                  </span>
                  <span>•</span>
                  <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold">
                    {heroItem.quality}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 pt-2">
                  <button
                    type="button"
                    disabled={resolvingPlayId === heroItem.id}
                    onClick={() => handleQuickPlay(heroItem)}
                    className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-black text-xs sm:text-sm flex items-center gap-2 shadow-lg shadow-amber-500/25 tv-btn-focus focus:outline-none"
                  >
                    {resolvingPlayId === heroItem.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Play className="w-4 h-4 fill-slate-950" />
                    )}
                    <span>{resolvingPlayId === heroItem.id ? 'Запуск потоку...' : 'Дивитися зараз'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenDetails(heroItem)}
                    className="px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs sm:text-sm border border-white/15 tv-btn-focus focus:outline-none"
                  >
                    Потоки та торренти
                  </button>
                </div>
              </div>
              <div className="md:col-span-5 h-52 sm:h-64 md:h-72 relative">
                <img
                  src={heroItem.posterPath}
                  alt={heroItem.title}
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.proxyTried && heroItem.posterPath.startsWith('http')) {
                      img.dataset.proxyTried = '1';
                      img.src = getVipProxyImageUrl(heroItem.posterPath);
                      return;
                    }
                    img.onerror = null;
                    img.src = createPosterFallback(heroItem.title, heroItem.year, heroItem.rating);
                  }}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t md:bg-gradient-to-r from-[#13060d] via-[#13060d]/35 to-transparent" />
              </div>
            </div>
          </div>
        )}

        {/* Genre & Category Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#14070e]/90 border border-amber-500/25 rounded-2xl p-3">
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
            {VELVET_GENRES.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGenre(g.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap transition-all shrink-0 flex items-center gap-1.5 tv-btn-focus focus:outline-none ${
                  genre === g.id
                    ? 'bg-gradient-to-r from-amber-500 to-rose-600 text-white shadow-md shadow-rose-600/30'
                    : 'bg-white/5 text-slate-300 hover:bg-white/10 border border-white/10'
                }`}
              >
                <span>{g.icon}</span>
                <span>{g.label}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 bg-black/50 p-1 rounded-xl border border-amber-500/20 shrink-0">
            {(
              [
                { id: 'popularity', label: 'Популярні' },
                { id: 'year', label: 'Новинки' },
                { id: 'rating', label: 'Рейтинг ★' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSortBy(s.id)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors ${
                  sortBy === s.id
                    ? 'bg-amber-500 text-slate-950 font-black'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Grid of Full-Length Movies & 18+ Cartoons */}
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3 text-amber-300">
            <Loader2 className="w-10 h-10 animate-spin" />
            <p className="text-xs sm:text-sm font-semibold">
              Завантажуємо повнометражні картини VIP Кінозалу...
            </p>
          </div>
        ) : items.length === 0 ? (
          <div className="py-16 text-center space-y-3 text-slate-400">
            <Film className="w-12 h-12 mx-auto text-amber-500/50" />
            <p className="text-sm">За вашим запитом повнометражних релізів не знайдено.</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
              {items.map((item) => (
                <div
                  key={item.id}
                  onClick={() => handleOpenDetails(item)}
                  tabIndex={0}
                  role="button"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpenDetails(item);
                    }
                  }}
                  className="group rounded-2xl bg-[#160810] border border-amber-500/20 hover:border-amber-400 overflow-hidden cursor-pointer shadow-xl transition-all hover:-translate-y-0.5 tv-card-focus focus:outline-none flex flex-col"
                >
                  <div className="relative aspect-video sm:aspect-[4/3] bg-black overflow-hidden">
                    <img
                      src={item.posterPath}
                      alt={item.title}
                      loading="lazy"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (!img.dataset.proxyTried && item.posterPath.startsWith('http')) {
                          img.dataset.proxyTried = '1';
                          img.src = getVipProxyImageUrl(item.posterPath);
                          return;
                        }
                        img.onerror = null;
                        img.src = createPosterFallback(item.title, item.year, item.rating);
                      }}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/80 border border-amber-400/40 text-[10px] font-black text-amber-300">
                      {item.quality}
                    </div>
                    <button
                      type="button"
                      aria-label={`Дивитися зараз: ${item.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleQuickPlay(item);
                      }}
                      disabled={resolvingPlayId === item.id}
                      className="absolute inset-0 m-auto w-12 h-12 rounded-full bg-gradient-to-br from-amber-500/95 to-rose-600/95 hover:from-amber-400 hover:to-rose-500 text-white shadow-xl shadow-black/60 border border-amber-200/40 flex items-center justify-center opacity-85 sm:opacity-0 group-hover:opacity-100 focus:opacity-100 transition-all scale-95 group-hover:scale-105 cursor-pointer"
                    >
                      {resolvingPlayId === item.id ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <Play className="w-5 h-5 fill-white ml-0.5" />
                      )}
                    </button>
                    <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-black/85 text-[10px] font-bold text-white flex items-center gap-1">
                      <Clock className="w-3 h-3 text-amber-400" />
                      <span>{item.duration} хв</span>
                    </div>
                  </div>
                  <div className="p-3 space-y-1.5 flex-1 flex flex-col justify-between">
                    <h3 className="text-xs sm:text-sm font-bold text-white group-hover:text-amber-300 line-clamp-2 leading-snug">
                      {item.title}
                    </h3>
                    <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                      <span className="text-amber-400 font-bold">★ {formatRating(item.rating)}</span>
                      <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-bold">
                        {item.mediaType === 'cartoon' || item.mediaType === 'anime'
                          ? 'Анімація 18+'
                          : 'Повний фільм'}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-4 flex justify-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => loadCatalog(page + 1, true)}
                className="px-6 py-3 rounded-2xl bg-gradient-to-r from-amber-500/20 to-rose-600/20 hover:from-amber-500 hover:to-rose-600 text-amber-200 hover:text-white border border-amber-500/40 font-black text-xs sm:text-sm flex items-center gap-2 transition-all"
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Завантаження...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Завантажити більше повних картин</span>
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </div>

      {/* Velvet Item Detail & Stream Selector Modal */}
      {selectedItem && (
        <div
          onClick={() => setSelectedItem(null)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-5 bg-black/85 backdrop-blur-md animate-fadeIn"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl bg-[#13060d] border-t sm:border border-amber-400/40 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]"
          >
            <div className="relative h-48 sm:h-60 bg-black shrink-0">
              <img
                src={selectedItem.posterPath}
                alt={selectedItem.title}
                onError={(e) => {
                  const img = e.currentTarget;
                  if (!img.dataset.proxyTried && selectedItem.posterPath.startsWith('http')) {
                    img.dataset.proxyTried = '1';
                    img.src = getVipProxyImageUrl(selectedItem.posterPath);
                    return;
                  }
                  img.onerror = null;
                  img.src = createPosterFallback(selectedItem.title, selectedItem.year, selectedItem.rating);
                }}
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#13060d] via-black/40 to-transparent" />
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="absolute top-3 right-3 p-2.5 rounded-full bg-black/70 hover:bg-rose-600 text-white"
              >
                <X className="w-5 h-5" />
              </button>
              <div className="absolute bottom-3 left-4 right-4 space-y-1">
                <div className="flex items-center gap-2 text-xs text-amber-300 font-bold">
                  <span>👑 VIP Кінозал 18+</span>
                  <span>•</span>
                  <span>{selectedItem.duration} хв</span>
                  <span>•</span>
                  <span>{selectedItem.quality}</span>
                </div>
                <h3 className="text-lg sm:text-2xl font-black text-white line-clamp-2">
                  {selectedItem.title}
                </h3>
              </div>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto custom-scrollbar space-y-5">
              <p className="text-xs sm:text-sm text-slate-300">{selectedItem.overview}</p>

              {loadingDetails ? (
                <div className="py-8 flex items-center justify-center gap-2 text-amber-300 text-xs font-semibold">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Підбираємо прямі швидкі потоки та торенти...</span>
                </div>
              ) : (
                <>
                  {/* Direct Sources */}
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                      ⚡ Прямі та стабільні сервери відтворення:
                    </h4>
                    <div className="space-y-2">
                      {detailSources.map((src) => (
                        <div
                          key={src.id}
                          className="p-3.5 rounded-xl bg-white/5 border border-amber-500/25 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-white truncate">{src.title}</div>
                            <div className="text-[11px] text-slate-400">
                              {src.type === 'online'
                                ? 'Прямий CDN потік без рекламних спливаючих вікон'
                                : 'Швидке стабільне дзеркало високої чіткості'}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedItem(null);
                              onPlayMedia({ ...selectedItem, isVelvetVip: true }, src);
                            }}
                            className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-black text-xs flex items-center gap-1.5 shrink-0 shadow"
                          >
                            <Play className="w-3.5 h-3.5 fill-slate-950" />
                            <span>Дивитися</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Full-Length Torrents */}
                  <div className="space-y-2.5 pt-2 border-t border-white/10">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-purple-300 flex items-center gap-1.5">
                      <HardDrive className="w-4 h-4" />
                      <span>Повнометражні торенти (від 1 GB, без уривків):</span>
                    </h4>
                    {detailTorrents.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        Для цього релізу доступні миттєві прямі онлайн-потоки вище.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {detailTorrents.map((tor) => (
                          <div
                            key={tor.id}
                            className="p-3 rounded-xl bg-white/5 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2 text-[10px] font-bold">
                                <span className="px-1.5 py-0.5 rounded bg-purple-500/25 text-purple-300">
                                  {tor.tracker}
                                </span>
                                <span className="text-amber-300">{tor.quality}</span>
                                <span className="text-emerald-400">▲ {tor.seeds}</span>
                                <span className="text-slate-400">{tor.size}</span>
                              </div>
                              <div className="text-xs font-semibold text-white line-clamp-1">
                                {tor.title}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard.writeText(tor.magnet);
                                  setCopiedId(tor.id);
                                  setTimeout(() => setCopiedId(null), 2000);
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-white/10 text-xs font-semibold flex items-center gap-1"
                              >
                                {copiedId === tor.id ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                <span>Magnet</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openExternalDownload(tor.magnet)}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold flex items-center gap-1"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>Клієнт</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedItem(null);
                                  onPlayMedia(selectedItem, {
                                    id: `vtor-${tor.id}`,
                                    provider: 'Webtor P2P',
                                    title: `${tor.tracker} • ${tor.quality}`,
                                    type: 'torrent',
                                    audioTracks: [{ id: 'en', name: 'Original', language: 'en' }],
                                    qualities: [{ label: '1080p', url: tor.magnet }],
                                    magnet: tor.magnet,
                                    embedUrl: tor.magnet,
                                    status: 'working',
                                    servers: [
                                      {
                                        id: `vtor-${tor.id}`,
                                        name: `${tor.tracker} • ${tor.quality}`,
                                        badge: 'P2P',
                                        url: tor.magnet,
                                        mode: 'torrent',
                                        magnet: tor.magnet,
                                      },
                                    ],
                                  });
                                }}
                                className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-rose-600 to-amber-600 text-white text-xs font-bold flex items-center gap-1"
                              >
                                <Play className="w-3.5 h-3.5 fill-white" />
                                <span>Онлайн</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
