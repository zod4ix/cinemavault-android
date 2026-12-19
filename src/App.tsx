import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Header } from './components/Header';
import { HeroBanner } from './components/HeroBanner';
import { MediaRow } from './components/MediaRow';
import { UserTopRatedSection } from './components/UserTopRatedSection';
import { MediaModal } from './components/MediaModal';
import { VideoPlayer } from './components/VideoPlayer';
import { DonateModal } from './components/DonateModal';
import { WatchHistory } from './components/WatchHistory';
import { MediaCard } from './components/MediaCard';
import { FilterBar } from './components/FilterBar';
import { BottomNav } from './components/BottomNav';
import { SportsHub } from './components/SportsHub';
import { UpdateModal } from './components/UpdateModal';
import { ActorsSpotlightSection } from './components/ActorsSpotlightSection';
import { ActorModal } from './components/ActorModal';
import { AiSetupModal } from './components/AiSetupModal';
import { AiResultsModal } from './components/AiResultsModal';
import { VelvetPaywallModal } from './components/VelvetPaywallModal';
import { VelvetRoomHub } from './components/VelvetRoomHub';
import { ActorProfile } from './services/actors';
import {
  AiPlotSearchResult,
  hasConfiguredAiKey,
  looksLikePlotDescription,
  resolveMoviesByDescription,
} from './services/aiSearch';
import {
  getSavedVelvetSession,
  VelvetVipSession,
  verifyCurrentVelvetSession,
} from './services/velvetService';
import { tmdbService, CURATED_CATALOG } from './services/tmdb';
import {
  searchEverywhere,
  fetchCatalogPage,
  resolveAiSuggestionsToMedia,
  ResolvedAiSuggestionCard,
} from './services/search';
import { isRussianOrSoviet } from './services/contentFilter';
import { deduplicateMediaItems } from './services/mediaDedupe';
import { rezkaService } from './services/rezka';
import { storageService, VideoQualityPref } from './services/storage';
import { MediaItem, MediaSource, Episode, PlaybackProgress, CatalogFilter } from './types/movie';
import {
  Film,
  Heart,
  Loader2,
  PlusCircle,
  Sparkles,
  Tv,
  Download,
  ShieldCheck,
  X,
  Play,
  Radio,
  Crown,
} from 'lucide-react';
import { LanguageProvider, useLanguage } from './i18n/LanguageContext';
import { SplashScreen } from './components/SplashScreen';
import { AuthModal } from './components/AuthModal';
import { authSyncService, UserProfile, ActiveSessionState } from './services/authSync';
import { parseDeepLinkUrl, resolveDeepLinkMedia } from './services/deepLink';
import { fetchNovelties } from './services/novelties';
import {
  updaterService,
  APP_VERSION,
  UpdateInfo,
  openExternalDownload,
  subscribeApkDownloadProgress,
  ApkDownloadProgress,
} from './services/updater';
import { selfHealService, SelfHealingBoundary } from './services/selfHeal';
import { initSpatialNavigation } from './services/spatialNav';
import { reportDeviceTelemetry } from './services/telemetry';
import {
  syncDocumentProfileAttributes,
  isTvOrProjectorRemoteMode,
  shouldCardDirectPlay,
} from './services/deviceProfile';

declare global {
  interface Window {
    __cinemaHandleBack?: () => boolean;
    __cinemaHandleDeepLink?: (url: string) => void;
    __cinemaPendingDeepLink?: string;
  }
}

const MainAppContent: React.FC = () => {
  const { language, t, tg, title } = useLanguage();
  const [showSplash, setShowSplash] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<MediaItem[]>([]);
  const [isSearchingLive, setIsSearchingLive] = useState<boolean>(false);
  const [searchFocusTrigger, setSearchFocusTrigger] = useState<number>(0);

  const [filter, setFilter] = useState<CatalogFilter>({
    category: 'trending',
    genre: 'all',
    year: 'all',
    sortBy: 'popularity',
  });

  const [liveCatalogPool, setLiveCatalogPool] = useState<MediaItem[]>(CURATED_CATALOG);
  const [catalogPage, setCatalogPage] = useState<number>(1);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);

  const [isFavoritesActive, setIsFavoritesActive] = useState<boolean>(false);
  const [isSportsActive, setIsSportsActive] = useState<boolean>(false);
  const [isVelvetActive, setIsVelvetActive] = useState<boolean>(false);
  const [isVelvetPaywallOpen, setIsVelvetPaywallOpen] = useState<boolean>(false);
  const [velvetSession, setVelvetSession] = useState<VelvetVipSession | null>(() =>
    getSavedVelvetSession()
  );
  const [isDonateOpen, setIsDonateOpen] = useState<boolean>(false);
  const [isAuthOpen, setIsAuthOpen] = useState<boolean>(false);
  const [isUpdateOpen, setIsUpdateOpen] = useState<boolean>(false);
  const [isAiSetupOpen, setIsAiSetupOpen] = useState<boolean>(false);
  const [isAiResultsOpen, setIsAiResultsOpen] = useState<boolean>(false);
  const [aiResultsState, setAiResultsState] = useState<{
    query: string;
    loading: boolean;
    error?: string;
    result: AiPlotSearchResult | null;
    cards: ResolvedAiSuggestionCard[];
    topRecMedia?: MediaItem;
  }>({
    query: '',
    loading: false,
    result: null,
    cards: [],
  });
  const [aiSearchBanner, setAiSearchBanner] = useState<{
    loading: boolean;
    summary: string;
    error?: string;
  } | null>(null);
  const [selectedActor, setSelectedActor] = useState<{
    name: string;
    profile?: ActorProfile;
  } | null>(null);
  const [friendRecommendation, setFriendRecommendation] = useState<{
    senderId: string;
    senderName: string;
    movie: any;
  } | null>(null);

  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [showUpdateBanner, setShowUpdateBanner] = useState<boolean>(false);
  const [apkProgress, setApkProgress] = useState<ApkDownloadProgress>({
    status: 'idle',
    percent: 0,
    message: '',
  });

  useEffect(() => {
    return subscribeApkDownloadProgress(setApkProgress);
  }, []);

  const [authProfile, setAuthProfile] = useState<UserProfile | null>(authSyncService.getProfile());
  const [novelties, setNovelties] = useState<MediaItem[]>([]);

  const [selectedMedia, setSelectedMedia] = useState<MediaItem | null>(null);
  const [activePlayback, setActivePlayback] = useState<{
    media: MediaItem;
    source: MediaSource;
    episode?: Episode;
    quality?: VideoQualityPref;
  } | null>(null);

  const [favorites, setFavorites] = useState<MediaItem[]>([]);
  const [history, setHistory] = useState<PlaybackProgress[]>([]);
  const favoriteIdsSet = useMemo(() => new Set(favorites.map((f) => f.id.toString())), [favorites]);
  const closeMediaModal = useCallback(() => setSelectedMedia(null), []);
  const closeDonateModal = useCallback(() => setIsDonateOpen(false), []);
  const closeAuthModal = useCallback(() => setIsAuthOpen(false), []);
  const closeUpdateModal = useCallback(() => setIsUpdateOpen(false), []);
  const closeAiSetupModal = useCallback(() => setIsAiSetupOpen(false), []);
  const closeAiResultsModal = useCallback(() => setIsAiResultsOpen(false), []);
  const closeVelvetPaywall = useCallback(() => setIsVelvetPaywallOpen(false), []);
  const closeActorModal = useCallback(() => setSelectedActor(null), []);
  const closePlayerModal = useCallback(() => setActivePlayback(null), []);
  const latestSearchReqRef = useRef<number>(0);
  const latestAiReqRef = useRef<number>(0);
  const skipAutoSearchForRef = useRef<string | null>(null);
  const infiniteSentinelRef = useRef<HTMLDivElement>(null);
  const hasAutoPromptedUpdateRef = useRef<boolean>(false);

  // Initialize Self-Healing Guards, Telemetry Heartbeat, Device Profile, Strict Horizontal Viewport Lock & Smart 2D Spatial Navigation
  useEffect(() => {
    selfHealService.initGlobalGuards();
    syncDocumentProfileAttributes();
    reportDeviceTelemetry();
    const cleanupSpatial = initSpatialNavigation();
    const preventHorizontalDrift = () => {
      if (window.scrollX !== 0) window.scrollTo(0, window.scrollY);
      if (document.documentElement.scrollLeft !== 0) document.documentElement.scrollLeft = 0;
      if (document.body.scrollLeft !== 0) document.body.scrollLeft = 0;
    };
    window.addEventListener('scroll', preventHorizontalDrift, { passive: true });
    return () => {
      cleanupSpatial();
      window.removeEventListener('scroll', preventHorizontalDrift);
    };
  }, []);

  // Automatic GitHub Update Check on Startup, Foreground Resume & Periodically
  const runUpdateCheck = useCallback(async () => {
    const info = await updaterService.checkForUpdates();
    setUpdateInfo(info);
    if (info.hasUpdate && !updaterService.isDismissed(info.latestVersion)) {
      setShowUpdateBanner(true);
      if (!hasAutoPromptedUpdateRef.current) {
        hasAutoPromptedUpdateRef.current = true;
        setIsUpdateOpen(true);
      }
    }
  }, []);

  useEffect(() => {
    runUpdateCheck();
    const interval = setInterval(runUpdateCheck, 1000 * 60 * 15);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        runUpdateCheck();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', runUpdateCheck);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', runUpdateCheck);
    };
  }, [runUpdateCheck]);

  // Verify Velvet Royale VIP session silently in background
  useEffect(() => {
    verifyCurrentVelvetSession().then((sess) => {
      setVelvetSession(sess);
      if (!sess && isVelvetActive) {
        setIsVelvetActive(false);
        setIsVelvetPaywallOpen(true);
      }
    });
  }, []);

  const handleOpenVelvet = useCallback(() => {
    const sess = getSavedVelvetSession();
    setVelvetSession(sess);
    if (sess) {
      setIsVelvetActive(true);
      setIsSportsActive(false);
      setIsFavoritesActive(false);
      setSearchQuery('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setIsVelvetPaywallOpen(true);
    }
  }, []);

  // Register native Android hardware/gesture Back Button handler
  useEffect(() => {
    window.__cinemaHandleBack = () => {
      if (activePlayback) {
        if (
          typeof (window as any).__cinemaHandlePlayerBack === 'function' &&
          (window as any).__cinemaHandlePlayerBack()
        ) {
          return true;
        }
        setActivePlayback(null);
        return true;
      }
      if (selectedActor) {
        setSelectedActor(null);
        return true;
      }
      if (selectedMedia) {
        setSelectedMedia(null);
        return true;
      }
      if (isAiResultsOpen) {
        setIsAiResultsOpen(false);
        return true;
      }
      if (isAiSetupOpen) {
        setIsAiSetupOpen(false);
        return true;
      }
      if (isVelvetPaywallOpen) {
        setIsVelvetPaywallOpen(false);
        return true;
      }
      if (isUpdateOpen) {
        setIsUpdateOpen(false);
        return true;
      }
      if (isDonateOpen) {
        setIsDonateOpen(false);
        return true;
      }
      if (isAuthOpen) {
        setIsAuthOpen(false);
        return true;
      }
      if (isVelvetActive) {
        setIsVelvetActive(false);
        return true;
      }
      if (isSportsActive) {
        setIsSportsActive(false);
        return true;
      }
      if (searchQuery.trim()) {
        setSearchQuery('');
        setAiSearchBanner(null);
        return true;
      }
      if (isFavoritesActive) {
        setIsFavoritesActive(false);
        return true;
      }
      if (filter.category !== 'trending' || filter.genre !== 'all' || filter.year !== 'all') {
        setFilter({ category: 'trending', genre: 'all', year: 'all', sortBy: 'popularity' });
        return true;
      }
      return false;
    };
    return () => {
      delete window.__cinemaHandleBack;
    };
  }, [
    activePlayback,
    selectedActor,
    selectedMedia,
    isAiResultsOpen,
    isAiSetupOpen,
    isVelvetPaywallOpen,
    isUpdateOpen,
    isDonateOpen,
    isAuthOpen,
    isVelvetActive,
    isSportsActive,
    searchQuery,
    isFavoritesActive,
    filter,
  ]);

  // Load favorites, history, novelties & subscribe to cloud auth profile
  const refreshCatalogAndUserData = useCallback(() => {
    setFavorites(storageService.getFavorites());
    setHistory(storageService.getHistory());

    fetchNovelties().then((items) => {
      if (!items || items.length === 0) return;
      setNovelties(items);
      setLiveCatalogPool((prev) => {
        const merged = [...items, ...prev].filter((item) => !isRussianOrSoviet(item));
        return deduplicateMediaItems(merged);
      });
    });
  }, []);

  useEffect(() => {
    let active = true;
    refreshCatalogAndUserData();

    const unsub = authSyncService.subscribe((p) => {
      if (active) setAuthProfile(p);
    });

    const unsubData = authSyncService.subscribeDataChanges(() => {
      if (active) {
        setFavorites(storageService.getFavorites());
        setHistory(storageService.getHistory());
      }
    });

    return () => {
      active = false;
      unsub();
      unsubData();
    };
  }, [activePlayback, refreshCatalogAndUserData]);

  // Universal Deep Link Handler (handles ?cv_movie=... / cinemavault://open?... / cinemavault://sync?token=...)
  const handleIncomingDeepLink = useCallback(
    async (rawUrl: string) => {
      const parsed = parseDeepLinkUrl(rawUrl);
      if (!parsed) return;

      if (parsed.syncToken) {
        await authSyncService.linkDeviceWithSyncToken(parsed.syncToken);
        setFavorites(storageService.getFavorites());
        setHistory(storageService.getHistory());
      }

      if (parsed.id || parsed.imdb || parsed.tmdb || parsed.title) {
        const resolved = await resolveDeepLinkMedia(parsed, liveCatalogPool);
        if (resolved) {
          setShowSplash(false);
          setIsSportsActive(false);
          setIsFavoritesActive(false);
          setSelectedMedia(resolved);
        }
      }
    },
    [liveCatalogPool]
  );

  useEffect(() => {
    window.__cinemaHandleDeepLink = (url: string) => {
      handleIncomingDeepLink(url);
    };

    if (window.__cinemaPendingDeepLink) {
      const pending = window.__cinemaPendingDeepLink;
      delete window.__cinemaPendingDeepLink;
      handleIncomingDeepLink(pending);
    } else if (window.location.search && window.location.search.length > 1) {
      handleIncomingDeepLink(window.location.href);
    }

    return () => {
      delete window.__cinemaHandleDeepLink;
    };
  }, [handleIncomingDeepLink]);

  // Real-time friend recommendations listener & Smart clipboard detection
  useEffect(() => {
    const handleFriendRec = (e: any) => {
      if (e.detail?.movie) {
        setFriendRecommendation(e.detail);
      }
    };
    window.addEventListener('cinema-friend-recommendation', handleFriendRec);

    const checkClipboardForSharedMovie = async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.readText) {
          const text = await navigator.clipboard.readText();
          if (text && (text.includes('cv_movie=') || text.includes('cinemavault://open'))) {
            const lastHandled = sessionStorage.getItem('cv_last_clipboard_deeplink');
            if (lastHandled !== text) {
              sessionStorage.setItem('cv_last_clipboard_deeplink', text);
              handleIncomingDeepLink(text);
            }
          }
        }
      } catch {
        // clipboard access denied or not focused
      }
    };

    const timer = setTimeout(checkClipboardForSharedMovie, 1200);
    window.addEventListener('focus', checkClipboardForSharedMovie);

    return () => {
      window.removeEventListener('cinema-friend-recommendation', handleFriendRec);
      window.removeEventListener('focus', checkClipboardForSharedMovie);
      clearTimeout(timer);
    };
  }, [handleIncomingDeepLink]);

  // Initial background fetch of extra live catalog items (movies, series, anime, classics)
  useEffect(() => {
    let active = true;
    Promise.all([
      fetchCatalogPage('movies', 1),
      fetchCatalogPage('series', 1),
      fetchCatalogPage('anime', 1),
      fetchCatalogPage('classic', 1),
    ]).then(([movies, series, anime, classics]) => {
      if (!active) return;
      setLiveCatalogPool((prev) => {
        const merged = [...prev, ...movies, ...series, ...anime, ...classics].filter(
          (item) => !isRussianOrSoviet(item)
        );
        return deduplicateMediaItems(merged);
      });
    });
    return () => {
      active = false;
    };
  }, []);

  // Live Multi-Engine Search with progressive partial emissions
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      setIsSearchingLive(false);
      return;
    }

    if (skipAutoSearchForRef.current === q) {
      skipAutoSearchForRef.current = null;
      return;
    }

    const reqId = ++latestSearchReqRef.current;
    setIsSearchingLive(true);

    searchEverywhere(
      q,
      (partial) => {
        if (latestSearchReqRef.current === reqId) {
          setSearchResults(partial);
        }
      },
      () => latestSearchReqRef.current === reqId
    ).finally(() => {
      if (latestSearchReqRef.current === reqId) {
        setIsSearchingLive(false);
      }
    });
  }, [searchQuery]);

  const runAiPlotSearch = useCallback(
    async (clean: string) => {
      if (!hasConfiguredAiKey()) {
        setIsAiSetupOpen(true);
        return;
      }
      const aiReqId = ++latestAiReqRef.current;
      const reqId = ++latestSearchReqRef.current;
      skipAutoSearchForRef.current = clean;
      setSearchQuery(clean);
      setIsSportsActive(false);
      setIsVelvetActive(false);
      setIsFavoritesActive(false);
      setIsSearchingLive(true);
      setIsAiResultsOpen(true);
      setAiResultsState({
        query: clean,
        loading: true,
        result: null,
        cards: [],
      });
      setAiSearchBanner({ loading: true, summary: 'ШІ аналізує запит та збирає факти...' });
      try {
        const aiRes = await resolveMoviesByDescription(clean, language);
        if (latestAiReqRef.current !== aiReqId) return;

        const resolved = await resolveAiSuggestionsToMedia(
          aiRes.suggestions,
          aiRes.featuredActors || [],
          {
            rawQuery: clean,
            actorEnglishName: aiRes.actorInfo?.englishName,
            isActorQuery: aiRes.queryType === 'actor',
            topRecommendation: aiRes.topRecommendation,
            isCurrent: () => latestAiReqRef.current === aiReqId,
          }
        );
        if (latestAiReqRef.current !== aiReqId) return;

        setAiResultsState({
          query: clean,
          loading: false,
          result: aiRes,
          cards: resolved.cards,
          topRecMedia: resolved.topRecMedia,
        });
        setAiSearchBanner({
          loading: false,
          summary: aiRes.summary || 'Результати ШІ-підбору та факти про зйомки готові:',
        });
        if (latestSearchReqRef.current === reqId) {
          setSearchResults(resolved.allMedia);
        }
      } catch (err: any) {
        if (latestAiReqRef.current === aiReqId) {
          const errMsg = err?.message || 'Помилка ШІ-пошуку. Перевірте API ключ.';
          setAiResultsState({
            query: clean,
            loading: false,
            error: errMsg,
            result: null,
            cards: [],
          });
          setAiSearchBanner({
            loading: false,
            summary: '',
            error: errMsg,
          });
        }
      } finally {
        if (latestSearchReqRef.current === reqId) {
          setIsSearchingLive(false);
        }
      }
    },
    [language]
  );

  const handleSearchSubmit = async (q: string) => {
    const clean = q.trim();
    if (!clean) return;
    setIsSportsActive(false);
    setIsVelvetActive(false);
    setAiSearchBanner(null);

    // Instant Quick Code or Deep Link detection
    if (
      clean.startsWith('cinemavault://') ||
      clean.includes('cv_movie=') ||
      clean.startsWith('tt') ||
      clean.startsWith('CV-')
    ) {
      const parsed = parseDeepLinkUrl(clean) || { id: clean, imdb: clean.startsWith('tt') ? clean : undefined };
      const resolved = await resolveDeepLinkMedia(parsed, liveCatalogPool);
      if (resolved) {
        setSelectedMedia(resolved);
        return;
      }
    }

    if (looksLikePlotDescription(clean) && hasConfiguredAiKey()) {
      await runAiPlotSearch(clean);
      return;
    }

    skipAutoSearchForRef.current = clean;
    setSearchQuery(clean);
    const reqId = ++latestSearchReqRef.current;
    setIsSearchingLive(true);
    const found = await searchEverywhere(
      clean,
      (partial) => {
        if (latestSearchReqRef.current === reqId) {
          setSearchResults(partial);
        }
      },
      () => latestSearchReqRef.current === reqId
    );
    if (latestSearchReqRef.current === reqId) {
      setIsSearchingLive(false);
      // 100% fallback: if regular search returned empty and AI key is configured, auto-resolve with AI!
      if (found.length === 0 && hasConfiguredAiKey()) {
        await runAiPlotSearch(clean);
      }
    }
  };

  const handleLoadMoreCatalog = useCallback(async () => {
    if (isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      const nextPage = catalogPage + 1;
      const moreItems = await fetchCatalogPage(filter.category, nextPage, filter.genre);
      if (moreItems.length > 0) {
        setLiveCatalogPool((prev) => {
          const merged = [...prev, ...moreItems].filter((item) => !isRussianOrSoviet(item));
          return deduplicateMediaItems(merged);
        });
      }
      setCatalogPage(nextPage);
    } finally {
      setIsLoadingMore(false);
    }
  }, [isLoadingMore, catalogPage, filter.category, filter.genre]);

  // Infinite Library Auto-Loader via IntersectionObserver
  useEffect(() => {
    const sentinel = infiniteSentinelRef.current;
    if (!sentinel || isSportsActive || isFavoritesActive || Boolean(searchQuery.trim())) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isLoadingMore && catalogPage < 18) {
          handleLoadMoreCatalog();
        }
      },
      { rootMargin: '600px' }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    isSportsActive,
    isFavoritesActive,
    searchQuery,
    isLoadingMore,
    catalogPage,
    handleLoadMoreCatalog,
  ]);

  const handleToggleFavorite = (media: MediaItem) => {
    storageService.toggleFavorite(media);
    setFavorites(storageService.getFavorites());
  };

  const handlePlayMedia = (media: MediaItem, episode?: Episode) => {
    setSelectedMedia(media);
    const syncSources = rezkaService.buildSourcesSync(
      media,
      episode?.seasonNumber,
      episode?.episodeNumber,
      language
    );
    if (syncSources.length > 0) {
      setActivePlayback({
        media,
        source: syncSources[0],
        episode,
        quality: storageService.getSettings().defaultQuality || 'auto',
      });
    }
  };

  const handleResumePlayback = (prog: PlaybackProgress) => {
    const media = tmdbService.getItemById(prog.mediaId) || prog.mediaSnapshot;
    if (media) {
      setSelectedMedia(media);
      if (isTvOrProjectorRemoteMode() && !shouldCardDirectPlay()) {
        return;
      }
      const syncSources = rezkaService.buildSourcesSync(
        media,
        prog.seasonNumber,
        prog.episodeNumber,
        language
      );
      if (syncSources.length > 0) {
        setActivePlayback({
          media,
          source: syncSources[0],
          quality: storageService.getSettings().defaultQuality || 'auto',
          episode: prog.episodeNumber
            ? {
                id:
                  prog.episodeId ||
                  `${prog.mediaId}-s${prog.seasonNumber}e${prog.episodeNumber}`,
                seasonNumber: prog.seasonNumber || 1,
                episodeNumber: prog.episodeNumber,
                title: `${t('episodeWord')} ${prog.episodeNumber}`,
              }
            : undefined,
        });
      }
    }
  };

  const cleanHomePool: MediaItem[] = useMemo(() => {
    return deduplicateMediaItems(liveCatalogPool.filter((i) => !isRussianOrSoviet(i)));
  }, [liveCatalogPool]);
  const heroCarouselItems =
    novelties.length > 0 ? novelties.slice(0, 10) : cleanHomePool.slice(0, 10);
  const filteredCatalog = tmdbService.filterAndSort(cleanHomePool, filter);
  const isCustomFilterActive =
    filter.category !== 'trending' ||
    filter.genre !== 'all' ||
    filter.year !== 'all' ||
    filter.sortBy !== 'popularity';

  const getCategoryTitle = () => {
    switch (filter.category) {
      case 'movies':
        return t('movies');
      case 'series':
        return t('series');
      case 'cartoons':
        return t('cartoons');
      case 'anime':
        return t('anime');
      case 'classic':
        return t('classicRow');
      case '4k':
        return t('hdr4k');
      case 'ukrainian':
        return t('ukrainianRow');
      default:
        return t('allTrends');
    }
  };

  return (
    <div className="min-h-dvh w-full max-w-full overflow-x-hidden bg-[#07090e] text-slate-100 flex flex-col selection:bg-red-600 selection:text-white pb-20 md:pb-0">
      {/* Animated Startup Splash Screen */}
      {showSplash && <SplashScreen onFinish={() => setShowSplash(false)} />}

      {/* GitHub Update Notification Toast Banner */}
      {showUpdateBanner && updateInfo?.hasUpdate && (
        <div className="bg-gradient-to-r from-amber-600 via-red-600 to-rose-700 text-white px-4 py-2.5 shadow-xl z-50">
          <div className="max-w-[1700px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            <div className="flex items-center gap-2 font-extrabold">
              <Sparkles className="w-4 h-4 shrink-0 animate-spin" />
              <span>
                {apkProgress.status !== 'idle' ? (
                  apkProgress.message
                ) : (
                  <>
                    {t('updateAvailableToast')} Нова версія <strong>v{updateInfo.latestVersion}</strong> вже на GitHub!
                  </>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2" data-nav-row="update-toast">
              <button
                tabIndex={0}
                disabled={apkProgress.status === 'downloading' || apkProgress.status === 'installing'}
                onClick={() =>
                  openExternalDownload(
                    (window as any).AndroidCinemaBridge?.isDesktop
                      ? updateInfo.winDownloadUrl || updateInfo.apkDownloadUrl
                      : updateInfo.apkDownloadUrl
                  )
                }
                className="px-3 py-1 rounded-lg bg-white text-slate-950 font-black text-xs flex items-center gap-1 shadow hover:bg-amber-100 disabled:opacity-75 transition-colors tv-btn-focus focus:outline-none"
              >
                <Download className={`w-3.5 h-3.5 ${apkProgress.status === 'downloading' ? 'animate-bounce' : ''}`} />
                <span>
                  {apkProgress.status === 'downloading'
                    ? `${apkProgress.percent}%`
                    : t('updateBtn')}
                </span>
              </button>
              <button
                tabIndex={0}
                onClick={() => setIsUpdateOpen(true)}
                className="px-2.5 py-1 rounded-lg bg-black/30 hover:bg-black/50 text-white font-bold text-xs tv-btn-focus focus:outline-none"
              >
                Деталі
              </button>
              <button
                tabIndex={0}
                onClick={() => {
                  updaterService.dismissVersion(updateInfo.latestVersion);
                  setShowUpdateBanner(false);
                }}
                className="p-1 rounded-lg hover:bg-black/30 text-white/80 hover:text-white tv-btn-focus focus:outline-none"
                aria-label="Закрити повідомлення"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <Header
        searchQuery={searchQuery}
        onSearchChange={(q) => {
          setSearchQuery(q);
          if (!q.trim()) setAiSearchBanner(null);
          if (isFavoritesActive) setIsFavoritesActive(false);
          if (q.trim() && isSportsActive) setIsSportsActive(false);
          if (q.trim() && isVelvetActive) setIsVelvetActive(false);
        }}
        onSearchSubmit={handleSearchSubmit}
        isSearchingLive={isSearchingLive}
        quickSuggestions={searchResults}
        onSelectMedia={setSelectedMedia}
        selectedCategory={filter.category}
        onSelectCategory={(cat) => {
          if (cat === 'velvet') {
            handleOpenVelvet();
            return;
          }
          if (cat === 'sports') {
            setIsSportsActive(true);
            setIsVelvetActive(false);
            setIsFavoritesActive(false);
            setSearchQuery('');
            return;
          }
          setFilter((prev) => ({ ...prev, category: cat }));
          setSearchQuery('');
          setAiSearchBanner(null);
          setIsFavoritesActive(false);
          setIsSportsActive(false);
          setIsVelvetActive(false);
        }}
        onOpenDonate={() => setIsDonateOpen(true)}
        onOpenAuth={() => setIsAuthOpen(true)}
        authProfile={authProfile}
        favoritesCount={favorites.length}
        onOpenFavorites={() => {
          setIsFavoritesActive(!isFavoritesActive);
          setIsSportsActive(false);
          setIsVelvetActive(false);
          setSearchQuery('');
        }}
        isFavoritesActive={isFavoritesActive}
        isSportsActive={isSportsActive}
        onOpenSports={() => {
          setIsSportsActive(true);
          setIsVelvetActive(false);
          setIsFavoritesActive(false);
          setSearchQuery('');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        isVelvetActive={isVelvetActive}
        onOpenVelvet={handleOpenVelvet}
        onOpenAiSetup={() => setIsAiSetupOpen(true)}
        onAiSearchSubmit={(q) => runAiPlotSearch(q)}
        onOpenUpdate={() => setIsUpdateOpen(true)}
        hasAppUpdate={Boolean(updateInfo?.hasUpdate)}
        focusTrigger={searchFocusTrigger}
      />

      {/* Main Content */}
      <main className="flex-1 w-full max-w-full overflow-x-hidden pb-10">
        {/* 0a. DEDICATED VELVET ROYALE 18+ VIP ROOM */}
        {isVelvetActive && velvetSession ? (
          <VelvetRoomHub
            session={velvetSession}
            onBackHome={() => setIsVelvetActive(false)}
            onSessionCleared={() => {
              setVelvetSession(null);
              setIsVelvetActive(false);
            }}
            onPlayMedia={(media, source) => {
              setActivePlayback({
                media,
                source,
                quality: storageService.getSettings().defaultQuality || 'auto',
              });
            }}
          />
        ) : /* 0b. DEDICATED LIVE SPORTS HUB VIEW */
        isSportsActive ? (
          <SportsHub onBackHome={() => setIsSportsActive(false)} />
        ) : searchQuery.trim() ? (
          /* 1. LIVE SEARCH VIEW */
          <div className="max-w-[1700px] mx-auto px-3.5 sm:px-6 lg:px-8 xl:px-12 pt-4 sm:pt-6 space-y-5 tv-safe-container">
            {aiSearchBanner && (
              <div className="p-3.5 rounded-2xl bg-gradient-to-r from-purple-950/80 via-[#15102b] to-pink-950/70 border border-purple-400/40 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm">
                <div className="flex items-center gap-2.5 min-w-0">
                  {aiSearchBanner.loading ? (
                    <Loader2 className="w-4 h-4 text-purple-300 animate-spin shrink-0" />
                  ) : (
                    <Sparkles className="w-4 h-4 text-purple-300 shrink-0" />
                  )}
                  <span className="text-purple-100 font-semibold">
                    {aiSearchBanner.error || aiSearchBanner.summary}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  {aiResultsState.result && (
                    <button
                      type="button"
                      onClick={() => setIsAiResultsOpen(true)}
                      className="px-3 py-1 rounded-xl bg-purple-600/40 hover:bg-purple-600/60 border border-purple-400/50 text-white text-[11px] font-bold transition-colors"
                    >
                      ✨ ШІ-енциклопедія ({aiResultsState.cards.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsAiSetupOpen(true)}
                    className="text-[11px] font-bold text-amber-300 hover:underline shrink-0"
                  >
                    Налаштування ШІ
                  </button>
                </div>
              </div>
            )}
            <FilterBar
              filter={filter}
              onChange={(upd) => setFilter((prev) => ({ ...prev, ...upd }))}
              totalCount={searchResults.length}
              onQuickSearch={(term) => setSearchQuery(term)}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-base sm:text-2xl font-bold text-white">
                  {t('searchResultsFor')}{' '}
                  <span className="text-red-500 font-extrabold">«{searchQuery}»</span>
                </h2>
                {isSearchingLive && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300 text-xs font-semibold">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> {t('searchingAllDbs')}
                  </span>
                )}
              </div>
              <span className="text-xs text-slate-400">
                {searchResults.length} {t('found')}
              </span>
            </div>

            {searchResults.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 3xl:grid-cols-8 gap-3 sm:gap-5">
                {searchResults.map((item) => (
                  <MediaCard
                    key={item.id}
                    media={item}
                    onClick={setSelectedMedia}
                    onPlay={handlePlayMedia}
                    isFavorite={favorites.some((f) => f.id.toString() === item.id.toString())}
                    onToggleFavorite={handleToggleFavorite}
                  />
                ))}
              </div>
            ) : isSearchingLive ? (
              <div className="py-20 text-center space-y-3">
                <Loader2 className="w-10 h-10 text-red-500 animate-spin mx-auto" />
                <p className="text-slate-300 text-sm font-medium px-4">{t('searchingLong')}</p>
              </div>
            ) : (
              <div className="py-16 text-center space-y-3">
                <Film className="w-12 h-12 text-slate-600 mx-auto" />
                <p className="text-slate-400 text-sm">{t('nothingFound')}</p>
              </div>
            )}
          </div>
        ) : isFavoritesActive ? (
          /* 2. FAVORITES VIEW */
          <div className="max-w-[1700px] mx-auto px-3.5 sm:px-6 lg:px-8 xl:px-12 pt-6 tv-safe-container">
            <div className="flex items-center gap-2 mb-5">
              <Heart className="w-6 h-6 text-red-500 fill-red-500" />
              <h2 className="text-xl sm:text-2xl font-bold text-white">{t('savedTitle')}</h2>
            </div>

            {favorites.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 3xl:grid-cols-8 gap-3 sm:gap-5">
                {favorites.map((item) => (
                  <MediaCard
                    key={item.id}
                    media={item}
                    onClick={setSelectedMedia}
                    onPlay={handlePlayMedia}
                    isFavorite={true}
                    onToggleFavorite={handleToggleFavorite}
                  />
                ))}
              </div>
            ) : (
              <div className="py-20 text-center space-y-3">
                <Heart className="w-12 h-12 text-slate-600 mx-auto" />
                <p className="text-slate-400 text-sm">{t('emptyFavorites')}</p>
              </div>
            )}
          </div>
        ) : isCustomFilterActive ? (
          /* 3. CATEGORY / FILTERED CATALOG GRID VIEW */
          <div className="max-w-[1700px] mx-auto px-3.5 sm:px-6 lg:px-8 xl:px-12 pt-5 space-y-5 tv-safe-container">
            <FilterBar
              filter={filter}
              onChange={(upd) => setFilter((prev) => ({ ...prev, ...upd }))}
              totalCount={filteredCatalog.length}
              onQuickSearch={(term) => setSearchQuery(term)}
            />

            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg sm:text-2xl font-extrabold text-white flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-amber-400 shrink-0" />
                <span>{getCategoryTitle()}</span>
                {filter.genre !== 'all' && (
                  <span className="text-red-500 text-sm sm:text-xl">• {tg(filter.genre)}</span>
                )}
              </h2>

              <button
                onClick={() =>
                  setFilter({
                    category: 'trending',
                    genre: 'all',
                    year: 'all',
                    sortBy: 'popularity',
                  })
                }
                tabIndex={0}
                className="text-xs text-slate-400 hover:text-white underline shrink-0 tv-btn-focus focus:outline-none p-1 rounded"
              >
                {t('resetFilters')}
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 3xl:grid-cols-8 gap-3 sm:gap-5">
              {filteredCatalog.map((item) => (
                <MediaCard
                  key={item.id}
                  media={item}
                  onClick={setSelectedMedia}
                  onPlay={handlePlayMedia}
                  isFavorite={favorites.some((f) => f.id.toString() === item.id.toString())}
                  onToggleFavorite={handleToggleFavorite}
                />
              ))}
            </div>

            {/* Infinite Scroll Sentinel + Manual Load More Button */}
            <div ref={infiniteSentinelRef} className="pt-4 flex justify-center">
              <button
                onClick={handleLoadMoreCatalog}
                disabled={isLoadingMore}
                tabIndex={0}
                className="px-5 py-3 rounded-2xl bg-white/10 hover:bg-red-600 text-white font-bold text-xs sm:text-sm flex items-center gap-2 border border-white/15 transition-all active:scale-95 tv-btn-focus focus:outline-none"
              >
                {isLoadingMore ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t('loadingMore')}</span>
                  </>
                ) : (
                  <>
                    <PlusCircle className="w-4 h-4" />
                    <span>{t('loadMore')}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          /* 4. HOME DISCOVERY VIEW */
          <>
            {/* Hero Carousel Banner */}
            <HeroBanner
              items={heroCarouselItems}
              paused={Boolean(selectedMedia || activePlayback || isAuthOpen || isDonateOpen || isUpdateOpen)}
              onPlay={handlePlayMedia}
              onOpenDetails={setSelectedMedia}
              favoriteIds={favoriteIdsSet}
              onToggleFavorite={handleToggleFavorite}
            />

            {/* Interactive Filter & Quick Search Bar right on Home Page */}
            <div className="max-w-[1700px] mx-auto px-3.5 sm:px-6 lg:px-8 mt-4 sm:mt-6 tv-safe-container">
              <FilterBar
                filter={filter}
                onChange={(upd) => setFilter((prev) => ({ ...prev, ...upd }))}
                totalCount={cleanHomePool.length}
                onQuickSearch={(term) => setSearchQuery(term)}
              />
            </div>

            {/* Live Sports Arena Quick Promo Banner on Home Page */}
            <div className="max-w-[1700px] mx-auto px-3.5 sm:px-6 lg:px-8 mt-5 tv-safe-container">
              <div
                tabIndex={0}
                role="button"
                onClick={() => {
                  setIsSportsActive(true);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setIsSportsActive(true);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                }}
                className="group relative rounded-2xl bg-gradient-to-r from-emerald-950/80 via-[#0d192b] to-blue-950/80 border border-emerald-500/35 hover:border-emerald-400 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer shadow-xl transition-all tv-card-focus focus:outline-none"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-red-600 text-white flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                      LIVE TРАНСЛЯЦІЇ 24/7
                    </span>
                    <span className="text-xs font-extrabold text-emerald-400">
                      🏆 Ліга Чемпіонів • 🏀 НБА • 🏈 НФЛ • 🥊 Бокс • 🏎️ Формула 1 • 🎾 Теніс
                    </span>
                  </div>
                  <h3 className="text-base sm:text-xl font-black text-white group-hover:text-emerald-300 transition-colors">
                    Спорт-Онлайн: безкоштовний сканер прямих трансляцій 1080p FHD, прямий HLS-ефір, хайлайти та повні записи матчів 24/7
                  </h3>
                </div>

                <div className="px-5 py-2.5 rounded-xl bg-emerald-600 group-hover:bg-emerald-500 text-white font-black text-xs sm:text-sm flex items-center gap-2 shrink-0 self-start sm:self-center shadow-lg shadow-emerald-600/30">
                  <Tv className="w-4 h-4" />
                  <span>Відкрити Спорт Live</span>
                  <Play className="w-3.5 h-3.5 fill-white" />
                </div>
              </div>
            </div>

            {/* VIP Velvet Royale 18+ Promo Banner ("Casino inside Cinema") */}
            <div className="max-w-[1700px] mx-auto px-3.5 sm:px-6 lg:px-8 mt-4 tv-safe-container">
              <div
                tabIndex={0}
                role="button"
                onClick={handleOpenVelvet}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleOpenVelvet();
                  }
                }}
                className="group relative rounded-2xl bg-gradient-to-r from-[#240612] via-[#13060c] to-[#241407] border border-amber-500/40 hover:border-amber-400 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer shadow-xl transition-all tv-card-focus focus:outline-none"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-gradient-to-r from-amber-500 to-rose-600 text-white flex items-center gap-1">
                      <Crown className="w-3 h-3" />
                      VIP КІНОЗАЛ 18+
                    </span>
                    <span className="text-xs font-extrabold text-amber-300">
                      👑 Закритий VIP Кінозал • Повні картини 4K/HD • Анімація 18+ • Прямі потоки
                    </span>
                  </div>
                  <h3 className="text-sm sm:text-lg font-black text-white group-hover:text-amber-200 transition-colors">
                    {velvetSession
                      ? `Вхід відкрито (${velvetSession.isPerpetual ? 'Вічний VIP' : `залишилось ${velvetSession.daysRemaining} дн.`}) — перейти в VIP Кінозал`
                      : 'Приватний VIP Кінозал: повнометражні 18+ картини, новинки, мультики та пошук по базі (2 міс. $10 / рік $50)'}
                  </h3>
                </div>

                <div className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 group-hover:from-amber-400 group-hover:to-yellow-400 text-slate-950 font-black text-xs sm:text-sm flex items-center gap-2 shrink-0 self-start sm:self-center shadow-lg shadow-amber-500/25">
                  <Crown className="w-4 h-4" />
                  <span>{velvetSession ? 'Увійти в VIP Кінозал' : 'Відкрити VIP Кінозал'}</span>
                </div>
              </div>
            </div>

            {/* Watch History */}
            <WatchHistory history={history} onPlayItem={handleResumePlayback} />

            {/* Movie Stars & Actors Spotlight Row (clickable actor cards!) */}
            <ActorsSpotlightSection
              catalogPool={cleanHomePool}
              onSelectActor={(actorName, profile) => setSelectedActor({ name: actorName, profile })}
            />

            {/* Novelties Row */}
            {novelties.length > 0 && (
              <div className="pt-1">
                <MediaRow
                  title={t('noveltiesRow')}
                  badge={t('noveltiesBadge')}
                  items={novelties}
                  onSelectMedia={setSelectedMedia}
                  onPlayMedia={handlePlayMedia}
                  favorites={favorites}
                  onToggleFavorite={handleToggleFavorite}
                />
              </div>
            )}

            {/* 🏆 НАРОДНИЙ РЕЙТИНГ: ТОП ВИБІР ГЛЯДАЧІВ (Увесь час / Рік / Місяць / Тиждень) */}
            <UserTopRatedSection
              items={cleanHomePool}
              onSelectMedia={setSelectedMedia}
              onPlayMedia={handlePlayMedia}
              favorites={favorites}
              onToggleFavorite={handleToggleFavorite}
            />

            {/* Curated + Live Media Carousels */}
            <div className="space-y-3 sm:space-y-4">
              <MediaRow
                title={t('trendingRow')}
                badge={t('trendingBadge')}
                items={cleanHomePool.slice(0, 20)}
                onSelectMedia={setSelectedMedia}
                onPlayMedia={handlePlayMedia}
                favorites={favorites}
                onToggleFavorite={handleToggleFavorite}
              />

              <MediaRow
                title={t('ukrainianRow')}
                badge={t('ukrainianBadge')}
                items={cleanHomePool
                  .filter((i) => i.genres.includes('Українське кіно') || i.hasUkrainianAudio)
                  .slice(0, 20)}
                onSelectMedia={setSelectedMedia}
                onPlayMedia={handlePlayMedia}
                favorites={favorites}
                onToggleFavorite={handleToggleFavorite}
              />

              <MediaRow
                title={t('seriesRow')}
                badge={t('seriesBadge')}
                items={cleanHomePool.filter((i) => i.mediaType === 'tv').slice(0, 20)}
                onSelectMedia={setSelectedMedia}
                onPlayMedia={handlePlayMedia}
                favorites={favorites}
                onToggleFavorite={handleToggleFavorite}
              />

              <MediaRow
                title={t('hdrRow')}
                badge={t('hdrBadge')}
                items={cleanHomePool.filter((i) => i.quality === '4K HDR').slice(0, 20)}
                onSelectMedia={setSelectedMedia}
                onPlayMedia={handlePlayMedia}
                favorites={favorites}
                onToggleFavorite={handleToggleFavorite}
              />

              <MediaRow
                title={t('cartoonsRow')}
                badge={t('cartoonsBadge')}
                items={cleanHomePool.filter((i) => i.mediaType === 'cartoon').slice(0, 20)}
                onSelectMedia={setSelectedMedia}
                onPlayMedia={handlePlayMedia}
                favorites={favorites}
                onToggleFavorite={handleToggleFavorite}
              />

              <MediaRow
                title={t('animeRow')}
                badge={t('animeBadge')}
                items={cleanHomePool.filter((i) => i.mediaType === 'anime').slice(0, 20)}
                onSelectMedia={setSelectedMedia}
                onPlayMedia={handlePlayMedia}
                favorites={favorites}
                onToggleFavorite={handleToggleFavorite}
              />

              {/* Classic Movies & Animation Carousel (< 2012) */}
              <MediaRow
                title={t('classicRow')}
                badge={t('classicBadge')}
                items={cleanHomePool.filter((i) => i.year < 2012).slice(0, 20)}
                onSelectMedia={setSelectedMedia}
                onPlayMedia={handlePlayMedia}
                favorites={favorites}
                onToggleFavorite={handleToggleFavorite}
              />
            </div>

            {/* ========================================================
                INFINITE AUTO-UPDATING LIBRARY FEED ON HOME PAGE
                ======================================================== */}
            <section className="max-w-[1700px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-4 tv-safe-container">
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-6">
                <div>
                  <h2 className="text-lg sm:text-2xl font-black text-white flex items-center gap-2">
                    <span>{t('infiniteCatalogTitle')}</span>
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-red-600/20 text-red-400 border border-red-500/30 font-bold">
                      {cleanHomePool.length}+ тайтлів
                    </span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">{t('infiniteCatalogSubtitle')}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 3xl:grid-cols-8 gap-3 sm:gap-5">
                {cleanHomePool.slice(12).map((item) => (
                  <MediaCard
                    key={`inf-${item.id}`}
                    media={item}
                    onClick={setSelectedMedia}
                    onPlay={handlePlayMedia}
                    isFavorite={favorites.some((f) => f.id.toString() === item.id.toString())}
                    onToggleFavorite={handleToggleFavorite}
                  />
                ))}
              </div>

              {/* Infinite Scroll Sentinel */}
              <div ref={infiniteSentinelRef} className="pt-6 flex justify-center">
                <button
                  onClick={handleLoadMoreCatalog}
                  disabled={isLoadingMore}
                  tabIndex={0}
                  className="px-6 py-3 rounded-2xl bg-white/10 hover:bg-red-600 text-white font-bold text-xs sm:text-sm flex items-center gap-2 border border-white/15 transition-all active:scale-95 tv-btn-focus focus:outline-none"
                >
                  {isLoadingMore ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-red-500" />
                      <span>{t('loadingMore')}</span>
                    </>
                  ) : (
                    <>
                      <PlusCircle className="w-4 h-4" />
                      <span>{t('loadMore')}</span>
                    </>
                  )}
                </button>
              </div>
            </section>
          </>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-white/10 bg-[#05070a] py-6 text-center text-xs text-slate-500">
        <div className="max-w-[1700px] mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="flex flex-wrap items-center justify-center gap-1.5 font-medium text-slate-400">
            <span>CinemaVault PRO v{APP_VERSION}</span> •{' '}
            <span className="text-amber-400/90 font-bold">
              Smart TV, Air Mouse, Remote D-Pad & Live Sports Edition
            </span>{' '}
            • <span>{t('footerLine')}</span> • <span>🍿 4K HDR & P2P</span>
          </p>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsUpdateOpen(true)}
              tabIndex={0}
              className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-emerald-400 font-bold text-xs flex items-center gap-1.5 border border-white/10 transition-colors tv-btn-focus focus:outline-none"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Оновлення APK & Самовідновлення</span>
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile & Small Tablet Bottom Navigation */}
      <BottomNav
        selectedCategory={filter.category}
        isFavoritesActive={isFavoritesActive}
        isSearchActive={Boolean(searchQuery.trim())}
        isSportsActive={isSportsActive}
        favoritesCount={favorites.length}
        onSelectCategory={(cat) => {
          setFilter((prev) => ({ ...prev, category: cat }));
          setSearchQuery('');
          setIsFavoritesActive(false);
          setIsSportsActive(false);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenSearch={() => {
          setIsFavoritesActive(false);
          setIsSportsActive(false);
          window.scrollTo({ top: 0, behavior: 'smooth' });
          setSearchFocusTrigger((c) => c + 1);
        }}
        onOpenFavorites={() => {
          setIsFavoritesActive(!isFavoritesActive);
          setIsSportsActive(false);
          setSearchQuery('');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenSports={() => {
          setIsSportsActive(true);
          setIsFavoritesActive(false);
          setSearchQuery('');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenDonate={() => setIsDonateOpen(true)}
      />

      {/* Modals & Fullscreen Player */}
      <MediaModal
        media={selectedMedia}
        isSuspended={Boolean(activePlayback)}
        onClose={closeMediaModal}
        onSelectMedia={(item) => setSelectedMedia(item)}
        onSelectActor={(actorName, profile) => setSelectedActor({ name: actorName, profile })}
        favorites={favorites}
        onPlayOnline={(media, src, ep, q) => {
          setSelectedMedia(media);
          setActivePlayback({
            media,
            source: src,
            episode: ep,
            quality: q || storageService.getSettings().defaultQuality || 'auto',
          });
        }}
        isFavorite={
          selectedMedia
            ? favorites.some((f) => f.id.toString() === selectedMedia.id.toString())
            : false
        }
        onToggleFavorite={handleToggleFavorite}
      />

      {activePlayback && (
        <VideoPlayer
          media={activePlayback.media}
          title={title(activePlayback.media)}
          subtitle={
            activePlayback.episode
              ? `${activePlayback.episode.seasonNumber} ${t('seasonAbbr')} • ${activePlayback.episode.episodeNumber} ${t('episodeAbbr')}: ${activePlayback.episode.title}`
              : undefined
          }
          qualities={activePlayback.source.qualities}
          audioTracks={activePlayback.source.audioTracks}
          embedUrl={activePlayback.source.embedUrl}
          servers={activePlayback.source.servers}
          initialMode={
            activePlayback.source.type === 'torrent'
              ? 'torrent'
              : activePlayback.source.type === 'online'
                ? 'native'
                : activePlayback.source.type === 'trailer'
                  ? 'trailer'
                  : 'embed'
          }
          initialQuality={activePlayback.quality}
          magnet={activePlayback.source.magnet}
          onClose={closePlayerModal}
          episodeId={activePlayback.episode?.id}
          seasonNumber={activePlayback.episode?.seasonNumber}
          episodeNumber={activePlayback.episode?.episodeNumber}
        />
      )}

      <DonateModal isOpen={isDonateOpen} onClose={closeDonateModal} />

      <ActorModal
        actorName={selectedActor?.name || null}
        initialProfile={selectedActor?.profile}
        onClose={closeActorModal}
        onSelectMedia={(item) => setSelectedMedia(item)}
        onPlayMedia={(item) => handlePlayMedia(item)}
        favorites={favorites}
        onToggleFavorite={handleToggleFavorite}
      />

      <AiSetupModal
        isOpen={isAiSetupOpen}
        onClose={closeAiSetupModal}
        onConfigured={() => {
          if (searchQuery.trim() && looksLikePlotDescription(searchQuery)) {
            runAiPlotSearch(searchQuery.trim());
          }
        }}
      />

      <AiResultsModal
        isOpen={isAiResultsOpen}
        query={aiResultsState.query}
        loading={aiResultsState.loading}
        error={aiResultsState.error}
        result={aiResultsState.result}
        cards={aiResultsState.cards}
        topRecMedia={aiResultsState.topRecMedia}
        onClose={closeAiResultsModal}
        onSelectMedia={(media) => {
          setIsAiResultsOpen(false);
          setSelectedMedia(media);
        }}
        onPlayMedia={(media) => {
          setIsAiResultsOpen(false);
          handlePlayMedia(media);
        }}
        onSelectActor={(actorName) => {
          setIsAiResultsOpen(false);
          setSelectedActor({ name: actorName });
        }}
        onRunFollowUp={(q) => runAiPlotSearch(q)}
        onOpenAiSetup={() => {
          setIsAiResultsOpen(false);
          setIsAiSetupOpen(true);
        }}
      />

      <VelvetPaywallModal
        isOpen={isVelvetPaywallOpen}
        onClose={closeVelvetPaywall}
        onUnlocked={(sess) => {
          setVelvetSession(sess);
          setIsVelvetPaywallOpen(false);
          setIsVelvetActive(true);
          setIsSportsActive(false);
          setIsFavoritesActive(false);
          setSearchQuery('');
        }}
      />

      {/* Cloud Profile & Cross-Device Sync Modal */}
      <AuthModal
        isOpen={isAuthOpen}
        onClose={closeAuthModal}
        onDataSync={() => {
          setFavorites(storageService.getFavorites());
          setHistory(storageService.getHistory());
        }}
        onResumeRemoteSession={(session: ActiveSessionState) => {
          handleResumePlayback({
            mediaId: session.mediaId,
            mediaSnapshot: session.mediaSnapshot,
            title: session.title,
            posterPath: session.posterPath,
            currentTime: session.currentTime,
            duration: session.duration,
            lastUpdated: session.updatedAt,
            episodeId: session.episodeId,
            seasonNumber: session.seasonNumber,
            episodeNumber: session.episodeNumber,
            serverId: session.serverId,
          });
        }}
      />

      {/* Real-time In-App Friend Recommendation Notification */}
      {friendRecommendation && (
        <div className="fixed top-4 right-4 left-4 sm:left-auto sm:w-96 z-[200] p-4 rounded-2xl bg-[#090d16]/95 border-2 border-indigo-500/60 shadow-2xl backdrop-blur-md animate-fadeIn text-white space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-indigo-500/20 text-indigo-400 shrink-0">
                <Radio className="w-5 h-5 animate-pulse" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-indigo-300 block truncate">
                  {friendRecommendation.senderName} надіслав(-ла) вам фільм:
                </span>
                <h4 className="text-xs sm:text-sm font-black text-white line-clamp-1">
                  {friendRecommendation.movie.title} {friendRecommendation.movie.year ? `(${friendRecommendation.movie.year})` : ''}
                </h4>
              </div>
            </div>
            <button
              onClick={() => setFriendRecommendation(null)}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              onClick={async () => {
                const mov = friendRecommendation.movie;
                setFriendRecommendation(null);
                const resolved = await resolveDeepLinkMedia(
                  {
                    id: mov.id,
                    imdb: mov.imdbId,
                    tmdb: mov.tmdbId,
                    title: mov.title,
                    year: mov.year,
                    poster: mov.posterPath,
                    rating: mov.rating,
                    overview: mov.overview,
                  },
                  liveCatalogPool
                );
                if (resolved) {
                  setSelectedMedia(resolved);
                }
              }}
              className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-indigo-600/30 tv-btn-focus focus:outline-none"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Дивитися зараз</span>
            </button>
            <button
              onClick={async () => {
                const mov = friendRecommendation.movie;
                setFriendRecommendation(null);
                const resolved = await resolveDeepLinkMedia(
                  {
                    id: mov.id,
                    imdb: mov.imdbId,
                    tmdb: mov.tmdbId,
                    title: mov.title,
                    year: mov.year,
                    poster: mov.posterPath,
                    rating: mov.rating,
                    overview: mov.overview,
                  },
                  liveCatalogPool
                );
                if (resolved) {
                  handleToggleFavorite(resolved);
                }
              }}
              className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs flex items-center justify-center gap-1 tv-btn-focus focus:outline-none"
            >
              <Heart className="w-3.5 h-3.5 text-red-400 fill-current" />
              <span>В Обране</span>
            </button>
          </div>
        </div>
      )}

      {/* GitHub Auto-Updater & Self-Healing Modal */}
      <UpdateModal
        isOpen={isUpdateOpen}
        onClose={closeUpdateModal}
        updateInfo={updateInfo}
        onRefreshCheck={runUpdateCheck}
        onRegenerateApp={refreshCatalogAndUserData}
      />
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <SelfHealingBoundary>
      <LanguageProvider>
        <MainAppContent />
      </LanguageProvider>
    </SelfHealingBoundary>
  );
};
