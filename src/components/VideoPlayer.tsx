import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  ArrowLeft,
  Settings,
  Check,
  Radio,
  Server,
  SkipForward,
  SkipBack,
  Smartphone,
  Link2,
  ChevronRight,
  ChevronLeft,
  AlertCircle,
  HardDrive,
  X,
  Layers,
  MousePointer,
  Sliders,
  Gauge,
  Sun,
  Monitor,
} from 'lucide-react';
import { MediaItem, AudioTrack, StreamQuality, StreamServer, TorrentItem } from '../types/movie';
import {
  buildServers,
  ensureIds,
  resolveUaServer,
  probeServer,
  markServerDead,
  isSeriesLike,
  appendSeasonEpisodeToEmbedUrl,
  ServerHealth,
} from '../services/servers';
import { rememberWorkingServer } from '../services/rezka';
import { storageService, VideoQualityPref } from '../services/storage';
import { authSyncService } from '../services/authSync';
import { torrentService, matchesTorrentFilter } from '../services/torrent';
import { searchVelvetTorrents } from '../services/velvetService';
import {
  extractDirectStreamFromEmbedUrl,
  extractDirectStreamByImdb,
  getCachedExtractedStream,
  getCachedAnyRezkaStream,
  isRezkaDirectMirrorUrl,
  isDirectExtractableUrl,
  prefetchNextEpisodeStream,
  ExtractedStreamResult,
} from '../services/streamExtractor';
import { useLanguage } from '../i18n/LanguageContext';
import { shouldUseNativeExoPlayer } from '../services/deviceProfile';

declare global {
  interface Window {
    AndroidCinemaBridge?: {
      setPlayerFullscreen: (fullscreen: boolean) => void;
      setPlaybackActive?: (active: boolean) => void;
      simulateScreenTap?: (normX: number, normY: number) => void;
      openExternalUrl?: (url: string) => void;
      isNativePlayerSupported?: () => boolean;
      setPreferredAudioLanguage?: (lang: string) => void;
      setPreferredQuality?: (quality: string) => void;
      playNativeStream?: (
        url: string,
        title: string,
        subtitle: string,
        startSeconds: number,
        referer: string,
        audioLabelsJson: string,
        preferredAudioIdx: number,
        subtitlesJson: string,
        liveStream: boolean
      ) => void;
      playNativeStreamWithOptions?: (
        url: string,
        title: string,
        subtitle: string,
        startSeconds: number,
        referer: string,
        audioLabelsJson: string,
        preferredAudioIdx: number,
        subtitlesJson: string,
        liveStream: boolean,
        preferredQuality: string,
        serversJson: string,
        currentServerId: string
      ) => void;
      stopNativeStream?: () => void;
    };
    __cinemaHandlePlayerBack?: () => boolean;
    __cinemaOnNativePlayerProgress?: (curSec: number, durSec: number, playing: boolean) => void;
    __cinemaOnNativePlayerClosed?: (curSec: number, durSec: number, fallbackToWeb: boolean) => void;
    __cinemaOnNativePlayerError?: (message: string) => void;
    __cinemaOnNativeQualitySelected?: (quality: string) => void;
    __cinemaOnNativeServerSelected?: (serverId: string) => void;
    webtor?: any;
  }
}

interface IframeVoiceItem {
  index: number;
  label: string;
  active?: boolean;
}

interface VideoPlayerProps {
  media: MediaItem;
  title: string;
  subtitle?: string;
  qualities: StreamQuality[];
  audioTracks: AudioTrack[];
  embedUrl?: string;
  servers?: StreamServer[];
  initialMode?: 'native' | 'embed' | 'trailer' | 'torrent';
  initialQuality?: VideoQualityPref;
  onClose: () => void;
  episodeId?: string | number;
  seasonNumber?: number;
  episodeNumber?: number;
  magnet?: string;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  media,
  title,
  subtitle,
  qualities,
  embedUrl,
  servers: initialServers,
  initialMode = 'embed',
  initialQuality,
  onClose,
  episodeId,
  seasonNumber: initialSeason,
  episodeNumber: initialEpisode,
  magnet: initialMagnet,
}) => {
  const { language, t } = useLanguage();
  const videoRef = useRef<HTMLVideoElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const backBtnRef = useRef<HTMLButtonElement>(null);
  const audioBtnRef = useRef<HTMLButtonElement>(null);
  const qualityBtnRef = useRef<HTMLButtonElement>(null);
  const settingsBtnRef = useRef<HTMLButtonElement>(null);
  const torrentsBtnRef = useRef<HTMLButtonElement>(null);
  const episodesBtnRef = useRef<HTMLButtonElement>(null);
  const cursorBtnRef = useRef<HTMLButtonElement>(null);
  const seekBarRef = useRef<HTMLDivElement>(null);
  const bottomPlayBtnRef = useRef<HTMLButtonElement>(null);
  const serversRowRef = useRef<HTMLDivElement>(null);
  const modalBoxRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const userSelectedAudioTrackRef = useRef<number | null>(null);
  const preferredStreamLangRef = useRef<string>(language);

  const isSeries =
    isSeriesLike(media) ||
    Boolean(initialSeason && initialSeason > 0) ||
    Boolean(initialEpisode && initialEpisode > 0);
  const [activeSeason, setActiveSeason] = useState<number>(initialSeason || 1);
  const [activeEpisode, setActiveEpisode] = useState<number>(initialEpisode || 1);
  const [isLandscapeLocked, setIsLandscapeLocked] = useState<boolean>(false);
  const [serverHealthMap, setServerHealthMap] = useState<Record<string, ServerHealth>>({});
  const serverHealthMapRef = useRef<Record<string, ServerHealth>>({});
  serverHealthMapRef.current = serverHealthMap;
  const [autoFailoverMsg, setAutoFailoverMsg] = useState<string | null>(null);

  // Active Menu: 'none' | 'audio' | 'quality' | 'settings' | 'torrents' | 'episodes'
  const [activeMenu, setActiveMenu] = useState<
    'none' | 'audio' | 'quality' | 'settings' | 'torrents' | 'episodes'
  >('none');
  const prevMenuRef = useRef<'none' | 'audio' | 'quality' | 'settings' | 'torrents' | 'episodes'>(
    'none'
  );
  const modalOpenedAtRef = useRef<number>(0);
  const lastMenuToggleRef = useRef<number>(0);
  const userExplicitlySelectedServerRef = useRef<boolean>(false);

  const toggleMenu = useCallback((menu: 'audio' | 'quality' | 'settings' | 'torrents' | 'episodes') => {
    const now = Date.now();
    if (now - lastMenuToggleRef.current < 280) return;
    lastMenuToggleRef.current = now;
    setActiveMenu((prev) => {
      const next = prev === menu ? 'none' : menu;
      if (next !== 'none') {
        modalOpenedAtRef.current = Date.now();
      }
      return next;
    });
  }, []);

  const [audioLangFilter, setAudioLangFilter] = useState<string>('all');
  const [torrentLangFilter, setTorrentLangFilter] = useState<string>('all');

  // Pro Media Center Settings State (Audio Boost, Aspect Ratio, Playback Speed, Projector Picture Preset)
  const [preferredQuality, setPreferredQuality] = useState<VideoQualityPref>(
    () => initialQuality || storageService.getSettings().defaultQuality || 'auto'
  );
  const preferredQualityRef = useRef<VideoQualityPref>(preferredQuality);
  preferredQualityRef.current = preferredQuality;
  const [forceHtml5Fallback, setForceHtml5Fallback] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [aspectMode, setAspectMode] = useState<'contain' | 'cover' | 'fill' | 'zoom115'>('contain');
  const [audioBoostLevel, setAudioBoostLevel] = useState<number>(1.0);
  const [picturePreset, setPicturePreset] = useState<
    'normal' | 'projector_bright' | 'cinema_hdr' | 'warm'
  >('normal');

  // Detected internal voices & qualities from cross-origin iframe (Rezka / Ashdi / PlayerJS)
  const [iframeVoices, setIframeVoices] = useState<IframeVoiceItem[]>([]);
  const [iframeQualities, setIframeQualities] = useState<string[]>([]);

  // Virtual Remote Mouse Cursor Mode (for clicking inside embedded iframes using only TV remote D-Pad)
  const [isVirtualCursorActive, setIsVirtualCursorActive] = useState<boolean>(false);
  const [virtualCursorPos, setVirtualCursorPos] = useState<{ x: number; y: number }>({
    x: 0.5,
    y: 0.55,
  });
  const virtualCursorPosRef = useRef<{ x: number; y: number }>({ x: 0.5, y: 0.55 });

  // YouTube-style Edge Double-Tap Feedback
  const [doubleTapFeedback, setDoubleTapFeedback] = useState<{
    side: 'left' | 'right' | 'center';
    text: string;
  } | null>(null);
  const doubleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerDoubleTapFeedback = useCallback(
    (side: 'left' | 'right' | 'center', text: string) => {
      if (doubleTapTimerRef.current) clearTimeout(doubleTapTimerRef.current);
      setDoubleTapFeedback({ side, text });
      doubleTapTimerRef.current = setTimeout(() => {
        setDoubleTapFeedback(null);
      }, 750);
    },
    []
  );

  // Live P2P Torrents & TorrServer integration
  const [torrentStreams, setTorrentStreams] = useState<TorrentItem[]>([]);
  const [currentMagnet, setCurrentMagnet] = useState<string>(initialMagnet || '');
  const [torrServerUrl, setTorrServerUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('cinemavault_torrserver_url') || 'http://127.0.0.1:8090';
    } catch {
      return 'http://127.0.0.1:8090';
    }
  });
  const [torrServerChecking, setTorrServerChecking] = useState<boolean>(false);
  const [torrServerStreamUrl, setTorrServerStreamUrl] = useState<string | null>(null);
  const [torrServerError, setTorrServerError] = useState<string | null>(null);
  const [magnetCopied, setMagnetCopied] = useState<boolean>(false);

  const failedServerIdsRef = useRef<Set<string>>(new Set());
  const [osdMessage, setOsdMessage] = useState<string | null>(null);
  const osdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showOsd = useCallback((msg: string) => {
    if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    setOsdMessage(msg);
    osdTimerRef.current = setTimeout(() => setOsdMessage(null), 1750);
  }, []);

  const isVipRoom = Boolean(media.isVelvetVip || String(media.id || '').startsWith('vip-'));

  // Background ensure IDs + UA dubbing lookup for current season (skipped in VIP 18+ room!)
  const [serversVersion, setServersVersion] = useState<number>(0);
  useEffect(() => {
    if (isVipRoom) return;
    let active = true;
    ensureIds(media)
      .then(() => {
        if (active) setServersVersion((v) => v + 1);
        if (language === 'uk' || language === 'ru') {
          return resolveUaServer(media, activeSeason, activeEpisode);
        }
        return null;
      })
      .then((ua) => {
        if (!active) return;
        setServersVersion((v) => v + 1);
        if (
          language === 'uk' &&
          ua &&
          !userExplicitlySelectedServerRef.current &&
          !failedServerIdsRef.current.has(ua.id) &&
          failedServerIdsRef.current.has('rezka-kinogram')
        ) {
          setSelectedServerId(ua.id);
          showOsd(`🇺🇦 Знайдено український дубляж (${ua.badge || 'UAFix / UAKino'})`);
        }
      });
    return () => {
      active = false;
    };
  }, [isVipRoom, media, activeSeason, activeEpisode, language, showOsd]);

  // Live search torrents for this movie or episode
  useEffect(() => {
    let active = true;
    const req = isVipRoom
      ? searchVelvetTorrents(media.originalTitle || media.title)
      : torrentService.searchTorrents(media, activeSeason, activeEpisode, language);
    req.then((torrents) => {
      if (active && torrents.length > 0) {
        setTorrentStreams(torrents);
      }
    });
    return () => {
      active = false;
    };
  }, [isVipRoom, media, activeSeason, activeEpisode, language]);

  const lastUafixServerRef = useRef<StreamServer | null>(null);

  // Dynamically build all servers for current movie or season/episode (VIP room uses ONLY VIP servers!)
  const availableServers = useMemo(() => {
    const map = new Map<string, StreamServer>();

    if (isVipRoom) {
      if (initialServers && initialServers.length > 0) {
        initialServers.forEach((s) => map.set(s.id, s));
      }
    } else {
      const list = buildServers(media, activeSeason, activeEpisode, language);
      list.forEach((s) => {
        if (s.id === 'ua-uafix') lastUafixServerRef.current = s;
        map.set(s.id, s);
      });

      if (!map.has('ua-uafix') && lastUafixServerRef.current) {
        map.set('ua-uafix', {
          ...lastUafixServerRef.current,
          url: appendSeasonEpisodeToEmbedUrl(
            lastUafixServerRef.current.url,
            activeSeason,
            activeEpisode,
            isSeries
          ),
        });
      }

      if (initialServers && initialServers.length > 0) {
        initialServers.forEach((s) => {
          if (
            !map.has(s.id) &&
            s.id !== 'rezka-ag' &&
            s.id !== 'ua-kino-rezka' &&
            !String(s.url || '').includes('loadbox.ws')
          ) {
            map.set(s.id, s);
          }
        });
      }
    }

    if (initialMagnet) {
      map.set('initial-torrent', {
        id: 'initial-torrent',
        name: '⚡ P2P Торрент',
        badge: 'Торрент',
        url: initialMagnet,
        mode: 'torrent',
        magnet: initialMagnet,
        langs: ['UA', 'MULTI'],
      });
    }

    torrentStreams.forEach((tItem) => {
      const sId = `torrent-${tItem.id}`;
      if (!map.has(sId)) {
        map.set(sId, {
          id: sId,
          name: `⚡ P2P ${tItem.tracker} (${tItem.quality})`,
          badge: `${tItem.seeds} seeds`,
          url: tItem.magnet,
          mode: 'torrent',
          magnet: tItem.magnet,
          langs: [tItem.audio || 'MULTI'],
        });
      }
    });

    return Array.from(map.values());
  }, [
    media,
    activeSeason,
    activeEpisode,
    language,
    serversVersion,
    initialServers,
    torrentStreams,
    initialMagnet,
  ]);

  const getInitialServerId = () => {
    if (initialMode === 'torrent' || initialMagnet) return 'initial-torrent';
    if (isVipRoom && initialServers && initialServers.length > 0) {
      return initialServers[0].id;
    }
    if (initialMode === 'native') {
      const nativeSrv = availableServers.find((s) => s.mode === 'native');
      if (nativeSrv) return nativeSrv.id;
    }
    if (initialMode === 'trailer') {
      const tr = availableServers.find((s) => s.mode === 'trailer');
      if (tr) return tr.id;
    }
    if (embedUrl && !embedUrl.includes('loadbox.ws')) {
      const exact = availableServers.find((s) => s.url === embedUrl);
      if (exact) return exact.id;
      const matched = availableServers.find(
        (s) => s.url && embedUrl.split('?')[0] === s.url.split('?')[0]
      );
      if (matched) return matched.id;
    }
    const firstEmbed = availableServers.find((s) => s.mode === 'embed');
    if (firstEmbed) return firstEmbed.id;
    return availableServers[0]?.id || 'rezka-kinogram';
  };

  const [selectedServerId, setSelectedServerId] = useState<string>(getInitialServerId);
  const activeServer =
    availableServers.find((s) => s.id === selectedServerId) || availableServers[0];

  // Keep clean embed URL without mutating query parameters that break routers
  const effectiveEmbedUrl = useMemo(() => {
    return activeServer?.url || '';
  }, [activeServer?.url]);

  const [extractedDirect, setExtractedDirect] = useState<ExtractedStreamResult | null>(() => {
    const initId = getInitialServerId();
    const initSrv = availableServers.find((s) => s.id === initId) || availableServers[0];
    if (initSrv?.mode === 'embed' && isDirectExtractableUrl(initSrv.url)) {
      return (
        getCachedAnyRezkaStream(
          initSrv.url,
          media.imdbId,
          initialSeason || 1,
          initialEpisode || 1,
          language
        ) || getCachedExtractedStream(initSrv.url, initialSeason || 1, initialEpisode || 1, language)
      );
    }
    return null;
  });
  const [forceWebEmbed, setForceWebEmbed] = useState<boolean>(false);
  const [isExtractingDirect, setIsExtractingDirect] = useState<boolean>(() => {
    const initId = getInitialServerId();
    const initSrv = availableServers.find((s) => s.id === initId) || availableServers[0];
    return Boolean(
      initSrv?.mode === 'embed' &&
        isDirectExtractableUrl(initSrv.url) &&
        !getCachedAnyRezkaStream(
          initSrv.url,
          media.imdbId,
          initialSeason || 1,
          initialEpisode || 1,
          language
        )
    );
  });

  const isDirectHlsActive = Boolean(extractedDirect && !forceWebEmbed);
  const isNativeVideoMode = activeServer?.mode === 'native' || isDirectHlsActive;

  const nonEmbedQualities = qualities.filter((q) => !q.isEmbed);
  const [customStreamUrl, setCustomStreamUrl] = useState<string>('');
  const [showCustomUrlInput, setShowCustomUrlInput] = useState<boolean>(false);

  const defaultNativeUrl =
    nonEmbedQualities[0]?.url ||
    availableServers.find((s) => s.mode === 'native')?.url ||
    media.streamUrl ||
    '';

  const [selectedQuality] = useState<StreamQuality>(
    nonEmbedQualities[0] || { label: '1080p', url: defaultNativeUrl }
  );

  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(7200);
  const [volume] = useState<number>(1);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showControls, setShowControls] = useState<boolean>(true);
  const [bufferedEnd, setBufferedEnd] = useState<number>(0);
  const [iframeLoading, setIframeLoading] = useState<boolean>(true);

  const controlsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const formatTime = (sec: number): string => {
    if (!sec || !isFinite(sec) || sec < 0) return '00:00';
    const total = Math.floor(sec);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  // Send command to cross-origin player iframe (Rezka, Ashdi, Videasy, VidLink, etc.)
  const sendIframeCommand = useCallback((cmd: string, payload: Record<string, any> = {}) => {
    try {
      const msg = { __cinemaCmd: cmd, ...payload };
      if (iframeRef.current?.contentWindow) {
        iframeRef.current.contentWindow.postMessage(msg, '*');
      }
      // Also broadcast to any webtor / nested iframes in document
      const allIframes = document.querySelectorAll<HTMLIFrameElement>('iframe');
      allIframes.forEach((f) => {
        try {
          f.contentWindow?.postMessage(msg, '*');
        } catch {
          // ignore
        }
      });
    } catch {
      // ignore
    }
  }, []);

  const autoFailoverTriedRef = useRef<Set<string>>(new Set());
  const autoFailoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const switchToNextWorkingServer = useCallback(
    (customReason?: string, isManual: boolean = false) => {
      const candidates = availableServers.filter((s) => s.mode === 'embed' || s.mode === 'native');
      if (candidates.length <= 1) return;
      const currentId = activeServer?.id;
      if (currentId && !isManual) {
        autoFailoverTriedRef.current.add(currentId);
      }
      const currentIndex = candidates.findIndex((s) => s.id === currentId);
      const healthSnapshot = serverHealthMapRef.current;
      let picked: StreamServer | undefined;

      for (let step = 1; step < candidates.length; step++) {
        const cand = candidates[(Math.max(0, currentIndex) + step) % candidates.length];
        if (
          !failedServerIdsRef.current.has(cand.id) &&
          healthSnapshot[cand.id] !== 'dead' &&
          (isManual || !autoFailoverTriedRef.current.has(cand.id))
        ) {
          picked = cand;
          break;
        }
      }
      if (!picked && isManual) {
        picked = candidates[(Math.max(0, currentIndex) + 1) % candidates.length];
      }
      if (!picked && !isManual) {
        for (let step = 1; step < candidates.length; step++) {
          const cand = candidates[(Math.max(0, currentIndex) + step) % candidates.length];
          if (!autoFailoverTriedRef.current.has(cand.id)) {
            picked = cand;
            break;
          }
        }
      }
      if (picked && picked.id !== currentId) {
        if (!isManual) {
          autoFailoverTriedRef.current.add(picked.id);
        } else {
          userExplicitlySelectedServerRef.current = true;
          autoFailoverTriedRef.current.clear();
        }
        setSelectedServerId(picked.id);
        setAutoFailoverMsg(
          customReason || `${t('connectingTo')} ${picked.name}...`
        );
        if (autoFailoverTimerRef.current) clearTimeout(autoFailoverTimerRef.current);
        autoFailoverTimerRef.current = setTimeout(() => setAutoFailoverMsg(null), 3200);
      }
    },
    [availableServers, activeServer?.id, t]
  );

  // Listen for live telemetry and fatal error auto-failover from our Universal Subframe Player Bridge!
  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      const data = e.data;
      if (!data || typeof data !== 'object' || !data.__cinemaPlayerBridge) return;

      if (data.type === 'videoState') {
        if (typeof data.currentTime === 'number' && data.currentTime >= 0) {
          setCurrentTime(data.currentTime);
        }
        if (typeof data.duration === 'number' && data.duration > 0 && isFinite(data.duration)) {
          setDuration(data.duration);
        }
        if (typeof data.paused === 'boolean') {
          setIsPlaying(!data.paused);
        }
        if (typeof data.muted === 'boolean') {
          setIsMuted(data.muted);
        }
        if (typeof data.bufferedEnd === 'number' && data.bufferedEnd >= 0) {
          setBufferedEnd(data.bufferedEnd);
        }
        if (Array.isArray(data.voices) && data.voices.length > 0) {
          setIframeVoices(data.voices);
        }
        if (Array.isArray(data.qualities) && data.qualities.length > 0) {
          setIframeQualities(data.qualities);
        }
        if (
          activeServer &&
          typeof data.duration === 'number' &&
          data.duration > 20 &&
          typeof data.currentTime === 'number' &&
          data.currentTime > 0.5
        ) {
          rememberWorkingServer(activeServer.id);
        }
        setIframeLoading(false);
      } else if (data.type === 'uaVoiceAutoActivated' && data.label) {
        showOsd(`🇺🇦 Автоматично увімкнено дубляж: ${data.label}`);
      } else if (data.type === 'subframeFatalError') {
        if (activeServer && activeServer.mode === 'embed') {
          markServerDead(activeServer.url);
          failedServerIdsRef.current.add(activeServer.id);
          setServerHealthMap((prev) =>
            prev[activeServer.id] === 'dead' ? prev : { ...prev, [activeServer.id]: 'dead' }
          );
          switchToNextWorkingServer('⚡ Обхід блокування — автоперехід на робоче дзеркало...', false);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [showOsd, activeServer, switchToNextWorkingServer]);

  // TV remote autofocus on mount: focus Language/Audio button so user can immediately navigate top bar or press Down to jump into the player!
  useEffect(() => {
    const tId = setTimeout(() => {
      (audioBtnRef.current || backBtnRef.current)?.focus({ preventScroll: true });
    }, 120);
    return () => clearTimeout(tId);
  }, []);

  // Auto-focus first / selected button when opening a modal menu, and restore focus to trigger button when closing
  useEffect(() => {
    if (activeMenu !== 'none') {
      const tId = setTimeout(() => {
        if (!modalBoxRef.current) return;
        const preferred =
          modalBoxRef.current.querySelector<HTMLElement>('[data-menu-initial-focus="true"]') ||
          modalBoxRef.current.querySelector<HTMLElement>('button:not([disabled])');
        preferred?.focus({ preventScroll: true });
      }, 60);
      prevMenuRef.current = activeMenu;
      return () => clearTimeout(tId);
    } else if (prevMenuRef.current !== 'none') {
      const last = prevMenuRef.current;
      prevMenuRef.current = 'none';
      const tId = setTimeout(() => {
        if (last === 'audio') audioBtnRef.current?.focus({ preventScroll: true });
        else if (last === 'quality') qualityBtnRef.current?.focus({ preventScroll: true });
        else if (last === 'settings') settingsBtnRef.current?.focus({ preventScroll: true });
        else if (last === 'torrents') torrentsBtnRef.current?.focus({ preventScroll: true });
        else if (last === 'episodes') episodesBtnRef.current?.focus({ preventScroll: true });
      }, 40);
      return () => clearTimeout(tId);
    }
  }, [activeMenu]);

  // Probe current active server health on mount or when switching; auto-failover if dead (never loops or overrides manual selection)
  const switchToNextWorkingServerRef = useRef(switchToNextWorkingServer);
  switchToNextWorkingServerRef.current = switchToNextWorkingServer;

  useEffect(() => {
    if (!activeServer || activeServer.mode !== 'embed') return;
    // Skip redundant HTTP probe if direct stream extraction already handles this mirror
    if (isDirectExtractableUrl(activeServer.url) && !forceWebEmbed) return;
    const srvId = activeServer.id;
    const srvUrl = activeServer.url;
    let cancelled = false;
    probeServer(srvUrl).then((h) => {
      if (cancelled) return;
      setServerHealthMap((prev) => (prev[srvId] === h ? prev : { ...prev, [srvId]: h }));
      if (h === 'dead' && !userExplicitlySelectedServerRef.current) {
        failedServerIdsRef.current.add(srvId);
        switchToNextWorkingServerRef.current(
          '⚡ Дзеркало недоступне — автоперехід на робочий сервер...',
          false
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeServer?.id, activeServer?.url, activeServer?.mode, forceWebEmbed]);

  // Fast Direct HLS Extractor for HDRezka mirrors & UAFix/Zetvideo: bypasses heavy iframe JS, WebRTC P2P & VAST ads!
  useEffect(() => {
    setForceWebEmbed(false);
    if (!activeServer || activeServer.mode !== 'embed' || !isDirectExtractableUrl(activeServer.url)) {
      setExtractedDirect(null);
      setIsExtractingDirect(false);
      return;
    }

    const cached = isRezkaDirectMirrorUrl(activeServer.url)
      ? getCachedAnyRezkaStream(activeServer.url, media.imdbId, activeSeason, activeEpisode, language)
      : getCachedExtractedStream(activeServer.url, activeSeason, activeEpisode, language);
    if (cached) {
      setExtractedDirect(cached);
      setIsExtractingDirect(false);
      if (isSeries && media.imdbId) {
        prefetchNextEpisodeStream(media.imdbId, activeSeason, activeEpisode, true, language);
      }
      return;
    }

    let cancelled = false;
    // Keep existing direct player mounted during episode switch to avoid flashing iframe or destroying ExoPlayer
    if (!extractedDirectRef.current) {
      setIsExtractingDirect(true);
    }

    const extractPromise =
      activeServer.id === 'rezka-kinogram' && media.imdbId
        ? extractDirectStreamByImdb(media.imdbId, activeSeason, activeEpisode, isSeries, language)
        : extractDirectStreamFromEmbedUrl(
            activeServer.url,
            activeSeason,
            activeEpisode,
            1800,
            language
          );

    extractPromise
      .then(async (res) => {
        if (cancelled) return;
        if (res) {
          setExtractedDirect(res);
          setIsExtractingDirect(false);
          if (isSeries && media.imdbId) {
            prefetchNextEpisodeStream(media.imdbId, activeSeason, activeEpisode, true, language);
          }
          return;
        }
        // Fallback race across remaining HDRezka mirrors by IMDb if single-URL extraction failed
        if (media.imdbId && isRezkaDirectMirrorUrl(activeServer.url) && activeServer.id !== 'rezka-kinogram') {
          const raced = await extractDirectStreamByImdb(
            media.imdbId,
            activeSeason,
            activeEpisode,
            isSeries,
            language
          ).catch(() => null);
          if (cancelled) return;
          if (raced) {
            setExtractedDirect(raced);
            setIsExtractingDirect(false);
            if (isSeries && media.imdbId) {
              prefetchNextEpisodeStream(media.imdbId, activeSeason, activeEpisode, true, language);
            }
            return;
          }
        }
        setExtractedDirect(null);
        setIsExtractingDirect(false);
        if (!userExplicitlySelectedServerRef.current) {
          probeServer(activeServer.url, 1500).then((h) => {
            if (!cancelled && h === 'dead') {
              failedServerIdsRef.current.add(activeServer.id);
              switchToNextWorkingServerRef.current(
                '⚡ Дзеркало недоступне — автоперехід на робочий сервер...',
                false
              );
            }
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setExtractedDirect(null);
          setIsExtractingDirect(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeServer?.id, activeServer?.url, activeServer?.mode, activeSeason, activeEpisode, language]);

  // Watchdog: never leave the loading overlay stuck forever if an embed doesn't fire onLoad/videoState
  useEffect(() => {
    if (!iframeLoading) return;
    const timer = setTimeout(() => setIframeLoading(false), isVipRoom ? 1800 : 8500);
    return () => clearTimeout(timer);
  }, [iframeLoading, effectiveEmbedUrl, isVipRoom]);

  // Ensure landscape lock & desktop power-save blocker are released when closing player
  useEffect(() => {
    try {
      window.AndroidCinemaBridge?.setPlaybackActive?.(true);
    } catch {
      // Ignore
    }
    return () => {
      try {
        window.AndroidCinemaBridge?.setPlaybackActive?.(false);
        window.AndroidCinemaBridge?.setPlayerFullscreen(false);
      } catch {
        // Ignore on desktop browser
      }
    };
  }, []);

  useEffect(() => {
    setIframeLoading(true);
    setIframeVoices([]);
    setIframeQualities([]);
    if (activeServer) {
      const idLow = activeServer.id.toLowerCase();
      const appIframeLang = language === 'uk' ? 'ua' : language;
      if (idLow.startsWith('ua-') || idLow.includes('ashdi')) {
        sendIframeCommand('preferLanguage', { lang: 'ua' });
      } else if (idLow.startsWith('rezka-') || idLow.includes('kinobox')) {
        sendIframeCommand('preferLanguage', { lang: appIframeLang });
      } else if (activeServer.langs?.includes('EN') && !activeServer.langs?.includes('UA')) {
        sendIframeCommand('preferLanguage', { lang: 'en' });
      }
      if (isSeries) {
        sendIframeCommand('setEpisode', { season: activeSeason, episode: activeEpisode });
      }
    }
  }, [effectiveEmbedUrl, activeServer?.id, language, isSeries, activeSeason, activeEpisode, sendIframeCommand]);

  // Connect to local/LAN TorrServer (MatriX) for direct P2P torrent streaming
  const connectTorrServer = useCallback(
    async (magnet: string, serverBaseUrl: string) => {
      const cleanBase = serverBaseUrl.trim().replace(/\/+$/, '');
      if (!magnet || !cleanBase) return;
      try {
        localStorage.setItem('cinemavault_torrserver_url', cleanBase);
      } catch {}

      setTorrServerChecking(true);
      setTorrServerError(null);
      setTorrServerStreamUrl(null);

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3000);
        const echoRes = await fetch(`${cleanBase}/echo`, { signal: controller.signal });
        clearTimeout(timer);
        if (!echoRes.ok) throw new Error(`HTTP ${echoRes.status}`);

        // Add torrent to TorrServer and pick largest video file index if available
        let fileIndex = 1;
        try {
          const addRes = await fetch(`${cleanBase}/torrents`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'add',
              link: magnet,
              title: title || 'CinemaVault Torrent',
              save_to_db: false,
            }),
          });
          if (addRes.ok) {
            const info = await addRes.json();
            const files: any[] = Array.isArray(info?.file_stats) ? info.file_stats : [];
            const videoFiles = files.filter((f) =>
              /\.(mp4|mkv|avi|mov|webm|m4v|ts)$/i.test(String(f?.path || ''))
            );
            const best = (videoFiles.length ? videoFiles : files).sort(
              (a, b) => (Number(b?.length) || 0) - (Number(a?.length) || 0)
            )[0];
            if (best && typeof best.id === 'number') {
              fileIndex = best.id;
            }
          }
        } catch {
          // fallback to index 1
        }

        const streamUrl = `${cleanBase}/stream/video.mkv?link=${encodeURIComponent(
          magnet
        )}&index=${fileIndex}&play`;
        setTorrServerStreamUrl(streamUrl);
        setIframeLoading(false);
      } catch {
        setTorrServerError(
          `TorrServer не знайдено на ${cleanBase}. Запустіть TorrServer або відкрийте magnet у зовнішньому клієнті.`
        );
        setIframeLoading(false);
      } finally {
        setTorrServerChecking(false);
      }
    },
    [title]
  );

  // Auto-probe TorrServer whenever a torrent server is selected
  useEffect(() => {
    if (!activeServer || activeServer.mode !== 'torrent') {
      setTorrServerStreamUrl(null);
      setTorrServerError(null);
      return;
    }
    const magnet = activeServer.magnet || activeServer.url || currentMagnet;
    if (!magnet) return;

    setCurrentMagnet(magnet);
    setMagnetCopied(false);
    connectTorrServer(magnet, torrServerUrl);
  }, [activeServer?.id, activeServer?.mode, activeServer?.magnet, activeServer?.url]);

  const switchToNextServer = () => {
    switchToNextWorkingServer(undefined, true);
  };

  const scrollServersRow = (dir: 'left' | 'right') => {
    if (!serversRowRef.current) return;
    const step = Math.max(180, serversRowRef.current.clientWidth * 0.6);
    serversRowRef.current.scrollBy({
      left: dir === 'left' ? -step : step,
      behavior: 'smooth',
    });
  };

  const toggleAndroidLandscape = () => {
    const next = !(isLandscapeLocked || isFullscreen);
    setIsLandscapeLocked(next);
    setIsFullscreen(next);
    try {
      if (window.AndroidCinemaBridge?.setPlayerFullscreen) {
        window.AndroidCinemaBridge.setPlayerFullscreen(next);
      } else if (containerRef.current) {
        if (next && !document.fullscreenElement) {
          containerRef.current.requestFullscreen().catch(() => {});
        } else if (!next && document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
      }
    } catch {
      // Ignore
    }
    showOsd(next ? (t('enterFullscreen') || 'Повний екран') : (t('exitFullscreen') || 'Звичайний екран'));
  };

  // Initialize Hardware ExoPlayer (Android TV/Mobile/Projector) OR Fast-Startup HLS.js (<video>) for native & extracted direct streams
  const extractedDirectRef = useRef(extractedDirect);
  extractedDirectRef.current = extractedDirect;
  const availableServersRef = useRef(availableServers);
  availableServersRef.current = availableServers;
  const activeStreamUrl = isNativeVideoMode && activeServer
    ? isDirectHlsActive
      ? extractedDirect?.hlsUrl || ''
      : customStreamUrl.trim() || activeServer.url || selectedQuality.url || ''
    : '';
  const [hlsLevels, setHlsLevels] = useState<Array<{ index: number; height: number; bitrate: number }>>([]);

  useEffect(() => {
    if (!isNativeVideoMode || !activeServer || !activeStreamUrl) return;
    const streamToPlay = activeStreamUrl;
    const curExtracted = extractedDirectRef.current;
    let isCleanedUp = false;

    const effectiveEpisodeId = isSeries
      ? activeSeason === (initialSeason || 1) && activeEpisode === (initialEpisode || 1) && episodeId
        ? episodeId
        : `${media.id}-s${activeSeason}e${activeEpisode}`
      : episodeId;

    const saved = isVipRoom ? undefined : storageService.getProgress(media.id, effectiveEpisodeId);
    const initialTime =
      saved?.currentTime && saved.duration > 0 && saved.currentTime < saved.duration - 15
        ? saved.currentTime
        : 0;

    // 1. Android TV / Projector / Mobile: Use Hardware-Accelerated Native Media3 ExoPlayer Overlay
    const canUseNativeOverlay =
      !forceHtml5Fallback &&
      shouldUseNativeExoPlayer() &&
      Boolean(window.AndroidCinemaBridge?.isNativePlayerSupported?.()) &&
      Boolean(
        window.AndroidCinemaBridge?.playNativeStreamWithOptions ||
          window.AndroidCinemaBridge?.playNativeStream
      ) &&
      (streamToPlay.includes('.m3u8') || streamToPlay.includes('.mp4'));

    if (canUseNativeOverlay) {
      setIframeLoading(false);
      const audioNames = curExtracted?.audioTracks?.map((a) => a.name) || [];
      const prefIdx = curExtracted ? curExtracted.preferredAudioIndex : -1;
      const subsJson = JSON.stringify(curExtracted?.subtitles || []);
      const serversJson = JSON.stringify(
        availableServersRef.current
          .filter((s) => s.mode !== 'torrent')
          .slice(0, 14)
          .map((s) => ({ id: s.id, name: s.name, badge: s.badge }))
      );

      window.__cinemaOnNativePlayerProgress = (curSec, durSec, playing) => {
        if (isCleanedUp) return;
        setCurrentTime(curSec);
        if (durSec > 0) setDuration(durSec);
        setIsPlaying(playing);
        if (!isVipRoom && durSec > 10) {
          storageService.saveProgress({
            mediaId: media.id,
            mediaSnapshot: media,
            title,
            posterPath: media.posterPath,
            currentTime: curSec,
            duration: durSec,
            lastUpdated: Date.now(),
            episodeId: effectiveEpisodeId,
            seasonNumber: activeSeason,
            episodeNumber: activeEpisode,
            serverId: activeServer.id,
            isPlaying: playing,
            isCompleted: durSec > 60 && curSec >= durSec * 0.94,
          });
        }
      };

      window.__cinemaOnNativePlayerClosed = (curSec, durSec, fallbackToWeb) => {
        if (isCleanedUp) return;
        if (!isVipRoom && durSec > 10 && curSec > 2) {
          storageService.saveProgress({
            mediaId: media.id,
            mediaSnapshot: media,
            title,
            posterPath: media.posterPath,
            currentTime: curSec,
            duration: durSec,
            lastUpdated: Date.now(),
            episodeId: effectiveEpisodeId,
            seasonNumber: activeSeason,
            episodeNumber: activeEpisode,
            serverId: activeServer.id,
            isPlaying: false,
            isCompleted: durSec > 60 && curSec >= durSec * 0.94,
          });
        }
        if (fallbackToWeb && activeServer.mode === 'embed') {
          setForceWebEmbed(true);
        } else {
          onClose();
        }
      };

      window.__cinemaOnNativePlayerError = () => {
        if (isCleanedUp) return;
        if (activeServer.mode === 'embed') {
          setForceWebEmbed(true);
          showOsd('⚡ Перехід на веб-плеєр...');
        } else {
          setForceHtml5Fallback(true);
          showOsd('⚡ Перехід на резервний HLS-плеєр...');
        }
      };

      window.__cinemaOnNativeQualitySelected = (q) => {
        if (isCleanedUp) return;
        const norm: VideoQualityPref =
          q === '4K' || q === '1080p' || q === '720p' || q === '480p' ? q : 'auto';
        setPreferredQuality(norm);
        storageService.saveSettings({ defaultQuality: norm });
      };

      window.__cinemaOnNativeServerSelected = (srvId) => {
        if (isCleanedUp || !srvId) return;
        userExplicitlySelectedServerRef.current = true;
        autoFailoverTriedRef.current.clear();
        setForceWebEmbed(false);
        setForceHtml5Fallback(false);
        setSelectedServerId(srvId);
      };

      (window as any).__cinemaOnNativeEpisodeChange = (delta: number) => {
        if (isCleanedUp || !delta) return;
        setActiveEpisode((prev) => Math.max(1, prev + delta));
      };

      window.AndroidCinemaBridge?.setPreferredAudioLanguage?.(language);
      window.AndroidCinemaBridge?.setPreferredQuality?.(preferredQualityRef.current);
      const subText =
        subtitle || (isSeries ? `Сезон ${activeSeason} • Серія ${activeEpisode}` : `${media.year || ''}`);

      const nativeReferer =
        isVipRoom && streamToPlay.includes('eporner.com')
          ? 'https://www.eporner.com/'
          : isVipRoom && streamToPlay.includes('rdtcdn.com')
            ? 'https://embed.redtube.com/'
            : activeServer.url || '';

      if (window.AndroidCinemaBridge?.playNativeStreamWithOptions) {
        window.AndroidCinemaBridge.playNativeStreamWithOptions(
          streamToPlay,
          title,
          subText,
          initialTime,
          nativeReferer,
          JSON.stringify(audioNames),
          prefIdx,
          subsJson,
          false,
          preferredQualityRef.current,
          serversJson,
          activeServer.id
        );
      } else {
        window.AndroidCinemaBridge!.playNativeStream!(
          streamToPlay,
          title,
          subText,
          initialTime,
          nativeReferer,
          JSON.stringify(audioNames),
          prefIdx,
          subsJson,
          false
        );
      }

      return () => {
        isCleanedUp = true;
        window.__cinemaOnNativePlayerProgress = undefined;
        window.__cinemaOnNativePlayerClosed = undefined;
        window.__cinemaOnNativePlayerError = undefined;
        window.__cinemaOnNativeQualitySelected = undefined;
        window.__cinemaOnNativeServerSelected = undefined;
        try {
          window.AndroidCinemaBridge?.stopNativeStream?.();
        } catch {
          // ignore
        }
      };
    }

    // 2. Windows Desktop / Web / Fallback: Direct <video> + Low-Memory Fast-Startup HLS.js
    const video = videoRef.current;
    if (!video) return;

    if (isDirectHlsActive && curExtracted?.audioTracks?.length) {
      const pref = curExtracted.preferredAudioIndex;
      setIframeVoices(
        curExtracted.audioTracks.map((a, idx) => ({
          index: a.index,
          label: a.name,
          active: pref >= 0 ? a.index === pref : idx === 0,
        }))
      );
    }

    setIframeLoading(true);
    setHlsLevels([]);
    userSelectedAudioTrackRef.current = null;
    if (Hls.isSupported() && streamToPlay.includes('.m3u8')) {
      if (hlsRef.current) hlsRef.current.destroy();

      // Filter out injected SSAI ad blocks (#EXT-X-DISCONTINUITY) from VOD media playlists
      const stripAdDiscontinuityBlocks = (playlistText: string, playlistUrl: string): string => {
        if (
          !playlistText.includes('#EXT-X-DISCONTINUITY') ||
          !playlistText.includes('#EXT-X-ENDLIST')
        ) {
          return playlistText;
        }
        const lines = playlistText.split(/\r?\n/);
        const headerLines: string[] = [];
        const footerLines: string[] = [];
        const blocks: Array<{ lines: string[]; duration: number; hosts: Set<string>; hasAdPattern: boolean }> = [];
        let curBlock: { lines: string[]; duration: number; hosts: Set<string>; hasAdPattern: boolean } | null = null;
        let inBody = false;

        let playlistHost = '';
        try {
          playlistHost = new URL(playlistUrl).hostname;
        } catch {
          playlistHost = '';
        }

        const adUrlRegex = /\/(ads?|preroll|midroll|promo|vast)\b|liftapp|lift3|doubleclick|googlesyndication/i;

        for (const line of lines) {
          const trimmed = line.trim();
          if (!inBody) {
            if (trimmed.startsWith('#EXTINF:') || trimmed === '#EXT-X-DISCONTINUITY') {
              inBody = true;
              curBlock = { lines: [], duration: 0, hosts: new Set(), hasAdPattern: false };
              if (trimmed === '#EXT-X-DISCONTINUITY') continue;
            } else {
              headerLines.push(line);
              continue;
            }
          }

          if (trimmed === '#EXT-X-ENDLIST') {
            footerLines.push(line);
            continue;
          }

          if (trimmed === '#EXT-X-DISCONTINUITY') {
            if (curBlock && curBlock.lines.length > 0) {
              blocks.push(curBlock);
            }
            curBlock = { lines: [], duration: 0, hosts: new Set(), hasAdPattern: false };
            continue;
          }

          if (!curBlock) {
            curBlock = { lines: [], duration: 0, hosts: new Set(), hasAdPattern: false };
          }
          curBlock.lines.push(line);

          if (trimmed.startsWith('#EXTINF:')) {
            const dur = parseFloat(trimmed.slice(8).split(',')[0]);
            if (Number.isFinite(dur)) curBlock.duration += dur;
          } else if (trimmed && !trimmed.startsWith('#')) {
            if (adUrlRegex.test(trimmed)) curBlock.hasAdPattern = true;
            try {
              const segHost = new URL(trimmed, playlistUrl).hostname;
              if (segHost) curBlock.hosts.add(segHost);
            } catch {
              // ignore relative/invalid URL
            }
          }
        }
        if (curBlock && curBlock.lines.length > 0) {
          blocks.push(curBlock);
        }

        if (blocks.length < 2) return playlistText;

        // Determine the primary movie host (from the longest block)
        let longestBlock = blocks[0];
        for (const b of blocks) {
          if (b.duration > longestBlock.duration) longestBlock = b;
        }
        const primaryHosts = longestBlock.hosts;

        const keptBlocks = blocks.filter((b) => {
          if (b === longestBlock) return true;
          if (b.hasAdPattern && b.duration <= 180) return false;
          const hasForeignHost =
            b.hosts.size > 0 &&
            Array.from(b.hosts).every((h) => !primaryHosts.has(h) && h !== playlistHost);
          if (hasForeignHost && b.duration <= 120) return false;
          return true;
        });

        if (keptBlocks.length === 0 || keptBlocks.length === blocks.length) {
          return playlistText;
        }

        const rebuilt: string[] = [...headerLines];
        keptBlocks.forEach((b, idx) => {
          if (idx > 0) rebuilt.push('#EXT-X-DISCONTINUITY');
          rebuilt.push(...b.lines);
        });
        rebuilt.push(...footerLines);
        return rebuilt.join('\n');
      };

      const BaseLoader = Hls.DefaultConfig.loader as any;
      class AdCleanPlaylistLoader extends BaseLoader {
        load(context: any, config: any, callbacks: any) {
          const isMediaPlaylist =
            context?.type === 'level' || context?.type === 'audioTrack';
          if (!isMediaPlaylist) {
            super.load(context, config, callbacks);
            return;
          }
          const origOnSuccess = callbacks.onSuccess;
          super.load(context, config, {
            ...callbacks,
            onSuccess: (response: any, stats: any, ctx: any, networkDetails: any) => {
              if (typeof response?.data === 'string') {
                response.data = stripAdDiscontinuityBlocks(
                  response.data,
                  response.url || ctx?.url || streamToPlay
                );
              }
              origOnSuccess(response, stats, ctx, networkDetails);
            },
          });
        }
      }

      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        pLoader: AdCleanPlaylistLoader as any,
        abrEwmaDefaultEstimate: 5000000,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        maxBufferSize: 30 * 1000 * 1000,
        maxBufferHole: 0.5,
        backBufferLength: 20,
        highBufferWatchdogPeriod: 1,
        nudgeOffset: 0.1,
        nudgeMaxRetry: 3,
        manifestLoadingTimeOut: 4500,
        levelLoadingTimeOut: 4500,
        fragLoadingTimeOut: 7000,
      });
      hlsRef.current = hls;
      hls.loadSource(streamToPlay);
      hls.attachMedia(video);

      let hasStartedPlayback = false;
      let networkRetryCount = 0;
      let mediaRetryCount = 0;
      let lastObservedTime = -1;
      let stallDetectedAt = 0;
      let stallRecoveryStage = 0;

      const onVideoPlaying = () => {
        hasStartedPlayback = true;
        stallDetectedAt = 0;
        stallRecoveryStage = 0;
        setIframeLoading(false);
      };
      video.addEventListener('playing', onVideoPlaying);

      // Active-playback anti-stall watchdog: recovers from frozen discontinuity/ad frames automatically
      const playbackStallWatchdog = setInterval(() => {
        if (isCleanedUp || !hasStartedPlayback) return;
        if (video.paused || video.ended || video.seeking) {
          lastObservedTime = video.currentTime;
          stallDetectedAt = 0;
          stallRecoveryStage = 0;
          return;
        }
        const now = Date.now();
        if (Math.abs(video.currentTime - lastObservedTime) >= 0.15) {
          lastObservedTime = video.currentTime;
          stallDetectedAt = 0;
          stallRecoveryStage = 0;
          return;
        }
        if (stallDetectedAt === 0) {
          stallDetectedAt = now;
          return;
        }
        const stalledMs = now - stallDetectedAt;
        if (stalledMs >= 3500 && stallRecoveryStage === 0) {
          stallRecoveryStage = 1;
          showOsd('⚡ Відновлення потоку після зависання...');
          try {
            hls.recoverMediaError();
            hls.startLoad();
          } catch {}
          if (Number.isFinite(video.currentTime)) {
            video.currentTime = video.currentTime + 0.4;
          }
          video.play().catch(() => {});
        } else if (stalledMs >= 6800 && stallRecoveryStage === 1) {
          stallRecoveryStage = 2;
          if (Number.isFinite(video.currentTime)) {
            video.currentTime = video.currentTime + 2.5;
          }
          video.play().catch(() => {});
        }
      }, 1500);

      // Watchdog: if direct HLS stalls on startup > 4s, switch cleanly to the working in-browser embed!
      const startupWatchdog = setTimeout(() => {
        if (isCleanedUp || hasStartedPlayback) return;
        if (video.currentTime === 0 && video.readyState < 2) {
          if (isDirectHlsActive && activeServer.mode === 'embed') {
            setForceWebEmbed(true);
          } else {
            switchToNextWorkingServerRef.current('⚡ Швидке перемикання на запасний потік...', false);
          }
        }
      }, 4000);

      const matchesHlsLang = (track: any, code: string): boolean => {
        const l = String(track?.lang || '').toLowerCase();
        const n = String(track?.name || '').toLowerCase();
        if (code === 'uk' || code === 'ua') return l === 'uk' || l === 'ukr' || /^ukr/.test(n) || n.includes('укр');
        if (code === 'en') return l === 'en' || l === 'eng' || /^eng/.test(n) || n.includes('eng') || n.includes('orig');
        if (code === 'ru') return l === 'ru' || l === 'rus' || /^rus/.test(n) || n.includes('рус');
        return false;
      };

      const resolveHlsAudioTrackIndex = (): number => {
        const hlsTracks = hls.audioTracks || [];
        if (hlsTracks.length === 0) return -1;

        if (
          userSelectedAudioTrackRef.current !== null &&
          userSelectedAudioTrackRef.current >= 0 &&
          userSelectedAudioTrackRef.current < hlsTracks.length
        ) {
          return userSelectedAudioTrackRef.current;
        }

        const targetCode = (preferredStreamLangRef.current || language).toLowerCase();
        const prefIdx =
          isDirectHlsActive && curExtracted && targetCode === language.toLowerCase()
            ? curExtracted.preferredAudioIndex
            : -1;

        if (prefIdx >= 0) {
          const byNum = hlsTracks.findIndex((t: any) => {
            const m = String(t?.name || '').match(/(\d+)$/);
            return m && Number(m[1]) === prefIdx;
          });
          if (
            byNum >= 0 &&
            (!hlsTracks[byNum]?.lang || matchesHlsLang(hlsTracks[byNum], targetCode))
          ) {
            return byNum;
          }
          if (prefIdx < hlsTracks.length) {
            const cand = hlsTracks[prefIdx];
            const candLang = String(cand?.lang || '').toLowerCase();
            if (!candLang || matchesHlsLang(cand, targetCode)) {
              return prefIdx;
            }
          }
        }

        const byLang = hlsTracks.findIndex((t: any) => matchesHlsLang(t, targetCode));
        if (byLang >= 0) return byLang;

        return -1;
      };

      const applyPrefAudio = () => {
        const chosenIdx = resolveHlsAudioTrackIndex();
        const tracks = hls.audioTracks || [];
        const finalIdx = chosenIdx >= 0 && chosenIdx < tracks.length ? chosenIdx : hls.audioTrack;
        if (chosenIdx >= 0 && chosenIdx < tracks.length && hls.audioTrack !== chosenIdx) {
          hls.audioTrack = chosenIdx;
        }
        if (isDirectHlsActive && curExtracted?.audioTracks?.length) {
          setIframeVoices(
            curExtracted.audioTracks.map((a) => {
              const hlsIdx = tracks.findIndex((t: any) => {
                const m = String(t?.name || '').match(/(\d+)$/);
                return m && Number(m[1]) === a.index;
              });
              const actualIdx = hlsIdx >= 0 ? hlsIdx : a.index;
              return {
                index: actualIdx,
                label: a.name,
                active: actualIdx === finalIdx,
              };
            })
          );
        } else if (tracks.length > 0) {
          setIframeVoices(
            tracks.map((t: any, idx: number) => ({
              index: idx,
              label: t.name || (t.lang ? t.lang.toUpperCase() : `Доріжка ${idx + 1}`),
              active: idx === finalIdx,
            }))
          );
        }
      };

      const applyPrefHlsQuality = () => {
        const levels = hls.levels || [];
        if (levels.length === 0) return;
        setHlsLevels(
          levels.map((l, idx) => ({
            index: idx,
            height: l.height || 0,
            bitrate: l.bitrate || 0,
          }))
        );
        const qPref = preferredQualityRef.current;
        if (qPref === 'auto') {
          hls.nextLevel = -1;
          hls.currentLevel = -1;
          return;
        }
        const targetH = qPref === '4K' ? 2160 : qPref === '1080p' ? 1080 : qPref === '720p' ? 720 : 480;
        let bestLevel = -1;
        let minDiff = Infinity;
        levels.forEach((lvl, idx) => {
          const h = lvl.height || 1080;
          const diff = Math.abs(h - targetH);
          if (diff < minDiff) {
            minDiff = diff;
            bestLevel = idx;
          }
        });
        if (bestLevel >= 0) {
          hls.nextLevel = bestLevel;
          hls.currentLevel = bestLevel;
        }
      };

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setIframeLoading(false);
        applyPrefAudio();
        applyPrefHlsQuality();
        if (initialTime > 0) video.currentTime = initialTime;
        video.play().catch(() => setIsPlaying(false));
      });
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
        applyPrefAudio();
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (!data.fatal) {
          if (
            data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR &&
            hasStartedPlayback &&
            !video.paused &&
            Number.isFinite(video.currentTime)
          ) {
            video.currentTime = video.currentTime + 0.25;
          }
          return;
        }
        const httpCode = Number(data?.response?.code || 0);
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetryCount < 2) {
          mediaRetryCount++;
          hls.recoverMediaError();
          return;
        }
        if (
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          networkRetryCount < 1 &&
          httpCode !== 403 &&
          httpCode !== 404 &&
          httpCode !== 410
        ) {
          networkRetryCount++;
          hls.startLoad();
          return;
        }
        clearTimeout(startupWatchdog);
        if (isDirectHlsActive && activeServer.mode === 'embed') {
          setForceWebEmbed(true);
        } else {
          switchToNextWorkingServerRef.current('⚡ Автоперехід на стабільний потік...', false);
        }
      });

      return () => {
        isCleanedUp = true;
        clearTimeout(startupWatchdog);
        clearInterval(playbackStallWatchdog);
        video.removeEventListener('playing', onVideoPlaying);
        if (hlsRef.current) {
          hlsRef.current.destroy();
          hlsRef.current = null;
        }
      };
    } else {
      video.src = streamToPlay;
      setIframeLoading(false);
      let mp4Started = false;
      const onMp4Playing = () => {
        mp4Started = true;
        setIframeLoading(false);
      };
      const onMp4Error = () => {
        if (isCleanedUp) return;
        failedServerIdsRef.current.add(activeServer.id);
        switchToNextWorkingServerRef.current('⚡ Автоперехід на стабільний потік...', false);
      };
      video.addEventListener('playing', onMp4Playing);
      video.addEventListener('error', onMp4Error);
      const mp4Watchdog = setTimeout(() => {
        if (!isCleanedUp && !mp4Started && video.readyState < 2) {
          switchToNextWorkingServerRef.current('⚡ Потік довго не відповідає — перемикання...', false);
        }
      }, 6500);

      if (initialTime > 0) video.currentTime = initialTime;
      video.play().catch(() => setIsPlaying(false));

      return () => {
        isCleanedUp = true;
        clearTimeout(mp4Watchdog);
        video.removeEventListener('playing', onMp4Playing);
        video.removeEventListener('error', onMp4Error);
      };
    }

    return () => {
      isCleanedUp = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [
    isNativeVideoMode,
    activeStreamUrl,
    activeServer?.id,
    activeServer?.mode,
    activeSeason,
    activeEpisode,
    language,
    forceHtml5Fallback,
  ]);

  // Broadcast initial open action to connected devices in the ecosystem (never broadcast VIP 18+ room!)
  useEffect(() => {
    if (isVipRoom) return;
    authSyncService.broadcastPlaybackAction('open', {
      mediaId: media.id,
      mediaSnapshot: media,
      title,
      posterPath: media.posterPath,
      serverId: activeServer?.id,
      serverName: activeServer?.name,
      seasonNumber: activeSeason,
      episodeNumber: activeEpisode,
      episodeId,
      currentTime,
      duration,
      isPlaying,
    });
  }, [media.id, activeSeason, activeEpisode, activeServer?.id]);

  // Listen for real-time remote playback actions (pause/play/seek/episode change) from other devices in the user's account
  useEffect(() => {
    return authSyncService.subscribeRemoteActions((msg) => {
      if (!msg.session || String(msg.session.mediaId) !== String(media.id)) return;
      if (msg.action === 'pause' && isPlaying) {
        if (isNativeVideoMode && videoRef.current) {
          videoRef.current.pause();
        } else {
          sendIframeCommand('pause');
        }
        setIsPlaying(false);
        showOsd(`⏸ Пауза з пристрою «${msg.senderDeviceName}»`);
      } else if (msg.action === 'play' && !isPlaying) {
        if (isNativeVideoMode && videoRef.current) {
          videoRef.current.play().catch(() => {});
        } else {
          sendIframeCommand('play');
        }
        setIsPlaying(true);
        showOsd(`▶ Відтворення з пристрою «${msg.senderDeviceName}»`);
      } else if (
        msg.action === 'seek' &&
        typeof msg.session.currentTime === 'number' &&
        Math.abs(msg.session.currentTime - currentTime) > 12
      ) {
        const targetSec = msg.session.currentTime;
        setCurrentTime(targetSec);
        if (isNativeVideoMode && videoRef.current) {
          videoRef.current.currentTime = targetSec;
        } else {
          const safeDur = duration > 0 ? duration : 7200;
          sendIframeCommand('seekToPercent', {
            percent: Math.max(0, Math.min(1, targetSec / safeDur)),
            time: targetSec,
          });
        }
        showOsd(`⏱ Синхронізовано позицію (${formatTime(targetSec)})`);
      } else if (
        msg.action === 'episode_change' &&
        (msg.session.seasonNumber !== activeSeason || msg.session.episodeNumber !== activeEpisode)
      ) {
        if (msg.session.seasonNumber) setActiveSeason(msg.session.seasonNumber);
        if (msg.session.episodeNumber) setActiveEpisode(msg.session.episodeNumber);
        showOsd(
          `📺 Перехід на С${msg.session.seasonNumber || 1}:Е${msg.session.episodeNumber || 1}`
        );
      }
    });
  }, [
    media.id,
    isPlaying,
    currentTime,
    duration,
    activeSeason,
    activeEpisode,
    activeServer?.mode,
    sendIframeCommand,
    showOsd,
  ]);

  // Periodic watch progress save (never record VIP 18+ room to Home Watch History!)
  useEffect(() => {
    if (isVipRoom || !currentTime || !duration || duration <= 0) return;
    const timer = setInterval(() => {
      const isCompleted = duration > 60 && currentTime >= duration * 0.94;
      storageService.saveProgress({
        mediaId: media.id,
        mediaSnapshot: media,
        title: title,
        posterPath: media.posterPath,
        currentTime,
        duration,
        lastUpdated: Date.now(),
        episodeId,
        seasonNumber: activeSeason,
        episodeNumber: activeEpisode,
        serverId: activeServer?.id,
        isPlaying,
        isCompleted,
      });
    }, 5000);
    return () => clearInterval(timer);
  }, [
    currentTime,
    duration,
    media,
    episodeId,
    activeSeason,
    activeEpisode,
    title,
    activeServer?.id,
    isPlaying,
  ]);

  // Universal Play/Pause across BOTH Native AND Embedded (Rezka / Ashdi / Videasy / VidLink) players!
  const togglePlay = useCallback(() => {
    const nextPlaying = !isPlaying;
    if (isNativeVideoMode && videoRef.current) {
      if (isPlaying) {
        videoRef.current.pause();
        setIsPlaying(false);
        showOsd('⏸ Пауза');
      } else {
        videoRef.current.play().catch(() => {});
        setIsPlaying(true);
        showOsd('▶ Відтворення');
      }
    } else {
      setIsPlaying(nextPlaying);
      sendIframeCommand(nextPlaying ? 'play' : 'pause');
      sendIframeCommand('togglePlay');
      showOsd(nextPlaying ? '▶ Відтворення' : '⏸ Пауза');
    }

    authSyncService.broadcastPlaybackAction(nextPlaying ? 'play' : 'pause', {
      mediaId: media.id,
      mediaSnapshot: media,
      title,
      posterPath: media.posterPath,
      serverId: activeServer?.id,
      serverName: activeServer?.name,
      seasonNumber: activeSeason,
      episodeNumber: activeEpisode,
      episodeId,
      currentTime,
      duration,
      isPlaying: nextPlaying,
    });
  }, [
    activeServer?.mode,
    activeServer?.id,
    activeServer?.name,
    isPlaying,
    sendIframeCommand,
    showOsd,
    media,
    title,
    activeSeason,
    activeEpisode,
    episodeId,
    currentTime,
    duration,
  ]);

  // Universal Seek (Прокрутка) across BOTH Native AND Embedded (Rezka / Ashdi / Videasy / VidLink) players!
  const seek = useCallback(
    (seconds: number) => {
      const safeDur = duration > 0 ? duration : 7200;
      const nextTime = Math.max(0, Math.min(safeDur, currentTime + seconds));
      setCurrentTime(nextTime);

      if (isNativeVideoMode && videoRef.current) {
        videoRef.current.currentTime = nextTime;
      } else {
        sendIframeCommand('seekBy', { delta: seconds });
      }

      authSyncService.broadcastPlaybackAction('seek', {
        mediaId: media.id,
        mediaSnapshot: media,
        title,
        posterPath: media.posterPath,
        serverId: activeServer?.id,
        serverName: activeServer?.name,
        seasonNumber: activeSeason,
        episodeNumber: activeEpisode,
        episodeId,
        currentTime: nextTime,
        duration: safeDur,
        isPlaying,
      });

      const sign = seconds > 0 ? '+' : '';
      showOsd(
        `${seconds > 0 ? '⏩' : '⏪'} ${sign}${seconds} сек • ${formatTime(nextTime)} / ${formatTime(safeDur)}`
      );
    },
    [
      activeServer?.mode,
      activeServer?.id,
      activeServer?.name,
      currentTime,
      duration,
      sendIframeCommand,
      showOsd,
      media,
      title,
      activeSeason,
      activeEpisode,
      episodeId,
      isPlaying,
    ]
  );

  // Universal Seek to exact ratio [0..1] on Timeline Scrubber Bar
  const seekToRatio = useCallback(
    (ratio: number) => {
      const clamped = Math.max(0, Math.min(1, ratio));
      const safeDur = duration > 0 ? duration : 7200;
      const targetSec = clamped * safeDur;
      setCurrentTime(targetSec);

      if (isNativeVideoMode && videoRef.current) {
        videoRef.current.currentTime = targetSec;
      } else {
        sendIframeCommand('seekToPercent', { percent: clamped, time: targetSec });
      }

      authSyncService.broadcastPlaybackAction('seek', {
        mediaId: media.id,
        mediaSnapshot: media,
        title,
        posterPath: media.posterPath,
        serverId: activeServer?.id,
        serverName: activeServer?.name,
        seasonNumber: activeSeason,
        episodeNumber: activeEpisode,
        episodeId,
        currentTime: targetSec,
        duration: safeDur,
        isPlaying,
      });

      showOsd(`⏱ Прокрутка: ${formatTime(targetSec)} / ${formatTime(safeDur)}`);
    },
    [
      activeServer?.mode,
      activeServer?.id,
      activeServer?.name,
      duration,
      sendIframeCommand,
      showOsd,
      media,
      title,
      activeSeason,
      activeEpisode,
      episodeId,
      isPlaying,
    ]
  );

  const resetControlsTimeout = useCallback(() => {
    setShowControls(true);
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    controlsTimeoutRef.current = setTimeout(() => {
      if (isPlaying && activeMenu === 'none' && !isVirtualCursorActive) {
        setShowControls(false);
      }
    }, 3200);
  }, [isPlaying, activeMenu, isVirtualCursorActive]);

  // Automatically hide controls & cursor overlays after 3.2s of uninterrupted playback
  useEffect(() => {
    if (!showControls || !isPlaying || activeMenu !== 'none' || isVirtualCursorActive) return;
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    controlsTimeoutRef.current = setTimeout(() => {
      setShowControls(false);
    }, 3200);
    return () => {
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    };
  }, [showControls, isPlaying, activeMenu, isVirtualCursorActive]);

  // Auto-hide idle virtual cursor during playback if unused for 12s so nothing lingers on screen
  useEffect(() => {
    if (!isVirtualCursorActive || !isPlaying || activeMenu !== 'none') return;
    const tId = setTimeout(() => {
      setIsVirtualCursorActive(false);
      setShowControls(false);
    }, 12000);
    return () => clearTimeout(tId);
  }, [isVirtualCursorActive, isPlaying, activeMenu, virtualCursorPos]);

  // Cleanup Web Audio GainNode context on unmount
  useEffect(() => {
    return () => {
      try {
        audioCtxRef.current?.close();
      } catch {
        // ignore
      }
    };
  }, []);

  // Modern Player Rapid Seek Accumulator (+10 / -10s steps with visual HUD badge)
  const seekAccumulatorRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    accumulatedSec: number;
    dir: number;
  }>({
    timer: null,
    accumulatedSec: 0,
    dir: 0,
  });

  const handleRemoteSeek = useCallback(
    (stepSeconds: number) => {
      const step = stepSeconds || 10;
      const dir = step > 0 ? 1 : -1;
      const absStep = Math.abs(step);

      if (seekAccumulatorRef.current.dir === dir && seekAccumulatorRef.current.timer) {
        clearTimeout(seekAccumulatorRef.current.timer);
        seekAccumulatorRef.current.accumulatedSec += absStep;
      } else {
        seekAccumulatorRef.current.accumulatedSec = absStep;
        seekAccumulatorRef.current.dir = dir;
      }

      const totalSec = seekAccumulatorRef.current.accumulatedSec;
      seekAccumulatorRef.current.timer = setTimeout(() => {
        seekAccumulatorRef.current.accumulatedSec = 0;
        seekAccumulatorRef.current.dir = 0;
        seekAccumulatorRef.current.timer = null;
      }, 750);

      seek(step);
      triggerDoubleTapFeedback(dir > 0 ? 'right' : 'left', `${totalSec} сек`);
      resetControlsTimeout();
    },
    [seek, triggerDoubleTapFeedback, resetControlsTimeout]
  );

  // YouTube-style Edge & Center Double-Tap Listener (from Android MainActivity & Web gestures)
  useEffect(() => {
    const handleDoubleTap = (e: any) => {
      const side = e.detail?.side;
      if (side === 'left') {
        handleRemoteSeek(-10);
      } else if (side === 'right') {
        handleRemoteSeek(10);
      } else if (side === 'center') {
        togglePlay();
        triggerDoubleTapFeedback('center', isPlaying ? 'Пауза' : 'Пуск');
      }
    };
    window.addEventListener('cinema-double-tap', handleDoubleTap);
    return () => window.removeEventListener('cinema-double-tap', handleDoubleTap);
  }, [handleRemoteSeek, togglePlay, triggerDoubleTapFeedback, isPlaying]);

  const toggleMute = useCallback(() => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (videoRef.current) {
      videoRef.current.muted = nextMuted;
    }
    sendIframeCommand('toggleMute', { muted: nextMuted });
    showOsd(nextMuted ? '🔇 Без звуку' : '🔊 Звук увімкнено');
  }, [isMuted, sendIframeCommand, showOsd]);

  const applyPlaybackSpeed = (rate: number) => {
    setPlaybackSpeed(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
    sendIframeCommand('setSpeed', { rate });
    showOsd(`⏩ Швидкість: ${rate}x`);
  };

  const applyAspectMode = (mode: 'contain' | 'cover' | 'fill' | 'zoom115') => {
    setAspectMode(mode);
    sendIframeCommand('setAspect', { mode });
    const labels: Record<string, string> = {
      contain: '📐 Формат: Стандарт (16:9)',
      cover: '📐 Формат: Без чорних смуг (Crop)',
      fill: '📐 Формат: На весь екран (Stretch)',
      zoom115: '📐 Формат: Кінозум 115% (21:9)',
    };
    showOsd(labels[mode] || '📐 Формат змінено');
  };

  const switchHlsAudioLang = useCallback(
    (code: 'uk' | 'en' | 'ru'): boolean => {
      preferredStreamLangRef.current = code === 'uk' ? 'uk' : code;
      const hls = hlsRef.current;
      if (!hls || !hls.audioTracks || hls.audioTracks.length === 0) return false;
      const tracks = hls.audioTracks;
      const matchesCode = (t: any) => {
        const l = String(t?.lang || '').toLowerCase();
        const n = String(t?.name || '').toLowerCase();
        if (code === 'uk') return l === 'uk' || l === 'ukr' || /^ukr/.test(n) || n.includes('укр');
        if (code === 'en') return l === 'en' || l === 'eng' || /^eng/.test(n) || n.includes('eng') || n.includes('orig');
        if (code === 'ru') return l === 'ru' || l === 'rus' || /^rus/.test(n) || n.includes('рус');
        return false;
      };
      const foundIdx = tracks.findIndex(matchesCode);
      if (foundIdx >= 0) {
        userSelectedAudioTrackRef.current = foundIdx;
        hls.audioTrack = foundIdx;
        setIframeVoices((prev) =>
          prev.map((item) => ({ ...item, active: item.index === foundIdx }))
        );
        return true;
      }
      return false;
    },
    []
  );

  const applyAudioBoost = (gain: number) => {
    setAudioBoostLevel(gain);
    sendIframeCommand('setAudioBoost', { gain });
    try {
      const video = videoRef.current;
      if (video) {
        if (!audioCtxRef.current && gain !== 1.0) {
          const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            const src = ctx.createMediaElementSource(video);
            const gNode = ctx.createGain();
            gNode.gain.value = gain;
            src.connect(gNode);
            gNode.connect(ctx.destination);
            audioCtxRef.current = ctx;
            mediaSourceRef.current = src;
            gainNodeRef.current = gNode;
          }
        }
        if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
          audioCtxRef.current.resume().catch(() => {});
        }
        if (gainNodeRef.current) {
          gainNodeRef.current.gain.value = gain;
        }
      }
    } catch {
      // ignore if CORS-restricted stream prevents Web Audio graph
    }
    showOsd(`🔊 Підсилення звуку: ${Math.round(gain * 100)}%`);
  };

  const applyPicturePreset = (preset: 'normal' | 'projector_bright' | 'cinema_hdr' | 'warm') => {
    setPicturePreset(preset);
    sendIframeCommand('setPictureFilter', { preset });
    const labels: Record<string, string> = {
      normal: '🔆 Зображення: Стандарт',
      projector_bright: '🔆 Зображення: Яскравий проєктор (+25%)',
      cinema_hdr: '🔆 Зображення: Кінозал HDR Контраст',
      warm: '🔆 Зображення: Теплий вечірній',
    };
    showOsd(labels[preset] || '🔆 Зображення змінено');
  };

  // Listen to custom seekbar events from spatialNav (D-Pad Left/Right & Click Ratio)
  useEffect(() => {
    const el = seekBarRef.current;
    if (!el) return;

    const onStep = (e: Event) => {
      const dir = (e as CustomEvent).detail?.direction || 1;
      handleRemoteSeek(dir * 10);
    };

    const onRatioClick = (e: Event) => {
      const ratio = (e as CustomEvent).detail?.ratio;
      if (typeof ratio === 'number') {
        seekToRatio(ratio);
      }
    };

    el.addEventListener('cinema-seekbar-step', onStep);
    el.addEventListener('cinema-seekbar-click-ratio', onRatioClick);
    return () => {
      el.removeEventListener('cinema-seekbar-step', onStep);
      el.removeEventListener('cinema-seekbar-click-ratio', onRatioClick);
    };
  }, [handleRemoteSeek, seekToRatio]);

  // Unified D-Pad and Center/OK remote interceptor (handles BOTH Virtual Cursor Mode AND TV Remote Seeking & Controls)
  useEffect(() => {
    if (isVirtualCursorActive) {
      const stepX = 0.032;
      const stepY = 0.042;

      window.__cinemaCustomDpadHandler = (key: string) => {
        const prev = virtualCursorPosRef.current;
        let nx = prev.x;
        let ny = prev.y;
        if (key === 'ArrowLeft') nx = Math.max(0.02, prev.x - stepX);
        else if (key === 'ArrowRight') nx = Math.min(0.98, prev.x + stepX);
        else if (key === 'ArrowUp') ny = Math.max(0.03, prev.y - stepY);
        else if (key === 'ArrowDown') ny = Math.min(0.97, prev.y + stepY);

        const nextPos = { x: nx, y: ny };
        virtualCursorPosRef.current = nextPos;
        setVirtualCursorPos(nextPos);

        if (window.__cinemaOnMouseHover) {
          window.__cinemaOnMouseHover(nx, ny);
        }
        return true;
      };

      window.__cinemaCustomDpadEnterHandler = () => {
        const pos = virtualCursorPosRef.current;
        let handled = false;
        if (window.__cinemaEnsureClickAt) {
          const res = window.__cinemaEnsureClickAt(pos.x, pos.y);
          if (
            res === 'clicked' ||
            res === 'iframe' ||
            res === 'backdrop_ignored' ||
            res === 'already_clicked'
          ) {
            handled = true;
          }
        }
        if (!handled && window.AndroidCinemaBridge?.simulateScreenTap) {
          window.AndroidCinemaBridge.simulateScreenTap(pos.x, pos.y);
        }
        showOsd('🖱️ Клік виконано');
        return true;
      };

      return () => {
        window.__cinemaCustomDpadHandler = null;
        window.__cinemaCustomDpadEnterHandler = null;
      };
    }

    // Standard TV / Projector Remote Control Mode
    window.__cinemaCustomDpadHandler = (key: string) => {
      // 1. If any modal menu is open, let spatial navigation navigate options freely!
      if (activeMenu !== 'none') {
        return false;
      }

      // 2. In fullscreen / auto-hidden controls mode:
      if (!showControls) {
        if (key === 'ArrowLeft') {
          handleRemoteSeek(-10);
          return true;
        }
        if (key === 'ArrowRight') {
          handleRemoteSeek(10);
          return true;
        }
        if (key === 'ArrowUp' || key === 'ArrowDown') {
          resetControlsTimeout();
          setTimeout(() => {
            (audioBtnRef.current || cursorBtnRef.current)?.focus({ preventScroll: true });
          }, 40);
          return true;
        }
      } else {
        // Controls are visible
        const activeEl = document.activeElement as HTMLElement | null;
        const isSeekBarFocused = activeEl?.getAttribute('data-player-seekbar') === 'true';
        const isButtonFocused =
          activeEl &&
          (activeEl.tagName === 'BUTTON' ||
            activeEl.getAttribute('role') === 'button' ||
            activeEl.tagName === 'A');

        if (key === 'ArrowLeft' || key === 'ArrowRight') {
          // If seekbar is focused or no specific adjacent button has focus, seek +10/-10s!
          if (isSeekBarFocused || !isButtonFocused) {
            handleRemoteSeek(key === 'ArrowRight' ? 10 : -10);
            return true;
          }
          // If a button is focused, allow spatialNav to step between buttons in the control row!
          return false;
        }
      }
      return false;
    };

    window.__cinemaCustomDpadEnterHandler = () => {
      // If modal menu is open, let standard enter click the active option
      if (activeMenu !== 'none') {
        return false;
      }

      // If controls are hidden / fullscreen: OK wakes up controls and toggles play/pause!
      if (!showControls) {
        resetControlsTimeout();
        togglePlay();
        return true;
      }

      const activeEl = document.activeElement as HTMLElement | null;
      const isButtonFocused =
        activeEl &&
        (activeEl.tagName === 'BUTTON' ||
          activeEl.getAttribute('role') === 'button' ||
          activeEl.tagName === 'A');

      if (isButtonFocused && activeEl.getAttribute('data-player-seekbar') !== 'true') {
        return false;
      }

      togglePlay();
      return true;
    };

    return () => {
      window.__cinemaCustomDpadHandler = null;
      window.__cinemaCustomDpadEnterHandler = null;
    };
  }, [
    isVirtualCursorActive,
    activeMenu,
    showControls,
    handleRemoteSeek,
    resetControlsTimeout,
    togglePlay,
    showOsd,
  ]);

  // Wake up controls on any D-Pad activity
  useEffect(() => {
    const onDpadActivity = () => {
      resetControlsTimeout();
    };
    window.addEventListener('cinema-dpad-activity', onDpadActivity);
    return () => window.removeEventListener('cinema-dpad-activity', onDpadActivity);
  }, [resetControlsTimeout]);

  // Keyboard navigation & remote control back handler:
  // 1) Back turns off Cursor -> 2) closes submenu -> 3) opens browser controls if hidden -> 4) exits fullscreen / returns to MediaModal
  const handlePlayerBack = useCallback(() => {
    if (isVirtualCursorActive) {
      setIsVirtualCursorActive(false);
      setTimeout(() => cursorBtnRef.current?.focus({ preventScroll: true }), 40);
      showOsd('🖱️ Курсор пульта вимкнено');
      return true;
    }
    if (activeMenu !== 'none') {
      setActiveMenu('none');
      return true;
    }
    if (!showControls) {
      setShowControls(true);
      resetControlsTimeout();
      setTimeout(() => (audioBtnRef.current || cursorBtnRef.current)?.focus({ preventScroll: true }), 50);
      return true;
    }
    if (isFullscreen || isLandscapeLocked || document.fullscreenElement) {
      setIsFullscreen(false);
      setIsLandscapeLocked(false);
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      if (window.AndroidCinemaBridge?.setPlayerFullscreen) {
        window.AndroidCinemaBridge.setPlayerFullscreen(false);
      }
      showOsd('Вихід з повного екрану');
      return true;
    }
    onClose();
    return true;
  }, [
    isVirtualCursorActive,
    activeMenu,
    showControls,
    isFullscreen,
    isLandscapeLocked,
    resetControlsTimeout,
    showOsd,
    onClose,
  ]);

  useEffect(() => {
    window.__cinemaHandlePlayerBack = handlePlayerBack;
    (window as any).__cinemaHandleBack = handlePlayerBack;

    const onSubframeMessage = (ev: MessageEvent) => {
      if (ev.data && (ev.data.type === 'cinema-bridge-back' || ev.data.__cinemaCmd === 'exitFullscreen')) {
        handlePlayerBack();
      }
    };
    window.addEventListener('message', onSubframeMessage);

    return () => {
      delete window.__cinemaHandlePlayerBack;
      delete (window as any).__cinemaHandleBack;
      window.removeEventListener('message', onSubframeMessage);
    };
  }, [handlePlayerBack]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Backspace') {
        if ((document.activeElement as HTMLElement)?.tagName === 'INPUT') return;
        e.preventDefault();
        handlePlayerBack();
        return;
      }

      resetControlsTimeout();

      switch (e.key) {
        case 'a':
        case 'A':
          e.preventDefault();
          toggleMenu('audio');
          break;
        case 'q':
        case 'Q':
          e.preventDefault();
          toggleMenu('quality');
          break;
        case 's':
        case 'S':
          e.preventDefault();
          toggleMenu('settings');
          break;
        case 't':
        case 'T':
          e.preventDefault();
          toggleMenu('torrents');
          break;
        case 'e':
        case 'E':
          if (isSeries) {
            e.preventDefault();
            toggleMenu('episodes');
          }
          break;
        case 'k':
        case 'K':
          e.preventDefault();
          togglePlay();
          break;
        case 'j':
        case 'J':
          e.preventDefault();
          handleRemoteSeek(-10);
          break;
        case 'l':
        case 'L':
          e.preventDefault();
          handleRemoteSeek(10);
          break;
        case 'm':
        case 'M':
          e.preventDefault();
          toggleMute();
          break;
        case 'f':
        case 'F':
          e.preventDefault();
          toggleAndroidLandscape();
          break;
      }
    };

    // Listen to native hardware remote media & shortcut keys forwarded from MainActivity
    const handleRemoteMedia = (e: any) => {
      const keyCode = e.detail?.keyCode;
      if (keyCode === 85) {
        togglePlay();
      } else if (keyCode === 126) {
        if (videoRef.current && videoRef.current.paused) videoRef.current.play();
        sendIframeCommand('play');
        setIsPlaying(true);
        showOsd('▶ Відтворення');
      } else if (keyCode === 127) {
        if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
        sendIframeCommand('pause');
        setIsPlaying(false);
        showOsd('⏸ Пауза');
      } else if (keyCode === 90) {
        handleRemoteSeek(10);
      } else if (keyCode === 89) {
        handleRemoteSeek(-10);
      } else if (keyCode === 87 && isSeries) {
        setActiveEpisode((prev) => prev + 1);
        showOsd('⏭ Наступна серія');
      } else if (keyCode === 88 && isSeries) {
        setActiveEpisode((prev) => Math.max(1, prev - 1));
        showOsd('⏮ Попередня серія');
      } else if (keyCode === 86) {
        onClose();
      } else if (keyCode === 222 || keyCode === 175) {
        // KEYCODE_MEDIA_AUDIO_TRACK or KEYCODE_CAPTIONS -> Open Language/Audio Menu
        toggleMenu('audio');
      } else if (keyCode === 82 || keyCode === 176) {
        // KEYCODE_MENU or KEYCODE_SETTINGS -> Open Settings Menu
        toggleMenu('settings');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('cinema-remote-media', handleRemoteMedia);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('cinema-remote-media', handleRemoteMedia);
    };
  }, [
    isPlaying,
    volume,
    isMuted,
    isFullscreen,
    activeServer?.mode,
    isSeries,
    activeMenu,
    isVirtualCursorActive,
    showControls,
    onClose,
    resetControlsTimeout,
    togglePlay,
    handleRemoteSeek,
    toggleMute,
    sendIframeCommand,
    toggleMenu,
    showOsd,
  ]);

  const getCurrentAudioLabel = () => {
    const activeVoice = iframeVoices.find((v) => v.active);
    if (activeVoice?.label) {
      return activeVoice.label.length > 18
        ? activeVoice.label.slice(0, 18) + '…'
        : activeVoice.label;
    }
    const idLow = (activeServer?.id || '').toLowerCase();
    if (idLow === 'rezka-kinogram') return '🇺🇦 HDRezka #1';
    if (idLow.startsWith('rezka-')) return '🎬 HDRezka UA';
    if (idLow.includes('ashdi')) return '🇺🇦 UAKino';
    if (idLow.includes('kinobox')) return '🇺🇦 Multi UA';
    if (activeServer?.mode === 'torrent') return '⚡ P2P Торрент';
    if (activeServer?.langs && activeServer.langs.length > 0) return `🌐 ${activeServer.langs[0]}`;
    return '🇺🇦 Мова';
  };

  const getCurrentQualityLabel = () => {
    if (preferredQuality === 'auto') return '⚡ Авто';
    if (preferredQuality === '4K') return '💎 Макс. якість';
    if (preferredQuality === '1080p') return '📺 1080p FHD';
    if (preferredQuality === '720p') return '⚡ 720p HD';
    return '📱 480p SD';
  };

  const getPictureFilterStyle = (): React.CSSProperties => {
    let filter = 'none';
    if (picturePreset === 'projector_bright') {
      filter = 'brightness(1.22) contrast(1.12) saturate(1.12)';
    } else if (picturePreset === 'cinema_hdr') {
      filter = 'brightness(1.06) contrast(1.22) saturate(1.25)';
    } else if (picturePreset === 'warm') {
      filter = 'brightness(1.08) contrast(1.06) sepia(0.14) saturate(1.1)';
    }

    let transform = 'none';
    if (aspectMode === 'zoom115') {
      transform = 'scale(1.16)';
    } else if (aspectMode === 'cover') {
      transform = 'scale(1.08)';
    }

    return { filter, transform };
  };

  const safeDuration = duration > 0 ? duration : 7200;
  const progressPercent = Math.max(0, Math.min(100, (currentTime / safeDuration) * 100));
  const bufferedPercent = Math.max(0, Math.min(100, (bufferedEnd / safeDuration) * 100));

  return (
    <div
      ref={containerRef}
      data-cinema-player-fullscreen="true"
      onMouseMove={resetControlsTimeout}
      onClick={resetControlsTimeout}
      className={`fixed inset-0 z-50 bg-black flex flex-col select-none overflow-hidden ${
        !showControls && !isVirtualCursorActive ? 'cursor-none' : ''
      }`}
    >
      {/* ========================================================
          DEDICATED TV REMOTE & MOUSE TOP CONTROL BAR
          ======================================================== */}
      <div
        className={`shrink-0 z-30 bg-[#07090e] border-b border-white/15 px-2.5 sm:px-5 py-1.5 sm:py-2 space-y-1.5 transition-all duration-300 ${
          showControls
            ? 'opacity-100 max-h-48 pointer-events-auto'
            : 'opacity-0 max-h-0 py-0 border-b-0 overflow-hidden pointer-events-none'
        }`}
      >
          {/* Row 1: Unified Single-Row Navigation Strip (D-Pad Left/Right steps across every control!) */}
          <div
            data-nav-row="player-top"
            className="flex items-center justify-between gap-2 w-full min-w-0"
          >
            {/* Left: Back to Movie Menu Button + Compact Title */}
            <div className="flex items-center gap-2 min-w-0 shrink">
              <button
                ref={backBtnRef}
                type="button"
                onClick={onClose}
                tabIndex={0}
                className="px-2.5 py-2 sm:py-2 rounded-xl bg-white/10 hover:bg-red-600 text-white transition-all active:scale-95 shrink-0 tv-btn-focus focus:outline-none border border-white/10 flex items-center gap-1.5 text-xs font-extrabold"
                aria-label={t('closePlayer')}
                title="Повернутися в меню фільму (ESC / Назад)"
              >
                <ArrowLeft className="w-4 h-4 sm:w-4 sm:h-4 shrink-0" />
                <span className="hidden sm:inline">Меню</span>
              </button>
              <div className="min-w-0 hidden xs:block sm:block max-w-[130px] sm:max-w-[220px] lg:max-w-[320px]">
                <h2 className="text-white font-bold text-xs sm:text-sm truncate">{title}</h2>
                <p className="text-[10px] text-amber-400 font-medium truncate">
                  {isSeries
                    ? `${t('seasonWord')} ${activeSeason} • ${t('episodeWord')} ${activeEpisode}`
                    : subtitle || `${media.year} • ${preferredQuality}`}
                </p>
              </div>
            </div>

            {/* Right: Scrollable Primary Player Controls (Never clipped, 100% D-Pad & Mouse accessible!) */}
            <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto scrollbar-none py-0.5 px-0.5 max-w-full">
              {!(isVipRoom && !isNativeVideoMode) && (
                <>
                  {/* 1. LANGUAGE / AUDIO SELECTOR BUTTON */}
                  <button
                    ref={audioBtnRef}
                    type="button"
                    onClick={() => toggleMenu('audio')}
                    tabIndex={0}
                    className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border whitespace-nowrap shrink-0 transition-all tv-btn-focus focus:outline-none ${
                      activeMenu === 'audio'
                        ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-lg shadow-amber-500/30'
                        : 'bg-amber-500/20 text-amber-300 border-amber-500/40 hover:bg-amber-500/30'
                    }`}
                    title="Змінити мову та озвучення (A)"
                  >
                    <Radio className="w-3.5 h-3.5 shrink-0" />
                    <span>Мова: {getCurrentAudioLabel()}</span>
                  </button>

                  {/* 2. QUALITY SELECTOR BUTTON */}
                  <button
                    ref={qualityBtnRef}
                    type="button"
                    onClick={() => toggleMenu('quality')}
                    tabIndex={0}
                    className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border whitespace-nowrap shrink-0 transition-all tv-btn-focus focus:outline-none ${
                      activeMenu === 'quality'
                        ? 'bg-emerald-500 text-slate-950 border-emerald-300 shadow-lg shadow-emerald-500/30'
                        : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/30'
                    }`}
                    title="Змінити якість відео (Q)"
                  >
                    <Settings className="w-3.5 h-3.5 shrink-0" />
                    <span>Якість: {getCurrentQualityLabel()}</span>
                  </button>

                  {/* 3. PRO MEDIA CENTER SETTINGS BUTTON */}
                  <button
                    ref={settingsBtnRef}
                    type="button"
                    onClick={() => toggleMenu('settings')}
                    tabIndex={0}
                    className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border whitespace-nowrap shrink-0 transition-all tv-btn-focus focus:outline-none ${
                      activeMenu === 'settings'
                        ? 'bg-cyan-500 text-slate-950 border-cyan-300 shadow-lg shadow-cyan-500/30'
                        : 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40 hover:bg-cyan-500/30'
                    }`}
                    title="Налаштування плеєра, звуку та проєктора (S)"
                  >
                    <Sliders className="w-3.5 h-3.5 shrink-0" />
                    <span>Налаштування</span>
                  </button>
                </>
              )}

              {/* 4. TORRENT STREAM BUTTON */}
              <button
                ref={torrentsBtnRef}
                type="button"
                onClick={() => toggleMenu('torrents')}
                tabIndex={0}
                className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border whitespace-nowrap shrink-0 transition-all tv-btn-focus focus:outline-none ${
                  activeMenu === 'torrents' || activeServer?.mode === 'torrent'
                    ? 'bg-purple-600 text-white border-purple-400 shadow-lg shadow-purple-600/30'
                    : 'bg-purple-500/15 text-purple-300 border-purple-500/35 hover:bg-purple-500/25'
                }`}
                title="Торренти онлайн P2P (T)"
              >
                <HardDrive className="w-3.5 h-3.5 shrink-0" />
                <span>⚡ Торренти</span>
                {torrentStreams.length > 0 && (
                  <span className="px-1.5 py-0.2 text-[10px] rounded-full bg-purple-500/30 text-purple-200">
                    {torrentStreams.length}
                  </span>
                )}
              </button>

              {/* 5. Series Season & Episode Selector Buttons */}
              {isSeries && (
                <div className="flex items-center gap-1 bg-white/5 p-0.5 rounded-xl border border-white/10 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveEpisode((prev) => Math.max(1, prev - 1));
                      showOsd(`⏮ Серія ${Math.max(1, activeEpisode - 1)}`);
                    }}
                    disabled={activeEpisode <= 1}
                    tabIndex={0}
                    className="p-1.5 rounded-lg hover:bg-white/15 disabled:opacity-30 text-white tv-btn-focus focus:outline-none"
                    title={t('prevEpisode')}
                  >
                    <SkipBack className="w-3.5 h-3.5" />
                  </button>

                  <button
                    ref={episodesBtnRef}
                    type="button"
                    onClick={() => toggleMenu('episodes')}
                    tabIndex={0}
                    className={`px-2.5 py-1 rounded-lg text-xs font-extrabold flex items-center gap-1 transition-all tv-btn-focus focus:outline-none ${
                      activeMenu === 'episodes'
                        ? 'bg-red-600 text-white'
                        : 'bg-white/10 text-amber-300 hover:bg-white/20'
                    }`}
                    title="Вибір сезону та серії (E)"
                  >
                    <Layers className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      С{activeSeason}:Е{activeEpisode}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveEpisode((prev) => prev + 1);
                      showOsd(`⏭ Серія ${activeEpisode + 1}`);
                    }}
                    tabIndex={0}
                    className="p-1.5 rounded-lg hover:bg-white/15 text-white tv-btn-focus focus:outline-none"
                    title={t('nextEpisode')}
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* 6. Next Server Quick Failover Button */}
              {availableServers.filter((s) => s.mode === 'embed').length > 1 && (
                <button
                  type="button"
                  onClick={switchToNextServer}
                  tabIndex={0}
                  className="px-2.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold flex items-center gap-1 shadow-md shadow-red-600/30 active:scale-95 whitespace-nowrap shrink-0 transition-all tv-btn-focus focus:outline-none"
                  title={t('nextServer')}
                >
                  <span>{t('nextServer')}</span>
                  <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                </button>
              )}

              {/* 7. Virtual Remote Mouse Cursor Toggle */}
              <button
                ref={cursorBtnRef}
                type="button"
                onClick={() => {
                  const next = !isVirtualCursorActive;
                  setIsVirtualCursorActive(next);
                  showOsd(
                    next
                      ? '🖱️ Курсор пульта увімкнено (Стрілки = рух, ОК = клік, Назад = вихід)'
                      : '🖱️ Курсор пульта вимкнено'
                  );
                }}
                tabIndex={0}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 border whitespace-nowrap shrink-0 transition-all tv-btn-focus focus:outline-none ${
                  isVirtualCursorActive
                    ? 'bg-blue-600 text-white border-blue-400 shadow-lg shadow-blue-600/40'
                    : 'bg-white/10 text-slate-200 border-white/15 hover:bg-white/20'
                }`}
                title="Віртуальна мишка для пульта (клік всередині плеєра)"
              >
                <MousePointer className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">Курсор</span>
              </button>

              {/* 8. Fullscreen / Landscape Lock Button */}
              <button
                type="button"
                onClick={toggleAndroidLandscape}
                tabIndex={0}
                className={`p-1.5 sm:p-2 rounded-xl text-xs font-bold flex items-center gap-1 border shrink-0 transition-all tv-btn-focus focus:outline-none ${
                  isLandscapeLocked || isFullscreen
                    ? 'bg-amber-500 text-slate-950 border-amber-400'
                    : 'bg-white/10 text-slate-200 border-white/15 hover:bg-white/20'
                }`}
                title={isLandscapeLocked || isFullscreen ? 'Звичайний екран (F11 / F)' : 'Повний екран (F11 / F)'}
              >
                <Smartphone
                  className={`w-4 h-4 sm:hidden ${isLandscapeLocked ? 'rotate-90' : ''} transition-transform`}
                />
                {isLandscapeLocked || isFullscreen ? (
                  <Minimize className="w-4 h-4 hidden sm:block" />
                ) : (
                  <Maximize className="w-4 h-4 hidden sm:block" />
                )}
              </button>
            </div>
          </div>

          {/* Row 2: Multi-Server Switcher Carousel with Left/Right Scroll Buttons */}
          <div
            data-nav-row="player-servers"
            className="flex items-center gap-1.5 w-full min-w-0"
          >
            <span className="text-[10px] font-bold text-slate-400 uppercase hidden sm:flex items-center gap-1 shrink-0 mr-0.5">
              <Server className="w-3 h-3 text-red-500" /> {t('serverLabel')}
            </span>

            <button
              type="button"
              data-dpad-skip="true"
              onClick={() => scrollServersRow('left')}
              tabIndex={0}
              className="p-1 rounded-lg bg-white/5 hover:bg-red-600 text-slate-300 hover:text-white shrink-0 transition-colors tv-btn-focus focus:outline-none border border-white/10"
              aria-label="Попередні сервери"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>

            <div
              ref={serversRowRef}
              onWheel={(e) => {
                if (serversRowRef.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  serversRowRef.current.scrollLeft += e.deltaY;
                }
              }}
              className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto scrollbar-none py-0.5 px-0.5"
            >
              {availableServers
                .filter((srv, idx) => {
                  if (srv.mode !== 'torrent') return true;
                  if (activeServer?.id === srv.id) return true;
                  const firstTorrentIdx = availableServers.findIndex((s) => s.mode === 'torrent');
                  return idx - firstTorrentIdx < 4;
                })
                .map((srv) => {
                  const active = activeServer?.id === srv.id;
                  const health = serverHealthMap[srv.id];
                  const isUa = srv.id.includes('ashdi') || srv.langs?.includes('UA');
                  const isTorrent = srv.mode === 'torrent';

                  return (
                    <button
                      key={srv.id}
                      type="button"
                      onClick={() => {
                        userExplicitlySelectedServerRef.current = true;
                        autoFailoverTriedRef.current.clear();
                        setSelectedServerId(srv.id);
                        if (srv.mode === 'torrent' && srv.magnet) {
                          setCurrentMagnet(srv.magnet);
                        }
                        if (srv.id.startsWith('ua-') || srv.langs?.includes('UA')) {
                          sendIframeCommand('preferLanguage', { lang: 'ua' });
                        }
                        showOsd(`📡 ${srv.name}`);
                      }}
                      tabIndex={0}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap flex items-center gap-1.5 border transition-all shrink-0 tv-btn-focus focus:outline-none ${
                        active
                          ? isTorrent
                            ? 'bg-purple-600 text-white border-purple-400 shadow-md shadow-purple-600/30'
                            : 'bg-red-600 text-white border-red-500 shadow-md shadow-red-600/30'
                          : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/15 hover:text-white'
                      }`}
                    >
                      {isTorrent ? (
                        <span>⚡</span>
                      ) : isUa ? (
                        <span>🇺🇦</span>
                      ) : health === 'ok' ? (
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      ) : null}

                      <span>{srv.name}</span>
                      <span
                        className={`text-[9px] px-1 py-0.2 rounded ${
                          active ? 'bg-black/30 text-amber-300' : 'bg-white/10 text-slate-400'
                        }`}
                      >
                        {srv.badge}
                      </span>
                    </button>
                  );
                })}

              {activeServer?.mode === 'native' && (
                <button
                  type="button"
                  onClick={() => setShowCustomUrlInput(!showCustomUrlInput)}
                  tabIndex={0}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30 whitespace-nowrap flex items-center gap-1 shrink-0 tv-btn-focus focus:outline-none"
                >
                  <Link2 className="w-3 h-3" /> {t('customStream')}
                </button>
              )}
            </div>

            <button
              type="button"
              data-dpad-skip="true"
              onClick={() => scrollServersRow('right')}
              tabIndex={0}
              className="p-1 rounded-lg bg-white/5 hover:bg-red-600 text-slate-300 hover:text-white shrink-0 transition-colors tv-btn-focus focus:outline-none border border-white/10"
              aria-label="Наступні сервери"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Custom Stream URL Bar */}
          {showCustomUrlInput && activeServer?.mode === 'native' && (
            <div className="flex items-center gap-2 pt-1">
              <input
                type="url"
                value={customStreamUrl}
                onChange={(e) => setCustomStreamUrl(e.target.value)}
                placeholder={t('customStreamPlaceholder')}
                className="flex-1 bg-black/60 border border-white/20 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-red-500"
              />
              <button
                type="button"
                onClick={() => setShowCustomUrlInput(false)}
                tabIndex={0}
                className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold tv-btn-focus focus:outline-none"
              >
                OK
              </button>
            </div>
          )}
        </div>

      {/* Auto Failover Notification Toast */}
      {autoFailoverMsg && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 z-40 bg-black/95 border border-amber-500 text-amber-300 px-4 py-2 rounded-xl text-xs font-bold shadow-2xl flex items-center gap-2 animate-fadeIn">
          <AlertCircle className="w-4 h-4 text-amber-400" />
          <span>{autoFailoverMsg}</span>
        </div>
      )}

      {/* ========================================================
          QUICK OVERLAY MENUS FOR TV REMOTE & MOUSE
          (Scoped with data-modal-scope="true" for 100% D-Pad focus lock)
          ======================================================== */}
      {activeMenu !== 'none' && (
        <div
          data-modal-scope="true"
          data-modal-backdrop="true"
          className="absolute inset-0 z-40 bg-black/85 flex items-center justify-center p-3 sm:p-5 animate-fadeIn"
          onClick={(e) => {
            if (e.target === e.currentTarget && Date.now() - modalOpenedAtRef.current > 380) {
              setActiveMenu('none');
            }
          }}
        >
          <div
            ref={modalBoxRef}
            className="bg-[#0b0f19] border border-white/20 rounded-2xl max-w-lg w-full p-4 sm:p-5 space-y-4 shadow-2xl text-left max-h-[86dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-white/10 pb-3 shrink-0">
              <h3 className="text-white text-sm sm:text-lg font-extrabold flex items-center gap-2">
                {activeMenu === 'audio' && (
                  <>
                    <Radio className="w-5 h-5 text-amber-400 shrink-0" />
                    <span>Вибір мови та студії озвучення</span>
                  </>
                )}
                {activeMenu === 'quality' && (
                  <>
                    <Settings className="w-5 h-5 text-emerald-400 shrink-0" />
                    <span>Вибір якості відео та потоку</span>
                  </>
                )}
                {activeMenu === 'settings' && (
                  <>
                    <Sliders className="w-5 h-5 text-cyan-400 shrink-0" />
                    <span>Налаштування медіа-комбайна та проєктора</span>
                  </>
                )}
                {activeMenu === 'torrents' && (
                  <>
                    <HardDrive className="w-5 h-5 text-purple-400 shrink-0" />
                    <span>P2P Торренти онлайн ({torrentStreams.length})</span>
                  </>
                )}
                {activeMenu === 'episodes' && (
                  <>
                    <Layers className="w-5 h-5 text-red-500 shrink-0" />
                    <span>Вибір сезону та серії</span>
                  </>
                )}
              </h3>
              <button
                type="button"
                onClick={() => setActiveMenu('none')}
                tabIndex={0}
                className="p-2 rounded-xl bg-white/10 hover:bg-red-600 text-slate-200 hover:text-white transition-all tv-btn-focus focus:outline-none"
                aria-label="Закрити меню"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 1. AUDIO / LANGUAGE CHANNELS + INTERNAL REZKA VOICES MENU */}
            {activeMenu === 'audio' && (
              <div className="space-y-3 overflow-y-auto custom-scrollbar pr-1">
                {/* Internal Voiceover Studios detected inside current player (e.g. Rezka / Ashdi) */}
                {iframeVoices.length > 0 && (
                  <div className="space-y-2 pb-2 border-b border-white/10">
                    <p className="text-xs font-extrabold text-amber-400 uppercase">
                      🎙️ Доріжки озвучення всередині поточного плеєра ({activeServer?.name}):
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {iframeVoices.map((v) => (
                        <button
                          key={`${v.index}-${v.label}`}
                          type="button"
                          onClick={() => {
                            userSelectedAudioTrackRef.current = typeof v.index === 'number' ? v.index : null;
                            setIframeVoices((prev) =>
                              prev.map((item) => ({
                                ...item,
                                active: item.index === v.index && item.label === v.label,
                              }))
                            );
                            if (hlsRef.current && typeof v.index === 'number' && v.index >= 0 && v.index < (hlsRef.current.audioTracks?.length || 0)) {
                              hlsRef.current.audioTrack = v.index;
                            } else {
                              sendIframeCommand('selectInternalVoice', {
                                index: v.index,
                                label: v.label,
                              });
                            }
                            showOsd(`🎙️ Озвучка: ${v.label}`);
                            setTimeout(() => setActiveMenu('none'), 160);
                          }}
                          tabIndex={0}
                          className={`p-2.5 rounded-xl border text-left text-xs font-bold flex items-center justify-between transition-all tv-btn-focus focus:outline-none ${
                            v.active
                              ? 'bg-amber-500 text-slate-950 border-amber-300'
                              : 'bg-white/5 text-slate-200 border-white/10 hover:bg-white/15'
                          }`}
                        >
                          <span className="truncate">{v.label}</span>
                          {v.active && <Check className="w-4 h-4 shrink-0 ml-1" />}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div
                  data-nav-row="audio-lang-filters"
                  className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-1"
                >
                  {[
                    { id: 'all', label: '🌐 Усі сервери' },
                    { id: 'ua', label: '🇺🇦 Українська' },
                    { id: 'en', label: '🇬🇧 English' },
                    { id: 'ru', label: '🎙️ Русский' },
                    { id: 'multi', label: '🎭 Multi / Студії' },
                  ].map((lf) => (
                    <button
                      key={lf.id}
                      type="button"
                      onClick={() => {
                        const isAlive = (s: StreamServer) =>
                          !failedServerIdsRef.current.has(s.id) && serverHealthMap[s.id] !== 'dead';

                        if (lf.id === 'ua') {
                          setAudioLangFilter('ua');
                          const switchedHls = switchHlsAudioLang('uk');
                          if (!switchedHls) {
                            const uaCand =
                              availableServers.find(
                                (s) =>
                                  isAlive(s) &&
                                  (s.id === 'rezka-kinogram' ||
                                    s.id.startsWith('rezka-') ||
                                    s.id === 'ua-ashdi' ||
                                    s.id.startsWith('ua-') ||
                                    s.langs?.includes('UA'))
                              ) ||
                              availableServers.find(
                                (s) => s.id.startsWith('rezka-') || s.id.startsWith('ua-') || s.langs?.includes('UA')
                              );
                            if (uaCand && activeServer && !activeServer.langs?.includes('UA')) {
                              userExplicitlySelectedServerRef.current = true;
                              setSelectedServerId(uaCand.id);
                            }
                          }
                          sendIframeCommand('preferLanguage', { lang: 'ua' });
                          showOsd('🇺🇦 Увімкнено українську озвучку');
                          return;
                        }
                        if (lf.id === 'en') {
                          setAudioLangFilter('en');
                          if (switchHlsAudioLang('en')) {
                            showOsd('🇬🇧 English Audio активовано');
                            return;
                          }
                          const enCand =
                            availableServers.find(
                              (s) =>
                                isAlive(s) &&
                                !s.id.startsWith('ua-') &&
                                !s.id.startsWith('rezka-') &&
                                (s.id === 'vidlink' ||
                                  s.id.startsWith('vidsrc') ||
                                  s.id === 'vidzee' ||
                                  s.id === 'vidrock' ||
                                  s.id === '2embed-vip' ||
                                  s.langs?.includes('EN'))
                            ) || availableServers.find((s) => s.langs?.includes('EN'));
                          if (enCand) {
                            userExplicitlySelectedServerRef.current = true;
                            setSelectedServerId(enCand.id);
                            sendIframeCommand('preferLanguage', { lang: 'en' });
                            showOsd(`🇬🇧 ${enCand.name}`);
                          }
                          return;
                        }
                        if (lf.id === 'ru') {
                          setAudioLangFilter('ru');
                          if (switchHlsAudioLang('ru')) {
                            showOsd('🎙️ Русская озвучка активирована');
                            return;
                          }
                          const ruCand =
                            availableServers.find(
                              (s) =>
                                isAlive(s) &&
                                (s.id.startsWith('rezka-') || s.id === 'kinobox-multi' || s.langs?.includes('RU'))
                            ) || availableServers.find((s) => s.id.startsWith('rezka-') || s.langs?.includes('RU'));
                          if (ruCand) {
                            userExplicitlySelectedServerRef.current = true;
                            setSelectedServerId(ruCand.id);
                            sendIframeCommand('preferLanguage', { lang: 'ru' });
                            showOsd(`🎙️ ${ruCand.name}`);
                          }
                          return;
                        }
                        if (lf.id === 'multi') {
                          setAudioLangFilter('multi');
                          const multiCand =
                            availableServers.find(
                              (s) =>
                                isAlive(s) &&
                                (s.id.startsWith('rezka-') ||
                                  s.id.includes('vidsrc-wtf') ||
                                  s.id.includes('multiembed') ||
                                  s.langs?.includes('MULTI'))
                            ) || availableServers.find((s) => s.langs?.includes('MULTI'));
                          if (multiCand) {
                            userExplicitlySelectedServerRef.current = true;
                            setSelectedServerId(multiCand.id);
                            sendIframeCommand('preferLanguage', {
                              lang: language === 'uk' ? 'ua' : language,
                            });
                            showOsd(`🎭 ${multiCand.name}`);
                          }
                          return;
                        }
                        setAudioLangFilter(lf.id);
                      }}
                      tabIndex={0}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap border transition-all tv-btn-focus focus:outline-none ${
                        audioLangFilter === lf.id
                          ? 'bg-amber-500 text-slate-950 border-amber-400 font-black shadow'
                          : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/15'
                      }`}
                    >
                      {lf.label}
                    </button>
                  ))}
                </div>

                {/* Quick button to open internal player voice dropdown */}
                <button
                  type="button"
                  onClick={() => {
                    sendIframeCommand('openInternalMenu', { target: 'voice' });
                    showOsd('🎙️ Меню озвучки всередині плеєра відкрито');
                    setTimeout(() => setActiveMenu('none'), 180);
                  }}
                  tabIndex={0}
                  className="w-full p-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-extrabold flex items-center justify-between transition-all tv-btn-focus focus:outline-none"
                >
                  <span>🎛️ Відкрити внутрішній список студій озвучки в плеєрі (Rezka / Ashdi)</span>
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </button>

                <div className="space-y-2">
                  {availableServers
                    .filter((srv) => srv.mode !== 'torrent' || srv.id === activeServer?.id)
                    .filter((srv) => {
                      if (audioLangFilter === 'all') return true;
                      const idLow = srv.id.toLowerCase();
                      if (audioLangFilter === 'ua')
                        return (
                          idLow.startsWith('ua-') ||
                          idLow.includes('ashdi') ||
                          idLow.includes('rezka') ||
                          idLow.includes('kinobox') ||
                          srv.langs?.includes('UA')
                        );
                      if (audioLangFilter === 'en')
                        return (
                          !idLow.startsWith('ua-') &&
                          !idLow.includes('rezka') &&
                          !idLow.includes('kinobox') &&
                          (idLow === 'vidlink' ||
                            idLow.startsWith('vidsrc') ||
                            idLow === 'vidzee' ||
                            idLow === 'vidrock' ||
                            idLow === '2embed-vip' ||
                            srv.langs?.includes('EN'))
                        );
                      if (audioLangFilter === 'ru')
                        return idLow.includes('rezka') || idLow.includes('kinobox') || srv.langs?.includes('RU');
                      return (
                        srv.langs?.includes('MULTI') ||
                        srv.langs?.includes('RU') ||
                        idLow.includes('rezka')
                      );
                    })
                    .map((srv) => {
                      const isCur = activeServer?.id === srv.id;
                      const idLow = srv.id.toLowerCase();
                      const isUa = idLow.startsWith('ua-') || idLow.includes('ashdi');
                      const isRezka = idLow.includes('rezka');
                      const isTorrent = srv.mode === 'torrent';

                      const getDesc = () => {
                        if (idLow.includes('rezka-embess'))
                          return '🇺🇦 HDRezka #1 (Головний сервер): Українська озвучка в пріоритеті + усі студії та оригінал 1080p';
                        if (idLow.includes('rezka-namy'))
                          return '🇺🇦 HDRezka #2 (Пряме дзеркало): Український переклад, дубляж та студії 1080p';
                        if (idLow.includes('rezka-kinogram'))
                          return '🇺🇦 HDRezka #3 (Kinogram VIP): Український дубляж та багатозвучка 1080p';
                        if (idLow.includes('ashdi'))
                          return '🇺🇦 Повний професійний український дубляж (UAKino / Ashdi)';
                        if (idLow.includes('kinobox'))
                          return '🇺🇦 Каскадний балансер: HDRezka • Ashdi • VidLink (Українська / Multi)';
                        if (isRezka)
                          return '🎭 Багатоголосе озвучення (UA / EN / Rezka / LostFilm)';
                        if (isTorrent)
                          return '⚡ P2P потік без стиснення з оригінальними доріжками';
                        return '🇬🇧 English Original 4K / 1080p + Multi Subtitles';
                      };

                      return (
                        <button
                          key={srv.id}
                          type="button"
                          data-menu-initial-focus={isCur ? 'true' : undefined}
                          onClick={() => {
                            userExplicitlySelectedServerRef.current = true;
                            autoFailoverTriedRef.current.clear();
                            setSelectedServerId(srv.id);
                            if (isTorrent && srv.magnet) setCurrentMagnet(srv.magnet);
                            if (srv.id.startsWith('ua-') || srv.id.includes('ashdi')) {
                              sendIframeCommand('preferLanguage', { lang: 'ua' });
                            } else if (srv.id.startsWith('rezka-') || srv.id.includes('kinobox')) {
                              sendIframeCommand('preferLanguage', {
                                lang: language === 'uk' ? 'ua' : language,
                              });
                            } else if (srv.langs?.includes('EN')) {
                              sendIframeCommand('preferLanguage', { lang: 'en' });
                            }
                            showOsd(`🔊 ${srv.name}`);
                            setTimeout(() => setActiveMenu('none'), 160);
                          }}
                          tabIndex={0}
                          className={`w-full p-3 rounded-xl border text-left flex items-center justify-between transition-all tv-btn-focus focus:outline-none ${
                            isCur
                              ? 'bg-red-600 text-white border-red-400 shadow-md'
                              : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/15'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="text-xl shrink-0">
                              {isUa
                                ? '🇺🇦'
                                : isRezka
                                  ? '🎭'
                                  : isTorrent
                                    ? '⚡'
                                    : '🇬🇧'}
                            </span>
                            <div className="min-w-0">
                              <h4 className="font-bold text-sm truncate">{srv.name}</h4>
                              <p className="text-xs text-slate-300 line-clamp-1">{getDesc()}</p>
                            </div>
                          </div>
                          {isCur && <Check className="w-5 h-5 text-white shrink-0 ml-2" />}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}

            {/* 2. QUALITY & STREAM RESOLUTION MENU */}
            {activeMenu === 'quality' && (
              <div className="space-y-4 overflow-y-auto custom-scrollbar pr-1">
                <div className="space-y-2">
                  <p className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
                    1. Роздільна здатність відео (перемикає і в самому плеєрі, і потік):
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {[
                      {
                        q: 'auto' as const,
                        label: '⚡ Авто (Найкраща)',
                        desc: 'Автоматичний підбір максимальної чіткості під мережу',
                      },
                      {
                        q: '4K' as const,
                        label: '💎 Максимальна можлива (1080p / 4K)',
                        desc: 'Максимальна чіткість для Smart TV та проєкторів',
                      },
                      {
                        q: '1080p' as const,
                        label: '📺 1080p Full HD',
                        desc: 'Оптимальна висока якість без затримок',
                      },
                      {
                        q: '720p' as const,
                        label: '⚡ 720p HD Ready',
                        desc: 'Швидка буферизація при середній мережі',
                      },
                      {
                        q: '480p' as const,
                        label: '📱 480p SD Економ',
                        desc: 'Стабільне відтворення при слабкому інтернеті',
                      },
                    ].map((res) => {
                      const isSelectedRes = preferredQuality === res.q;
                      return (
                        <button
                          key={res.q}
                          type="button"
                          data-menu-initial-focus={isSelectedRes ? 'true' : undefined}
                          onClick={() => {
                            setPreferredQuality(res.q);
                            storageService.saveSettings({ defaultQuality: res.q });
                            window.AndroidCinemaBridge?.setPreferredQuality?.(res.q);
                            sendIframeCommand('selectInternalQuality', {
                              quality: res.q === 'auto' ? '1080p' : res.q,
                            });
                            if (hlsRef.current && hlsRef.current.levels.length > 0) {
                              if (res.q === 'auto') {
                                hlsRef.current.nextLevel = -1;
                                hlsRef.current.currentLevel = -1;
                              } else {
                                const targetH =
                                  res.q === '4K'
                                    ? 2160
                                    : res.q === '1080p'
                                      ? 1080
                                      : res.q === '720p'
                                        ? 720
                                        : 480;
                                let bestLevel = -1;
                                let minDiff = Infinity;
                                hlsRef.current.levels.forEach((lvl, idx) => {
                                  const diff = Math.abs((lvl.height || 1080) - targetH);
                                  if (diff < minDiff) {
                                    minDiff = diff;
                                    bestLevel = idx;
                                  }
                                });
                                hlsRef.current.nextLevel = bestLevel;
                                hlsRef.current.currentLevel = bestLevel;
                              }
                            }
                            showOsd(`💎 Якість: ${res.label}`);
                            setTimeout(() => setActiveMenu('none'), 180);
                          }}
                          tabIndex={0}
                          className={`p-3 rounded-xl border text-left flex items-center justify-between transition-all tv-btn-focus focus:outline-none ${
                            isSelectedRes
                              ? 'bg-emerald-600 text-white border-emerald-400 shadow-lg'
                              : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/15'
                          }`}
                        >
                          <div className="min-w-0 pr-2">
                            <h4 className="font-extrabold text-xs sm:text-sm">{res.label}</h4>
                            <p className="text-[11px] text-slate-300 line-clamp-1">{res.desc}</p>
                          </div>
                          {isSelectedRes && <Check className="w-5 h-5 text-white shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Real HLS video levels detected in direct stream */}
                {hlsLevels.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-white/10">
                    <p className="text-xs font-bold text-emerald-300 uppercase">
                      Доступні потоки відео (HLS):
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPreferredQuality('auto');
                          storageService.saveSettings({ defaultQuality: 'auto' });
                          if (hlsRef.current) {
                            hlsRef.current.nextLevel = -1;
                            hlsRef.current.currentLevel = -1;
                          }
                          showOsd('⚡ Автовибір якості HLS');
                        }}
                        tabIndex={0}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border tv-btn-focus focus:outline-none ${
                          preferredQuality === 'auto'
                            ? 'bg-emerald-600 text-white border-emerald-400'
                            : 'bg-white/10 hover:bg-emerald-600 text-white border-white/15'
                        }`}
                      >
                        Авто
                      </button>
                      {hlsLevels.map((lvl) => (
                        <button
                          key={lvl.index}
                          type="button"
                          onClick={() => {
                            if (hlsRef.current) {
                              hlsRef.current.nextLevel = lvl.index;
                              hlsRef.current.currentLevel = lvl.index;
                            }
                            const mapped: VideoQualityPref =
                              lvl.height >= 2000
                                ? '4K'
                                : lvl.height >= 1000
                                  ? '1080p'
                                  : lvl.height >= 700
                                    ? '720p'
                                    : '480p';
                            setPreferredQuality(mapped);
                            storageService.saveSettings({ defaultQuality: mapped });
                            showOsd(`📺 Потік: ${lvl.height || '?'}p`);
                          }}
                          tabIndex={0}
                          className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-emerald-600 text-white text-xs font-bold border border-white/15 tv-btn-focus focus:outline-none"
                        >
                          {lvl.height ? `${lvl.height}p` : `Рівень ${lvl.index + 1}`}
                          {lvl.bitrate ? ` (${(lvl.bitrate / 1000000).toFixed(1)} Мбіт/с)` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Internal quality levels detected inside current player */}
                {iframeQualities.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-white/10">
                    <p className="text-xs font-bold text-emerald-300 uppercase">
                      Внутрішні рівні якості поточного плеєра:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {iframeQualities.map((qStr) => (
                        <button
                          key={qStr}
                          type="button"
                          onClick={() => {
                            sendIframeCommand('selectInternalQuality', { quality: qStr });
                            showOsd(`📺 Якість плеєра: ${qStr}`);
                          }}
                          tabIndex={0}
                          className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-emerald-600 text-white text-xs font-bold border border-white/15 tv-btn-focus focus:outline-none"
                        >
                          {qStr}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Direct Server + Quality Selection */}
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <p className="text-xs font-bold text-amber-400 uppercase tracking-wider">
                    2. Пряме перемикання серверів за якістю:
                  </p>
                  <div className="space-y-2">
                    {availableServers
                      .filter((s) => s.mode === 'embed')
                      .slice(0, 8)
                      .map((srv) => {
                        const isCur = activeServer?.id === srv.id;
                        return (
                          <button
                            key={srv.id}
                            type="button"
                            onClick={() => {
                              userExplicitlySelectedServerRef.current = true;
                              autoFailoverTriedRef.current.clear();
                              setSelectedServerId(srv.id);
                              if (srv.badge.includes('4K')) setPreferredQuality('4K');
                              else setPreferredQuality('1080p');
                              if (srv.id.startsWith('ua-') || srv.langs?.includes('UA')) {
                                sendIframeCommand('preferLanguage', { lang: 'ua' });
                              }
                              showOsd(`📺 Сервер: ${srv.name}`);
                              setTimeout(() => setActiveMenu('none'), 160);
                            }}
                            tabIndex={0}
                            className={`w-full p-2.5 rounded-xl border text-left flex items-center justify-between transition-all tv-btn-focus focus:outline-none ${
                              isCur
                                ? 'bg-red-600/90 text-white border-red-400 shadow'
                                : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/15'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="px-2 py-0.5 rounded text-[10px] font-black bg-black/40 text-amber-300 shrink-0">
                                {srv.badge}
                              </span>
                              <span className="font-bold text-xs sm:text-sm truncate">
                                {srv.name}
                              </span>
                            </div>
                            {isCur && <Check className="w-4 h-4 text-white shrink-0" />}
                          </button>
                        );
                      })}
                  </div>
                </div>
              </div>
            )}

            {/* 3. PRO MEDIA CENTER & PROJECTOR SETTINGS MENU */}
            {activeMenu === 'settings' && (
              <div className="space-y-4 overflow-y-auto custom-scrollbar pr-1">
                {/* A. Audio Booster for Projectors */}
                <div className="space-y-2">
                  <p className="text-xs font-extrabold text-cyan-400 uppercase flex items-center gap-1.5">
                    <Volume2 className="w-4 h-4" />
                    <span>1. Підсилювач гучності (Audio Booster для проєктора):</span>
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {[
                      { g: 1.0, label: '100% Стандарт' },
                      { g: 1.5, label: '150% Чіткий діалог' },
                      { g: 2.0, label: '200% Проєктор Boost' },
                      { g: 3.0, label: '300% Максимум' },
                    ].map((b) => (
                      <button
                        key={b.g}
                        type="button"
                        data-menu-initial-focus={audioBoostLevel === b.g ? 'true' : undefined}
                        onClick={() => applyAudioBoost(b.g)}
                        tabIndex={0}
                        className={`p-2.5 rounded-xl border text-xs font-extrabold text-center transition-all tv-btn-focus focus:outline-none ${
                          audioBoostLevel === b.g
                            ? 'bg-cyan-500 text-slate-950 border-cyan-300 shadow-lg'
                            : 'bg-white/5 text-slate-200 border-white/10 hover:bg-white/15'
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* B. Aspect Ratio / Screen Zoom for Projectors */}
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <p className="text-xs font-extrabold text-amber-400 uppercase flex items-center gap-1.5">
                    <Monitor className="w-4 h-4" />
                    <span>2. Формат екрана та обрізка чорних смуг:</span>
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { m: 'contain' as const, label: '📐 16:9 Стандарт (Оригінал)' },
                      { m: 'cover' as const, label: '🔍 Без чорних смуг (Crop)' },
                      { m: 'fill' as const, label: '↔️ На весь екран (Stretch)' },
                      { m: 'zoom115' as const, label: '🎬 Кінозум 115% (21:9)' },
                    ].map((asp) => (
                      <button
                        key={asp.m}
                        type="button"
                        onClick={() => applyAspectMode(asp.m)}
                        tabIndex={0}
                        className={`p-2.5 rounded-xl border text-xs font-bold text-left flex items-center justify-between transition-all tv-btn-focus focus:outline-none ${
                          aspectMode === asp.m
                            ? 'bg-amber-500 text-slate-950 border-amber-300 shadow'
                            : 'bg-white/5 text-slate-200 border-white/10 hover:bg-white/15'
                        }`}
                      >
                        <span>{asp.label}</span>
                        {aspectMode === asp.m && <Check className="w-4 h-4 shrink-0" />}
                      </button>
                    ))}
                  </div>
                </div>

                {/* C. Picture Brightness / HDR Enhancer for Projectors */}
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <p className="text-xs font-extrabold text-emerald-400 uppercase flex items-center gap-1.5">
                    <Sun className="w-4 h-4" />
                    <span>3. Покращення картинки для проєктора (HDR / Яскравість):</span>
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { p: 'normal' as const, label: '🎬 Стандартна картинка' },
                      { p: 'projector_bright' as const, label: '☀️ Яскравий проєктор (+25%)' },
                      { p: 'cinema_hdr' as const, label: '💎 Кінозал HDR Контраст' },
                      { p: 'warm' as const, label: '🌙 Теплий вечірній фільтр' },
                    ].map((pr) => (
                      <button
                        key={pr.p}
                        type="button"
                        onClick={() => applyPicturePreset(pr.p)}
                        tabIndex={0}
                        className={`p-2.5 rounded-xl border text-xs font-bold text-left flex items-center justify-between transition-all tv-btn-focus focus:outline-none ${
                          picturePreset === pr.p
                            ? 'bg-emerald-600 text-white border-emerald-400 shadow'
                            : 'bg-white/5 text-slate-200 border-white/10 hover:bg-white/15'
                        }`}
                      >
                        <span>{pr.label}</span>
                        {picturePreset === pr.p && <Check className="w-4 h-4 shrink-0" />}
                      </button>
                    ))}
                  </div>
                </div>

                {/* D. Playback Speed */}
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <p className="text-xs font-extrabold text-purple-400 uppercase flex items-center gap-1.5">
                    <Gauge className="w-4 h-4" />
                    <span>4. Швидкість відтворення:</span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {[0.5, 0.75, 1.0, 1.25, 1.5, 2.0].map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => applyPlaybackSpeed(spd)}
                        tabIndex={0}
                        className={`px-3.5 py-2 rounded-xl border text-xs font-extrabold transition-all tv-btn-focus focus:outline-none ${
                          playbackSpeed === spd
                            ? 'bg-purple-600 text-white border-purple-400 shadow'
                            : 'bg-white/5 text-slate-200 border-white/10 hover:bg-white/15'
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                </div>

                {/* E. Direct Internal Iframe Actions (Rezka / Ashdi) */}
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <p className="text-xs font-extrabold text-slate-300 uppercase">
                    5. Внутрішні елементи плеєра ({activeServer?.name}):
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        sendIframeCommand('openInternalMenu', { target: 'settings' });
                        setIsVirtualCursorActive(true);
                        showOsd('⚙️ Шестерню в плеєрі відкрито • Курсор увімкнено');
                        setActiveMenu('none');
                      }}
                      tabIndex={0}
                      className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white flex items-center justify-between tv-btn-focus focus:outline-none"
                    >
                      <span>⚙️ Відкрити шестерню в плеєрі</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsVirtualCursorActive(true);
                        showOsd('🖱️ Курсор пульта увімкнено (Стрілки = рух, ОК = клік)');
                        setActiveMenu('none');
                      }}
                      tabIndex={0}
                      className="p-2.5 rounded-xl bg-blue-600/30 hover:bg-blue-600/50 border border-blue-400/40 text-xs font-bold text-blue-200 flex items-center justify-between tv-btn-focus focus:outline-none"
                    >
                      <span>🖱️ Увімкнути курсор пульта</span>
                      <MousePointer className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* 4. TORRENTS MENU */}
            {activeMenu === 'torrents' && (
              <div className="space-y-3 overflow-y-auto custom-scrollbar pr-1">
                <div
                  data-nav-row="torrent-lang-filters"
                  className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-1"
                >
                  {[
                    { id: 'all', label: `⚡ Усі (${torrentStreams.length})` },
                    { id: 'ua', label: '🇺🇦 Українською' },
                    { id: '4k', label: '💎 4K HDR' },
                    { id: 'en', label: '🇬🇧 English' },
                    { id: 'ru', label: '🎙️ Русский' },
                  ].map((tf) => (
                    <button
                      key={tf.id}
                      type="button"
                      onClick={() => setTorrentLangFilter(tf.id)}
                      tabIndex={0}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap border transition-all tv-btn-focus focus:outline-none ${
                        torrentLangFilter === tf.id
                          ? 'bg-purple-600 text-white border-purple-400'
                          : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/15'
                      }`}
                    >
                      {tf.label}
                    </button>
                  ))}
                </div>

                <p className="text-xs text-slate-400">
                  Пряме програвання торрентів через вбудований P2P-рушій (Torrentio + TPB + YTS + EZTV):
                </p>
                {torrentStreams.length === 0 ? (
                  <div className="py-8 text-center text-slate-400 space-y-2">
                    <HardDrive className="w-8 h-8 mx-auto text-slate-500 animate-pulse" />
                    <p className="text-xs">Пошук відкритих P2P-роздач...</p>
                  </div>
                ) : (
                  torrentStreams
                    .filter((tItem) => matchesTorrentFilter(tItem, torrentLangFilter))
                    .map((tItem, idx) => (
                      <button
                        key={tItem.id}
                        type="button"
                        data-menu-initial-focus={idx === 0 ? 'true' : undefined}
                        onClick={() => {
                          setCurrentMagnet(tItem.magnet);
                          setSelectedServerId(`torrent-${tItem.id}`);
                          showOsd(`⚡ P2P: ${tItem.quality}`);
                          setTimeout(() => setActiveMenu('none'), 180);
                        }}
                        tabIndex={0}
                        className="w-full p-3 rounded-xl border border-white/10 bg-white/5 hover:bg-purple-900/40 hover:border-purple-500/50 text-left flex items-center justify-between transition-all tv-btn-focus focus:outline-none"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-600/30 text-purple-300 border border-purple-500/30">
                              {tItem.tracker}
                            </span>
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                              {tItem.quality}
                            </span>
                            <span className="text-xs font-mono text-emerald-400 font-bold">
                              ▲ {tItem.seeds} seeds
                            </span>
                            <span className="text-xs font-mono text-slate-400">{tItem.size}</span>
                          </div>
                          <h4 className="font-semibold text-white text-xs sm:text-sm line-clamp-1">
                            {tItem.title}
                          </h4>
                          <p className="text-[11px] text-slate-400">{tItem.audio}</p>
                        </div>
                        <div className="p-2 rounded-xl bg-purple-600 text-white shrink-0 ml-3 shadow-md">
                          <Play className="w-4 h-4 fill-white" />
                        </div>
                      </button>
                    ))
                )}
              </div>
            )}

            {/* 5. SEASONS & EPISODES SELECTOR MODAL */}
            {activeMenu === 'episodes' && (
              <div className="space-y-4 overflow-y-auto custom-scrollbar pr-1">
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-amber-400 uppercase">Оберіть сезон:</p>
                  <div
                    data-nav-row="season-selector"
                    className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-1"
                  >
                    {Array.from(
                      { length: Math.max(media.seasonsCount || 6, activeSeason) },
                      (_, i) => i + 1
                    ).map((sNum) => {
                      const isCurS = activeSeason === sNum;
                      return (
                        <button
                          key={sNum}
                          type="button"
                          onClick={() => {
                            setActiveSeason(sNum);
                            setActiveEpisode(1);
                          }}
                          tabIndex={0}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold whitespace-nowrap border transition-all tv-btn-focus focus:outline-none ${
                            isCurS
                              ? 'bg-amber-500 text-slate-950 border-amber-300 shadow'
                              : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/15'
                          }`}
                        >
                          {t('seasonWord')} {sNum}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-slate-300 uppercase">
                    Оберіть серію ({t('seasonWord')} {activeSeason}):
                  </p>
                  <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                    {Array.from({ length: 30 }, (_, i) => i + 1).map((eNum) => {
                      const isCurE = activeEpisode === eNum;
                      return (
                        <button
                          key={eNum}
                          type="button"
                          data-menu-initial-focus={isCurE ? 'true' : undefined}
                          onClick={() => {
                            setActiveEpisode(eNum);
                            showOsd(`📺 Сезон ${activeSeason} • Серія ${eNum}`);
                            setTimeout(() => setActiveMenu('none'), 180);
                          }}
                          tabIndex={0}
                          className={`py-2.5 px-2 rounded-xl text-xs font-extrabold border text-center transition-all tv-btn-focus focus:outline-none ${
                            isCurE
                              ? 'bg-red-600 text-white border-red-400 shadow-lg'
                              : 'bg-white/5 text-slate-200 border-white/10 hover:bg-white/15'
                          }`}
                        >
                          Еп. {eNum}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================
          MAIN VIDEO VIEWPORT
          ======================================================== */}
      <div
        style={getPictureFilterStyle()}
        className="relative flex-1 w-full bg-black flex items-center justify-center overflow-hidden transition-transform duration-200"
      >
        {/* Virtual Remote Mouse Cursor Overlay (when enabled for D-Pad remote) */}
        {isVirtualCursorActive && (
          <>
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 bg-blue-950/90 border border-blue-400 text-white px-4 py-1.5 rounded-full text-xs font-bold flex items-center gap-2 shadow-2xl">
              <span>🖱️ Курсор пульта: Стрілки = рух, ОК = клік</span>
              <button
                type="button"
                onClick={() => setIsVirtualCursorActive(false)}
                className="px-2 py-0.5 rounded-full bg-red-600 text-[10px] font-black"
              >
                Вийти (Назад)
              </button>
            </div>
            <div
              style={{
                left: `${virtualCursorPos.x * 100}%`,
                top: `${virtualCursorPos.y * 100}%`,
              }}
              className="fixed z-50 pointer-events-none -translate-x-1/2 -translate-y-1/2 transition-all duration-75"
            >
              <div className="relative flex items-center justify-center">
                <div className="w-8 h-8 rounded-full border-2 border-red-500 bg-red-500/30 shadow-[0_0_20px_rgba(239,68,68,1)] flex items-center justify-center">
                  <div className="w-2.5 h-2.5 rounded-full bg-white" />
                </div>
              </div>
            </div>
          </>
        )}

        {/* On-Screen Display (OSD) feedback for Remote Control and Mouse */}
        {osdMessage && (
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 pointer-events-none bg-black/95 border border-white/25 text-white px-6 py-3.5 rounded-2xl text-sm sm:text-xl font-black shadow-2xl animate-fadeIn flex items-center gap-3">
            <span>{osdMessage}</span>
          </div>
        )}

        {/* YouTube-style Double-Tap Seeking Animated Ripple Badges */}
        {doubleTapFeedback?.side === 'left' && (
          <div className="absolute left-8 top-1/2 -translate-y-1/2 z-40 pointer-events-none flex flex-col items-center gap-2 animate-bounce">
            <div className="w-20 h-20 rounded-full bg-white/20 backdrop-blur-md border border-white/30 flex items-center justify-center text-white shadow-2xl">
              <RotateCcw className="w-10 h-10 text-amber-300" />
            </div>
            <span className="text-white text-xs sm:text-sm font-black px-3 py-1 bg-black/80 rounded-full border border-white/20 shadow-lg">
              - {doubleTapFeedback.text}
            </span>
          </div>
        )}
        {doubleTapFeedback?.side === 'right' && (
          <div className="absolute right-8 top-1/2 -translate-y-1/2 z-40 pointer-events-none flex flex-col items-center gap-2 animate-bounce">
            <div className="w-20 h-20 rounded-full bg-white/20 backdrop-blur-md border border-white/30 flex items-center justify-center text-white shadow-2xl">
              <RotateCw className="w-10 h-10 text-amber-300" />
            </div>
            <span className="text-white text-xs sm:text-sm font-black px-3 py-1 bg-black/80 rounded-full border border-white/20 shadow-lg">
              + {doubleTapFeedback.text}
            </span>
          </div>
        )}
        {doubleTapFeedback?.side === 'center' && (
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-40 pointer-events-none flex items-center justify-center animate-ping">
            <div className="w-20 h-20 rounded-full bg-black/80 border border-white/30 flex items-center justify-center text-white shadow-2xl">
              {isPlaying ? <Pause className="w-10 h-10 fill-white" /> : <Play className="w-10 h-10 fill-white" />}
            </div>
          </div>
        )}

        {/* 1. TORRENT STREAMING VIEWPORT (TorrServer + Magnet Launcher) */}
        {activeServer?.mode === 'torrent' ? (
          <div className="relative w-full h-full flex items-center justify-center bg-[#05070c]">
            {torrServerStreamUrl ? (
              <div className="relative w-full h-full bg-black">
                <video
                  key={torrServerStreamUrl}
                  src={torrServerStreamUrl}
                  controls
                  autoPlay
                  playsInline
                  className="w-full h-full object-contain bg-black"
                  onError={() => {
                    setTorrServerStreamUrl(null);
                    setTorrServerError(
                      'Не вдалося відтворити потік із TorrServer у браузері (спробуйте відкрити у зовнішньому плеєрі або оберіть іншу роздачу).'
                    );
                  }}
                />
              </div>
            ) : torrServerChecking ? (
              <div className="flex flex-col items-center justify-center gap-3 px-6 text-center">
                <div className="w-12 h-12 rounded-full border-4 border-purple-600/30 border-t-purple-500 animate-spin" />
                <p className="text-xs sm:text-sm text-slate-200 font-semibold">
                  Підключення до TorrServer ({torrServerUrl})...
                </p>
                <p className="text-[11px] text-slate-400 max-w-md truncate">
                  {activeServer.name}
                </p>
              </div>
            ) : (
              <div className="w-full max-w-lg mx-4 p-5 sm:p-6 rounded-2xl bg-[#0d111d] border border-purple-500/30 shadow-2xl space-y-4">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-purple-500/15 border border-purple-500/30 text-purple-300 text-[10px] font-extrabold uppercase tracking-wider">
                    🧲 Торрент-роздача (TorrServer / Magnet)
                  </div>
                  <h3 className="text-sm sm:text-base font-extrabold text-white line-clamp-2">
                    {activeServer.name}
                  </h3>
                  {torrServerError && (
                    <p className="text-xs text-amber-300/90 leading-relaxed">
                      {torrServerError}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-slate-400 block">
                    Адреса локального або мережевого TorrServer:
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={torrServerUrl}
                      onChange={(e) => setTorrServerUrl(e.target.value)}
                      placeholder="http://127.0.0.1:8090"
                      className="flex-1 px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white focus:outline-none focus:border-purple-400"
                    />
                    <button
                      type="button"
                      tabIndex={0}
                      onClick={() => {
                        const m = activeServer.magnet || activeServer.url || currentMagnet;
                        if (m) connectTorrServer(m, torrServerUrl);
                      }}
                      className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-extrabold shrink-0 transition-all tv-btn-focus focus:outline-none"
                    >
                      ▶ Запустити
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <a
                    href={activeServer.magnet || activeServer.url || currentMagnet}
                    tabIndex={0}
                    className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/15 text-center transition-all tv-btn-focus focus:outline-none"
                  >
                    🧲 Відкрити в клієнті
                  </a>
                  <button
                    type="button"
                    tabIndex={0}
                    onClick={() => {
                      const m = activeServer.magnet || activeServer.url || currentMagnet;
                      if (!m) return;
                      navigator.clipboard?.writeText(m).catch(() => {});
                      setMagnetCopied(true);
                      showOsd('📋 Magnet-посилання скопійовано');
                    }}
                    className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/15 transition-all tv-btn-focus focus:outline-none"
                  >
                    {magnetCopied ? '✅ Magnet скопійовано' : '📋 Скопіювати Magnet'}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={switchToNextServer}
                  tabIndex={0}
                  className="w-full px-4 py-2.5 rounded-xl bg-red-600/90 hover:bg-red-600 text-white text-xs font-extrabold transition-all tv-btn-focus focus:outline-none"
                >
                  ⚡ Перемкнути на онлайн-сервер
                </button>
              </div>
            )}
          </div>
        ) : isExtractingDirect ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3 bg-[#05070c]">
            <div className="w-11 h-11 rounded-full border-4 border-red-600/30 border-t-red-600 animate-spin" />
            <p className="text-xs text-slate-300 font-medium">
              ⚡ Підключення прямого 1080p потоку ({activeServer?.name})...
            </p>
          </div>
        ) : activeServer && !isNativeVideoMode ? (
          /* 2. EMBED / IFRAME STREAMING VIEWPORT (Rezka, Ashdi, Videasy, VidLink, etc.) */
          <>
            {iframeLoading && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#05070c] z-10">
                <div className="w-11 h-11 rounded-full border-4 border-red-600/30 border-t-red-600 animate-spin" />
                <p className="text-xs text-slate-300 font-medium">
                  {t('connectingTo')}{' '}
                  <span className="text-amber-400 font-bold">{activeServer.name}</span> (
                  {preferredQuality})...
                </p>
                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={switchToNextServer}
                    tabIndex={0}
                    className="px-4 py-2 rounded-xl bg-white/10 hover:bg-red-600 text-white text-xs font-bold border border-white/15 transition-all tv-btn-focus focus:outline-none"
                  >
                    {t('nextServer')}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 px-6 text-center pt-1">
                  {t('serverSlowHint')}
                </p>
              </div>
            )}
            <iframe
              ref={iframeRef}
              key={effectiveEmbedUrl}
              src={effectiveEmbedUrl}
              title={title}
              scrolling="no"
              style={{ overflow: 'hidden' }}
              onLoad={() => {
                setIframeLoading(false);
                const isUa =
                  activeServer?.id.startsWith('ua-') ||
                  activeServer?.id.includes('ashdi') ||
                  activeServer?.langs?.includes('UA');
                if (isUa) {
                  sendIframeCommand('preferLanguage', { lang: 'ua' });
                }
                if (isSeries) {
                  sendIframeCommand('setEpisode', {
                    season: activeSeason,
                    episode: activeEpisode,
                  });
                }
              }}
              onError={() => {
                if (activeServer && activeServer.mode === 'embed') {
                  markServerDead(activeServer.url);
                  failedServerIdsRef.current.add(activeServer.id);
                  switchToNextWorkingServer('⚡ Перемикання на доступний сервер...', false);
                }
              }}
              referrerPolicy="origin"
              className="w-full h-full border-0 bg-black overflow-hidden"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              allowFullScreen
            />
          </>
        ) : (
          /* 3. NATIVE HTML5 / HLS VIDEO MODE */
          <video
            ref={videoRef}
            className={`w-full h-full cursor-pointer ${
              aspectMode === 'cover'
                ? 'object-cover'
                : aspectMode === 'fill'
                  ? 'object-fill'
                  : 'object-contain'
            }`}
            onClick={togglePlay}
            onTimeUpdate={() => {
              if (videoRef.current) {
                setCurrentTime(videoRef.current.currentTime);
                if (videoRef.current.buffered.length > 0) {
                  setBufferedEnd(
                    videoRef.current.buffered.end(videoRef.current.buffered.length - 1)
                  );
                }
              }
            }}
            onLoadedMetadata={() => {
              if (videoRef.current && videoRef.current.duration > 0) {
                setDuration(videoRef.current.duration);
              }
            }}
            onPlaying={() => {
              setIframeLoading(false);
              setIsPlaying(true);
            }}
            onEnded={() => setIsPlaying(false)}
            playsInline
            crossOrigin={isDirectHlsActive ? 'anonymous' : undefined}
          >
            {isDirectHlsActive &&
              extractedDirect?.subtitles?.map((sub, idx) => (
                <track
                  key={`${sub.url}-${idx}`}
                  kind="subtitles"
                  label={sub.name}
                  src={sub.url}
                  default={false}
                />
              ))}
          </video>
        )}
      </div>

      {/* ========================================================
          UNIFIED BOTTOM PLAYER CONTROL DOCK (hidden in VIP resource-embed/torrent mode so the source's own player handles 100% of seek/quality/play directly!)
          ======================================================== */}
      {!(isVipRoom && !isNativeVideoMode) && (
      <div
        className={`shrink-0 z-30 bg-[#07090e] border-t border-white/15 px-3 sm:px-5 py-2 space-y-2 transition-all duration-300 ${
          showControls
            ? 'opacity-100 max-h-48 pointer-events-auto'
            : 'opacity-0 max-h-0 py-0 border-t-0 overflow-hidden pointer-events-none'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Row 1: Interactive Timeline Scrubber / Seek Bar (Прокрутка) */}
        <div data-nav-row="player-bottom-seek" className="flex items-center gap-2.5 w-full">
          <span className="text-[11px] font-mono font-bold text-amber-400 shrink-0 min-w-[46px]">
            {formatTime(currentTime)}
          </span>

          <div
            ref={seekBarRef}
            tabIndex={0}
            role="button"
            data-player-seekbar="true"
            aria-label="Шкала прокрутки відео (Стрілки Вліво/Вправо на пульті або клік мишкою)"
            title="Прокрутка: натискайте Вліво / Вправо на пульті (-10с / +10с) або клікніть мишкою в потрібне місце"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width > 0) {
                const ratio = (e.clientX - rect.left) / rect.width;
                seekToRatio(ratio);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                e.stopPropagation();
                handleRemoteSeek(-10);
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                e.stopPropagation();
                handleRemoteSeek(10);
              } else if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                togglePlay();
              }
            }}
            className="group relative flex-1 h-4 bg-white/15 hover:bg-white/25 rounded-full cursor-pointer flex items-center px-0.5 tv-btn-focus focus:outline-none border border-white/10"
          >
              {/* Buffered track */}
              <div
                className="absolute top-0 left-0 bottom-0 bg-white/25 rounded-full pointer-events-none"
                style={{ width: `${bufferedPercent}%` }}
              />
              {/* Active playback progress track */}
              <div
                className="
                  absolute top-0 left-0 bottom-0 bg-gradient-to-r from-red-600 to-amber-500 rounded-full pointer-events-none transition-all duration-150
                "
                style={{ width: `${progressPercent}%` }}
              />
              {/* Scrubber thumb */}
              <div
                className="relative w-3.5 h-3.5 rounded-full bg-white shadow-[0_0_10px_rgba(239,68,68,1)] border-2 border-red-600 pointer-events-none -translate-x-1/2"
                style={{ left: `${progressPercent}%` }}
              />
            </div>

            <span className="text-[11px] font-mono text-slate-300 shrink-0 min-w-[46px] text-right">
              {formatTime(safeDuration)}
            </span>
          </div>

          {/* Row 2: Unified Remote & Mouse Bottom Action Controls */}
          <div
            data-nav-row="player-bottom-controls"
            className="flex items-center justify-between gap-1.5 overflow-x-auto scrollbar-none py-0.5 px-0.5"
          >
            {/* Left Transport Controls: Play/Pause, Volume */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                ref={bottomPlayBtnRef}
                type="button"
                onClick={togglePlay}
                tabIndex={0}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs sm:text-sm font-black flex items-center gap-2 shadow-lg shadow-red-600/40 active:scale-95 transition-all tv-btn-focus focus:outline-none"
                title="Пуск / Пауза (OK / K)"
              >
                {isPlaying ? (
                  <>
                    <Pause className="w-4 h-4 fill-white" />
                    <span>Пауза</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-white" />
                    <span>Пуск</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={toggleMute}
                tabIndex={0}
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/10 transition-all tv-btn-focus focus:outline-none"
                title="Звук Увімк/Вимк (M)"
              >
                {isMuted ? (
                  <VolumeX className="w-4 h-4 text-red-400" />
                ) : (
                  <Volume2 className="w-4 h-4 text-emerald-400" />
                )}
              </button>

              <button
                type="button"
                onClick={() => handleRemoteSeek(-10)}
                tabIndex={0}
                className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 active:scale-95 text-white font-bold text-xs flex items-center gap-1 border border-white/10 transition-all tv-btn-focus focus:outline-none"
                title={`${t('seekRewind10')} (Вліво на пульті)`}
              >
                <RotateCcw className="w-3.5 h-3.5 text-amber-300" />
                <span>-10с</span>
              </button>

              <button
                type="button"
                onClick={() => handleRemoteSeek(10)}
                tabIndex={0}
                className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 active:scale-95 text-white font-bold text-xs flex items-center gap-1 border border-white/10 transition-all tv-btn-focus focus:outline-none"
                title={`${t('seekForward10')} (Вправо на пульті)`}
              >
                <RotateCw className="w-3.5 h-3.5 text-amber-300" />
                <span>+10с</span>
              </button>
            </div>

            {/* Right Quick Media Center Controls: Voiceover, Quality, Settings, Aspect, Clean Screen */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => toggleMenu('audio')}
                tabIndex={0}
                className="px-2.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap transition-all tv-btn-focus focus:outline-none"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Мова / Озвучка</span>
              </button>

              <button
                type="button"
                onClick={() => toggleMenu('quality')}
                tabIndex={0}
                className="px-2.5 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap transition-all tv-btn-focus focus:outline-none"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>{preferredQuality}</span>
              </button>

              <button
                type="button"
                onClick={() => toggleMenu('settings')}
                tabIndex={0}
                className="px-2.5 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap transition-all tv-btn-focus focus:outline-none"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>Налаштування</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const order: Array<'contain' | 'cover' | 'fill' | 'zoom115'> = [
                    'contain',
                    'cover',
                    'fill',
                    'zoom115',
                  ];
                  const next = order[(order.indexOf(aspectMode) + 1) % order.length];
                  applyAspectMode(next);
                }}
                tabIndex={0}
                className="hidden md:flex px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 border border-white/15 text-xs font-bold items-center gap-1 whitespace-nowrap transition-all tv-btn-focus focus:outline-none"
                title="Змінити формат екрана (16:9 / Без смуг / 21:9)"
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>Масштаб</span>
              </button>

              {/* True Fullscreen / Rotate Orientation Button */}
              <button
                type="button"
                onClick={toggleAndroidLandscape}
                tabIndex={0}
                className={`p-1.5 rounded-xl border transition-all tv-btn-focus focus:outline-none ${
                  isFullscreen || isLandscapeLocked
                    ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold'
                    : 'bg-white/10 hover:bg-white/20 text-white border-white/15'
                }`}
                title={isFullscreen || isLandscapeLocked ? (t('exitFullscreen') || 'Вийти з повного екрану') : (t('enterFullscreen') || 'Повний екран')}
                aria-label={isFullscreen || isLandscapeLocked ? 'Вийти з повного екрану' : 'Повний екран'}
              >
                {isFullscreen || isLandscapeLocked ? (
                  <Minimize className="w-4 h-4" />
                ) : (
                  <Maximize className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
