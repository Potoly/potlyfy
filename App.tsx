import { NewsButton, useMusicNews } from './src/components/MusicNews';
import { buildDownloadedTrackIndex, collection, findLocalMatch, isCollection, linkLocal, mergeOnline, onlineTrack, videoFor, videoOf, watch } from './src/utils/online';
import { diagnostic } from './src/utils/diagnostics';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  BackHandler,
  DeviceEventEmitter,
  Dimensions,
  FlatList,
  Image,
  LayoutAnimation,
  Modal,
  PermissionsAndroid,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  UIManager,
  View,
  type ViewProps,
} from 'react-native';

import { getNativeAndroidView } from './src/native/getNativeAndroidView';

import { StatusBar } from 'expo-status-bar';
import { BlurTargetView } from 'expo-blur';
import { useSafeAreaInsets } from './src/utils/safeArea';
import {
  createAudioPlayer,
  preload,
  requestNotificationPermissionsAsync,
  setAudioModeAsync,
  useAudioPlaylist,
  type AudioPlayer, type AudioPlaylist,
} from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import {
  ArrowLeft, Cloud, CircleCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  EyeOff,
  GitMerge,
  Heart,
  Image as ImageIcon,
  Laptop,
  Link2,
  ListPlus,
  MoreVertical,
  Music,
  Pencil,
  Pin,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Share2,
  Shuffle,
  Trash2,
  User,
  X,
} from 'lucide-react-native';

import {
  DEFAULT_MINI_PLAYER_STYLE,
  DEFAULT_SETTINGS,
  type YtmCollectionDetail,
  type Album,
  type AppSettings,
  type DownloadProgressEvent,
  type PlaybackHistoryEntry,
  type Track,
  type YtmExploreItem,
} from './src/types/music';
import {
  cancelActiveDownloads,
  copyToClipboard,
  cropCoverToSquare,
  deleteAudioFile,
  downloadAndInstallUpdate,
  downloadYouTubeUrl,
  extractCoverColors,
  fetchArtistPhoto,
  fetchPcPlaylists,
  findYouTubeMusicLink,
  getAppVersionInfo,
  getDeviceVolume,
  getDownloadQueueState,
  initDownloaderEngine,
  installDownloadedApk,
  isNativeDownloaderAvailable,
  savePlaylistSourceUrl,
  scanOnDeviceMusicFolders,
  shareAudioFile,
  shareMultipleAudioFiles,
  subscribeDeviceVolume,
  subscribeDownloadProgress,
  subscribeDownloadFinished,
  subscribeDownloadQueue,
  syncPlaylistFromPc,
  togglePauseDownloads,
  updateYtDlpBinary,
  ytmPrefetchStreamUrl,
  ytmResolveStreamWithMeta,
  type PcPlaylistSummary,
} from './src/native/YtmDownloader';
import {
  loadDeletedTombstones,
  loadPersistedState,
  loadPlaybackHistory,
  makeAlbumId,
  makeTrackId,
  markAlbumDeleted,
  markTrackDeleted,
  mergeOnDeviceLibrary,
  mergeOnDeviceLibraryIncremental,
  normalizeFileUri,
  saveAlbums,
  saveDeletedTombstones,
  saveLibraryTracks,
  savePlaybackHistory,
  saveSettings,
  unmarkAlbumDeleted,
} from './src/storage/libraryStore';
import { findDuplicateTrackGroups } from './src/utils/duplicateDetector';
import {
  checkForGitHubUpdate,
  type GitHubUpdateInfo,
} from './src/utils/githubUpdater';
import {
  LanguageProvider,
  setActiveLanguage,
  translate,
  type AppLanguage,
  type TranslationKey,
} from './src/i18n/translations';
import { FrostedMirrorBg } from './src/components/FrostedMirrorBg';
import { MiniPlayer } from './src/components/MiniPlayer';
import { AlbumDetailView } from './src/components/AlbumDetailView';
import { ArtistDetailView } from './src/components/ArtistDetailView';
import { ExploreView } from './src/components/ExploreView';
import { DownloadQueueCard } from './src/components/DownloadQueueCard';
import { NowPlayingModal } from './src/components/NowPlayingModal';
import { AddSongsModal } from './src/components/AddSongsModal';
import { SettingsModal, type PreviewCoverSample } from './src/components/SettingsModal';
import { CoverPickerModal } from './src/components/CoverPickerModal';
import { DraggableBottomSheet } from './src/components/DraggableBottomSheet';
import { formatTime } from './src/components/LiquidWaveBar';
import {
  buildArtistsDirectory,
  getPrimaryArtistKey,
  normalizeArtistKey,
  splitTrackArtists,
  type ArtistGroup,
} from './src/utils/artistParser';
import {
  recordBootReady,
  recordPerfEvent,
  recordScanSummary,
  setDiagnosticsEnabled,
} from './src/utils/perfMonitor';

const HomePageSwipeLock: React.ComponentType<ViewProps> =
  getNativeAndroidView<ViewProps>('OneUiSwipeLock') ?? View;

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');
const CARD_GAP = 12;
const CARD_W = Math.floor((SCREEN_W - 36 - CARD_GAP) / 2);
const HOME_SONG_ROW_H = 66;
const ARTIST_ROW_H = 72;

interface HomeSongRowProps {
  item: Track;
  index: number;
  isCurrent: boolean;
  accentRgb: [number, number, number];
  accentColor: string;
  textPrimary: string;
  textSecondary: string;
  onPressIndex: (index: number) => void;
  onOpenMenu: (track: Track) => void;
}

const HomeSongRow: React.FC<HomeSongRowProps> = React.memo(
  ({
    item,
    index,
    isCurrent,
    accentRgb,
    accentColor,
    textPrimary,
    textSecondary,
    onPressIndex,
    onOpenMenu,
  }) => (
    <TouchableOpacity
      activeOpacity={0.78}
      onPress={() => onPressIndex(index)}
      onLongPress={() => onOpenMenu(item)}
      style={[
        styles.songRow,
        isCurrent && {
          backgroundColor: `rgba(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]},0.14)`,
        },
      ]}
    >
      {item.coverUri ? (
        <Image source={{ uri: item.coverUri }} fadeDuration={0} style={styles.songThumb} />
      ) : (
        <View style={[styles.songThumb, styles.coverFallback]}>
          <Music size={16} color="#8f95a6" />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={[styles.songTitle, { color: isCurrent ? accentColor : textPrimary }]}
        >
          {item.title}
        </Text>
        <Text numberOfLines={1} style={[styles.songSub, { color: textSecondary }]}>
          {item.artist}
          {item.durationSec > 0 ? ` • ${formatTime(item.durationSec)}` : ''}
        </Text>
      </View>
      {item.isOnline ? <Cloud size={15} color={textSecondary}/> : <CircleCheck size={14} color="#68dba6"/>}
      <TouchableOpacity
        delayPressIn={0}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
        onPress={(e) => {
          e.stopPropagation();
          onOpenMenu(item);
        }}
        style={{ padding: 8 }}
      >
        <MoreVertical size={18} color={textSecondary} />
      </TouchableOpacity>
    </TouchableOpacity>
  )
);

interface ArtistListRowProps {
  item: ArtistGroup;
  textPrimary: string;
  textSecondary: string;
  songSingular: string;
  songPlural: string;
  onPressArtist: (artistKey: string) => void;
  onOpenMenu: (artist: ArtistGroup) => void;
}

const ArtistListRow: React.FC<ArtistListRowProps> = React.memo(
  ({ item, textPrimary, textSecondary, songSingular, songPlural, onPressArtist, onOpenMenu }) => (
    <TouchableOpacity
      activeOpacity={0.78}
      onPress={() => onPressArtist(item.key)}
      onLongPress={() => onOpenMenu(item)}
      style={styles.artistRow}
    >
      {item.coverUri ? (
        <Image source={{ uri: item.coverUri }} fadeDuration={0} style={styles.artistAvatar} />
      ) : (
        <View style={[styles.artistAvatar, styles.coverFallback]}>
          <User size={20} color="#8f95a6" />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={[styles.songTitle, { color: textPrimary }]}>
          {item.name}
        </Text>
        <Text numberOfLines={1} style={[styles.songSub, { color: textSecondary }]}>
          {item.tracks.length} {item.tracks.length === 1 ? songSingular : songPlural}
        </Text>
      </View>
      <TouchableOpacity
        delayPressIn={0}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
        onPress={(e) => {
          e.stopPropagation();
          onOpenMenu(item);
        }}
        style={{ padding: 8 }}
      >
        <MoreVertical size={18} color={textSecondary} />
      </TouchableOpacity>
    </TouchableOpacity>
  )
);

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

HomeSongRow.displayName = 'HomeSongRow';
ArtistListRow.displayName = 'ArtistListRow';

// Expo exposes imperative setters on its native shared object.
function configurePlayer(player: AudioPlaylist, options: Partial<Pick<AudioPlaylist,'volume'|'playbackRate'|'loop'>>) {
  if (options.volume !== undefined) player.volume = options.volume;
  if (options.playbackRate !== undefined) player.playbackRate = options.playbackRate;
  if (options.loop !== undefined) player.loop = options.loop;
}

function MainApp() {
  const insets = useSafeAreaInsets();
  const miniBlurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);

  const [albums, setAlbums] = useState<Album[]>([]);
  const [libraryTracks, setLibraryTracks] = useState<Track[]>([]);
  const [playbackHistory, setPlaybackHistory] = useState<PlaybackHistoryEntry[]>([]);
  const [isOnlineReachable, setIsOnlineReachable] = useState(true);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);

  // Playback Queue state
  const [queue, setQueue] = useState<Track[]>([]);
  const [queueIndex, setQueueIndex] = useState<number>(-1);
  const [activeAlbumId, setActiveAlbumId] = useState<string | null>(null);

  // Refs for stable callbacks
  const albumsRef = useRef(albums);
  const libraryTracksRef = useRef<Track[]>(libraryTracks);
  const queueRef = useRef(queue);
  const queueIndexRef = useRef(queueIndex);
  const settingsRef = useRef(settings);
  const activeAlbumIdRef = useRef(activeAlbumId);
  useLayoutEffect(() => { albumsRef.current = albums; }, [albums]);
  useLayoutEffect(() => { libraryTracksRef.current = libraryTracks; }, [libraryTracks]);
  useLayoutEffect(() => { queueRef.current = queue; }, [queue]);
  useLayoutEffect(() => { queueIndexRef.current = queueIndex; }, [queueIndex]);
  useLayoutEffect(() => { settingsRef.current = settings; }, [settings]);
  useLayoutEffect(() => { activeAlbumIdRef.current = activeAlbumId; }, [activeAlbumId]);

  const lang: AppLanguage = settings.language === 'pt' ? 'pt' : 'en';
  setActiveLanguage(lang);
  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang]
  );
  const l = useCallback(
    (en: string, pt: string) => (settingsRef.current.language === 'pt' ? pt : en),
    []
  );

  // App version & GitHub auto-updater state
  const [appVersionInfo, setAppVersionInfo] = useState({
    versionName: '1.10.0',
    versionCode: 29,
    primaryAbi: 'arm64-v8a',
    is64Bit: true,
  });
  const [availableUpdate, setAvailableUpdate] = useState<GitHubUpdateInfo | null>(null);
  const [updatePromptOpen, setUpdatePromptOpen] = useState(false);
  const [updateCheckBusy, setUpdateCheckBusy] = useState(false);
  const [updateStatusText, setUpdateStatusText] = useState('');
  const [updateDownloadPct, setUpdateDownloadPct] = useState<number | null>(null);
  const [pendingApkPath, setPendingApkPath] = useState<string | null>(null);

  // Playback context for NowPlayingModal header (playlist name | "Cantor" | empty)
  const [playbackContext, setPlaybackContext] = useState<{
    type: 'playlist' | 'artist' | 'other';
    title?: string;
  }>({ type: 'other' });
  const playbackContextRef = useRef(playbackContext);
  useLayoutEffect(() => { playbackContextRef.current = playbackContext; }, [playbackContext]);
  const lastHistoryRecordRef = useRef<{ uri: string; ts: number }>({ uri: '', ts: 0 });
  const optimisticPlayLockUntilRef = useRef<number>(0);

  const recordHistoryTrack = useCallback(
    (track: Track | null | undefined, ctxOverride?: { type: 'playlist' | 'artist' | 'other'; title?: string }) => {
      if (!track || AppState.currentState !== "active") return;
      const now = Date.now();
      const key = track.onlineVideoId || track.audioUri;
      if (
        lastHistoryRecordRef.current.uri === key &&
        now - lastHistoryRecordRef.current.ts < 15000
      ) {
        return;
      }
      lastHistoryRecordRef.current = { uri: key, ts: now };
      const ctx = ctxOverride || playbackContextRef.current;
      const entry: PlaybackHistoryEntry = {
        id: `hist_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        track: { ...track },
        playedAt: now,
        contextType: ctx.type,
        contextTitle: ctx.type === 'playlist' ? ctx.title : ctx.type === 'artist' ? ctx.title : undefined,
      };
      setPlaybackHistory((prev) => {
        const next = [entry, ...prev].slice(0, 200);
        savePlaybackHistory(next).catch(() => {});
        return next;
      });
    },
    []
  );

  // Navigation & UI state (Home is the default landing tab)
  const [homeTab, setHomeTab] = useState<'albums' | 'songs' | 'artists' | 'explore' | 'ytm'>('explore');
  const [viewingAlbumId, setViewingAlbumId] = useState<string | null>(null);
  const [viewingFavorites, setViewingFavorites] = useState(false);
  const [albumScrollAnchorTick, setAlbumScrollAnchorTick] = useState(0);
  const [albumSearchOpen, setAlbumSearchOpen] = useState(false);
  const [albumSelectedTracks, setAlbumSelectedTracks] = useState<Track[]>([]);
  const [albumSelectMode, setAlbumSelectMode] = useState(false);
  const [appForeground, setAppForeground] = useState(AppState.currentState === 'active');
  const selectionBarAnim = useMemo(() => new Animated.Value(0), []);
  const [albumSelectionResetTick, setAlbumSelectionResetTick] = useState(0);
  const [batchPlaylistPickerOpen, setBatchPlaylistPickerOpen] = useState(false);
  const [batchShareSheetOpen, setBatchShareSheetOpen] = useState(false);
  const [batchLinkBusy, setBatchLinkBusy] = useState(false);
  const [exploreInitialSearch, setExploreInitialSearch] = useState<{
    query: string;
    filter?: 'songs' | 'albums' | 'playlists' | 'artists';
    tick: number;
  } | null>(null);
  const [linkScanState, setLinkScanState] = useState({
    running: false,
    done: 0,
    total: 0,
    found: 0,
    currentTitle: '',
  });
  const linkScanCancelRef = useRef(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string, ms = 2200) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMsg(null);
    }, ms);
  }, []);
  const [viewingArtistKey, setViewingArtistKey] = useState<string | null>(null);
  const [viewingArtistRelease, setViewingArtistRelease] = useState<Album | null>(null);
  const [activeArtistKey, setActiveArtistKey] = useState<string | null>(null);
  const [loadingOnlineVideoId, setLoadingOnlineVideoId] = useState<string | null>(null);
  const [onlineDownloadItem, setOnlineDownloadItem] = useState<YtmExploreItem | null>(null);
  const [exploreHeroCover, setExploreHeroCover] = useState<string | null>(null);
  const [playerOpen, setPlayerOpen] = useState(false);
  const playerSheetY = useMemo(() => new Animated.Value(SCREEN_H), []);
  const viewingAlbumIdRef = useRef<string | null>(viewingAlbumId);
  const playerOpenRef = useRef(playerOpen);
  useLayoutEffect(() => { viewingAlbumIdRef.current = viewingAlbumId; }, [viewingAlbumId]);
  useLayoutEffect(() => { playerOpenRef.current = playerOpen; }, [playerOpen]);

  const openPlayerSheet = useCallback(() => {
    setPlayerOpen(true);
    Animated.spring(playerSheetY, {
      toValue: 0,
      stiffness: 280,
      damping: 30,
      mass: 0.85,
      useNativeDriver: true,
    }).start();
  }, [playerSheetY]);

  const closePlayerSheet = useCallback(() => {
    const wasOpen = playerOpenRef.current;

    // Trigger zero-hitch scroll anchor BEFORE sheet starts sliding down so jump finishes while covered!
    if (wasOpen && viewingAlbumIdRef.current) {
      const curTrack = queueRef.current[queueIndexRef.current];
      const openAlb = albumsRef.current.find((a) => a.id === viewingAlbumIdRef.current);
      if (
        curTrack &&
        openAlb &&
        (activeAlbumIdRef.current === openAlb.id ||
          openAlb.tracks.some((t) => t.id === curTrack.id || t.audioUri === curTrack.audioUri))
      ) {
        setAlbumScrollAnchorTick((n) => n + 1);
      }
    }

    setPlayerOpen(false);
    Animated.spring(playerSheetY, {
      toValue: SCREEN_H,
      stiffness: 290,
      damping: 30,
      mass: 0.82,
      useNativeDriver: true,
    }).start();
  }, [playerSheetY]);

  // Android hardware back closes the Now Playing sheet smoothly (or album / favorites / artist view)
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (playerOpen) {
        closePlayerSheet();
        return true;
      }
      if (viewingArtistRelease) {
        if (albumSearchOpen) {
          setAlbumSearchOpen(false);
          return true;
        }
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setViewingArtistRelease(null);
        return true;
      }
      if (viewingAlbumId) {
        if (albumSearchOpen) {
          setAlbumSearchOpen(false);
          return true;
        }
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setViewingAlbumId(null);
        return true;
      }
      if (viewingArtistKey) {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setViewingArtistKey(null);
        return true;
      }
      if (viewingFavorites) {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setViewingFavorites(false);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [playerOpen, viewingArtistRelease, viewingAlbumId, albumSearchOpen, viewingArtistKey, viewingFavorites, closePlayerSheet]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addSongsOpen, setAddSongsOpen] = useState(false);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Fluid One UI tab indicator & screen transition animations
  const tabLayoutsRef = useRef<
    Record<'albums' | 'songs' | 'artists' | 'explore', { x: number; width: number }>
  >({
    explore: { x: 0, width: 44 },
    albums: { x: 58, width: 62 },
    songs: { x: 134, width: 58 },
    artists: { x: 206, width: 64 },
  });
  const indicatorX = useMemo(() => new Animated.Value(0), []);
  const indicatorW = useMemo(() => new Animated.Value(44), []);
  const indicatorOp = useMemo(() => new Animated.Value(1), []);

  const animateTabIndicator = useCallback(
    (tab: 'albums' | 'songs' | 'artists' | 'explore' | 'ytm', instant = false) => {
      if (tab === 'ytm') {
        Animated.timing(indicatorOp, {
          toValue: 0,
          duration: instant ? 0 : 180,
          useNativeDriver: false,
        }).start();
        return;
      }
      const layout = tabLayoutsRef.current[tab];
      if (!layout) return;
      if (instant) {
        indicatorX.setValue(layout.x);
        indicatorW.setValue(layout.width);
        indicatorOp.setValue(1);
      } else {
        Animated.parallel([
          Animated.spring(indicatorX, {
            toValue: layout.x,
            stiffness: 290,
            damping: 26,
            mass: 0.85,
            useNativeDriver: false,
          }),
          Animated.spring(indicatorW, {
            toValue: layout.width,
            stiffness: 290,
            damping: 26,
            mass: 0.85,
            useNativeDriver: false,
          }),
          Animated.timing(indicatorOp, {
            toValue: 1,
            duration: 180,
            useNativeDriver: false,
          }),
        ]).start();
      }
    },
    [indicatorOp, indicatorW, indicatorX]
  );

  const HOME_SWIPE_TABS = useMemo(
    () => ['explore', 'albums', 'songs', 'artists'] as const,
    []
  );
  const homePagerRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const homeTabRef = useRef(homeTab);
  useLayoutEffect(() => { homeTabRef.current = homeTab; }, [homeTab]);
  const isManualPagerDragRef = useRef(false);
  // Fast cold start: Frame 1 mounts ONLY the active tab (Home); neighbor tabs mount silently right after first paint!
  const [pagerNeighborsMounted, setPagerNeighborsMounted] = useState(false);

  useEffect(() => {
    if (pagerNeighborsMounted) return;

    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      const timer = setTimeout(() => {
        if (!cancelled) setPagerNeighborsMounted(true);
      }, homeTab === 'explore' ? 140 : 0);
      return () => clearTimeout(timer);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [homeTab, pagerNeighborsMounted]);

  const syncIndicatorToScrollX = useCallback(
    (scrollX: number) => {
      if (SCREEN_W <= 0) return;
      const rawIdx = scrollX / SCREEN_W;
      const clamped = Math.max(0, Math.min(HOME_SWIPE_TABS.length - 1, rawIdx));
      const i0 = Math.floor(clamped);
      const i1 = Math.min(HOME_SWIPE_TABS.length - 1, Math.ceil(clamped));
      const t = clamped - i0;
      const l0 = tabLayoutsRef.current[HOME_SWIPE_TABS[i0]];
      const l1 = tabLayoutsRef.current[HOME_SWIPE_TABS[i1]];
      if (l0 && l1) {
        indicatorX.setValue(l0.x + (l1.x - l0.x) * t);
        indicatorW.setValue(l0.width + (l1.width - l0.width) * t);
        indicatorOp.setValue(1);
      }
    },
    [HOME_SWIPE_TABS, indicatorOp, indicatorW, indicatorX]
  );

  const switchHomeTab = useCallback(
    (nextTab: 'albums' | 'songs' | 'artists' | 'explore' | 'ytm') => {
      const prevTab = homeTabRef.current;
      if (nextTab === prevTab) return;
      const nextSwipeIdx = HOME_SWIPE_TABS.indexOf(nextTab as any);
      const wasYtm = prevTab === 'ytm';
      isManualPagerDragRef.current = false;
      homeTabRef.current = nextTab;
      setHomeTab(nextTab);
      if (nextSwipeIdx >= 0) {
        const targetX = nextSwipeIdx * SCREEN_W;
        if (wasYtm) {
          animateTabIndicator(nextTab);
          requestAnimationFrame(() => {
            homePagerRef.current?.scrollTo({ x: targetX, animated: false });
          });
        } else {
          // Animated scrollTo fires onScroll every frame -> indicator glides in exact sync with content!
          homePagerRef.current?.scrollTo({ x: targetX, animated: true });
        }
      } else {
        animateTabIndicator(nextTab);
      }
    },
    [HOME_SWIPE_TABS, animateTabIndicator]
  );

  const handleHomePagerScroll = useCallback(
    (e: { nativeEvent: { contentOffset: { x: number } } }) => {
      if (homeTabRef.current === 'ytm') return;
      const x = e.nativeEvent.contentOffset.x;
      syncIndicatorToScrollX(x);
      if (isManualPagerDragRef.current && SCREEN_W > 0) {
        const nearestIdx = Math.max(
          0,
          Math.min(HOME_SWIPE_TABS.length - 1, Math.round(x / SCREEN_W))
        );
        const nearestTab = HOME_SWIPE_TABS[nearestIdx];
        if (nearestTab !== homeTabRef.current) {
          homeTabRef.current = nearestTab;
          setHomeTab(nearestTab);
        }
      }
    },
    [HOME_SWIPE_TABS, syncIndicatorToScrollX]
  );

  const handleHomePagerSettled = useCallback(
    (e: { nativeEvent: { contentOffset: { x: number } } }) => {
      isManualPagerDragRef.current = false;
      if (homeTabRef.current === 'ytm' || SCREEN_W <= 0) return;
      const idx = Math.max(
        0,
        Math.min(HOME_SWIPE_TABS.length - 1, Math.round(e.nativeEvent.contentOffset.x / SCREEN_W))
      );
      const tab = HOME_SWIPE_TABS[idx];
      if (tab !== homeTabRef.current) {
        homeTabRef.current = tab;
        setHomeTab(tab);
      }
      animateTabIndicator(tab, true);
    },
    [HOME_SWIPE_TABS, animateTabIndicator]
  );

  // PC Wi-Fi Transfer state
  const [pcServerUrl, setPcServerUrl] = useState('');
  const [pcPlaylists, setPcPlaylists] = useState<PcPlaylistSummary[]>([]);
  const [pcLoading, setPcLoading] = useState(false);
  const [pcMsg, setPcMsg] = useState('');

  // Dialogs
  const [newAlbumOpen, setNewAlbumOpen] = useState(false);
  const [newAlbumName, setNewAlbumName] = useState('');
  const [albumMenuTarget, setAlbumMenuTarget] = useState<Album | null>(null);
  const [artistMenuTarget, setArtistMenuTarget] = useState<ArtistGroup | null>(null);
  const [artistMenuSubView, setArtistMenuSubView] = useState<'actions' | 'merge'>('actions');
  const [artistMergeQuery, setArtistMergeQuery] = useState('');
  const [homeMenuTrack, setHomeMenuTrack] = useState<Track | null>(null);
  const [homeMenuSubView, setHomeMenuSubView] = useState<'actions' | 'playlists'>('actions');
  const [renameAlbumTarget, setRenameAlbumTarget] = useState<Album | null>(null);
  const [renameAlbumInput, setRenameAlbumInput] = useState('');
  const [renameArtistTarget, setRenameArtistTarget] = useState<ArtistGroup | null>(null);
  const [renameArtistInput, setRenameArtistInput] = useState('');
  const [linkPlaylistTarget, setLinkPlaylistTarget] = useState<Album | null>(null);
  const [linkPlaylistInput, setLinkPlaylistInput] = useState('');
  const onlinePrefetchSeqRef = useRef(0);
  const [coverPickerTarget, setCoverPickerTarget] = useState<
    | { kind: 'track'; track?: Track }
    | { kind: 'album'; albumId: string }
    | { kind: 'artist'; artistKey: string }
    | null
  >(null);
  const attemptedYtArtistPhotoRef = useRef<Set<string>>(new Set());

  // Downloader state (global & per-album)
  const [ytmUrl, setYtmUrl] = useState('');
  const onlineImport = !ytmUrl.trim() || isCollection(ytmUrl.trim());
  const [ytmPlaylistName, setYtmPlaylistName] = useState('');
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressEvent | null>(null);
  const [ytmStatusMsg, setYtmStatusMsg] = useState('');

  const [lastAccent, setAccentRgb] = useState<[number, number, number]>([215, 85, 55]);
  const [lastMirror, setMirrorRgb] = useState<[number, number, number]>([210, 215, 225]);
  const [heroColors, setHeroColors] = useState<{uri:string;accent:[number,number,number];mirror:[number,number,number]}>();
  const [deviceVolume, setDeviceVolume] = useState<number>(0.75);
  const originalQueueRef = useRef<Track[]>([]);
  const colorCache = useMemo(() => new Map<string, { accent: [number, number, number]; mirror: [number, number, number] }>(), []);

  const fisherYates = <T,>(arr: T[]): T[] => {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  };

  // Native ExoPlayer Multi-Track Playlist (enables real Samsung One UI ⏮ ⏸ ⏭ lock screen & Bluetooth controls + gapless background sequence!)
  const playlist = useAudioPlaylist({
    sources: [],
    updateInterval: 250,
    loop: 'none',
  });
  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(false);
  const playbackPosRef = useRef(0);
  const playbackDurRef = useRef(0);
  const lockScreenActiveRef = useRef(false);
  const nativeQueueSigRef = useRef('');
  // A mixed queue holds stable catalog IDs. Only its current source is resolved in Media3.
  const mixed = useRef(false);
  const playIndexRef = useRef<(tracks: Track[], index: number, album: string | null) => void>(()=>{});
  const onlineAutoAdvanceKeyRef = useRef('');
  const shuffledPoolRef = useRef<Track[]>([]);
  const queueHydrateSeqRef = useRef(0);

  // True Dual-Player Equal-Power Crossfade state (Track A fades OUT while Track B fades IN simultaneously!)
  const fadeTailPlayerRef = useRef<AudioPlayer | null>(null);
  const fadeTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fadeStartedAtRef = useRef<number>(0);
  const crossfadedTrackKeyRef = useRef<string>('');

  const cancelCrossfade = useCallback(() => {
    if (fadeTimerRef.current) {
      clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    fadeStartedAtRef.current = 0;
    if (fadeTailPlayerRef.current) {
      try {
        fadeTailPlayerRef.current.pause();
        fadeTailPlayerRef.current.remove();
      } catch {}
      fadeTailPlayerRef.current = null;
    }
    try {
      configurePlayer(playlist, { volume: 1.0 });
    } catch {}
  }, [playlist]);

  const startOverlappingCrossfade = useCallback(
    async (
      outgoingTrack: Track,
      outgoingPosSec: number,
      targetIndex: number,
      fadeDurationSec: number
    ) => {
      cancelCrossfade();
      const totalMs = Math.max(500, Math.round(fadeDurationSec * 1000));
      const speed = settingsRef.current.playbackSpeed;
      let tail: AudioPlayer | null = null;

      try {
        tail = createAudioPlayer(
          { uri: normalizeFileUri(outgoingTrack.audioUri), name: outgoingTrack.title },
          { updateInterval: 1000 }
        );
        fadeTailPlayerRef.current = tail;
        tail.volume = 1.0;
        // AudioPlayer exposes setPlaybackRate() method (NOT a playbackRate property setter!)
        if (Math.abs(speed - 1.0) > 0.01) {
          tail.setPlaybackRate(speed);
        }
        const startPos = Math.max(0, outgoingPosSec);
        await tail.seekTo(startPos).catch(() => {});
        // Abort if user cancelled/paused while tail was seeking
        if (fadeTailPlayerRef.current !== tail) {
          try {
            tail.remove();
          } catch {}
          return;
        }
        tail.play();
      } catch {
        if (tail) {
          try {
            tail.remove();
          } catch {}
        }
        fadeTailPlayerRef.current = null;
        tail = null;
      }

      try {
        configurePlayer(playlist, { volume: 0.0 });
        playlist.skipTo(targetIndex);
        configurePlayer(playlist, { playbackRate: speed });
        playlist.play();
      } catch {
        cancelCrossfade();
        return;
      }
      setQueueIndex(targetIndex);

      const startedAt = Date.now();
      fadeStartedAtRef.current = startedAt;
      fadeTimerRef.current = setInterval(() => {
        const p = Math.min(1, (Date.now() - startedAt) / totalMs);
        // Equal-power sinusoidal crossfade curve (constant perceived loudness, smooth dip-free blend)
        const inVol = Math.sin(p * Math.PI * 0.5);
        const outVol = Math.cos(p * Math.PI * 0.5);
        try {
          configurePlayer(playlist, { volume: Math.max(0, Math.min(1, inVol)) });
        } catch {}
        if (fadeTailPlayerRef.current) {
          try {
            fadeTailPlayerRef.current.volume = Math.max(0, Math.min(1, outVol));
          } catch {}
        }
        if (p >= 1) {
          cancelCrossfade();
        }
      }, 28);
    },
    [cancelCrossfade, playlist]
  );

  // Clean up crossfade player on unmount
  useEffect(() => {
    return () => {
      cancelCrossfade();
    };
  }, [cancelCrossfade]);

  const currentTrack = queueIndex >= 0 && queueIndex < queue.length ? queue[queueIndex] : null;
  const activeAlbum = useMemo(
    () => albums.find((a) => a.id === activeAlbumId) || null,
    [albums, activeAlbumId]
  );
  const currentColors = colorCache.get(currentTrack?.coverUri || activeAlbum?.coverUri || '');
  const accentRgb = currentColors?.accent || lastAccent;
  const mirrorRgb = currentColors?.mirror || lastMirror;
  const viewingAlbum = useMemo(
    () => albums.find((a) => a.id === viewingAlbumId) || null,
    [albums, viewingAlbumId]
  );

  const allUniqueTracks = useMemo(() => {
    const decodeKey = (u: string) => {
      const raw = u.replace(/^file:\/\//, '');
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    };
    const seen = new Set<string>();
    const list: Track[] = [];
    // Include ALL songs in playlists first (preserves any custom edits), then ALL independent device tracks
    // so removing a song from a playlist or deleting a playlist NEVER hides it from Músicas or Cantores!
    for (const a of albums) {
      for (const t of a.tracks) {
        const k = decodeKey(t.audioUri);
        if (!seen.has(k)) {
          seen.add(k);
          list.push(t);
        }
      }
    }
    for (const t of libraryTracks) {
      const k = decodeKey(t.audioUri);
      if (!seen.has(k)) {
        seen.add(k);
        list.push(t);
      }
    }
    return list;
  }, [albums, libraryTracks]);

  const duplicateGroups = useMemo(() => {
    if (!settingsOpen || allUniqueTracks.length < 2) return [];
    return findDuplicateTrackGroups(allUniqueTracks.filter(t=>!t.isOnline), albums);
  }, [settingsOpen, allUniqueTracks, albums]);

  // Pre-compute lightweight O(N) Artists directory once data loads (NOT on button tap!)
  // That way tapping "Cantores" or "Configurações" does ZERO computation and opens in <16ms!
  const allArtists = useMemo(() => {
    if (!ready || allUniqueTracks.length === 0) return [];
    const built = buildArtistsDirectory(allUniqueTracks, {
      customPhotos: settings.customArtistPhotos,
      ytPhotos: settings.ytArtistPhotos,
      useYoutubePhotos: settings.fetchYoutubeArtistPhotos !== false,
      aliases: settings.artistAliases,
      customNames: settings.artistCustomNames,
    });
    return built;
  }, [
    ready,
    allUniqueTracks,
    settings.customArtistPhotos,
    settings.ytArtistPhotos,
    settings.fetchYoutubeArtistPhotos,
    settings.artistAliases,
    settings.artistCustomNames,
  ]);

  const visibleArtists = useMemo(() => {
    const minTracks = settings.minArtistTracks ?? 4;
    const hideAuto = settings.hideBeatmakersAuto !== false;
    const hiddenMap = settings.hiddenArtists || {};
    return allArtists.filter((a) => {
      if (hiddenMap[a.key]) return false;
      if (a.tracks.length < minTracks) return false;
      if (hideAuto && a.likelyProducer) return false;
      return true;
    });
  }, [allArtists, settings.minArtistTracks, settings.hideBeatmakersAuto, settings.hiddenArtists]);

  const viewingArtist = useMemo(
    () => allArtists.find((a) => a.key === viewingArtistKey) || null,
    [allArtists, viewingArtistKey]
  );

  // Lazily fetch official YouTube Music artist profile photos in background when viewing Cantores online
  useEffect(() => {
    if (!appForeground || !ready || settings.fetchYoutubeArtistPhotos === false) return;
    if (homeTab !== 'artists' && !viewingArtistKey) return;

    const customMap = settings.customArtistPhotos || {};
    const ytMap = settings.ytArtistPhotos || {};
    const targets: ArtistGroup[] = [];

    if (viewingArtist && !customMap[viewingArtist.key] && !ytMap[viewingArtist.key] && !attemptedYtArtistPhotoRef.current.has(viewingArtist.key)) {
      targets.push(viewingArtist);
    }
    for (const a of visibleArtists) {
      if (targets.length >= 16) break;
      if (a.key === 'artista desconhecido') continue;
      if (customMap[a.key] || ytMap[a.key] || attemptedYtArtistPhotoRef.current.has(a.key)) continue;
      if (!targets.some((t) => t.key === a.key)) targets.push(a);
    }
    if (targets.length === 0) return;

    let cancelled = false;
    (async () => {
      let pendingBatch: Record<string, string> = {};
      let pendingCount = 0;
      const flushBatch = () => {
        if (pendingCount === 0) return;
        const chunk = pendingBatch;
        pendingBatch = {};
        pendingCount = 0;
        setSettings((prev) => ({
          ...prev,
          ytArtistPhotos: { ...(prev.ytArtistPhotos || {}), ...chunk },
        }));
      };
      for (const art of targets) {
        if (cancelled) break;
        attemptedYtArtistPhotoRef.current.add(art.key);
        const uri = await fetchArtistPhoto(art.name);
        if (cancelled) break;
        if (uri) {
          pendingBatch[art.key] = uri;
          pendingCount++;
          if (pendingCount >= 5) flushBatch();
        }
      }
      if (!cancelled) flushBatch();
    })();

    return () => {
      cancelled = true;
    };
  }, [
    ready,
    appForeground,
    homeTab,
    viewingArtistKey,
    viewingArtist,
    visibleArtists,
    settings.fetchYoutubeArtistPhotos,
    settings.customArtistPhotos,
    settings.ytArtistPhotos,
  ]);

  const allArtistsRef = useRef<ArtistGroup[]>(allArtists);
  useLayoutEffect(() => { allArtistsRef.current = allArtists; }, [allArtists]);
  // Load native app version & listen for in-app GitHub update download progress
  useEffect(() => {
    let mounted = true;
    getAppVersionInfo().then((info) => {
      if (mounted) setAppVersionInfo(info);
    });
    const sub = DeviceEventEmitter.addListener(
      'PotlyfyUpdateProgress',
      (ev: { progress?: number; downloadedMb?: number; totalMb?: number }) => {
        if (typeof ev?.progress === 'number') {
          setUpdateDownloadPct(ev.progress);
          if (ev.totalMb && ev.totalMb > 0) {
            const curLang: AppLanguage = settingsRef.current.language === 'pt' ? 'pt' : 'en';
            setUpdateStatusText(
              translate(curLang, 'downloadingMbStatus', {
                dl: ev.downloadedMb ?? 0,
                total: ev.totalMb,
                pct: ev.progress,
              })
            );
          }
        }
      }
    );
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  const updateChecked = useRef(false);
  // Silent startup GitHub Release check (runs ~2s after boot so cold start stays instant!)
  useEffect(() => {
    if (!ready) return;
    if (!appForeground || updateChecked.current || settingsRef.current.autoUpdateCheckDisabled) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const info = await checkForGitHubUpdate();
        updateChecked.current = true;
        if (cancelled) return;
        setAvailableUpdate(info);
        if (info.hasUpdate) {
          const curLang: AppLanguage = settingsRef.current.language === 'pt' ? 'pt' : 'en';
          setUpdateStatusText(
            translate(curLang, 'newUpdateAvailableStatus', {
              ver: info.latestVersion,
              abi: info.abiMatched,
              size: info.apkSizeMb > 0 ? ` • ${info.apkSizeMb} MB` : '',
            })
          );
          if (settingsRef.current.ignoredUpdateVersion !== info.latestVersion) {
            setUpdatePromptOpen(true);
          }
        }
      } catch {
        // Silent fail when offline or no release published yet
      }
    }, 2000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ready, appForeground]);

  const handleCheckUpdateManual = useCallback(async () => {
    if (updateCheckBusy || updateDownloadPct !== null) return;
    const curLang: AppLanguage = settingsRef.current.language === 'pt' ? 'pt' : 'en';
    setUpdateCheckBusy(true);
    setUpdateStatusText(translate(curLang, 'checkingGitHubStatus'));
    try {
      const info = await checkForGitHubUpdate();
      setAvailableUpdate(info);
      if (info.hasUpdate) {
        setUpdateStatusText(
          translate(curLang, 'newUpdateAvailableStatus', {
            ver: info.latestVersion,
            abi: info.abiMatched,
            size: info.apkSizeMb > 0 ? ` • ${info.apkSizeMb} MB` : '',
          })
        );
        setUpdatePromptOpen(true);
      } else {
        setUpdateStatusText(translate(curLang, 'upToDateStatus', { ver: info.currentVersion }));
        showToast(translate(curLang, 'upToDateToast', { ver: info.currentVersion }));
      }
    } catch (e: any) {
      const msg = e?.message || l('No connection to GitHub', 'Sem conexão com o GitHub');
      setUpdateStatusText(translate(curLang, 'checkUpdateErrorStatus', { msg }));
      showToast(translate(curLang, 'checkUpdateErrorToast'));
    } finally {
      setUpdateCheckBusy(false);
    }
  }, [updateCheckBusy, updateDownloadPct, showToast, l]);

  const handleInstallGitHubUpdate = useCallback(async () => {
    if (!availableUpdate?.apkUrl || updateDownloadPct !== null) return;
    const curLang: AppLanguage = settingsRef.current.language === 'pt' ? 'pt' : 'en';
    setUpdateDownloadPct(1);
    setPendingApkPath(null);
    setUpdateStatusText(translate(curLang, 'downloadingApkStatus', { name: availableUpdate.apkName }));
    try {
      const res = await downloadAndInstallUpdate(availableUpdate.apkUrl, availableUpdate.apkName);
      setUpdateDownloadPct(null);
      if (res.status === 'need_install_permission') {
        setPendingApkPath(res.apkPath);
        setUpdateStatusText(translate(curLang, 'needInstallPermStatus'));
        Alert.alert(
          translate(curLang, 'needInstallPermTitle'),
          translate(curLang, 'needInstallPermMsg')
        );
      } else {
        setUpdateStatusText(translate(curLang, 'openingInstallerStatus'));
        setUpdatePromptOpen(false);
      }
    } catch (e: any) {
      setUpdateDownloadPct(null);
      const msg = e?.message || l('Failed to download APK', 'Erro ao baixar APK');
      setUpdateStatusText(translate(curLang, 'downloadErrorPrefix', { msg }));
      Alert.alert(translate(curLang, 'updateDownloadErrorTitle'), msg);
    }
  }, [availableUpdate, updateDownloadPct, l]);

  const handleInstallPendingApk = useCallback(async () => {
    if (!pendingApkPath) return;
    const curLang: AppLanguage = settingsRef.current.language === 'pt' ? 'pt' : 'en';
    try {
      const res = await installDownloadedApk(pendingApkPath);
      if (res.status === 'installing') {
        setPendingApkPath(null);
        setUpdatePromptOpen(false);
      }
    } catch (e: any) {
      Alert.alert(
        translate(curLang, 'installErrorTitle'),
        e?.message || translate(curLang, 'installErrorFallback')
      );
    }
  }, [pendingApkPath]);

  // Sync toggleable live diagnostics with zero-overhead perfMonitor
  useEffect(() => {
    setDiagnosticsEnabled(Boolean(settings.diagnosticsEnabled));
  }, [settings.diagnosticsEnabled]);

  // Boot: show saved albums IMMEDIATELY (<150ms!), then configure audio/permissions & incremental scan!
  useEffect(() => {
    let mounted = true;
    (async () => {
      // 1. Load cached albums FIRST — zero waiting on audio session or OS permission dialogs!
      const [persisted, hist] = await Promise.all([
        loadPersistedState(),
        loadPlaybackHistory(),
      ]);
      if (!mounted) return;
      setDiagnosticsEnabled(Boolean(persisted.settings.diagnosticsEnabled));
      settingsRef.current = persisted.settings;
      setSettings(persisted.settings);
      setPlaybackHistory(hist);
      let currentAlbums = persisted.albums;
      let currentLibrary = persisted.libraryTracks;
      setAlbums(currentAlbums);
      setLibraryTracks(currentLibrary);
      setReady(true);
      recordBootReady();

      // 2. Configure audio session + OS permissions in background (never blocks saved albums!)
      (async () => {
        try {
          await setAudioModeAsync({
            playsInSilentMode: true,
            shouldPlayInBackground: true,
            interruptionMode: 'doNotMix',
            allowsRecording: false,
            shouldRouteThroughEarpiece: false,
          });
          if (Platform.OS === 'android') {
            const audioPerm =
              Number(Platform.Version) >= 33
                ? PermissionsAndroid.PERMISSIONS.READ_MEDIA_AUDIO
                : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;
            const notifPerm =
              Number(Platform.Version) >= 33
                ? PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
                : null;

            const hasAudio = audioPerm ? await PermissionsAndroid.check(audioPerm).catch(() => true) : true;
            const hasNotif = notifPerm ? await PermissionsAndroid.check(notifPerm).catch(() => true) : true;

            const bootLang: AppLanguage = persisted.settings.language === 'pt' ? 'pt' : 'en';
            const missingLabels: string[] = [];
            if (!hasAudio) missingLabels.push(translate(bootLang, 'permAudioLabel'));
            if (!hasNotif) missingLabels.push(translate(bootLang, 'permNotifLabel'));

            const lastPromptAt = persisted.settings.lastPermissionPromptAt || 0;
            const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
            const shouldPrompt =
              missingLabels.length > 0 &&
              (lastPromptAt === 0 || Date.now() - lastPromptAt >= THREE_DAYS_MS);

            const requestMissingPerms = async () => {
              let audioGranted = hasAudio;
              if (!hasNotif) {
                await requestNotificationPermissionsAsync().catch(() => {});
              }
              if (!hasAudio && audioPerm) {
                const status = await PermissionsAndroid.request(audioPerm).catch(() => 'denied');
                audioGranted = status === PermissionsAndroid.RESULTS.GRANTED;
              }
              if (mounted && audioGranted && !hasAudio && isNativeDownloaderAvailable) {
                mergeOnDeviceLibraryIncremental(albumsRef.current, true, libraryTracksRef.current)
                  .then((res) => {
                    if (!mounted) return;
                    if (res.changed) {
                      setAlbums(res.albums);
                      setLibraryTracks(res.libraryTracks);
                      saveAlbums(res.albums);
                      saveLibraryTracks(res.libraryTracks);
                    }
                  })
                  .catch(() => {});
              }
            };

            if (shouldPrompt && mounted) {
              const nowTs = Date.now();
              settingsRef.current = { ...settingsRef.current, lastPermissionPromptAt: nowTs };
              setSettings((s) => ({ ...s, lastPermissionPromptAt: nowTs }));

              if (lastPromptAt === 0) {
                // First run: request missing permissions directly without an extra dialog
                await requestMissingPerms();
              } else {
                // Subsequent reminder (at most once every 3 days): clean optional dialog
                Alert.alert(
                  translate(bootLang, 'permPendingTitle'),
                  translate(bootLang, 'permPendingMsg', { items: missingLabels.join('\n• ') }),
                  [
                    { text: translate(bootLang, 'later'), style: 'cancel' },
                    {
                      text: translate(bootLang, 'allowNow'),
                      onPress: () => {
                        requestMissingPerms().catch(() => {});
                      },
                    },
                  ]
                );
              }
            }
          }
        } catch {
          // ignore audio mode warning in non-native environment
        }
      })();

      // 3. After first painted frame: init native engine + incremental ~15ms scan (0 work if unchanged!)
      if (isNativeDownloaderAvailable) {
        requestAnimationFrame(() => {
          setTimeout(() => {
            if (!mounted) return;
            initDownloaderEngine().catch(() => {});
            mergeOnDeviceLibraryIncremental(currentAlbums, false, currentLibrary)
              .then((res) => {
                if (!mounted) return;
                recordScanSummary(res.scannedMs, res.totalFiles, res.cacheHits, res.newlyParsed);
                if (res.changed) {
                  currentAlbums = res.albums;
                  currentLibrary = res.libraryTracks;
                  setAlbums(res.albums);
                  setLibraryTracks(res.libraryTracks);
                  saveAlbums(res.albums);
                  saveLibraryTracks(res.libraryTracks);
                }
              })
              .catch(() => {});
          }, 40);
        });
      }
    })();

    const unsubQueue = subscribeDownloadQueue((q) => {
      setIsDownloading(Boolean(q.active) || q.pending.length > 0);
    });
    const unsubDone = subscribeDownloadFinished((ev) => {
      getDownloadQueueState()
        .then((st) => {
          if (!mounted) return;
          setIsDownloading(Boolean(st.active) || st.pending.length > 0);
        })
        .catch(() => setIsDownloading(false));
      if (ev.ok && ev.count > 0) {
        mergeOnDeviceLibraryIncremental(albumsRef.current, false, libraryTracksRef.current)
          .then((res) => {
            if (!mounted) return;
            recordScanSummary(res.scannedMs, res.totalFiles, res.cacheHits, res.newlyParsed);
            if (res.changed) {
              setAlbums(res.albums);
              setLibraryTracks(res.libraryTracks);
              saveAlbums(res.albums);
              saveLibraryTracks(res.libraryTracks);
            }
          })
          .catch(() => {});
      }
    });
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        // Re-enable BlurView on the next frame after Surface restoration so HWUI RenderEffect never blurs the whole screen!
        requestAnimationFrame(() => {
          if (mounted && AppState.currentState === "active") setAppForeground(true);
        });
      } else {
        setAppForeground(false);
      }
      if (nextState === 'active' && isNativeDownloaderAvailable) {
        getDownloadQueueState()
          .then((st) => {
            if (!mounted) return;
            const running = st.isRunning || Boolean(st.active) || st.pending.length > 0;
            setIsDownloading(running);
            if (!running && st.status === 'done') {
              mergeOnDeviceLibraryIncremental(albumsRef.current, false, libraryTracksRef.current)
                .then((res) => {
                  if (!mounted) return;
                  if (res.changed) {
                    setAlbums(res.albums);
                    setLibraryTracks(res.libraryTracks);
                    saveAlbums(res.albums);
                    saveLibraryTracks(res.libraryTracks);
                  }
                })
                .catch(() => {});
            }
          })
          .catch(() => {});
      }
    });
    return () => {
      mounted = false;
      unsubQueue();
      unsubDone();
      appStateSub.remove();
    };
  }, []);

  useEffect(() => {
    if (!appForeground) return;
    let mounted = true;
    getDeviceVolume().then((v) => {
      if (mounted) setDeviceVolume(v);
    });
    const unsubVol = subscribeDeviceVolume((v) => {
      setDeviceVolume(v);
    });

    return () => {
      mounted = false;
      unsubVol();
    };
  }, [appForeground]);

  // Debounced album persistence so track changes NEVER block JS thread with full JSON serialization!
  const saveAlbumsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!ready) return;
    if (saveAlbumsTimerRef.current) clearTimeout(saveAlbumsTimerRef.current);
    if (!appForeground) {
      saveAlbums(albums);
      saveLibraryTracks(libraryTracks);
      return;
    }
    saveAlbumsTimerRef.current = setTimeout(() => {
      saveAlbums(albums);
      saveLibraryTracks(libraryTracks);
    }, 1400);
    return () => {
      if (saveAlbumsTimerRef.current) clearTimeout(saveAlbumsTimerRef.current);
    };
  }, [albums, libraryTracks, ready, appForeground]);

  useEffect(() => {
    if (ready) saveSettings(settings);
  }, [settings, ready]);

  const pushLockScreenMetadata = useCallback(
    (track: Track | null, albumTitle?: string) => {
      if (!track) return;
      try {
        if (settingsRef.current.lockScreenControls) {
          const meta = {
            title: track.title,
            artist: track.artist,
            albumTitle: albumTitle || 'Potlyfy',
            artworkUrl: track.coverUri,
          };
          if (!lockScreenActiveRef.current) {
            playlist.setActiveForLockScreen(true, meta, {
              showNextTrack: true,
              showPreviousTrack: true,
              showSeekForward: false,
              showSeekBackward: false,
            });
            lockScreenActiveRef.current = true;
          } else {
            playlist.updateLockScreenMetadata(meta);
          }
        } else if (lockScreenActiveRef.current) {
          playlist.clearLockScreenControls();
          lockScreenActiveRef.current = false;
        }
      } catch {
        // ignore lockscreen metadata errors on unsupported devices
      }
    },
    [playlist]
  );

  // Isolated playlistStatusUpdate listener (ZERO 250ms MainApp re-renders! + triggers real dual-player crossfade near track end)
  useEffect(() => {
    const sub = playlist.addListener('playlistStatusUpdate', (s) => {
      const playingNow = Boolean(s.playing);
      playbackPosRef.current = s.currentTime || 0;
      playbackDurRef.current = s.duration || 0;

      // Safety reconciliation: if native ExoPlayer advanced track while backgrounded/locked and trackChanged was coalesced
      if (
        !mixed.current && typeof s.currentIndex === 'number' &&
        s.currentIndex !== queueIndexRef.current &&
        s.currentIndex >= 0 &&
        s.currentIndex < queueRef.current.length &&
        Date.now() - fadeStartedAtRef.current > 500
      ) {
        const syncedTrack = queueRef.current[s.currentIndex];
        queueIndexRef.current = s.currentIndex;
        setQueueIndex(s.currentIndex);
        if (syncedTrack) {
          const alb = activeAlbumIdRef.current
            ? albumsRef.current.find((a) => a.id === activeAlbumIdRef.current)
            : null;
          pushLockScreenMetadata(syncedTrack, alb?.title);
        }
      }

      if (playingNow !== isPlayingRef.current) {
        // Respect optimistic Play/Pause UI flip briefly so slow devices never flicker back before ExoPlayer catches up!
        if (Date.now() < optimisticPlayLockUntilRef.current) {
          // Wait for ExoPlayer to catch up to the optimistic toggle
        } else {
          isPlayingRef.current = playingNow;
          setIsPlaying(playingNow);
          // Avoid cancelling crossfade during the brief 450ms handoff right after skipTo()
          if (!playingNow && Date.now() - fadeStartedAtRef.current > 450) {
            cancelCrossfade();
          }
        }
      } else if (Date.now() < optimisticPlayLockUntilRef.current) {
        // Native ExoPlayer matched our optimistic state -> release lock early
        optimisticPlayLockUntilRef.current = 0;
      }

      if (mixed.current) {
        const list = queueRef.current, idx = queueIndexRef.current;
        if (playingNow) onlineAutoAdvanceKeyRef.current = '';
        if (!playingNow && s.duration > 3 && s.currentTime >= s.duration - 0.35 &&
            settingsRef.current.repeatMode !== 'one' && !onlineAutoAdvanceKeyRef.current) {
          const next = idx + 1 < list.length ? idx + 1 : settingsRef.current.repeatMode === 'all' ? 0 : -1;
          if (next >= 0) {
            onlineAutoAdvanceKeyRef.current = 'advancing';
            playIndexRef.current(list,next,activeAlbumIdRef.current);
          }
        }
        return;
      }

      // Trigger real overlapping crossfade when approaching track end!
      const fadeSec = settingsRef.current.crossfadeSec;
      if (fadeSec <= 0 || !playingNow || fadeTimerRef.current) return;
      if (settingsRef.current.repeatMode === 'one') return;

      const q = queueRef.current;
      const idx = queueIndexRef.current;
      const cur = idx >= 0 && idx < q.length ? q[idx] : null;
      if (!cur) return;

      const dur = s.duration > 0 ? s.duration : cur.durationSec || 0;
      const t = s.currentTime || 0;
      if (dur <= fadeSec + 1.5) return;

      const remaining = dur - t;
      if (remaining > 0.25 && remaining <= fadeSec) {
        let nextIdx = -1;
        if (idx + 1 < q.length) {
          nextIdx = idx + 1;
        } else if (settingsRef.current.repeatMode === 'all' && q.length > 1) {
          nextIdx = 0;
        }
        if (nextIdx >= 0) {
          const key = `${cur.id}_${idx}`;
          if (crossfadedTrackKeyRef.current !== key) {
            crossfadedTrackKeyRef.current = key;
            const actualFade = Math.max(0.6, Math.min(fadeSec, remaining));
            startOverlappingCrossfade(cur, t, nextIdx, actualFade);
          }
        }
      }
    });
    return () => sub.remove();
  }, [playlist, cancelCrossfade, startOverlappingCrossfade, pushLockScreenMetadata]);

  // Apply playback speed & native ExoPlayer loop mode
  useEffect(() => {
    try {
      configurePlayer(playlist, { playbackRate: settings.playbackSpeed });
    } catch {
      // ignore if not loaded yet
    }
  }, [settings.playbackSpeed, playlist, currentTrack?.id]);

  useEffect(() => {
    try {
      configurePlayer(playlist, { loop: settings.repeatMode === 'one'
          ? 'single'
          : settings.repeatMode === 'all' && !mixed.current
          ? 'all'
          : 'none' });
    } catch {
      // ignore
    }
  }, [settings.repeatMode, playlist, queue]);

  // Helper: smoothly hydrate remaining tracks in small non-blocking chunks of 10 (never freezes 120Hz!)
  const appendQueueChunked = useCallback(
    (items: Track[], seq: number, label: string) => {
      if (items.length === 0) return;
      const t0 = Date.now();
      const CHUNK = 10;
      let offset = 0;
      const pushNext = () => {
        if (seq !== queueHydrateSeqRef.current) return;
        const slice = items.slice(offset, offset + CHUNK);
        if (slice.length === 0) {
          recordPerfEvent('shuffle', label, Date.now() - t0, `+${items.length} faixas`);
          return;
        }
        try {
          for (const item of slice) {
            playlist.add({ uri: normalizeFileUri(item.audioUri), name: item.title });
          }
          setQueue((prev) => {
            const nextQ = [...prev, ...slice];
            nativeQueueSigRef.current = nextQ.map((t) => t.audioUri).join('|');
            return nextQ;
          });
        } catch {
          nativeQueueSigRef.current = '';
          return;
        }
        offset += CHUNK;
        if (offset < items.length) {
          setTimeout(pushNext, 28);
        } else {
          recordPerfEvent('shuffle', label, Date.now() - t0, `+${items.length} faixas`);
        }
      };
      setTimeout(pushNext, 28);
    },
    [playlist]
  );

  // Refill shuffled/large queue automatically whenever fewer than 30 tracks remain ahead!
  const refillQueueIfNeeded = useCallback(
    (curIndex: number, curLen: number) => {
      const remainingAhead = curLen - 1 - curIndex;
      if (remainingAhead >= 30 || shuffledPoolRef.current.length === 0) return;
      const nextBatch = shuffledPoolRef.current.splice(0, 25);
      if (nextBatch.length > 0) {
        appendQueueChunked(nextBatch, queueHydrateSeqRef.current, 'Recarga da fila (<30)');
      }
    },
    [appendQueueChunked]
  );

  // Listen to native ExoPlayer track changes (when user taps ⏮ / ⏭ on Samsung lock screen, Buds, or track finishes in background!)
  useEffect(() => {
    const sub = playlist.addListener('trackChanged', ({ currentIndex }) => {
      if (mixed.current) return;
      crossfadedTrackKeyRef.current = '';
      const q = queueRef.current;
      if (currentIndex >= 0 && currentIndex < q.length) {
        queueIndexRef.current = currentIndex;
        setQueueIndex(currentIndex);
        refillQueueIfNeeded(currentIndex, q.length);
        const tr = q[currentIndex];
        const albId = activeAlbumIdRef.current;
        const alb = albId ? albumsRef.current.find((a) => a.id === albId) : null;
        if (tr) {
          // Immediately update Samsung One UI / Lock Screen title & cover without waiting on React render or background setTimeout!
          pushLockScreenMetadata(tr, alb?.title);
          recordHistoryTrack(tr);
        }
        if (albId && tr) {
          setAlbums((prev) =>
            prev.map((a) =>
              a.id === albId
                ? { ...a, lastPlayedAt: Date.now(), lastTrackId: tr.id }
                : a
            )
          );
        }
      }
    });
    return () => sub.remove();
  }, [playlist, refillQueueIfNeeded, pushLockScreenMetadata,recordHistoryTrack]);

  // Instant color lookup + background pre-processing (audio preload + cover prefetch + palette pre-extraction for next & prev tracks!)
  useEffect(() => {
    if (!appForeground) return;
    const uri = currentTrack?.coverUri || activeAlbum?.coverUri;
    let cancelled = false;

    if (uri) {
      const cached = colorCache.get(uri);
      if (cached) {
        recordPerfEvent('colors', 'Cores da capa', 0, 'cache');
      } else {
        const t0 = Date.now();
        extractCoverColors(uri).then((res) => {
          colorCache.set(uri, res);
          recordPerfEvent('colors', 'Cores da capa', Date.now() - t0, 'nativo');
          if (cancelled) return;
          setAccentRgb(res.accent);
          setMirrorRgb(res.mirror);
        });
      }
    }

    // Defer neighbor pre-processing slightly so carousel swipe animations run at locked 120fps first!
    let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
    if (queue.length > 0 && queueIndex >= 0) {
      prefetchTimer = setTimeout(() => {
        if (cancelled) return;
        const neighborIndices = [
          queueIndex + 1,
          queueIndex + 2,
          queueIndex - 1,
          queueIndex - 2,
        ].filter((i) => i >= 0 && i < queue.length && i !== queueIndex);
        for (const idx of neighborIndices) {
          const tr = queue[idx];
          if (!tr) continue;
          try {
            if (tr.isOnline) {
              if (idx === queueIndex+1 && tr.onlineVideoId) ytmPrefetchStreamUrl(tr.onlineVideoId).catch(()=>{});
            } else preload({ uri: normalizeFileUri(tr.audioUri), name: tr.title });
          } catch {}
          if (tr.coverUri) {
            Image.prefetch(tr.coverUri).catch(() => {});
            if (!colorCache.has(tr.coverUri)) {
              const cover = tr.coverUri;
              extractCoverColors(cover)
                .then((res) => colorCache.set(cover, res))
                .catch(() => {});
            }
          }
        }
      }, 280);
    }

    return () => {
      cancelled = true;
      if (prefetchTimer) clearTimeout(prefetchTimer);
    };
  }, [currentTrack?.coverUri, activeAlbum?.coverUri, queue, queueIndex, appForeground,colorCache]);

  // Extract the open album, artist release, artist, or online collection's OWN cover light so the screen glows with its cover!
  const effectiveViewingAlbum = viewingArtistRelease || viewingAlbum;
  const viewingHeroCover = effectiveViewingAlbum
    ? effectiveViewingAlbum.coverUri || effectiveViewingAlbum.tracks[0]?.coverUri
    : viewingArtist
      ? viewingArtist.coverUri
      : homeTab === 'explore'
        ? exploreHeroCover || undefined
        : undefined;
  const heroPalette = viewingHeroCover ? colorCache.get(viewingHeroCover) ||
    (heroColors?.uri===viewingHeroCover ? heroColors : undefined) : undefined;
  const viewingAlbumMirrorRgb = heroPalette?.mirror || null;
  const viewingAlbumAccentRgb = heroPalette?.accent || null;
  useEffect(() => {
    if (!appForeground || !viewingHeroCover || heroPalette) return;
    let cancelled = false;
    extractCoverColors(viewingHeroCover).then(res => {
      colorCache.set(viewingHeroCover,res);
      if (!cancelled) setHeroColors({uri:viewingHeroCover,...res});
    });
    return () => { cancelled=true; };
  }, [viewingHeroCover,heroPalette,appForeground,colorCache]);

  // Update Samsung One UI lock screen / Now Bar / Notification with real ⏮ ⏸ ⏭ controls
  // Immediate when already active (never throttled in background!); tiny 120ms defer only for initial activation after timeline rebuild
  useEffect(() => {
    if (!currentTrack) return;
    if (lockScreenActiveRef.current) {
      pushLockScreenMetadata(currentTrack, activeAlbum?.title);
      return;
    }
    const timer = setTimeout(() => {
      pushLockScreenMetadata(currentTrack, activeAlbum?.title);
    }, 120);
    return () => clearTimeout(timer);
  }, [currentTrack, activeAlbum?.title, settings.lockScreenControls, pushLockScreenMetadata]);

  const loadAndPlayIndex = useCallback(
    async (targetQueue: Track[], index: number, albumId: string | null) => {
      if (index < 0 || index >= targetQueue.length) return;
      const t0 = Date.now();
      cancelCrossfade();
      crossfadedTrackKeyRef.current = '';
      let track = targetQueue[index];
      if (track.isOnline) {
        const latest = albumsRef.current.find(a=>a.id===albumId)?.tracks.find(t=>t.id===track.id);
        if (latest && !latest.isOnline) {
          track = latest;
          targetQueue = targetQueue.map((item,i)=>i===index?track:item);
        }
      }
      const request = ++onlinePrefetchSeqRef.current;
      const managed = targetQueue.some(item => item.isOnline);
      let source = track.audioUri;
      if (track.isOnline) {
        setLoadingOnlineVideoId(track.onlineVideoId || track.id);
        try {
          const videoId = await videoFor(track);
          if (request !== onlinePrefetchSeqRef.current) return;
          const meta = await ytmResolveStreamWithMeta(videoId);
          if (request !== onlinePrefetchSeqRef.current) return;
          source = meta.url;
          track = {...track,onlineVideoId:videoId,youtubeUrl:watch(videoId)};
          targetQueue = targetQueue.map((item,i)=>i===index ? track : item);
          recordPerfEvent('online',track.title, Date.now()-t0,meta.source);
        } catch (error) {
          if (request === onlinePrefetchSeqRef.current) {
            diagnostic('stream',error);
            Alert.alert(l('Online playback error','Erro ao reproduzir online'),String(error));
          }
          return;
        } finally {
          if (request === onlinePrefetchSeqRef.current) setLoadingOnlineVideoId(null);
        }
      } else setLoadingOnlineVideoId(null);
      mixed.current = managed;
      if (managed) onlineAutoAdvanceKeyRef.current = 'starting';

      // Smart large-queue slicing: put at most 30 tracks ahead immediately (first 10 sync + next 20 chunked),
      // keeping the rest in shuffledPoolRef to auto-refill whenever < 30 tracks remain ahead!
      const seq = ++queueHydrateSeqRef.current;
      const windowEnd = Math.min(targetQueue.length, Math.max(30, index + 30));
      const activeSlice = targetQueue.slice(0, windowEnd);
      const deferredTail = targetQueue.slice(windowEnd);
      shuffledPoolRef.current = managed ? [] : deferredTail;

      const sig = activeSlice.map((t) => t.audioUri).join('|');
      const needsRebuild = sig !== nativeQueueSigRef.current || playlist.trackCount !== activeSlice.length;

      if (albumId) {
        setActiveAlbumId(albumId);
        setActiveArtistKey(null);
        const albObj = albumsRef.current.find((a) => a.id === albumId);
        if (albObj) {
          const nextCtx = { type: 'playlist' as const, title: albObj.title };
          playbackContextRef.current = nextCtx;
          setPlaybackContext(nextCtx);
        }
        setAlbums((prev) =>
          prev.map((a) =>
            a.id === albumId
              ? { ...a, lastPlayedAt: Date.now(), lastTrackId: track.id }
              : a
          )
        );
      }
      diagnostic('player', track.isOnline ? 'stream' : 'local');
      recordHistoryTrack(track);
      // Optimistic 0ms Play UI state right on launch
      optimisticPlayLockUntilRef.current = Date.now() + 900;
      isPlayingRef.current = true;
      setIsPlaying(true);

      try {
        if (managed) {
          if (lockScreenActiveRef.current) {
            playlist.clearLockScreenControls();
            lockScreenActiveRef.current = false;
          }
          nativeQueueSigRef.current = '';
          playlist.clear();
          playlist.add({uri:normalizeFileUri(source),name:track.title});
          configurePlayer(playlist, { loop: settingsRef.current.repeatMode === 'one' ? 'single' : 'none' });
          configurePlayer(playlist, { playbackRate: settingsRef.current.playbackSpeed });
          queueRef.current=targetQueue;
          queueIndexRef.current=index;
          setQueue(targetQueue);
          setQueueIndex(index);
          playlist.play();
          return;
        }
        if (needsRebuild) {
          // Guard Media3 MediaController against stale timeline count when expanding from e.g. 1 online track -> album track #N
          if (lockScreenActiveRef.current && index >= playlist.trackCount) {
            try {
              playlist.clearLockScreenControls();
              lockScreenActiveRef.current = false;
            } catch {}
          }
          playlist.clear();
          // Immediate slice includes everything up to index + 10 so play() starts at 0ms with zero hitch!
          const syncEnd = Math.min(activeSlice.length, index + 10);
          const syncSlice = activeSlice.slice(0, syncEnd);
          const chunkRest = activeSlice.slice(syncEnd);

          for (const item of syncSlice) {
            playlist.add({ uri: normalizeFileUri(item.audioUri), name: item.title });
          }
          nativeQueueSigRef.current = syncSlice.map((t) => t.audioUri).join('|');
          setQueue(syncSlice);
          setQueueIndex(index);

          if (chunkRest.length > 0) {
            appendQueueChunked(chunkRest, seq, 'Fila inicial (lote 30)');
          }
        } else {
          setQueue(activeSlice);
          setQueueIndex(index);
        }
        playlist.skipTo(index);
        configurePlayer(playlist, { playbackRate: settingsRef.current.playbackSpeed });
        playlist.play();
        recordPerfEvent('transition', track.title, Date.now() - t0, `${Math.min(activeSlice.length, index + 10)} sync`);
      } catch (e) {
        diagnostic('player', e);
        Alert.alert(l('Playback error', 'Erro ao reproduzir'), String(e));
      }
    },
    [cancelCrossfade, playlist, appendQueueChunked,l,recordHistoryTrack]
  );

  useLayoutEffect(() => { playIndexRef.current = loadAndPlayIndex; }, [loadAndPlayIndex]);

  const enqueue = useCallback((track: Track, end=false) => {
    const idx = queueIndexRef.current;
    if (idx < 0 || !queueRef.current.length) {
      originalQueueRef.current = [track];
      return void loadAndPlayIndex([track],0,null);
    }
    const list = [...queueRef.current, ...shuffledPoolRef.current];
    const at = end ? list.length : idx + 1;
    list.splice(at,0,track);
    if (mixed.current || track.isOnline) {
      if (!mixed.current) {
        ++queueHydrateSeqRef.current;
        mixed.current = true;
        for (let i=playlist.trackCount-1;i>=0;i--) if(i!==idx) playlist.remove(i);
        configurePlayer(playlist, { loop: settingsRef.current.repeatMode === 'one' ? 'single' : 'none' });
      }
      nativeQueueSigRef.current = '';
      shuffledPoolRef.current = [];
      setQueue(list);
    } else if (end && shuffledPoolRef.current.length) {
      shuffledPoolRef.current.push(track);
    } else {
      const next = [...queueRef.current];
      next.splice(at,0,track);
      playlist.insert({uri:normalizeFileUri(track.audioUri), name:track.title},at);
      setQueue(next);
      nativeQueueSigRef.current = next.map(t=>t.audioUri).join('|');
    }
    originalQueueRef.current = list;
  },[loadAndPlayIndex,playlist]);

  const handleNext = useCallback(() => {
    const t0 = Date.now();
    const q = queueRef.current;
    const idx = queueIndexRef.current;
    if (q.length === 0) return;

    const cur = idx >= 0 && idx < q.length ? q[idx] : null;
    if (mixed.current) {
      const next = idx+1<q.length ? idx+1 : settingsRef.current.repeatMode === 'all' ? 0 : -1;
      if (next>=0) playIndexRef.current(q,next,activeAlbumIdRef.current);
      return;
    }

    let nextIdx = -1;
    if (idx + 1 < q.length) {
      nextIdx = idx + 1;
    } else if (settingsRef.current.repeatMode === 'all') {
      nextIdx = 0;
    }
    if (nextIdx < 0) return;

    crossfadedTrackKeyRef.current = '';
    const fadeSec = settingsRef.current.crossfadeSec;
    if (fadeSec > 0 && isPlayingRef.current && cur) {
      startOverlappingCrossfade(cur, playbackPosRef.current, nextIdx, Math.min(fadeSec, 3.5));
      refillQueueIfNeeded(nextIdx, q.length);
      return;
    }

    cancelCrossfade();
    if (nextIdx === idx + 1) {
      playlist.next();
    } else {
      playlist.skipTo(nextIdx);
    }
    setQueueIndex(nextIdx);
    playlist.play();
    recordPerfEvent('transition', q[nextIdx]?.title || 'Próxima faixa', Date.now() - t0, 'next');
    refillQueueIfNeeded(nextIdx, q.length);
  }, [cancelCrossfade, playlist, startOverlappingCrossfade, refillQueueIfNeeded]);

  const handleToggleShuffle = useCallback(() => {
    const t0 = Date.now();
    Haptics.selectionAsync().catch(() => {});
    const curQ = queueRef.current;
    const curIdx = queueIndexRef.current;
    const curTrack = curIdx >= 0 && curIdx < curQ.length ? curQ[curIdx] : null;
    const turningOn = !settingsRef.current.shuffle;

    settingsRef.current = { ...settingsRef.current, shuffle: turningOn };
    setSettings((s) => ({ ...s, shuffle: turningOn }));

    if (mixed.current && curTrack) {
      const order = turningOn ? [curTrack,...fisherYates(curQ.filter((_,i)=>i!==curIdx))] : originalQueueRef.current;
      setQueue(order);
      setQueueIndex(Math.max(0,order.findIndex(item=>item.id===curTrack.id)));
      return;
    }

    // Combine active queue + deferred pool so shuffle covers 100% of the album without duplicates
    const fullAvailable = [...curQ, ...shuffledPoolRef.current];
    if (fullAvailable.length <= 1 || !curTrack) return;

    const seq = ++queueHydrateSeqRef.current;

    if (turningOn) {
      if (originalQueueRef.current.length < fullAvailable.length) {
        originalQueueRef.current = fullAvailable;
      }
      const others = fullAvailable.filter((t) => t.id !== curTrack.id);
      const shuffledRest = fisherYates(others);

      // Put ONLY the first 29 shuffled tracks ahead (total 30!), keeping the rest in shuffledPoolRef
      // and refilling automatically whenever < 30 tracks remain! Zero 418-call freeze!
      const immediateCount = Math.min(10, shuffledRest.length);
      const immediateBatch = shuffledRest.slice(0, immediateCount);
      const nextWindowBatch = shuffledRest.slice(immediateCount, 29);
      shuffledPoolRef.current = shuffledRest.slice(29);

      const syncQueue = [curTrack, ...immediateBatch];
      try {
        for (let i = curQ.length - 1; i > curIdx; i--) playlist.remove(i);
        for (let i = curIdx - 1; i >= 0; i--) playlist.remove(i);
        for (const item of immediateBatch) {
          playlist.add({ uri: normalizeFileUri(item.audioUri), name: item.title });
        }
        nativeQueueSigRef.current = syncQueue.map((t) => t.audioUri).join('|');
      } catch {
        nativeQueueSigRef.current = '';
      }

      setQueue(syncQueue);
      setQueueIndex(0);
      recordPerfEvent('shuffle', 'Ativar aleatório', Date.now() - t0, `${syncQueue.length} na hora + ${nextWindowBatch.length + shuffledPoolRef.current.length} sob demanda`);

      if (nextWindowBatch.length > 0) {
        appendQueueChunked(nextWindowBatch, seq, 'Completar lote inicial (30)');
      }
    } else {
      const baseOrder = originalQueueRef.current.length > 0 ? [...originalQueueRef.current] : fullAvailable;
      const restoredIdx = Math.max(0, baseOrder.findIndex((t) => t.id === curTrack.id));
      const windowEnd = Math.min(baseOrder.length, restoredIdx + 30);
      const beforeItems = baseOrder.slice(0, restoredIdx);
      const afterImmediate = baseOrder.slice(restoredIdx + 1, Math.min(windowEnd, restoredIdx + 11));
      const afterChunk = baseOrder.slice(Math.min(windowEnd, restoredIdx + 11), windowEnd);
      shuffledPoolRef.current = baseOrder.slice(windowEnd);

      const syncOrder = [...beforeItems, curTrack, ...afterImmediate];
      try {
        for (let i = curQ.length - 1; i > curIdx; i--) playlist.remove(i);
        for (let i = curIdx - 1; i >= 0; i--) playlist.remove(i);
        for (let i = 0; i < beforeItems.length; i++) {
          const item = beforeItems[i];
          playlist.insert({ uri: normalizeFileUri(item.audioUri), name: item.title }, i);
        }
        for (const item of afterImmediate) {
          playlist.add({ uri: normalizeFileUri(item.audioUri), name: item.title });
        }
        nativeQueueSigRef.current = syncOrder.map((t) => t.audioUri).join('|');
      } catch {
        nativeQueueSigRef.current = '';
      }

      setQueue(syncOrder);
      setQueueIndex(restoredIdx);
      recordPerfEvent('shuffle', 'Desativar aleatório', Date.now() - t0, `${syncOrder.length} faixas`);
      if (afterChunk.length > 0) {
        appendQueueChunked(afterChunk, seq, 'Restaurar lote (30)');
      }
    }
  }, [playlist, appendQueueChunked]);

  const handlePrev = useCallback(() => {
    const q = queueRef.current;
    const idx = queueIndexRef.current;
    if (q.length === 0) return;

    if (mixed.current) {
      const prev = idx>0 ? idx-1 : settingsRef.current.repeatMode === 'all' ? q.length-1 : -1;
      if (playbackPosRef.current > 4 || prev<0) playlist.seekTo(0).catch(()=>{});
      else playIndexRef.current(q,prev,activeAlbumIdRef.current);
      return;
    }

    const nativeCount = playlist.trackCount;
    let prevIdx = -1;
    if (idx > 0) {
      prevIdx = Math.min(idx - 1, Math.max(0, nativeCount - 1));
    } else if (settingsRef.current.repeatMode === 'all' && q.length > 1 && nativeCount > 1) {
      prevIdx = Math.min(q.length - 1, nativeCount - 1);
    }

    if (prevIdx >= 0) {
      crossfadedTrackKeyRef.current = '';
      const fadeSec = settingsRef.current.crossfadeSec;
      const cur = idx >= 0 && idx < q.length ? q[idx] : null;
      if (fadeSec > 0 && isPlayingRef.current && cur) {
        startOverlappingCrossfade(cur, playbackPosRef.current, prevIdx, Math.min(fadeSec, 3.5));
        return;
      }
      cancelCrossfade();
      if (prevIdx === idx - 1) {
        playlist.previous();
      } else {
        playlist.skipTo(prevIdx);
      }
      setQueueIndex(prevIdx);
      playlist.play();
    } else {
      cancelCrossfade();
      playlist.seekTo(0).catch(() => {});
    }
  }, [cancelCrossfade, playlist, startOverlappingCrossfade]);

  const handleTogglePlay = useCallback(() => {
    if (!queueRef.current[queueIndexRef.current]) return;
    Haptics.selectionAsync().catch(() => {});
    const nextPlaying = !isPlayingRef.current;
    // Optimistic 0ms UI flip so Play/Pause icon reacts immediately even on low-end phones!
    optimisticPlayLockUntilRef.current = Date.now() + 950;
    isPlayingRef.current = nextPlaying;
    setIsPlaying(nextPlaying);
    if (!nextPlaying) {
      cancelCrossfade();
      playlist.pause();
    } else {
      playlist.play();
    }
  }, [cancelCrossfade, playlist]);

  const handleSeek = useCallback(
    (seconds: number) => {
      cancelCrossfade();
      crossfadedTrackKeyRef.current = '';
      playlist.seekTo(Math.max(0, seconds)).catch(() => {});
    },
    [cancelCrossfade, playlist]
  );

  // Unified shuffle-aware queue builder (reads settingsRef.current.shuffle so it is NEVER stale!)
  const buildQueueOrder = useCallback(
    (
      tracks: Track[],
      startTrack: Track | null,
      forceShuffle = false
    ): { ordered: Track[]; index: number } => {
      originalQueueRef.current = [...tracks];
      const shouldShuffle = forceShuffle || settingsRef.current.shuffle;
      if (shouldShuffle && tracks.length > 1) {
        if (startTrack) {
          const rest = fisherYates(tracks.filter((t) => t.id !== startTrack.id));
          return { ordered: [startTrack, ...rest], index: 0 };
        }
        return { ordered: fisherYates(tracks), index: 0 };
      }
      const idx = startTrack ? Math.max(0, tracks.findIndex((t) => t.id === startTrack.id)) : 0;
      return { ordered: [...tracks], index: idx };
    },
    []
  );

  // Play from album (skips disabled tracks and ALWAYS respects persisted shuffle state!)
  const playAlbumTrack = useCallback(
    (album: Album, clickedTrackIndex?: number) => {
      const enabledTracks = album.tracks.filter((t) => !t.disabled);
      if (enabledTracks.length === 0) {
        Alert.alert(
        l('No active tracks', 'Sem faixas ativas'),
        l('Enable at least one track in this playlist.', 'Ative pelo menos uma faixa nesta playlist.')
      );
        return;
      }

      let clickedTrack: Track | null = null;
      if (clickedTrackIndex !== undefined) {
        const clicked = album.tracks[clickedTrackIndex];
        if (clicked && !clicked.disabled) clickedTrack = clicked;
      }
      const startTrack = clickedTrack || enabledTracks[0];

      const curSettings = settingsRef.current;
      const isArtistRel = viewingArtistRelease && album.id === viewingArtistRelease.id;
      const playCtx = isArtistRel
        ? { type: 'artist' as const, title: album.title }
        : { type: 'playlist' as const, title: album.title };
      playbackContextRef.current = playCtx;
      setPlaybackContext(playCtx);
      const mode = curSettings.queueMode;
      const curQ = queueRef.current;
      const curIdx = queueIndexRef.current;
      if (mode === 'replace_single') {
        originalQueueRef.current = [startTrack];
        loadAndPlayIndex([startTrack], 0, album.id);
        return;
      }
      if ((mode === 'append_end' || mode === 'play_next') && curQ.length && curIdx>=0) {
        if (mode !== 'append_end' || !curSettings.noDuplicates || !curQ.some(t=>t.id===startTrack.id)) enqueue(startTrack,mode==='append_end');
        return;
      }

      // If user tapped the album Play button (clickedTrackIndex === undefined) with Shuffle ON, start on a truly random track!
      const { ordered, index } = buildQueueOrder(
        enabledTracks,
        clickedTrackIndex !== undefined ? startTrack : null
      );
      loadAndPlayIndex(ordered, index, album.id);
    },
    [buildQueueOrder, loadAndPlayIndex, enqueue, viewingArtistRelease, l]
  );

  const resumeAlbum = useCallback(
    (album: Album) => {
      const enabledTracks = album.tracks.filter((t) => !t.disabled);
      if (enabledTracks.length === 0) return;
      const resumeTrack =
        (album.lastTrackId ? enabledTracks.find((t) => t.id === album.lastTrackId) : null) ||
        enabledTracks[0];
      const { ordered, index } = buildQueueOrder(enabledTracks, resumeTrack);
      loadAndPlayIndex(ordered, index, album.id);
    },
    [buildQueueOrder, loadAndPlayIndex]
  );

  const serializeAlbumExistingTracks = (album?: Album | null): string => {
    if (!album || album.tracks.length === 0) return '';
    try {
      const compact = album.tracks.filter(t=>!t.isOnline).map((t) => {
        const cleanPath = (t.audioUri || '').replace(/^file:\/\//, '');
        const rawFile = cleanPath.split('/').pop() || '';
        let decoded = rawFile;
        try {
          decoded = decodeURIComponent(rawFile);
        } catch {}
        return {
          title: t.title,
          artist: t.artist,
          file: decoded.replace(/\.[^.]+$/, ''),
        };
      });
      return JSON.stringify(compact);
    } catch {
      return '';
    }
  };

  const saveOnline = useCallback(async (url:string,name?:string,into?:string,detail?:YtmCollectionDetail,open=false) => {
    try {
      showToast(t('loadCollection'));
      const album = await collection(url,name,detail);
      const existing = albumsRef.current.find(a=>a.id===album.id || a.sourceUrl===album.sourceUrl);
      setAlbums(prev=>mergeOnline(prev,album,libraryTracksRef.current,into));
      if (open) {
        setYtmUrl('');
        setYtmPlaylistName('');
        switchHomeTab('albums');
        setViewingAlbumId(existing?.id || album.id);
      }
      if (/spotify\.com\/.*playlist|spotify:playlist:/i.test(url) && album.tracks.length >= 100) {
        showToast(t('spotifyCapNote'), 4200);
      } else {
        showToast(t('savedOnline'));
      }
    } catch (error) {
      diagnostic('collection',error);
      if (into) throw Error(t('importFailed'));
      Alert.alert(t('importFailed'));
    }
  },[showToast,t,switchHomeTab]);

  // Download link directly into an existing playlist (supports queueing — NO auto-play!)
  const handleDownloadLinkIntoAlbum = useCallback(
    async (url: string, albumId: string, singleOnly: boolean) => {
      const target = albumsRef.current.find((a) => a.id === albumId);
      if (!target) return;
      if (isCollection(url)) return saveOnline(url,undefined,albumId);

      setIsDownloading(true);
      try {
        const res = await downloadYouTubeUrl(
          url,
          target.title,
          singleOnly,
          settingsRef.current.downloadFormat || 'm4a',
          serializeAlbumExistingTracks(target)
        );
        if (!res.tracks || res.tracks.length === 0) {
          return;
        }

        const newTracks: Track[] = res.tracks.map((raw) => ({
          id: makeTrackId(raw.filePath),
          title: raw.title,
          artist: raw.artist,
          albumName: raw.albumName || undefined,
          coverHash: raw.coverHash || undefined,
          durationSec: raw.durationSec || 0,
          audioUri: raw.filePath,
          coverUri: raw.coverPath || undefined,
          youtubeUrl: raw.youtubeUrl || undefined,
          addedAt: Date.now(),
        }));

        setAlbums((prev) =>
          linkLocal(prev,newTracks).map((a) => {
            if (a.id !== albumId) return a;
            const existing = new Set(a.tracks.map((t) => t.audioUri));
            const merged = [...a.tracks];
            for (const nt of newTracks) {
              if (!existing.has(nt.audioUri)) {
                merged.push(nt);
                existing.add(nt.audioUri);
              }
            }
            return {
              ...a,
              coverUri: a.coverUri || newTracks.find((t) => t.coverUri)?.coverUri,
              tracks: merged,
            };
          })
        );
      } catch (e: any) {
        if (!String(e?.message || '').includes('Removido da fila')) {
          throw e;
        }
      }
    },
    [saveOnline]
  );

  // Global Downloader tab: download/queue full playlist/track into new or named album (NO auto-play!)
  const handleGlobalDownload = async () => {
    const cleanUrl = ytmUrl.trim();
    if (!cleanUrl) return;
    if (isCollection(cleanUrl)) return saveOnline(cleanUrl,ytmPlaylistName,undefined,undefined,true);
    const wasBusy = isDownloading;
    const defaultName =
      ytmPlaylistName.trim() ||
      `Playlist_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}_${Math.floor(Date.now() % 10000)}`;
    const isSpotifyTrack = /open\.spotify\.com\/(?:intl-[a-z0-9-]+\/)?track\//i.test(cleanUrl);
    const isSingle =
      isSpotifyTrack || (cleanUrl.includes('watch?v=') && !cleanUrl.includes('/playlist?list='));
    const existingAlbum = albumsRef.current.find(
      (a) => a.title.toLowerCase() === defaultName.toLowerCase()
    );

    setYtmUrl('');
    setYtmPlaylistName('');
    setIsDownloading(true);
    setYtmStatusMsg(
      wasBusy
        ? l(`Added to queue: "${defaultName}"`, `Adicionado à fila: "${defaultName}"`)
        : l(`Starting download for "${defaultName}"...`, `Iniciando download de "${defaultName}"...`)
    );

    try {
      const res = await downloadYouTubeUrl(
        cleanUrl,
        defaultName,
        isSingle,
        settingsRef.current.downloadFormat || 'm4a',
        serializeAlbumExistingTracks(existingAlbum)
      );
      const addedTracks: Track[] = (res.tracks || []).map((raw) => ({
        id: makeTrackId(raw.filePath),
        title: raw.title,
        artist: raw.artist,
        albumName: raw.albumName || undefined,
        coverHash: raw.coverHash || undefined,
        durationSec: raw.durationSec || 0,
        audioUri: raw.filePath,
        coverUri: raw.coverPath || undefined,
        youtubeUrl: raw.youtubeUrl || undefined,
        addedAt: Date.now(),
      }));

      setAlbums((prev) => {
        const existingIdx = prev.findIndex(
          (a) => a.title.toLowerCase() === res.folderName.toLowerCase()
        );
        if (existingIdx >= 0) {
          const next = linkLocal(prev,addedTracks);
          const target = { ...next[existingIdx], tracks: [...next[existingIdx].tracks] };
          const seen = new Set(target.tracks.map((t) => t.audioUri));
          for (const t of addedTracks) {
            if (!seen.has(t.audioUri)) target.tracks.push(t);
          }
          if (!target.coverUri) {
            target.coverUri = addedTracks.find((t) => t.coverUri)?.coverUri;
          }
          if (!isSingle && cleanUrl) {
            target.sourceUrl = cleanUrl;
          }
          next[existingIdx] = target;
          return next;
        }
        return [
          {
            id: makeAlbumId(res.folderName),
            title: res.folderName,
            coverUri: addedTracks.find((t) => t.coverUri)?.coverUri,
            sourceUrl: !isSingle ? cleanUrl : undefined,
            tracks: addedTracks,
          },
          ...prev,
        ];
      });

      setYtmStatusMsg(
        l(
          `Downloaded: ${addedTracks.length} track(s) into "${res.folderName}" (no auto-play).`,
          `Baixado: ${addedTracks.length} faixa(s) em "${res.folderName}" (sem play automático).`
        )
      );
    } catch (e: any) {
      const msg = e?.message || String(e);
      if (!msg.includes('Removido da fila')) {
        setYtmStatusMsg(l(`Error: ${msg}`, `Erro: ${msg}`));
      }
    }
  };

  // Sync / Update an existing playlist by checking ONLY newly added tracks (supports queueing & zero duplicates!)
  const handleUpdatePlaylist = useCallback(
    async (album: Album, explicitUrl?: string) => {
      const url = (explicitUrl || album.sourceUrl || '').trim();
      if (!url) {
        setLinkPlaylistTarget(album);
        setLinkPlaylistInput('');
        return;
      }
      if (album.online && isCollection(url)) return saveOnline(url,album.title,album.id);
      const wasBusy = isDownloading;
      // Persist sourceUrl on album & disk so future updates are 1-tap
      setAlbums((prev) =>
        prev.map((a) => (a.id === album.id ? { ...a, sourceUrl: url } : a))
      );
      savePlaylistSourceUrl(album.title, url).catch(() => {});

      setIsDownloading(true);
      if (wasBusy) {
        setYtmStatusMsg(
          l(`Update for "${album.title}" added to queue!`, `Atualização de "${album.title}" adicionada à fila!`)
        );
      }
      try {
        const res = await downloadYouTubeUrl(
          url,
          album.title,
          false,
          settingsRef.current.downloadFormat || 'm4a',
          serializeAlbumExistingTracks(album)
        );
        const merged = await mergeOnDeviceLibraryIncremental(albumsRef.current, false, libraryTracksRef.current);
        if (merged.changed) {
          setAlbums(merged.albums);
          setLibraryTracks(merged.libraryTracks);
          saveAlbums(merged.albums);
          saveLibraryTracks(merged.libraryTracks);
        }
        const addedCount = res.tracks?.length || 0;
        Alert.alert(
          l('Playlist updated', 'Playlist atualizada'),
          addedCount > 0
            ? l(
                `${addedCount} new song(s) added to "${album.title}".`,
                `${addedCount} música(s) nova(s) adicionada(s) em "${album.title}".`
              )
            : l(`"${album.title}" is already up to date!`, `"${album.title}" já está 100% atualizada!`)
        );
      } catch (e: any) {
        const msg = e?.message || String(e);
        if (!msg.includes('Removido da fila')) {
          Alert.alert(l('Error updating playlist', 'Erro ao atualizar playlist'), msg);
        }
      }
    },
    [isDownloading,saveOnline, l]
  );

  // Phase 3: Stream any online YouTube Music track directly inside Potlyfy's native ExoPlayer (hot worker ~1.5-2.5s!)
  const handlePlayOnlineTrack = useCallback((item:YtmExploreItem, context?:YtmExploreItem[]) => {
    const songs = (context || []).filter(s=>s.kind==='song' && s.videoId);
    const list = songs.some(s=>s.videoId===item.videoId) ? songs : [item];
    const tracks = linkLocal([{id:'stream',title:'',tracks:list.map(onlineTrack)}],libraryTracksRef.current)[0].tracks;
    const idx = Math.max(0, tracks.findIndex(t=>t.onlineVideoId===item.videoId));
    setActiveAlbumId(null);
    setActiveArtistKey(null);
    playbackContextRef.current = {type:'other'};
    setPlaybackContext(playbackContextRef.current);
    originalQueueRef.current = tracks;
    loadAndPlayIndex(tracks,idx,null);
  },[loadAndPlayIndex]);

  const [jobs,setJobs] = useState<string[]>([]);
  const [installPct,setInstallPct] = useState(0);
  useEffect(()=>{
    if (!appForeground) return;
    const update = (q: Awaited<ReturnType<typeof getDownloadQueueState>> | {active: {title:string}|null;pending:{title:string}[]})=>{
      setJobs([q.active?.title || '', ...q.pending.map(j=>j.title)]);
    };
    getDownloadQueueState().then(s=>{update(s);setInstallPct(s.progress);}).catch(()=>{});
    const removeQueue = subscribeDownloadQueue(update);
    const removeProgress = subscribeDownloadProgress(ev=>setInstallPct(Math.floor(ev.progress)));
    return ()=>{removeQueue();removeProgress();};
  },[appForeground]);

  const install = useCallback(async (title:string, tracks:Track[])=>{
    const pending = tracks.filter(t=>t.isOnline).map(({title,artist,onlineVideoId,spotifyId,coverUri,durationSec})=>
      ({title,artist,videoId:onlineVideoId,spotifyId,coverUri,durationSec}));
    if (!pending.length) return;
    try {
      const res = await downloadYouTubeUrl('potlyfy://catalog',title,false,settingsRef.current.downloadFormat,JSON.stringify(pending));
      const files = res.tracks.map(r=>({id:makeTrackId(r.filePath),title:r.title,artist:r.artist,addedAt:Date.now(),
        audioUri:r.filePath,coverUri:r.coverPath,youtubeUrl:r.youtubeUrl,durationSec:r.durationSec}));
      setAlbums(prev=>linkLocal(prev,files));
      if (files.length < pending.length) showToast(t('partialDownload',{count:files.length,total:pending.length}));
    } catch (error) {
      diagnostic('download',error);
      Alert.alert(t('offlineBtn'), String(error));
    }
  },[showToast,t]);

  const handleDownloadOnlineSingleToFolder = (item:YtmExploreItem,folder:string) =>
    install(folder,[onlineTrack(item)]);

  const handleRescanLocal = async () => {
    if (!isNativeDownloaderAvailable) {
      Alert.alert(
        l('Open via Potlyfy icon', 'Abra pelo ícone do Potlyfy'),
        l(
          'Native module unavailable in this environment.\n\nOpen the Potlyfy app installed directly on your device.',
          'Módulo nativo indisponível neste ambiente.\n\nAbra o aplicativo Potlyfy instalado diretamente no seu dispositivo.'
        )
      );
      return;
    }
    let permStatus = 'granted';
    if (Platform.OS === 'android') {
      const perm =
        Number(Platform.Version) >= 33
          ? PermissionsAndroid.PERMISSIONS.READ_MEDIA_AUDIO
          : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;
      if (perm) {
        permStatus = await PermissionsAndroid.request(perm).catch(() => 'denied');
      }
    }
    try {
      const rawFolders = await scanOnDeviceMusicFolders();
      const tombstones = await loadDeletedTombstones();
      let mergedRes = await mergeOnDeviceLibrary(albums, libraryTracksRef.current);

      if (mergedRes.albums.length === 0 && rawFolders.length > 0 && tombstones.folders.length > 0) {
        // User has folders on S23 that were previously hidden by delete tombstones; restore on explicit rescan
        await saveDeletedTombstones({ folders: [], tracksByAlbum: {} });
        mergedRes = await mergeOnDeviceLibrary([], libraryTracksRef.current);
      }

      setAlbums(mergedRes.albums);
      setLibraryTracks(mergedRes.libraryTracks);
      saveAlbums(mergedRes.albums);
      saveLibraryTracks(mergedRes.libraryTracks);

      const totalTracks = mergedRes.libraryTracks.length;
      setYtmStatusMsg(
        l(
          `Scan: ${mergedRes.albums.length} playlist(s), ${totalTracks} track(s) | disk folders: ${rawFolders.length}`,
          `Scan: ${mergedRes.albums.length} playlist(s), ${totalTracks} faixa(s) | pastas no disco: ${rawFolders.length}`
        )
      );
      if (rawFolders.length === 0) {
        Alert.alert(
          l('No folders found', 'Nenhuma pasta encontrada'),
          l(
            `Permission: ${permStatus}\nNo music folders found on local storage.\n\nMake sure your audio folders are saved in the device Music folder.`,
            `Permissão: ${permStatus}\nNenhuma pasta com músicas encontrada no armazenamento local.\n\nVerifique se suas pastas com arquivos .mp3 estão salvas na pasta de músicas do dispositivo.`
          )
        );
      }
    } catch (e: any) {
      Alert.alert(l('Scan error', 'Erro ao escanear'), String(e?.message || e));
    }
  };

  const handleLoadPcPlaylists = async () => {
    const clean = pcServerUrl.trim();
    if (!clean) return;
    setPcLoading(true);
    setPcMsg('');
    try {
      const list = await fetchPcPlaylists(clean);
      setPcPlaylists(list);
      if (list.length === 0) {
        setPcMsg(l('Connected, but no playlists found on PC.', 'Conectado, mas nenhuma playlist encontrada no PC.'));
      }
    } catch (e: any) {
      setPcMsg(l(`PC connection error: ${e?.message || String(e)}`, `Erro ao conectar no PC: ${e?.message || String(e)}`));
    } finally {
      setPcLoading(false);
    }
  };

  const handleSyncFromPc = async (playlistName: string = '') => {
    const clean = pcServerUrl.trim();
    if (!clean || isDownloading) return;
    setIsDownloading(true);
    setPcMsg('');
    setDownloadProgress({
      progress: 1,
      etaSeconds: -1,
      line: playlistName ? `Transferindo "${playlistName}" do PC...` : 'Transferindo todas as playlists do PC...',
      status: 'starting',
    });
    try {
      const res = await syncPlaylistFromPc(clean, playlistName);
      const mergedRes = await mergeOnDeviceLibrary(albums, libraryTracksRef.current);
      setAlbums(mergedRes.albums);
      setLibraryTracks(mergedRes.libraryTracks);
      saveAlbums(mergedRes.albums);
      saveLibraryTracks(mergedRes.libraryTracks);
      setPcMsg(
        `Transferido: ${res.downloaded} nova(s)${res.skipped > 0 ? `, ${res.skipped} já estavam no dispositivo` : ''}.`
      );
    } catch (e: any) {
      setPcMsg(`Erro: ${e?.message || String(e)}`);
    } finally {
      setIsDownloading(false);
    }
  };

  const applyCoverUriToTrack = (targetTrack: Track | null | undefined, coverUri: string) => {
    if (!targetTrack) return;
    setQueue((prev) =>
      prev.map((t) =>
        t.id === targetTrack.id || t.audioUri === targetTrack.audioUri ? { ...t, coverUri } : t
      )
    );
    setAlbums((prev) =>
      prev.map((a) => ({
        ...a,
        tracks: a.tracks.map((t) =>
          t.audioUri === targetTrack.audioUri || t.id === targetTrack.id ? { ...t, coverUri } : t
        ),
      }))
    );
  };

  const applyCoverUriToAlbum = (albumId: string, coverUri: string) => {
    setAlbums((prev) =>
      prev.map((a) => (a.id === albumId ? { ...a, coverUri } : a))
    );
  };

  const applyCoverUriToArtist = (artistKey: string, coverUri: string) => {
    setSettings((prev) => ({
      ...prev,
      customArtistPhotos: { ...(prev.customArtistPhotos || {}), [artistKey]: coverUri },
    }));
  };

  const handlePickArtistPhoto = async (artistKey: string) => {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
    });
    if (res.canceled || !res.assets[0]?.uri) return;
    const croppedUri = await cropCoverToSquare(res.assets[0].uri, `artist_${artistKey}_${Date.now()}`);
    applyCoverUriToArtist(artistKey, croppedUri);
  };

  const handleHideArtist = (artist: ArtistGroup) => {
    setSettings((prev) => ({
      ...prev,
      hiddenArtists: { ...(prev.hiddenArtists || {}), [artist.key]: artist.name },
    }));
    if (viewingArtistKey === artist.key) {
      setViewingArtistKey(null);
    }
  };

  const handleMergeArtists = (sourceKey: string, targetKey: string) => {
    if (!sourceKey || !targetKey || sourceKey === targetKey) return;
    setSettings((prev) => {
      const nextAliases = { ...(prev.artistAliases || {}) };
      for (const [k, v] of Object.entries(nextAliases)) {
        if (v === sourceKey) nextAliases[k] = targetKey;
      }
      nextAliases[sourceKey] = targetKey;
      return { ...prev, artistAliases: nextAliases };
    });
    if (viewingArtistKey === sourceKey) {
      setViewingArtistKey(targetKey);
    }
  };

  const handlePickAlbumCover = async (albumId: string) => {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
    });
    if (res.canceled || !res.assets[0]?.uri) return;
    const croppedUri = await cropCoverToSquare(res.assets[0].uri, `cover_${albumId}_${Date.now()}`);
    applyCoverUriToAlbum(albumId, croppedUri);
  };

  const handlePickTrackCover = async (targetTrack: Track | null | undefined) => {
    if (!targetTrack) return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
    });
    if (res.canceled || !res.assets[0]?.uri) return;
    const croppedUri = await cropCoverToSquare(res.assets[0].uri, `trk_${targetTrack.id}_${Date.now()}`);
    applyCoverUriToTrack(targetTrack, croppedUri);
  };

  const handleCreateAlbum = () => {
    const name = newAlbumName.trim();
    if (!name) return;
    unmarkAlbumDeleted(name).catch(() => {});
    const created: Album = {
      id: makeAlbumId(name),
      title: name,
      tracks: [],
    };
    setAlbums((prev) => [created, ...prev]);
    setNewAlbumName('');
    setNewAlbumOpen(false);
    setViewingAlbumId(created.id);
  };

  // Full unfiltered ordered playlists (for "Adicionar em uma playlist" — never affected by song search!)
  const allSortedAlbums = useMemo(() => {
    return [...albums].sort((a, b) => {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      return (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0);
    });
  }, [albums]);

  // Search-filtered albums for the Home "Álbuns" grid
  const sortedAlbums = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allSortedAlbums;
    return allSortedAlbums.filter((a) => a.title.toLowerCase().includes(q));
  }, [allSortedAlbums, searchQuery]);

  const allLibraryTracks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allUniqueTracks;
    return allUniqueTracks.filter(
      (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q)
    );
  }, [allUniqueTracks, searchQuery]);

  const favoriteTracks = useMemo(() => {
    const likedMap = settings.likedTrackUris || {};
    const localLiked = allUniqueTracks.filter((t) => Boolean(likedMap[t.audioUri]));
    const seen = new Set<string>(localLiked.map((t) => t.audioUri));
    const onlineLikedRaw = Object.values(settings.likedOnlineTracks || {}).filter(
      (t) => Boolean(t?.audioUri && likedMap[t.audioUri] && !seen.has(t.audioUri))
    );
    if (onlineLikedRaw.length === 0) return localLiked;
    const resolvedOnline = linkLocal(
      [{ id: 'fav_online', title: '', tracks: onlineLikedRaw }],
      allUniqueTracks
    )[0].tracks;
    const out = [...localLiked];
    for (const tr of resolvedOnline) {
      if (!seen.has(tr.audioUri)) {
        seen.add(tr.audioUri);
        out.push(tr);
      }
    }
    return out;
  }, [allUniqueTracks, settings.likedTrackUris, settings.likedOnlineTracks]);

  const handleToggleLikeTrack = useCallback((track: Track) => {
    if (!track?.audioUri) return;
    Haptics.selectionAsync().catch(() => {});
    setSettings((prev) => {
      const nextMap = { ...(prev.likedTrackUris || {}) };
      const nextOnline = { ...(prev.likedOnlineTracks || {}) };
      if (nextMap[track.audioUri]) {
        delete nextMap[track.audioUri];
        delete nextOnline[track.audioUri];
      } else {
        nextMap[track.audioUri] = true;
        if (track.isOnline) {
          nextOnline[track.audioUri] = track;
        }
      }
      return { ...prev, likedTrackUris: nextMap, likedOnlineTracks: nextOnline };
    });
  }, []);

  const handleGoToArtistFromPlayer = useCallback(
    (track: Track) => {
      if (!track?.artist) return;
      const artistsList = allArtistsRef.current;
      const primaryKey = getPrimaryArtistKey(track.artist, settingsRef.current.artistAliases);
      const found =
        artistsList.find((a) => a.key === primaryKey) ||
        artistsList.find((a) => normalizeArtistKey(a.name) === primaryKey) ||
        artistsList.find((a) => a.tracks.some((t) => t.audioUri === track.audioUri));
      if (!found) return;
      closePlayerSheet();
      setViewingAlbumId(null);
      setViewingArtistRelease(null);
      setViewingFavorites(false);
      setViewingArtistKey(found.key);
    },
    [closePlayerSheet]
  );

  // Toggle "Ignorar" (Samsung DND icon) on current playing track: continues playing now, skipped next time in playlist!
  const isCurrentTrackIgnored = useMemo(() => {
    if (!currentTrack) return false;
    if (activeAlbum) {
      const match = activeAlbum.tracks.find(
        (t) => t.id === currentTrack.id || t.audioUri === currentTrack.audioUri
      );
      if (match) return Boolean(match.disabled);
    }
    return Boolean(currentTrack.disabled);
  }, [currentTrack, activeAlbum]);

  const handleToggleIgnoreCurrentTrack = useCallback(
    (track: Track) => {
      if (!track) return;
      Haptics.selectionAsync().catch(() => {});
      const targetAlbId = activeAlbumIdRef.current;
      let nextDisabled = !track.disabled;
      if (targetAlbId) {
        const alb = albumsRef.current.find((a) => a.id === targetAlbId);
        const match = alb?.tracks.find((t) => t.id === track.id || t.audioUri === track.audioUri);
        if (match) nextDisabled = !match.disabled;
      }

      setAlbums((prev) =>
        prev.map((a) => {
          if (targetAlbId && a.id !== targetAlbId) return a;
          let changed = false;
          const nextTracks = a.tracks.map((t) => {
            if (t.id === track.id || t.audioUri === track.audioUri) {
              changed = true;
              return { ...t, disabled: nextDisabled };
            }
            return t;
          });
          return changed ? { ...a, tracks: nextTracks } : a;
        })
      );
      setQueue((prev) =>
        prev.map((t) =>
          t.id === track.id || t.audioUri === track.audioUri ? { ...t, disabled: nextDisabled } : t
        )
      );
      showToast(
        nextDisabled
          ? 'Marcada como ignorada (será pulada nas próximas vezes)'
          : 'Removida da lista de ignoradas'
      );
    },
    [showToast]
  );

  const persistYoutubeUrlLocally = useCallback((urlMap: Record<string, string>) => {
    const keys = Object.keys(urlMap);
    if (keys.length === 0) return;
    setAlbums((prev) =>
      prev.map((a) => {
        let touched = false;
        const nextTracks = a.tracks.map((t) => {
          const found = urlMap[t.audioUri];
          if (found && t.youtubeUrl !== found) {
            touched = true;
            return { ...t, youtubeUrl: found };
          }
          return t;
        });
        return touched ? { ...a, tracks: nextTracks } : a;
      })
    );
    setQueue((prev) => {
      let touched = false;
      const next = prev.map((t) => {
        const found = urlMap[t.audioUri];
        if (found && t.youtubeUrl !== found) {
          touched = true;
          return { ...t, youtubeUrl: found };
        }
        return t;
      });
      return touched ? next : prev;
    });
  }, []);

  const resolveTrackYoutubeUrl = useCallback(
    async (track: Track): Promise<string | null> => {
      if (track.youtubeUrl) return track.youtubeUrl;
      if (track.onlineVideoId) {
        return `https://music.youtube.com/watch?v=${track.onlineVideoId}`;
      }
      const found = await findYouTubeMusicLink(
        track.title,
        track.artist,
        track.durationSec || 0,
        track.audioUri
      );
      if (found) {
        persistYoutubeUrlLocally({ [track.audioUri]: found });
        return found;
      }
      return null;
    },
    [persistYoutubeUrlLocally]
  );

  const handleShareTrackLink = useCallback(
    async (track: Track) => {
      try {
        if (!track.youtubeUrl && !track.onlineVideoId) {
          showToast(l('Finding YouTube Music link...', 'Procurando link no YouTube Music...'), 2600);
        }
        const url = await resolveTrackYoutubeUrl(track);
        if (!url) {
          Alert.alert(
            l('Link not found', 'Link não encontrado'),
            l(
              'Could not find this song on YouTube Music right now.',
              'Não foi possível localizar esta música no YouTube Music agora.'
            )
          );
          return;
        }
        await Share.share({
          title: track.title,
          message: `${track.title} — ${track.artist}\n${url}`,
        });
      } catch {
        // user cancelled share sheet
      }
    },
    [resolveTrackYoutubeUrl, showToast, l]
  );

  const handleCopyTrackLink = useCallback(
    async (track: Track) => {
      if (!track.youtubeUrl && !track.onlineVideoId) {
        showToast(l('Finding YouTube Music link...', 'Procurando link no YouTube Music...'), 2600);
      }
      const url = await resolveTrackYoutubeUrl(track);
      if (!url) {
        Alert.alert(
          l('Link not found', 'Link não encontrado'),
          l(
            'Could not find this song on YouTube Music right now.',
            'Não foi possível localizar esta música no YouTube Music agora.'
          )
        );
        return;
      }
      const ok = await copyToClipboard(url);
      showToast(
        ok
          ? l('YouTube Music link copied!', 'Link do YouTube Music copiado!')
          : l('Could not copy link', 'Não foi possível copiar o link')
      );
    },
    [resolveTrackYoutubeUrl, showToast, l]
  );

  const missingLinksCount = useMemo(
    () => allUniqueTracks.filter((t) => !t.youtubeUrl && !t.onlineVideoId).length,
    [allUniqueTracks]
  );

  const handleCancelLinkScan = useCallback(() => {
    linkScanCancelRef.current = true;
  }, []);

  const handleStartLinkScan = useCallback(async () => {
    if (linkScanState.running) return;
    const targets = allUniqueTracks.filter((t) => !t.youtubeUrl && !t.onlineVideoId);
    if (targets.length === 0) {
      showToast(l('All songs already have a saved link!', 'Todas as músicas já têm link salvo!'));
      return;
    }
    linkScanCancelRef.current = false;
    let foundTotal = 0;
    let pendingBatch: Record<string, string> = {};
    let pendingCount = 0;

    setLinkScanState({
      running: true,
      done: 0,
      total: targets.length,
      found: 0,
      currentTitle: targets[0].title,
    });

    for (let i = 0; i < targets.length; i++) {
      if (linkScanCancelRef.current) break;
      const tr = targets[i];
      setLinkScanState({
        running: true,
        done: i,
        total: targets.length,
        found: foundTotal,
        currentTitle: tr.title,
      });
      const url = await findYouTubeMusicLink(
        tr.title,
        tr.artist,
        tr.durationSec || 0,
        tr.audioUri
      );
      if (url) {
        foundTotal++;
        pendingBatch[tr.audioUri] = url;
        pendingCount++;
        if (pendingCount >= 8) {
          persistYoutubeUrlLocally(pendingBatch);
          pendingBatch = {};
          pendingCount = 0;
        }
      }
      // Small yield so UI stays locked at 120Hz and network stays polite
      await new Promise((r) => setTimeout(r, 140));
    }

    if (pendingCount > 0) {
      persistYoutubeUrlLocally(pendingBatch);
    }

    const cancelled = linkScanCancelRef.current;
    setLinkScanState({
      running: false,
      done: targets.length,
      total: targets.length,
      found: foundTotal,
      currentTitle: '',
    });
    showToast(
      cancelled
        ? l(`Scan stopped — ${foundTotal} link(s) saved`, `Busca interrompida — ${foundTotal} link(s) salvos`)
        : l(`Scan complete — ${foundTotal} link(s) saved!`, `Busca concluída — ${foundTotal} link(s) salvos!`),
      2800
    );
  }, [allUniqueTracks, linkScanState.running, persistYoutubeUrlLocally, showToast, l]);

  const handleSearchArtistOnline = useCallback(
    (artistName: string) => {
      const clean = artistName.trim();
      if (!clean) return;
      setViewingArtistKey(null);
      setViewingArtistRelease(null);
      setViewingAlbumId(null);
      setViewingFavorites(false);
      switchHomeTab('explore');
      setExploreInitialSearch({ query: clean, filter: 'artists', tick: Date.now() });
    },
    [switchHomeTab]
  );

  const handleAlbumSelectionChange = useCallback((selectedTracks: Track[], selectMode: boolean) => {
    setAlbumSelectedTracks(selectedTracks);
    setAlbumSelectMode(selectMode);
  }, []);

  const showSelectionBar = Boolean(viewingAlbum && albumSelectMode);
  useEffect(() => {
    Animated.spring(selectionBarAnim, {
      toValue: showSelectionBar ? 1 : 0,
      stiffness: 310,
      damping: 28,
      mass: 0.85,
      useNativeDriver: true,
    }).start();
  }, [showSelectionBar, selectionBarAnim]);

  const handleBatchRemoveSelectedFromAlbum = useCallback(() => {
    const alb = albumsRef.current.find((a) => a.id === viewingAlbumIdRef.current);
    if (!alb || albumSelectedTracks.length === 0) return;
    const count = albumSelectedTracks.length;
    Alert.alert(
      l('Remove from playlist', 'Remover da playlist'),
      l(
        `Remove ${count} selected song(s) from "${alb.title}"?`,
        `Remover ${count} música(s) selecionada(s) de "${alb.title}"?`
      ),
      [
        { text: l('Cancel', 'Cancelar'), style: 'cancel' },
        {
          text: l('Remove', 'Remover'),
          style: 'destructive',
          onPress: () => {
            const removeIds = new Set(albumSelectedTracks.map((t) => t.id));
            for (const tr of albumSelectedTracks) {
              markTrackDeleted(alb.title, alb.id, tr.audioUri).catch(() => {});
            }
            setAlbums((prev) =>
              prev.map((a) =>
                a.id !== alb.id
                  ? a
                  : { ...a, tracks: a.tracks.filter((t) => !removeIds.has(t.id)) }
              )
            );
            setAlbumSelectedTracks([]);
            setAlbumSelectionResetTick((n) => n + 1);
            showToast(l(`${count} song(s) removed`, `${count} música(s) removida(s)`));
          },
        },
      ]
    );
  }, [albumSelectedTracks, showToast, l]);

  const handleBatchAddSelectedToAlbum = useCallback(
    (targetAlbumId: string) => {
      if (albumSelectedTracks.length === 0) return;
      let addedCount = 0;
      setAlbums((prev) =>
        prev.map((a) => {
          if (a.id !== targetAlbumId) return a;
          const existing = new Set(a.tracks.map((t) => t.audioUri));
          const toAdd: Track[] = [];
          for (const tr of albumSelectedTracks) {
            if (!existing.has(tr.audioUri)) {
              existing.add(tr.audioUri);
              toAdd.push({ ...tr, disabled: false });
            }
          }
          addedCount = toAdd.length;
          if (toAdd.length === 0) return a;
          return {
            ...a,
            coverUri: a.coverUri || toAdd[0].coverUri,
            tracks: [...a.tracks, ...toAdd],
          };
        })
      );
      setBatchPlaylistPickerOpen(false);
      setAlbumSelectedTracks([]);
      setAlbumSelectionResetTick((n) => n + 1);
      showToast(
        addedCount > 0
          ? l(`${addedCount} song(s) added to playlist`, `${addedCount} música(s) adicionada(s) à playlist`)
          : l('Those songs were already in that playlist', 'Essas músicas já estavam nessa playlist')
      );
    },
    [albumSelectedTracks, showToast, l]
  );

  const handleBatchShareFiles = useCallback(async () => {
    const selected = albumSelectedTracks;
    if (selected.length === 0) return;
    setBatchShareSheetOpen(false);
    const uris = selected.map((t) => t.audioUri).filter(Boolean);
    const ok = await shareMultipleAudioFiles(
      uris,
      `${selected.length} música(s) — Potlyfy`
    );
    if (!ok) {
      Alert.alert(
        l('Share error', 'Erro ao compartilhar'),
        l('Could not share the selected files.', 'Não foi possível compartilhar os arquivos selecionados.')
      );
    }
  }, [albumSelectedTracks, l]);

  const resolveBatchLinks = useCallback(
    async (tracks: Track[]): Promise<{ track: Track; url: string }[]> => {
      const out: { track: Track; url: string }[] = [];
      const foundMap: Record<string, string> = {};
      for (const tr of tracks) {
        if (tr.youtubeUrl) {
          out.push({ track: tr, url: tr.youtubeUrl });
          continue;
        }
        if (tr.onlineVideoId) {
          out.push({
            track: tr,
            url: `https://music.youtube.com/watch?v=${tr.onlineVideoId}`,
          });
          continue;
        }
        const url = await findYouTubeMusicLink(
          tr.title,
          tr.artist,
          tr.durationSec || 0,
          tr.audioUri
        );
        if (url) {
          foundMap[tr.audioUri] = url;
          out.push({ track: tr, url });
        }
      }
      if (Object.keys(foundMap).length > 0) {
        persistYoutubeUrlLocally(foundMap);
      }
      return out;
    },
    [persistYoutubeUrlLocally]
  );

  const handleBatchShareLinks = useCallback(async () => {
    const selected = albumSelectedTracks;
    if (selected.length === 0 || batchLinkBusy) return;
    setBatchLinkBusy(true);
    try {
      const resolved = await resolveBatchLinks(selected);
      setBatchShareSheetOpen(false);
      if (resolved.length === 0) {
        Alert.alert(
          'Links não encontrados',
          'Não foi possível encontrar links do YouTube Music para as faixas selecionadas.'
        );
        return;
      }
      const text = resolved
        .map((r) => `${r.track.title} — ${r.track.artist}\n${r.url}`)
        .join('\n\n');
      await Share.share({
        title: `${resolved.length} link(s) do YouTube Music`,
        message: text,
      });
    } catch {
      // cancelled
    } finally {
      setBatchLinkBusy(false);
    }
  }, [albumSelectedTracks, batchLinkBusy, resolveBatchLinks]);

  const handleBatchCopyLinks = useCallback(async () => {
    const selected = albumSelectedTracks;
    if (selected.length === 0 || batchLinkBusy) return;
    setBatchLinkBusy(true);
    try {
      const resolved = await resolveBatchLinks(selected);
      setBatchShareSheetOpen(false);
      if (resolved.length === 0) {
        Alert.alert(
          'Links não encontrados',
          'Não foi possível encontrar links do YouTube Music para as faixas selecionadas.'
        );
        return;
      }
      const text = resolved
        .map((r) => `${r.track.title} — ${r.track.artist}\n${r.url}`)
        .join('\n\n');
      const ok = await copyToClipboard(text);
      showToast(
        ok
          ? l(`${resolved.length} link(s) copied!`, `${resolved.length} link(s) copiado(s)!`)
          : l('Failed to copy links', 'Erro ao copiar links')
      );
    } finally {
      setBatchLinkBusy(false);
    }
  }, [albumSelectedTracks, batchLinkBusy, resolveBatchLinks, showToast, l]);

  const filteredArtists = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return visibleArtists;
    return visibleArtists.filter((a) => a.name.toLowerCase().includes(q));
  }, [visibleArtists, searchQuery]);

  const [ar, ag, ab] = accentRgb;
  const accentColor = `rgb(${ar},${ag},${ab})`;
  const textPrimary = '#f5f6f8';
  const textSecondary = 'rgba(245,246,248,0.62)';
  const cardBg = 'rgba(255,255,255,0.06)';
  const borderCol = 'rgba(255,255,255,0.09)';

  const prev2Track =
    queueIndex >= 2
      ? queue[queueIndex - 2]
      : settings.repeatMode === 'all' && queue.length > 2 && queueIndex >= 0
      ? queue[(queueIndex - 2 + queue.length) % queue.length]
      : null;
  const prevTrack =
    queueIndex >= 1
      ? queue[queueIndex - 1]
      : settings.repeatMode === 'all' && queue.length > 1 && queueIndex >= 0
      ? queue[(queueIndex - 1 + queue.length) % queue.length]
      : null;
  const nextTrack =
    queueIndex >= 0 && queueIndex + 1 < queue.length
      ? queue[queueIndex + 1]
      : settings.repeatMode === 'all' && queue.length > 1 && queueIndex >= 0
      ? queue[0]
      : null;
  const next2Track =
    queueIndex >= 0 && queueIndex + 2 < queue.length
      ? queue[queueIndex + 2]
      : settings.repeatMode === 'all' && queue.length > 2 && queueIndex >= 0
      ? queue[(queueIndex + 2) % queue.length]
      : null;

  const handleMiniDragEnd = useCallback(
    (dy: number, vy: number) => {
      if (dy < -SCREEN_H * 0.16 || vy < -0.45) {
        openPlayerSheet();
      } else {
        closePlayerSheet();
      }
    },
    [openPlayerSheet, closePlayerSheet]
  );

  const handlePlayerDismissDragEnd = useCallback(
    (dy: number, vy: number) => {
      if (dy > SCREEN_H * 0.18 || vy > 0.48) {
        closePlayerSheet();
      } else {
        openPlayerSheet();
      }
    },
    [closePlayerSheet, openPlayerSheet]
  );

  const handleToggleRepeat = useCallback(() => {
    setSettings((s) => ({
      ...s,
      repeatMode: s.repeatMode === 'off' ? 'all' : s.repeatMode === 'all' ? 'one' : 'off',
    }));
  }, []);

  const handleSelectQueueIndex = useCallback(
    (idx: number) => {
      loadAndPlayIndex(queueRef.current, idx, activeAlbumIdRef.current);
    },
    [loadAndPlayIndex]
  );

  const handleUpdateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((s) => ({ ...s, ...patch, lightTheme: false }));
  }, []);

  const handleEditTrackMeta = useCallback(
    (trackId: string, patch: { title?: string; artist?: string }) => {
      setQueue((prev) => prev.map((t) => (t.id === trackId ? { ...t, ...patch } : t)));
      setLibraryTracks((prev) => prev.map((t) => (t.id === trackId ? { ...t, ...patch } : t)));
      setAlbums((prev) =>
        prev.map((a) => ({
          ...a,
          tracks: a.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)),
        }))
      );
    },
    []
  );

  const handleOpenTrackCoverPicker = useCallback(() => {
    setCoverPickerTarget({ kind: 'track' });
  }, []);

  const handleAddTrackToAlbum = useCallback((track: Track, albumId: string) => {
    setAlbums((prev) =>
      prev.map((a) => {
        if (a.id !== albumId) return a;
        if (a.tracks.some((t) => t.audioUri === track.audioUri)) return a;
        return {
          ...a,
          coverUri: a.coverUri || track.coverUri,
          tracks: [...a.tracks, { ...track, disabled: false }],
        };
      })
    );
  }, []);

  const handleShareTrack = useCallback(async (track: Track) => {
    if (track.isOnline) return handleShareTrackLink(track);
    const ok = await shareAudioFile(track.audioUri, `${track.title} - ${track.artist}`);
    if (!ok) {
      Share.share({
        title: track.title,
        message: `${track.title} — ${track.artist}`,
      }).catch(() => {});
    }
  }, [handleShareTrackLink]);

  const handleDeleteTrackFile = useCallback(
    (track: Track) => {
      Alert.alert(
        l('Delete song from device', 'Excluir música do aparelho'),
        l(
          `Permanently delete "${track.title}" from device storage?`,
          `Apagar permanentemente "${track.title}" do armazenamento do celular?`
        ),
        [
          { text: l('Cancel', 'Cancelar'), style: 'cancel' },
          {
            text: l('Delete', 'Excluir'),
            style: 'destructive',
            onPress: async () => {
              await deleteAudioFile(track.audioUri);
              const decodedTarget = decodeURIComponent(track.audioUri.replace(/^file:\/\//, ''));
              setLibraryTracks((prev) =>
                prev.filter((t) => {
                  const decodedT = decodeURIComponent(t.audioUri.replace(/^file:\/\//, ''));
                  return t.audioUri !== track.audioUri && decodedT !== decodedTarget;
                })
              );
              setAlbums((prev) =>
                prev.map((a) => ({
                  ...a,
                  tracks: a.tracks.filter((t) => {
                    const decodedT = decodeURIComponent(t.audioUri.replace(/^file:\/\//, ''));
                    return t.audioUri !== track.audioUri && decodedT !== decodedTarget;
                  }),
                }))
              );
              const curQ = queueRef.current;
              const removedIdx = curQ.findIndex((t) => t.audioUri === track.audioUri);
              if (removedIdx >= 0) {
                const nextQ = curQ.filter((t) => t.audioUri !== track.audioUri);
                if (nextQ.length === 0) {
                  try {
                    playlist.pause();
                    playlist.clear();
                  } catch {}
                  nativeQueueSigRef.current = '';
                  setQueue([]);
                  setQueueIndex(-1);
                } else {
                  const nextIdx = Math.min(queueIndexRef.current, nextQ.length - 1);
                  loadAndPlayIndex(nextQ, nextIdx, activeAlbumIdRef.current);
                }
              }
            },
          },
        ]
      );
    },
    [loadAndPlayIndex, playlist, l]
  );

  const allLibraryTracksRef = useRef<Track[]>(allLibraryTracks);
  useLayoutEffect(() => { allLibraryTracksRef.current = allLibraryTracks; }, [allLibraryTracks]);
  const favoriteTracksRef = useRef<Track[]>(favoriteTracks);
  useLayoutEffect(() => { favoriteTracksRef.current = favoriteTracks; }, [favoriteTracks]);

  const handleDeleteDuplicateCopy = useCallback(
    async (removeTrack: Track, keepTrack: Track) => {
      const decodeKey = (u: string) => {
        const raw = u.replace(/^file:\/\//, '');
        try {
          return decodeURIComponent(raw);
        } catch {
          return raw;
        }
      };
      const rmKey = decodeKey(removeTrack.audioUri);
      const keepKey = decodeKey(keepTrack.audioUri);
      if (rmKey === keepKey) return;

      await deleteAudioFile(removeTrack.audioUri).catch(() => {});

      setLibraryTracks((prev) =>
        prev.filter((t) => decodeKey(t.audioUri) !== rmKey)
      );

      // Re-point any playlist that referenced the deleted duplicate to the kept track (zero songs lost!)
      setAlbums((prev) =>
        prev.map((a) => {
          const hasRemove = a.tracks.some((t) => decodeKey(t.audioUri) === rmKey);
          if (!hasRemove) return a;
          const alreadyHasKeep = a.tracks.some((t) => decodeKey(t.audioUri) === keepKey);
          const nextTracks: Track[] = [];
          for (const t of a.tracks) {
            if (decodeKey(t.audioUri) === rmKey) {
              if (!alreadyHasKeep) {
                nextTracks.push({ ...keepTrack, disabled: t.disabled });
              }
            } else {
              nextTracks.push(t);
            }
          }
          return { ...a, tracks: nextTracks };
        })
      );

      // Migrate favorite heart if the deleted copy was liked
      setSettings((prev) => {
        if (!prev.likedTrackUris?.[removeTrack.audioUri]) return prev;
        const nextLiked = { ...(prev.likedTrackUris || {}) };
        delete nextLiked[removeTrack.audioUri];
        nextLiked[keepTrack.audioUri] = true;
        return { ...prev, likedTrackUris: nextLiked };
      });
    },
    []
  );

  const handleCleanAllDuplicates = useCallback(async (): Promise<number> => {
    const groups = findDuplicateTrackGroups(allUniqueTracks.filter(t=>!t.isOnline), albumsRef.current);
    let removedCount = 0;
    for (const g of groups) {
      const keep = g.entries[0]?.track;
      if (!keep) continue;
      for (let i = 1; i < g.entries.length; i++) {
        await handleDeleteDuplicateCopy(g.entries[i].track, keep);
        removedCount++;
      }
    }
    return removedCount;
  }, [allUniqueTracks, handleDeleteDuplicateCopy]);

  const handlePlayLibrarySong = useCallback(
    (index: number) => {
      const list = allLibraryTracksRef.current;
      const startTrack = list[index];
      if (!startTrack) return;
      setActiveAlbumId(null);
      setActiveArtistKey(null);
      const ctx = { type: 'other' as const };
      playbackContextRef.current = ctx;
      setPlaybackContext(ctx);
      const { ordered, index: startIdx } = buildQueueOrder(list, startTrack);
      loadAndPlayIndex(ordered, startIdx, null);
    },
    [buildQueueOrder, loadAndPlayIndex]
  );

  const handlePlayFavoriteSong = useCallback(
    (index: number) => {
      const list = favoriteTracksRef.current;
      const startTrack = list[index];
      if (!startTrack) return;
      if (startTrack.isOnline && !isOnlineReachable) {
        showToast(t('onlineNeedsInternetToast'));
        return;
      }
      const playableList = isOnlineReachable ? list : list.filter((tr) => !tr.isOnline);
      setActiveAlbumId(null);
      setActiveArtistKey(null);
      const ctx = { type: 'playlist' as const, title: t('favoritesTitle') };
      playbackContextRef.current = ctx;
      setPlaybackContext(ctx);
      const { ordered, index: startIdx } = buildQueueOrder(playableList, startTrack);
      loadAndPlayIndex(ordered, startIdx, null);
    },
    [buildQueueOrder, loadAndPlayIndex, isOnlineReachable, showToast, t]
  );

  const getHomeSongItemLayout = useCallback(
    (_: ArrayLike<Track> | null | undefined, index: number) => ({
      length: HOME_SONG_ROW_H,
      offset: HOME_SONG_ROW_H * index,
      index,
    }),
    []
  );

  const handleOpenHomeTrackMenu = useCallback((track: Track) => {
    setHomeMenuSubView('actions');
    setHomeMenuTrack(track);
  }, []);

  const handleOpenArtist = useCallback((artistKey: string) => {
    setViewingArtistKey(artistKey);
  }, []);

  const getArtistItemLayout = useCallback(
    (_: ArrayLike<ArtistGroup> | null | undefined, index: number) => ({
      length: ARTIST_ROW_H,
      offset: ARTIST_ROW_H * index,
      index,
    }),
    []
  );

  const handleOpenArtistMenu = useCallback((artist: ArtistGroup) => {
    setArtistMenuSubView('actions');
    setArtistMergeQuery('');
    setArtistMenuTarget(artist);
  }, []);

  const renderArtistItem = useCallback(
    ({ item }: { item: ArtistGroup }) => (
      <ArtistListRow
        item={item}
        textPrimary={textPrimary}
        textSecondary={textSecondary}
        songSingular={t('songSingular')}
        songPlural={t('songPlural')}
        onPressArtist={handleOpenArtist}
        onOpenMenu={handleOpenArtistMenu}
      />
    ),
    [textPrimary, textSecondary, t, handleOpenArtist, handleOpenArtistMenu]
  );

  const renderHomeSongItem = useCallback(
    ({ item, index }: { item: Track; index: number }) => (
      <HomeSongRow
        item={item}
        index={index}
        isCurrent={item.id === currentTrack?.id}
        accentRgb={accentRgb}
        accentColor={accentColor}
        textPrimary={textPrimary}
        textSecondary={textSecondary}
        onPressIndex={handlePlayLibrarySong}
        onOpenMenu={handleOpenHomeTrackMenu}
      />
    ),
    [
      currentTrack?.id,
      accentRgb,
      accentColor,
      textPrimary,
      textSecondary,
      handlePlayLibrarySong,
      handleOpenHomeTrackMenu,
    ]
  );

  const renderFavoriteSongItem = useCallback(
    ({ item, index }: { item: Track; index: number }) => {
      const blockedOffline = Boolean(item.isOnline && !isOnlineReachable);
      return (
        <View style={blockedOffline ? { opacity: 0.45 } : undefined}>
          <HomeSongRow
            item={
              blockedOffline
                ? { ...item, artist: `${item.artist} • ${t('onlineOfflineHint')}` }
                : item
            }
            index={index}
            isCurrent={item.id === currentTrack?.id}
            accentRgb={accentRgb}
            accentColor={accentColor}
            textPrimary={textPrimary}
            textSecondary={textSecondary}
            onPressIndex={handlePlayFavoriteSong}
            onOpenMenu={handleOpenHomeTrackMenu}
          />
        </View>
      );
    },
    [
      currentTrack?.id,
      accentRgb,
      accentColor,
      textPrimary,
      textSecondary,
      handlePlayFavoriteSong,
      handleOpenHomeTrackMenu,
      isOnlineReachable,
      t,
    ]
  );

  // Memoized downloaded tracks lookup so Explorar grays out & blocks already-downloaded songs!
  const downloadedTrackIndex = useMemo(
    () => buildDownloadedTrackIndex(allUniqueTracks),
    [allUniqueTracks]
  );

  const { downloadedVideoIds, downloadedMetaKeys } = useMemo(() => {
    const vids = new Set<string>();
    const metas = new Set<string>();
    const normStr = (s: string) =>
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\([^)]*(official|oficial|video|visualizer|audio|lyric|clipe|hd|4k)[^)]*\)/gi, '')
        .replace(/\[[^\]]*(official|oficial|video|visualizer|audio|lyric|clipe|hd|4k)[^\]]*\]/gi, '')
        .replace(/[^a-z0-9]+/g, '');
    for (const tr of allUniqueTracks) {
      if (tr.isOnline) continue;
      if (tr.youtubeUrl) {
        const m = tr.youtubeUrl.match(/[?&]v=([A-Za-z0-9_-]{11})/);
        if (m?.[1]) vids.add(m[1]);
      }
      if (tr.onlineVideoId) vids.add(tr.onlineVideoId);
      const tNorm = normStr(tr.title || '');
      const aNorm = normStr((tr.artist || '').split(/[,&]|feat\.?|ft\.?|\s+e\s+/i)[0] || '');
      if (tNorm.length >= 2) {
        metas.add(`${tNorm}|${aNorm}`);
      }
    }
    return { downloadedVideoIds: vids, downloadedMetaKeys: metas };
  }, [allUniqueTracks]);

  const isCurrentTrackDownloaded = useMemo(() => {
    if (!currentTrack) return false;
    if (!currentTrack.isOnline) return true;
    return Boolean(
      findLocalMatch(
        {
          title: currentTrack.title,
          artist: currentTrack.artist,
          videoId: videoOf(currentTrack),
          durationSec: currentTrack.durationSec,
        },
        downloadedTrackIndex
      )
    );
  }, [currentTrack, downloadedTrackIndex]);

  // Real cover samples for Settings -> Personalization live illumination/Mini-Player preview
  const settingsPreviewSamples = useMemo<PreviewCoverSample[]>(() => {
    const samples: PreviewCoverSample[] = [
      {
        label: currentTrack ? t('samplePlaying') : t('sampleCurrent'),
        title: currentTrack?.title || 'Potlyfy',
        artist: currentTrack?.artist || t('darkFrostedMode'),
        coverUri: currentTrack?.coverUri,
        accentRgb,
        mirrorRgb,
      },
    ];
    const seen = new Set<string>(currentTrack?.coverUri ? [currentTrack.coverUri] : []);
    for (const tr of allUniqueTracks) {
      if (samples.length >= 5) break;
      if (!tr.coverUri || seen.has(tr.coverUri)) continue;
      const cached = colorCache.get(tr.coverUri);
      if (!cached) continue;
      seen.add(tr.coverUri);
      samples.push({
        label: tr.title.slice(0, 12),
        title: tr.title,
        artist: tr.artist,
        coverUri: tr.coverUri,
        accentRgb: cached.accent,
        mirrorRgb: cached.mirror,
      });
    }
    if (samples.length < 4) {
      samples.push(
        {
          label: t('sampleGold'),
          title: t('sampleWarmLight'),
          artist: t('sampleGoldSub'),
          accentRgb: [224, 178, 52],
          mirrorRgb: [212, 162, 42],
        },
        {
          label: t('samplePurple'),
          title: t('sampleNeonLight'),
          artist: t('samplePurpleSub'),
          accentRgb: [145, 95, 235],
          mirrorRgb: [120, 72, 220],
        },
        {
          label: t('sampleEmerald'),
          title: t('sampleStudio'),
          artist: t('sampleEmeraldSub'),
          accentRgb: [48, 185, 128],
          mirrorRgb: [36, 152, 108],
        }
      );
    }
    return samples;
  }, [currentTrack, accentRgb, mirrorRgb, allUniqueTracks, t,colorCache]);

  // Header label for NowPlayingModal: playlist name | Artist | empty
  const playerHeaderContextLabel = useMemo(() => {
    if (playbackContext.type === 'playlist') {
      return activeAlbum?.title || playbackContext.title || '';
    }
    if (playbackContext.type === 'artist') {
      return t('artistSingular');
    }
    return '';
  }, [playbackContext, activeAlbum?.title, t]);

  // Rank artists the user ACTUALLY listens to (history + favorites + top library artists)
  const preferredNewsArtists = useMemo(() => {
    const scores = new Map<string, { name: string; score: number }>();
    const bump = (rawArtist: string, weight: number) => {
      if (!rawArtist) return;
      for (const name of splitTrackArtists(rawArtist)) {
        const key = normalizeArtistKey(name);
        if (!key || key === 'artista desconhecido' || key === 'unknown artist') continue;
        const cur = scores.get(key);
        if (cur) cur.score += weight;
        else scores.set(key, { name, score: weight });
      }
    };
    playbackHistory.slice(0, 40).forEach((entry, idx) => {
      bump(entry.track.artist, Math.max(1, 12 - Math.floor(idx / 4)));
    });
    favoriteTracks.forEach((tr) => bump(tr.artist, 6));
    allArtists.forEach((art) => {
      if (art.likelyProducer) return;
      bump(art.name, Math.min(8, Math.floor(art.tracks.length / 4)));
    });
    return Array.from(scores.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((x) => x.name);
  }, [playbackHistory, favoriteTracks, allArtists]);

  const seedTracksForMix = useMemo(() => {
    const seen = new Set<string>();
    const out: Track[] = [];
    const push = (t?: Track) => {
      if (!t || !t.audioUri || seen.has(t.audioUri)) return;
      seen.add(t.audioUri);
      out.push(t);
    };
    playbackHistory.slice(0, 20).forEach((e) => push(e.track));
    favoriteTracks.slice(0, 20).forEach(push);
    libraryTracks.slice(0, 20).forEach(push);
    return out;
  }, [playbackHistory, favoriteTracks, libraryTracks]);

  const news = useMusicNews(ready && appForeground, allArtists, libraryTracks, preferredNewsArtists, seedTracksForMix);
  const openNews = useCallback(async (item:YtmExploreItem)=>{
    if (item.videoId) return handlePlayOnlineTrack(item);
    if (!item.browseId) return;
    try {
      const release = await collection('https://music.youtube.com/browse/'+item.browseId,item.title);
      originalQueueRef.current = release.tracks;
      setActiveAlbumId(null);
      setActiveArtistKey(null);
      loadAndPlayIndex(release.tracks,0,null);
    } catch { Alert.alert(t('importFailed')); }
  },[handlePlayOnlineTrack,loadAndPlayIndex,t]);

  // Memoized collapsible header (prevents FlatList & ExploreView from re-reconciling header on Settings/Playback updates!)
  const libraryHeaderElement = useMemo(() => (
    <View>
      <View style={styles.topBar}>
        <Text style={[styles.libraryHeading, { color: textPrimary }]}>Potlyfy</Text>
        <View style={styles.topActions}>
          <NewsButton news={news} onPlay={openNews}/>
          <TouchableOpacity
            delayPressIn={0}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            pressRetentionOffset={{ top: 36, bottom: 36, left: 36, right: 36 }}
            onPress={() => switchHomeTab(homeTab === 'ytm' ? 'explore' : 'ytm')}
            style={[
              styles.iconBtn,
              {
                backgroundColor: homeTab === 'ytm' ? accentColor : cardBg,
                borderColor: homeTab === 'ytm' ? accentColor : borderCol,
              },
            ]}
          >
            <Download size={18} color={homeTab === 'ytm' ? '#ffffff' : textPrimary} />
          </TouchableOpacity>
          <TouchableOpacity
            delayPressIn={0}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            pressRetentionOffset={{ top: 36, bottom: 36, left: 36, right: 36 }}
            onPress={() => setSettingsOpen(true)}
            style={[styles.iconBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
          >
            <Settings size={18} color={textPrimary} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Tabs: Home | Playlists | Músicas | Cantores + Fluid Sliding Indicator */}
      <View style={styles.tabsRow}>
        <TouchableOpacity
          delayPressIn={0}
          hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
          pressRetentionOffset={{ top: 32, bottom: 32, left: 28, right: 28 }}
          onPress={() => switchHomeTab('explore')}
          onLayout={(e) => {
            const { x, width } = e.nativeEvent.layout;
            tabLayoutsRef.current.explore = { x, width };
            if (homeTab === 'explore') animateTabIndicator('explore', true);
          }}
          style={styles.tabItem}
        >
          <Text
            style={[
              styles.tabLabel,
              { color: homeTab === 'explore' ? textPrimary : textSecondary },
            ]}
          >
            {t('tabExplore')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          delayPressIn={0}
          hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
          pressRetentionOffset={{ top: 32, bottom: 32, left: 28, right: 28 }}
          onPress={() => switchHomeTab('albums')}
          onLayout={(e) => {
            const { x, width } = e.nativeEvent.layout;
            tabLayoutsRef.current.albums = { x, width };
            if (homeTab === 'albums') animateTabIndicator('albums', true);
          }}
          style={styles.tabItem}
        >
          <Text
            style={[
              styles.tabLabel,
              { color: homeTab === 'albums' ? textPrimary : textSecondary },
            ]}
          >
            {t('tabPlaylists')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          delayPressIn={0}
          hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
          pressRetentionOffset={{ top: 32, bottom: 32, left: 28, right: 28 }}
          onPress={() => switchHomeTab('songs')}
          onLayout={(e) => {
            const { x, width } = e.nativeEvent.layout;
            tabLayoutsRef.current.songs = { x, width };
            if (homeTab === 'songs') animateTabIndicator('songs', true);
          }}
          style={styles.tabItem}
        >
          <Text
            style={[
              styles.tabLabel,
              { color: homeTab === 'songs' ? textPrimary : textSecondary },
            ]}
          >
            {t('tabSongs')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          delayPressIn={0}
          hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
          pressRetentionOffset={{ top: 32, bottom: 32, left: 28, right: 28 }}
          onPress={() => switchHomeTab('artists')}
          onLayout={(e) => {
            const { x, width } = e.nativeEvent.layout;
            tabLayoutsRef.current.artists = { x, width };
            if (homeTab === 'artists') animateTabIndicator('artists', true);
          }}
          style={styles.tabItem}
        >
          <Text
            style={[
              styles.tabLabel,
              { color: homeTab === 'artists' ? textPrimary : textSecondary },
            ]}
          >
            {t('tabArtists')}
          </Text>
        </TouchableOpacity>

        {/* Smooth spring-animated sliding indicator */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.slidingTabIndicator,
            {
              backgroundColor: accentColor,
              opacity: indicatorOp,
              transform: [{ translateX: indicatorX }],
              width: indicatorW,
            },
          ]}
        />
      </View>

      {/* Subbar: Count + Search pill/input (always right-aligned, never overflows!) + Circular "+" button */}
      {homeTab !== 'ytm' && homeTab !== 'explore' && (
        <View style={styles.subBar}>
          {searchExpanded ? (
            <View
              style={[
                styles.searchExpandedBox,
                { flex: 1, width: undefined, marginRight: homeTab !== 'artists' ? 10 : 0, backgroundColor: cardBg, borderColor: borderCol },
              ]}
            >
              <Search size={15} color={textSecondary} />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                autoFocus
                placeholder={
                  homeTab === 'albums'
                    ? t('searchPlaylistPlaceholder')
                    : homeTab === 'songs'
                    ? t('searchSongOrArtistPlaceholder')
                    : t('searchArtistPlaceholder')
                }
                placeholderTextColor={textSecondary}
                style={[styles.searchExpandedInput, { color: textPrimary }]}
              />
              <TouchableOpacity
                onPress={() => {
                  LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                  setSearchQuery('');
                  setSearchExpanded(false);
                }}
              >
                <X size={15} color={textSecondary} />
              </TouchableOpacity>
            </View>
          ) : (
            <Text style={[styles.countLabel, { color: textSecondary }]}>
              {homeTab === 'albums'
                ? `${sortedAlbums.length} ${sortedAlbums.length === 1 ? t('playlistSingular') : t('playlistPlural')}`
                : homeTab === 'songs'
                ? `${allLibraryTracks.length} ${t('tabSongs')}`
                : `${filteredArtists.length} ${t('tabArtists')}`}
            </Text>
          )}

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {!searchExpanded && (
              <TouchableOpacity
                delayPressIn={0}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
                onPress={() => {
                  LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                  setSearchExpanded(true);
                }}
                style={[styles.searchIconPill, { backgroundColor: cardBg, borderColor: borderCol }]}
              >
                <Search size={16} color={textPrimary} />
              </TouchableOpacity>
            )}
            {homeTab !== 'artists' && (
              <TouchableOpacity
                delayPressIn={0}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
                onPress={() => setNewAlbumOpen(true)}
                style={[styles.plusCircleBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
              >
                <Plus size={18} color={textPrimary} />
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}
    </View>
  ), [
    homeTab, news, openNews,
    textPrimary,
    textSecondary,
    accentColor,
    cardBg,
    borderCol,
    searchExpanded,
    searchQuery,
    sortedAlbums.length,
    allLibraryTracks.length,
    filteredArtists.length,
    switchHomeTab,
    animateTabIndicator,
    indicatorOp,
    indicatorX,
    indicatorW,
    t,
  ]);

  return (
    <LanguageProvider language={lang}>
    <View style={styles.root}>
      <StatusBar style="light" />

      <BlurTargetView ref={miniBlurTargetRef} style={StyleSheet.absoluteFill}>
        <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}>
          <FrostedMirrorBg
            coverUri={
              effectiveViewingAlbum || viewingArtist || (homeTab === 'explore' && exploreHeroCover)
                ? viewingHeroCover
                : currentTrack?.coverUri
            }
            accentRgb={
              (effectiveViewingAlbum || viewingArtist || (homeTab === 'explore' && exploreHeroCover)) &&
              viewingAlbumAccentRgb
                ? viewingAlbumAccentRgb
                : accentRgb
            }
            mirrorRgb={
              (effectiveViewingAlbum || viewingArtist || (homeTab === 'explore' && exploreHeroCover)) &&
              viewingAlbumMirrorRgb
                ? viewingAlbumMirrorRgb
                : mirrorRgb
            }
            intensity={
              effectiveViewingAlbum || viewingArtist || (homeTab === 'explore' && exploreHeroCover)
                ? settings.lightIntensity * 0.56
                : settings.lightIntensity
            }
            blurPx={settings.lightBlur}
            lightTheme={false}
          />

      {effectiveViewingAlbum ? (
        <AlbumDetailView
          album={effectiveViewingAlbum}
          onInstall={(song)=>install(effectiveViewingAlbum.title,song?[song]:effectiveViewingAlbum.tracks)}
          progress={jobs[0]===effectiveViewingAlbum.title ? installPct : jobs.includes(effectiveViewingAlbum.title) ? 0 : undefined}
          allAlbums={albums}
          currentTrackId={currentTrack?.id || null}
          isThisAlbumActive={activeAlbumId === effectiveViewingAlbum.id && !!currentTrack}
          isPlaying={isPlaying}
          accentRgb={viewingAlbumAccentRgb || accentRgb}
          glowRgb={viewingAlbumMirrorRgb || viewingAlbumAccentRgb || accentRgb}
          lightTheme={false}
          searchOpen={albumSearchOpen}
          onCloseSearch={() => setAlbumSearchOpen(false)}
          onBack={() => {
            setAlbumSearchOpen(false);
            if (viewingArtistRelease) {
              setViewingArtistRelease(null);
            } else {
              setViewingAlbumId(null);
            }
          }}
          onOpenAlbumMenu={() => {
            if (!viewingArtistRelease) setAlbumMenuTarget(effectiveViewingAlbum);
          }}
          onToggleAlbumPlayPause={() => {
            if (activeAlbumId === effectiveViewingAlbum.id && currentTrack) {
              handleTogglePlay();
            } else {
              playAlbumTrack(effectiveViewingAlbum);
            }
          }}
          onResumeAlbum={() => resumeAlbum(effectiveViewingAlbum)}
          onPlayTrack={(idx) => playAlbumTrack(effectiveViewingAlbum, idx)}
          onOpenAddSongs={() => {
            if (!viewingArtistRelease) setAddSongsOpen(true);
          }}
          onToggleTrackDisabled={(trackId) => {
            if (viewingArtistRelease) return;
            setAlbums((prev) =>
              prev.map((a) =>
                a.id !== effectiveViewingAlbum.id
                  ? a
                  : {
                      ...a,
                      tracks: a.tracks.map((t) =>
                        t.id === trackId ? { ...t, disabled: !t.disabled } : t
                      ),
                    }
              )
            );
          }}
          onRemoveTrack={(trackId) => {
            if (viewingArtistRelease) return;
            const removed = effectiveViewingAlbum.tracks.find((t) => t.id === trackId);
            if (removed) {
              markTrackDeleted(effectiveViewingAlbum.title, effectiveViewingAlbum.id, removed.audioUri).catch(() => {});
            }
            setAlbums((prev) =>
              prev.map((a) =>
                a.id !== effectiveViewingAlbum.id
                  ? a
                  : { ...a, tracks: a.tracks.filter((t) => t.id !== trackId) }
              )
            );
          }}
          onPlayNext={enqueue}
          onAddTrackToAlbum={handleAddTrackToAlbum}
          onShareTrack={handleShareTrack}
          onChangeTrackCover={(track) => setCoverPickerTarget({ kind: 'track', track })}
          onDeleteTrackFile={handleDeleteTrackFile}
          scrollAnchorTick={albumScrollAnchorTick}
          likedTrackUris={settings.likedTrackUris}
          onToggleLikeTrack={handleToggleLikeTrack}
          selectionResetTick={albumSelectionResetTick}
          onSelectionChange={handleAlbumSelectionChange}
          onEditAlbumCover={
            !viewingArtistRelease
              ? () => setCoverPickerTarget({ kind: 'album', albumId: effectiveViewingAlbum.id })
              : undefined
          }
          onRenameAlbum={
            !viewingArtistRelease
              ? (nextTitle) => {
                  const targetId = effectiveViewingAlbum.id;
                  setAlbums((prev) =>
                    prev.map((a) => (a.id === targetId ? { ...a, title: nextTitle } : a))
                  );
                }
              : undefined
          }
          miniStyle={settings.miniPlayerStyle}
          mirrorRgb={viewingAlbumMirrorRgb || mirrorRgb}
        />
      ) : viewingArtist ? (
        <ArtistDetailView
          onDownload={track=>install(albums.find(a=>a.tracks.some(t=>t.id===track.id))?.title || "Potlyfy",[track])}
          artist={viewingArtist}
          allAlbums={allSortedAlbums}
          currentTrackId={currentTrack?.id || null}
          isThisArtistActive={activeArtistKey === viewingArtist.key && !!currentTrack}
          isPlaying={isPlaying}
          accentRgb={viewingAlbumAccentRgb || accentRgb}
          lightTheme={false}
          onBack={() => {
            setViewingArtistKey(null);
          }}
          onOpenArtistMenu={() => setArtistMenuTarget(viewingArtist)}
          onChangeArtistPhoto={() =>
            setCoverPickerTarget({ kind: 'artist', artistKey: viewingArtist.key })
          }
          onToggleArtistPlayPause={(orderedTracks) => {
            if (activeArtistKey === viewingArtist.key && currentTrack) {
              handleTogglePlay();
            } else if (orderedTracks.length > 0) {
              setActiveAlbumId(null);
              setActiveArtistKey(viewingArtist.key);
              const artCtx = { type: 'artist' as const, title: viewingArtist.name };
              playbackContextRef.current = artCtx;
              setPlaybackContext(artCtx);
              const { ordered, index } = buildQueueOrder(orderedTracks, null);
              loadAndPlayIndex(ordered, index, null);
            }
          }}
          onShuffleArtist={(orderedTracks) => {
            if (orderedTracks.length === 0) return;
            setActiveAlbumId(null);
            setActiveArtistKey(viewingArtist.key);
            const artCtx = { type: 'artist' as const, title: viewingArtist.name };
            playbackContextRef.current = artCtx;
            setPlaybackContext(artCtx);
            settingsRef.current = { ...settingsRef.current, shuffle: true };
            setSettings((s) => ({ ...s, shuffle: true }));
            const { ordered, index } = buildQueueOrder(orderedTracks, null, true);
            loadAndPlayIndex(ordered, index, null);
          }}
          onPlayTrack={(idx, orderedTracks) => {
            if (idx < 0 || idx >= orderedTracks.length) return;
            setActiveAlbumId(null);
            setActiveArtistKey(viewingArtist.key);
            const artCtx = { type: 'artist' as const, title: viewingArtist.name };
            playbackContextRef.current = artCtx;
            setPlaybackContext(artCtx);
            const { ordered, index } = buildQueueOrder(orderedTracks, orderedTracks[idx]);
            loadAndPlayIndex(ordered, index, null);
          }}
          onPlayNext={enqueue}
          onAddTrackToAlbum={handleAddTrackToAlbum}
          onShareTrack={handleShareTrack}
          onChangeTrackCover={(track) => setCoverPickerTarget({ kind: 'track', track })}
          onDeleteTrackFile={handleDeleteTrackFile}
          likedTrackUris={settings.likedTrackUris}
          onToggleLikeTrack={handleToggleLikeTrack}
          onSearchArtistOnline={handleSearchArtistOnline}
          onOpenReleaseAsAlbum={(rel) => {
            setViewingArtistRelease({
              id: rel.id,
              title: rel.title,
              coverUri: rel.coverUri,
              tracks: rel.tracks,
            });
          }}
        />
      ) : viewingFavorites ? (
        <View style={{ flex: 1 }}>
          <View style={styles.favTopBar}>
            <TouchableOpacity
              delayPressIn={0}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
              onPress={() => setViewingFavorites(false)}
              style={[styles.iconBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
            >
              <ArrowLeft size={20} color={textPrimary} />
            </TouchableOpacity>
          </View>

          <FlatList
            data={favoriteTracks}
            keyExtractor={(item) => item.audioUri}
            renderItem={renderFavoriteSongItem}
            getItemLayout={getHomeSongItemLayout}
            initialNumToRender={12}
            maxToRenderPerBatch={10}
            windowSize={5}
            removeClippedSubviews
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={
              <View style={styles.favHero}>
                <View
                  style={[
                    styles.favHeroIconBox,
                    {
                      backgroundColor: `rgba(${ar},${ag},${ab},0.18)`,
                      borderColor: `rgba(${ar},${ag},${ab},0.36)`,
                    },
                  ]}
                >
                  <Heart size={46} color={accentColor} fill={accentColor} />
                </View>
                <Text style={[styles.favHeroTitle, { color: textPrimary }]}>{t('favoritesTitle')}</Text>
                <Text style={[styles.favHeroSub, { color: textSecondary }]}>
                  {`${favoriteTracks.length} ${favoriteTracks.length === 1 ? t('songSingular') : t('songPlural')}`}
                </Text>

                {favoriteTracks.length > 0 && (
                  <View style={styles.favActionRow}>
                    <TouchableOpacity
                      activeOpacity={0.85}
                      delayPressIn={0}
                      onPress={() => {
                        const playable = isOnlineReachable
                          ? favoriteTracks
                          : favoriteTracks.filter((tr) => !tr.isOnline);
                        if (playable.length === 0) {
                          showToast(t('onlineNeedsInternetToast'));
                          return;
                        }
                        setActiveAlbumId(null);
                        setActiveArtistKey(null);
                        const { ordered, index } = buildQueueOrder(playable, null);
                        loadAndPlayIndex(ordered, index, null);
                      }}
                      style={styles.favPlayBtn}
                    >
                      <Play
                        size={22}
                        color="#0e0f13"
                        fill="#0e0f13"
                        style={{ transform: [{ translateX: 1.5 }] }}
                      />
                    </TouchableOpacity>
                    <TouchableOpacity
                      activeOpacity={0.85}
                      delayPressIn={0}
                      onPress={() => {
                        const playable = isOnlineReachable
                          ? favoriteTracks
                          : favoriteTracks.filter((tr) => !tr.isOnline);
                        if (playable.length === 0) {
                          showToast(t('onlineNeedsInternetToast'));
                          return;
                        }
                        setActiveAlbumId(null);
                        setActiveArtistKey(null);
                        settingsRef.current = { ...settingsRef.current, shuffle: true };
                        setSettings((s) => ({ ...s, shuffle: true }));
                        const { ordered, index } = buildQueueOrder(playable, null, true);
                        loadAndPlayIndex(ordered, index, null);
                      }}
                      style={[
                        styles.favShuffleBtn,
                        { backgroundColor: cardBg, borderColor: borderCol },
                      ]}
                    >
                      <Shuffle size={19} color={textPrimary} />
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            }
            ListEmptyComponent={
              <View style={styles.emptyLibrary}>
                <Heart size={40} color={textSecondary} />
                <Text style={[styles.emptyTitle, { color: textPrimary }]}>
                  {t('favoritesEmptyListTitle')}
                </Text>
                <Text style={[styles.emptySub, { color: textSecondary }]}>
                  {t('favoritesEmptyListSub')}
                </Text>
              </View>
            }
          />
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          {/* FIXED TOP HEADER: Title, buttons, tabs & sliding indicator stay 100% locked while only content below slides! */}
          <View style={{ paddingHorizontal: 18 }}>
            {libraryHeaderElement}
          </View>

          {/* 120Hz Native Horizontal Pager for ONLY the 4 Home tabs content below */}
          <ScrollView
            ref={homePagerRef}
            horizontal
            pagingEnabled
            nestedScrollEnabled
            bounces={false}
            overScrollMode="never"
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={16}
            onScrollBeginDrag={() => {
              isManualPagerDragRef.current = true;
              if (!pagerNeighborsMounted) setPagerNeighborsMounted(true);
            }}
            onScroll={handleHomePagerScroll}
            onMomentumScrollEnd={handleHomePagerSettled}
            onScrollEndDrag={(e) => {
              const vx = e.nativeEvent.velocity?.x ?? 0;
              if (Math.abs(vx) < 0.08) {
                handleHomePagerSettled(e);
              }
            }}
            onLayout={() => {
              const idx = HOME_SWIPE_TABS.indexOf(homeTabRef.current as any);
              if (idx > 0) {
                homePagerRef.current?.scrollTo({ x: idx * SCREEN_W, animated: false });
              }
            }}
            style={{ flex: 1, display: homeTab === 'ytm' ? 'none' : 'flex' }}
          >
            {/* PAGE 0: HOME (Playlists on top + Explore recommendations below; offline shows saved library cleanly) */}
            <HomePageSwipeLock style={{ width: SCREEN_W, flex: 1 }}>
              <View style={{ flex: 1 }}>
                <ExploreView
                  accentRgb={accentRgb}
                  lightTheme={false}
                  currentOnlineVideoId={currentTrack?.onlineVideoId || null}
                  loadingVideoId={loadingOnlineVideoId}
                  downloadedVideoIds={downloadedVideoIds}
                  downloadedMetaKeys={downloadedMetaKeys}
                  downloadedTrackIndex={downloadedTrackIndex}
                  isActive={appForeground && homeTab === 'explore'}
                  onOnlineStatusChange={setIsOnlineReachable}
                  onPlayOnlineTrack={handlePlayOnlineTrack}
                  onOptions={item => handleOpenHomeTrackMenu(onlineTrack(item))}
                  onSave={saveOnline}
                  jobs={jobs}
                  downloadPct={installPct}
                  onInstall={async detail => {
                    const url = detail.sourceUrl || 'https://music.youtube.com/browse/' + detail.browseId;
                    const album = await collection(url, detail.title, detail);
                    const linked = linkLocal([album], libraryTracksRef.current)[0];
                    setAlbums(prev => mergeOnline(prev, linked, libraryTracksRef.current));
                    await install(linked.title, linked.tracks);
                  }}
                  recommendations={
                    news.similar && news.similar.length > 0 ? news.similar : news.library
                  }
                  onActiveCollectionCoverChange={setExploreHeroCover}
                  initialSearch={exploreInitialSearch}
                  renderPlaylistsSection={(isOffline) => {
                    // Build 9-item 3x3 Speed Dial (pinned playlists + recently played songs + recent/other playlists — NO dice/random tile!)
                    type SpeedDialTile =
                      | { kind: 'album'; key: string; title: string; coverUri?: string; pinned?: boolean; album: Album }
                      | { kind: 'track'; key: string; title: string; coverUri?: string; track: Track };
                    const speedDialTiles: SpeedDialTile[] = [];
                    if (!isOffline) {
                      const usedKeys = new Set<string>();
                      // 1. Pinned playlists first
                      for (const alb of allSortedAlbums) {
                        if (!alb.pinned) continue;
                        if (speedDialTiles.length >= 9) break;
                        const k = `alb_${alb.id}`;
                        if (usedKeys.has(k)) continue;
                        usedKeys.add(k);
                        speedDialTiles.push({
                          kind: 'album',
                          key: k,
                          title: alb.title,
                          coverUri: alb.coverUri || alb.tracks[0]?.coverUri,
                          pinned: true,
                          album: alb,
                        });
                      }
                      // 2. Recently played tracks (up to 4 so playlists & tracks stay nicely balanced)
                      let addedTracks = 0;
                      for (const entry of playbackHistory) {
                        if (speedDialTiles.length >= 9 || addedTracks >= 4) break;
                        const k = `trk_${entry.track.audioUri}`;
                        if (usedKeys.has(k)) continue;
                        usedKeys.add(k);
                        speedDialTiles.push({
                          kind: 'track',
                          key: k,
                          title: entry.track.title,
                          coverUri: entry.track.coverUri,
                          track: entry.track,
                        });
                        addedTracks++;
                      }
                      // 3. Remaining recent/other playlists/albums up to 9 total
                      const restAlbums = allSortedAlbums
                        .filter((a) => !a.pinned)
                        .sort((a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0));
                      for (const alb of restAlbums) {
                        if (speedDialTiles.length >= 9) break;
                        const k = `alb_${alb.id}`;
                        if (usedKeys.has(k)) continue;
                        usedKeys.add(k);
                        speedDialTiles.push({
                          kind: 'album',
                          key: k,
                          title: alb.title,
                          coverUri: alb.coverUri || alb.tracks[0]?.coverUri,
                          album: alb,
                        });
                      }
                      // 4. If still < 9, fill remaining slots with more recent tracks
                      for (const entry of playbackHistory) {
                        if (speedDialTiles.length >= 9) break;
                        const k = `trk_${entry.track.audioUri}`;
                        if (usedKeys.has(k)) continue;
                        usedKeys.add(k);
                        speedDialTiles.push({
                          kind: 'track',
                          key: k,
                          title: entry.track.title,
                          coverUri: entry.track.coverUri,
                          track: entry.track,
                        });
                      }
                    }

                    return (
                      <View>
                        <DownloadQueueCard
                          accentRgb={accentRgb}
                          lightTheme={false}
                          compact
                          onOpenDownloaderTab={() => switchHomeTab('ytm')}
                        />
                        <View style={styles.homeSecHeader}>
                          <Text style={[styles.homeSecTitle, { color: textPrimary }]}>
                            {isOffline
                              ? `${allSortedAlbums.length} ${allSortedAlbums.length === 1 ? t('playlistSingular') : t('playlistPlural')}`
                              : t('homeSpeedDial')}
                          </Text>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            {!isOffline && allSortedAlbums.length > 0 && (
                              <TouchableOpacity
                                delayPressIn={0}
                                activeOpacity={0.78}
                                onPress={() => switchHomeTab('albums')}
                                style={[styles.homeSeeAllPill, { backgroundColor: cardBg, borderColor: borderCol }]}
                              >
                                <Text style={[styles.homeSeeAllText, { color: textPrimary }]}>
                                  {t('homeSeeAll')}
                                </Text>
                              </TouchableOpacity>
                            )}
                            <TouchableOpacity
                              delayPressIn={0}
                              onPress={() => setNewAlbumOpen(true)}
                              style={[styles.plusCircleBtn, { width: 32, height: 32, borderRadius: 16, backgroundColor: cardBg, borderColor: borderCol }]}
                            >
                              <Plus size={16} color={textPrimary} />
                            </TouchableOpacity>
                          </View>
                        </View>

                        {!isOffline && speedDialTiles.length > 0 ? (
                          <View style={styles.speedDialGrid}>
                            {speedDialTiles.slice(0, 9).map((tile) => (
                              <TouchableOpacity
                                key={tile.key}
                                activeOpacity={0.84}
                                onPress={() => {
                                  if (tile.kind === 'album') {
                                    setViewingAlbumId(tile.album.id);
                                  } else if (tile.track.isOnline) {
                                    handlePlayOnlineTrack({
                                      kind: 'song',
                                      videoId: tile.track.onlineVideoId,
                                      title: tile.track.title,
                                      artist: tile.track.artist,
                                      subtitle: tile.track.artist,
                                      durationSec: tile.track.durationSec || 0,
                                      thumbnailUrl: tile.track.coverUri || '',
                                    });
                                  } else {
                                    setActiveAlbumId(null);
                                    setActiveArtistKey(null);
                                    loadAndPlayIndex([tile.track], 0, null);
                                  }
                                }}
                                onLongPress={() => {
                                  if (tile.kind === 'album') setAlbumMenuTarget(tile.album);
                                  else handleOpenHomeTrackMenu(tile.track);
                                }}
                                style={styles.speedDialTile}
                              >
                                {tile.coverUri ? (
                                  <Image source={{ uri: tile.coverUri }} style={styles.speedDialImg} />
                                ) : (
                                  <View style={[styles.speedDialImg, styles.coverFallback]}>
                                    <Music size={26} color="rgba(255,255,255,0.28)" />
                                  </View>
                                )}
                                {tile.kind === 'album' && tile.pinned && (
                                  <View style={styles.speedDialPin}>
                                    <Pin size={10} color="#ffffff" />
                                  </View>
                                )}
                                <View style={styles.speedDialOverlay}>
                                  <Text numberOfLines={1} style={styles.speedDialTitle}>
                                    {tile.title}
                                  </Text>
                                </View>
                              </TouchableOpacity>
                            ))}
                          </View>
                        ) : allSortedAlbums.length === 0 ? (
                          <View style={[styles.emptyLibrary, { paddingVertical: 28 }]}>
                            <Music size={38} color={textSecondary} />
                            <Text style={[styles.emptyTitle, { color: textPrimary }]}>{t('emptyPlaylistsTitle')}</Text>
                            <Text style={[styles.emptySub, { color: textSecondary }]}>
                              {t('emptyPlaylistsSub')}
                            </Text>
                            <TouchableOpacity
                              onPress={() => switchHomeTab('ytm')}
                              style={[styles.ctaBtn, { backgroundColor: accentColor }]}
                            >
                              <Download size={16} color="#ffffff" />
                              <Text style={styles.ctaBtnText}>{t('downloadOrTransferPc')}</Text>
                            </TouchableOpacity>
                          </View>
                        ) : (
                          <View style={styles.albumsGridWrap}>
                            {allSortedAlbums.map((item) => {
                              const cover = item.coverUri || item.tracks[0]?.coverUri;
                              return (
                                <TouchableOpacity
                                  key={`home_alb_${item.id}`}
                                  activeOpacity={0.86}
                                  onPress={() => setViewingAlbumId(item.id)}
                                  onLongPress={() => setAlbumMenuTarget(item)}
                                  style={[styles.albumCard, { backgroundColor: cardBg, borderColor: borderCol }]}
                                >
                                  <View style={styles.albumCoverWrap}>
                                    {cover ? (
                                      <Image source={{ uri: cover }} style={styles.albumCoverImg} />
                                    ) : (
                                      <View style={[styles.albumCoverImg, styles.coverFallback]}>
                                        <Music size={36} color="rgba(255,255,255,0.28)" />
                                      </View>
                                    )}
                                    {item.pinned && (
                                      <View style={styles.pinBadge}>
                                        <Pin size={12} color="#ffffff" />
                                      </View>
                                    )}
                                  </View>

                                  <View style={styles.albumCardFooter}>
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                      <Text numberOfLines={1} style={[styles.albumTitle, { color: textPrimary }]}>
                                        {item.title}
                                      </Text>
                                      <Text numberOfLines={1} style={[styles.albumCount, { color: textSecondary }]}>
                                        {`${item.tracks.length} ${item.tracks.length === 1 ? t('songSingular') : t('songPlural')}`}
                                      </Text>
                                    </View>
                                    <TouchableOpacity
                                      onPress={(e) => {
                                        e.stopPropagation();
                                        setAlbumMenuTarget(item);
                                      }}
                                      style={styles.cardMoreBtn}
                                    >
                                      <MoreVertical size={16} color={textSecondary} />
                                    </TouchableOpacity>
                                  </View>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        )}

                        {isOffline && favoriteTracks.length > 0 && (
                          <TouchableOpacity
                            activeOpacity={0.82}
                            delayPressIn={0}
                            onPress={() => setViewingFavorites(true)}
                            style={[
                              styles.favoritesFolderCard,
                              { backgroundColor: cardBg, borderColor: borderCol, marginTop: 14, marginBottom: 0 },
                            ]}
                          >
                            <View
                              style={[
                                styles.favoritesFolderBadge,
                                { backgroundColor: `rgba(${ar},${ag},${ab},0.18)` },
                              ]}
                            >
                              <Heart size={20} color={accentColor} fill={accentColor} />
                            </View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text numberOfLines={1} style={[styles.songTitle, { color: textPrimary }]}>
                                {t('favoritesTitle')}
                              </Text>
                              <Text numberOfLines={1} style={[styles.songSub, { color: textSecondary }]}>
                                {t('favoritesLikedCount', { count: favoriteTracks.length })}
                              </Text>
                            </View>
                            <ChevronRight size={18} color={textSecondary} />
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  }}
                />
              </View>
            </HomePageSwipeLock>

            {/* PAGE 1: PLAYLISTS (Dedicated pure Playlists screen matching previous layout) */}
            <HomePageSwipeLock style={{ width: SCREEN_W, flex: 1 }}>
              <View style={{ flex: 1 }}>
                {pagerNeighborsMounted && (
                <ScrollView
                contentContainerStyle={styles.listContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                nestedScrollEnabled
              >
                <DownloadQueueCard
                  accentRgb={accentRgb}
                  lightTheme={false}
                  compact
                  onOpenDownloaderTab={() => switchHomeTab('ytm')}
                />
                {sortedAlbums.length === 0 ? (
                  <View style={styles.emptyLibrary}>
                    <Music size={42} color={textSecondary} />
                    <Text style={[styles.emptyTitle, { color: textPrimary }]}>{t('emptyPlaylistsTitle')}</Text>
                    <Text style={[styles.emptySub, { color: textSecondary }]}>
                      {t('emptyPlaylistsSub')}
                    </Text>
                    <TouchableOpacity
                      onPress={() => switchHomeTab('ytm')}
                      style={[styles.ctaBtn, { backgroundColor: accentColor }]}
                    >
                      <Download size={16} color="#ffffff" />
                      <Text style={styles.ctaBtnText}>{t('downloadOrTransferPc')}</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={styles.albumsGridWrap}>
                    {sortedAlbums.map((item) => {
                      const cover = item.coverUri || item.tracks[0]?.coverUri;
                      return (
                        <TouchableOpacity
                          key={item.id}
                          activeOpacity={0.86}
                          onPress={() => {
                            setViewingAlbumId(item.id);
                          }}
                          onLongPress={() => setAlbumMenuTarget(item)}
                          style={[styles.albumCard, { backgroundColor: cardBg, borderColor: borderCol }]}
                        >
                          <View style={styles.albumCoverWrap}>
                            {cover ? (
                              <Image source={{ uri: cover }} style={styles.albumCoverImg} />
                            ) : (
                              <View style={[styles.albumCoverImg, styles.coverFallback]}>
                                <Music size={36} color="rgba(255,255,255,0.28)" />
                              </View>
                            )}
                            {item.pinned && (
                              <View style={styles.pinBadge}>
                                <Pin size={12} color="#ffffff" />
                              </View>
                            )}
                          </View>

                          <View style={styles.albumCardFooter}>
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text numberOfLines={1} style={[styles.albumTitle, { color: textPrimary }]}>
                                {item.title}
                              </Text>
                              <Text numberOfLines={1} style={[styles.albumCount, { color: textSecondary }]}>
                                {`${item.tracks.length} ${item.tracks.length === 1 ? t('songSingular') : t('songPlural')}`}
                              </Text>
                            </View>
                            <TouchableOpacity
                              onPress={(e) => {
                                e.stopPropagation();
                                setAlbumMenuTarget(item);
                              }}
                              style={styles.cardMoreBtn}
                            >
                              <MoreVertical size={16} color={textSecondary} />
                            </TouchableOpacity>
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
                </ScrollView>
                )}
              </View>
            </HomePageSwipeLock>

            {/* PAGE 2: MÚSICAS */}
            <HomePageSwipeLock style={{ width: SCREEN_W, flex: 1 }}>
              <View style={{ flex: 1 }}>
                {pagerNeighborsMounted && (
                <FlatList
                data={allLibraryTracks}
                keyExtractor={(item) => item.audioUri}
                renderItem={renderHomeSongItem}
                getItemLayout={getHomeSongItemLayout}
                initialNumToRender={10}
                maxToRenderPerBatch={10}
                windowSize={5}
                removeClippedSubviews
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.listContent}
                ListHeaderComponent={
                  !searchQuery.trim() ? (
                    <TouchableOpacity
                      activeOpacity={0.82}
                      delayPressIn={0}
                      onPress={() => setViewingFavorites(true)}
                      style={[
                        styles.favoritesFolderCard,
                        { backgroundColor: cardBg, borderColor: borderCol },
                      ]}
                    >
                      <View
                        style={[
                          styles.favoritesFolderBadge,
                          { backgroundColor: `rgba(${ar},${ag},${ab},0.18)` },
                        ]}
                      >
                        <Heart size={20} color={accentColor} fill={accentColor} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={[styles.songTitle, { color: textPrimary }]}>
                          {t('favoritesTitle')}
                        </Text>
                        <Text numberOfLines={1} style={[styles.songSub, { color: textSecondary }]}>
                          {favoriteTracks.length === 0
                            ? t('favoritesEmptySub')
                            : t('favoritesLikedCount', { count: favoriteTracks.length })}
                        </Text>
                      </View>
                      <ChevronRight size={18} color={textSecondary} />
                    </TouchableOpacity>
                  ) : undefined
                }
                ListEmptyComponent={
                  <View style={styles.emptyLibrary}>
                    <Music size={42} color={textSecondary} />
                    <Text style={[styles.emptyTitle, { color: textPrimary }]}>{t('emptySongsTitle')}</Text>
                    <Text style={[styles.emptySub, { color: textSecondary }]}>
                      {t('emptySongsSub')}
                    </Text>
                  </View>
                }
                />
                )}
              </View>
            </HomePageSwipeLock>

            {/* PAGE 3: CANTORES */}
            <HomePageSwipeLock style={{ width: SCREEN_W, flex: 1 }}>
              <View style={{ flex: 1 }}>
                {pagerNeighborsMounted && (
                <FlatList
                data={filteredArtists}
                keyExtractor={(item) => item.key}
                renderItem={renderArtistItem}
                getItemLayout={getArtistItemLayout}
                initialNumToRender={12}
                maxToRenderPerBatch={10}
                windowSize={5}
                removeClippedSubviews
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.listContent}
                ListEmptyComponent={
                  <View style={styles.emptyLibrary}>
                    <User size={42} color={textSecondary} />
                    <Text style={[styles.emptyTitle, { color: textPrimary }]}>{t('emptyArtistsTitle')}</Text>
                    <Text style={[styles.emptySub, { color: textSecondary }]}>
                      {t('emptyArtistsSub')}
                    </Text>
                  </View>
                }
                />
                )}
              </View>
            </HomePageSwipeLock>
          </ScrollView>

          {/* DOWNLOADER / PC WI-FI TAB (below fixed header when active) */}
          {homeTab === 'ytm' && (
            <ScrollView
              contentContainerStyle={[styles.listContent, { paddingTop: 12 }]}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <View>
                <View style={[styles.ytmCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                  <Text style={[styles.ytmTitle, { color: textPrimary }]}>
                    {t('saveOnline')}
                  </Text>
                  <Text style={[styles.ytmDesc, { color: textSecondary }]}>
                    {t('onlineHelp')}
                  </Text>

                  <TextInput
                    value={ytmUrl}
                    onChangeText={setYtmUrl}
                    placeholder={t('dlUrlPlaceholder')}
                    placeholderTextColor={textSecondary}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.ytmInput, { color: textPrimary, borderColor: borderCol }]}
                  />

                  <TextInput
                    value={ytmPlaylistName}
                    onChangeText={setYtmPlaylistName}
                    placeholder={t('dlPlaylistNamePlaceholder')}
                    placeholderTextColor={textSecondary}
                    style={[styles.ytmInput, { color: textPrimary, borderColor: borderCol }]}
                  />

                  {!onlineImport && <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      onPress={() => setSettings((s) => ({ ...s, downloadFormat: 'm4a' }))}
                      style={[
                        styles.ytmBtn,
                        {
                          flex: 1,
                          paddingVertical: 9,
                          backgroundColor:
                            settings.downloadFormat !== 'mp3' ? accentColor : cardBg,
                          borderWidth: 1,
                          borderColor:
                            settings.downloadFormat !== 'mp3' ? accentColor : borderCol,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: settings.downloadFormat !== 'mp3' ? '#ffffff' : textPrimary,
                          fontSize: 12.5,
                          fontWeight: '800',
                        }}
                      >
                        {t('fmtM4aFast')}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => setSettings((s) => ({ ...s, downloadFormat: 'mp3' }))}
                      style={[
                        styles.ytmBtn,
                        {
                          flex: 1,
                          paddingVertical: 9,
                          backgroundColor:
                            settings.downloadFormat === 'mp3' ? accentColor : cardBg,
                          borderWidth: 1,
                          borderColor:
                            settings.downloadFormat === 'mp3' ? accentColor : borderCol,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: settings.downloadFormat === 'mp3' ? '#ffffff' : textPrimary,
                          fontSize: 12.5,
                          fontWeight: '800',
                        }}
                      >
                        {t('fmtMp3Universal')}
                      </Text>
                    </TouchableOpacity>
                  </View>}

                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <TouchableOpacity
                      disabled={!ytmUrl.trim()}
                      onPress={handleGlobalDownload}
                      style={[
                        styles.ytmBtn,
                        {
                          backgroundColor: accentColor,
                          flex: 1,
                          opacity: !ytmUrl.trim() ? 0.55 : 1,
                        },
                      ]}
                    >
                      {onlineImport ? <Plus size={16} color="#fff"/> : <Download size={16} color="#ffffff" />}
                      <Text style={styles.ytmBtnText}>
                        {onlineImport ? t('saveOnline') : isDownloading
                          ? t('addToQueueBtn')
                          : t('downloadWithCoverBtn', {
                              format: settings.downloadFormat === 'mp3' ? 'MP3' : 'M4A',
                            })}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={handleRescanLocal}
                      style={[styles.ytmRefreshBtn, { borderColor: borderCol }]}
                    >
                      <RefreshCw size={18} color={textPrimary} />
                    </TouchableOpacity>
                  </View>

                  <DownloadQueueCard
                    accentRgb={accentRgb}
                    lightTheme={false}
                  />

                  {!!ytmStatusMsg && (
                    <Text
                      style={{
                        color: ytmStatusMsg.startsWith('Err') ? '#ff6b6b' : accentColor,
                        fontSize: 12.5,
                        fontWeight: '700',
                        marginTop: 8,
                      }}
                    >
                      {ytmStatusMsg}
                    </Text>
                  )}
                </View>

                {/* Easy PC -> Phone Wi-Fi Transfer Card */}
                <View style={[styles.ytmCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Laptop size={18} color={accentColor} />
                    <Text style={[styles.ytmTitle, { color: textPrimary }]}>
                      {t('pcTransferTitle')}
                    </Text>
                  </View>
                  <Text style={[styles.ytmDesc, { color: textSecondary }]}>
                    {t('pcTransferDesc')}
                  </Text>

                  <TextInput
                    value={pcServerUrl}
                    onChangeText={setPcServerUrl}
                    placeholder={t('pcServerPlaceholder')}
                    placeholderTextColor={textSecondary}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.ytmInput, { color: textPrimary, borderColor: borderCol }]}
                  />

                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <TouchableOpacity
                      disabled={pcLoading || isDownloading}
                      onPress={handleLoadPcPlaylists}
                      style={[styles.ytmBtn, { backgroundColor: cardBg, borderWidth: 1, borderColor: borderCol, flex: 1 }]}
                    >
                      {pcLoading ? (
                        <ActivityIndicator size="small" color={textPrimary} />
                      ) : (
                        <RefreshCw size={15} color={textPrimary} />
                      )}
                      <Text style={[styles.ytmBtnText, { color: textPrimary }]}>{t('pcViewPlaylists')}</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      disabled={isDownloading}
                      onPress={() => handleSyncFromPc('')}
                      style={[
                        styles.ytmBtn,
                        { backgroundColor: accentColor, flex: 1, opacity: isDownloading ? 0.55 : 1 },
                      ]}
                    >
                      <Download size={15} color="#ffffff" />
                      <Text style={styles.ytmBtnText}>{t('pcTransferAll')}</Text>
                    </TouchableOpacity>
                  </View>

                  {pcPlaylists.length > 0 && (
                    <View style={{ gap: 6, marginTop: 4 }}>
                      {pcPlaylists.map((pl) => (
                        <View
                          key={pl.name}
                          style={[styles.pcPlRow, { borderColor: borderCol }]}
                        >
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: textPrimary, fontWeight: '700', fontSize: 13.5 }}>
                              {pl.name}
                            </Text>
                            <Text style={{ color: textSecondary, fontSize: 11.5 }}>
                              {`${pl.trackCount} ${pl.trackCount === 1 ? t('songSingular') : t('songPlural')}`}
                            </Text>
                          </View>
                          <TouchableOpacity
                            disabled={isDownloading}
                            onPress={() => handleSyncFromPc(pl.name)}
                            style={[styles.pcPlBtn, { backgroundColor: accentColor, opacity: isDownloading ? 0.5 : 1 }]}
                          >
                            <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>{t('pcDownloadBtn')}</Text>
                          </TouchableOpacity>
                        </View>
                      ))}
                    </View>
                  )}

                  {!!pcMsg && (
                    <Text
                      style={{
                        color: pcMsg.startsWith('Err') ? '#ff6b6b' : accentColor,
                        fontSize: 12.5,
                        fontWeight: '700',
                        marginTop: 4,
                      }}
                    >
                      {pcMsg}
                    </Text>
                  )}
                </View>
              </View>
            </ScrollView>
          )}
        </View>
      )}
        </View>
      </BlurTargetView>

      {/* Floating One UI Liquid-Glass Mini-Player (stays permanently mounted -> zero BlurView detach/reattach bug!) */}
      <MiniPlayer
        track={currentTrack}
        albumTitle={activeAlbum?.title}
        isPlaying={isPlaying}
        accentRgb={accentRgb}
        mirrorRgb={mirrorRgb}
        lightTheme={false}
        showSkipButtons={Boolean(settings.miniPlayerSkipButtons)}
        miniStyle={settings.miniPlayerStyle}
        blurEnabled={appForeground && !showSelectionBar}
        hiddenBySelection={showSelectionBar}
        selectionAnim={selectionBarAnim}
        playerSheetY={playerSheetY}
        screenHeight={SCREEN_H}
        blurTarget={miniBlurTargetRef}
        onPress={openPlayerSheet}
        onDragEnd={handleMiniDragEnd}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
      />

      {/* Smoothly Animated Frosted-Black Multi-Select Action Bar (glides in smoothly when Pencil is tapped!) */}
      <Animated.View
        pointerEvents={showSelectionBar ? 'auto' : 'none'}
        style={[
          styles.selectionBarOuter,
          {
            left: settings.miniPlayerStyle?.marginX ?? DEFAULT_MINI_PLAYER_STYLE.marginX,
            right: settings.miniPlayerStyle?.marginX ?? DEFAULT_MINI_PLAYER_STYLE.marginX,
            bottom: Math.max(insets.bottom, 10) + 6,
            opacity: selectionBarAnim,
            transform: [
              {
                translateY: selectionBarAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [28, 0],
                  extrapolate: 'clamp',
                }),
              },
              {
                scale: selectionBarAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.94, 1],
                  extrapolate: 'clamp',
                }),
              },
            ],
          },
        ]}
      >
        <View
          style={[
            styles.selectionBarWrap,
            {
              height: settings.miniPlayerStyle?.height ?? DEFAULT_MINI_PLAYER_STYLE.height,
              borderRadius: settings.miniPlayerStyle?.radius ?? DEFAULT_MINI_PLAYER_STYLE.radius,
              borderColor: `rgba(255,255,255,${((settings.miniPlayerStyle?.borderOpacity ?? DEFAULT_MINI_PLAYER_STYLE.borderOpacity) / 100).toFixed(2)})`,
            },
          ]}
        >
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: 'rgba(11,12,17,0.88)' },
            ]}
          />

          <TouchableOpacity
            disabled={albumSelectedTracks.length === 0}
            activeOpacity={0.78}
            delayPressIn={0}
            hitSlop={{ top: 10, bottom: 10, left: 14, right: 14 }}
            pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
            onPress={handleBatchRemoveSelectedFromAlbum}
            style={[
              styles.selectionBarBtn,
              albumSelectedTracks.length === 0 && { opacity: 0.38 },
            ]}
          >
            <Trash2 size={21} color="#ffffff" />
            <Text style={styles.selectionBarLabel}>{t('remove')}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            disabled={albumSelectedTracks.length === 0}
            activeOpacity={0.78}
            delayPressIn={0}
            hitSlop={{ top: 10, bottom: 10, left: 14, right: 14 }}
            pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
            onPress={() => setBatchPlaylistPickerOpen(true)}
            style={[
              styles.selectionBarBtn,
              albumSelectedTracks.length === 0 && { opacity: 0.38 },
            ]}
          >
            <ListPlus size={21} color="#ffffff" />
            <Text style={styles.selectionBarLabel}>{t('playlist')}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            disabled={albumSelectedTracks.length === 0}
            activeOpacity={0.78}
            delayPressIn={0}
            hitSlop={{ top: 10, bottom: 10, left: 14, right: 14 }}
            pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
            onPress={() => setBatchShareSheetOpen(true)}
            style={[
              styles.selectionBarBtn,
              albumSelectedTracks.length === 0 && { opacity: 0.38 },
            ]}
          >
            <Share2 size={21} color="#ffffff" />
            <Text style={styles.selectionBarLabel}>{t('share')}</Text>
          </TouchableOpacity>
        </View>
      </Animated.View>

      {/* Permanently Pre-Mounted Fullscreen Now Playing Sheet (0ms mount hitch on drag!) */}
      <NowPlayingModal
        foreground={appForeground}
        open={playerOpen}
        sheetY={playerSheetY}
        screenHeight={SCREEN_H}
        playlist={playlist}
        track={currentTrack}
        prev2Track={prev2Track}
        prevTrack={prevTrack}
        nextTrack={nextTrack}
        next2Track={next2Track}
        albumTitle={activeAlbum?.title || t('library')}
        headerContextLabel={playerHeaderContextLabel}
        queue={queue}
        queueIndex={queueIndex}
        isPlaying={isPlaying}
        deviceVolume={deviceVolume}
        accentRgb={accentRgb}
        mirrorRgb={mirrorRgb}
        settings={settings}
        onClose={closePlayerSheet}
        onDismissDragEnd={handlePlayerDismissDragEnd}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={handleSeek}
        onToggleRepeat={handleToggleRepeat}
        onToggleShuffle={handleToggleShuffle}
        onSelectQueueIndex={handleSelectQueueIndex}
        onUpdateSettings={handleUpdateSettings}
        onEditTrackMeta={handleEditTrackMeta}
        onPickCover={handleOpenTrackCoverPicker}
        isLiked={Boolean(currentTrack && settings.likedTrackUris?.[currentTrack.audioUri])}
        isIgnored={isCurrentTrackIgnored}
        onToggleLike={handleToggleLikeTrack}
        onToggleIgnore={handleToggleIgnoreCurrentTrack}
        onPressArtist={handleGoToArtistFromPlayer}
        onShareFile={handleShareTrack}
        onShareLink={handleShareTrackLink}
        onCopyLink={handleCopyTrackLink}
        isTrackDownloaded={isCurrentTrackDownloaded}
        onDownloadTrack={(tr) => {
          install(activeAlbum?.title || 'Potlyfy', [tr]);
        }}
      />

      {/* Cover Picker Modal: mounted ONLY when open (zero idle reconciliation!) */}
      {coverPickerTarget !== null && (
      <CoverPickerModal
        visible={true}
        title={
          coverPickerTarget?.kind === 'album'
            ? t('changePlaylistCover')
            : coverPickerTarget?.kind === 'artist'
              ? t('changeArtistPhoto')
              : t('changeTrackCover')
        }
        allTracks={allUniqueTracks}
        priorityTracks={
          coverPickerTarget?.kind === 'album'
            ? albums.find((a) => a.id === coverPickerTarget.albumId)?.tracks
            : coverPickerTarget?.kind === 'artist'
              ? allArtists.find((a) => a.key === coverPickerTarget.artistKey)?.tracks
              : viewingAlbum?.tracks || viewingArtist?.tracks || activeAlbum?.tracks
        }
        allowCollage={coverPickerTarget?.kind === 'album'}
        collageFileKey={
          coverPickerTarget?.kind === 'album' ? `collage_${coverPickerTarget.albumId}` : 'collage'
        }
        accentRgb={accentRgb}
        lightTheme={false}
        onClose={() => setCoverPickerTarget(null)}
        onPickFromGallery={() => {
          if (coverPickerTarget?.kind === 'album') {
            handlePickAlbumCover(coverPickerTarget.albumId);
          } else if (coverPickerTarget?.kind === 'artist') {
            handlePickArtistPhoto(coverPickerTarget.artistKey);
          } else {
            handlePickTrackCover(coverPickerTarget?.track || currentTrack);
          }
        }}
        onCopyCoverUri={(uri) => {
          if (coverPickerTarget?.kind === 'album') {
            applyCoverUriToAlbum(coverPickerTarget.albumId, uri);
          } else if (coverPickerTarget?.kind === 'artist') {
            applyCoverUriToArtist(coverPickerTarget.artistKey, uri);
          } else {
            applyCoverUriToTrack(coverPickerTarget?.track || currentTrack, uri);
          }
        }}
      />
      )}

      {/* Add Songs Modal: mounted ONLY when open (zero idle reconciliation!) */}
      {addSongsOpen && (
      <AddSongsModal
        visible={true}
        targetAlbum={viewingAlbum}
        allLibraryTracks={allLibraryTracks}
        accentRgb={accentRgb}
        lightTheme={false}
        isDownloading={isDownloading}
        downloadProgress={downloadProgress}
        onClose={() => setAddSongsOpen(false)}
        onTogglePauseDownload={() => togglePauseDownloads()}
        onCancelDownload={() => {
          cancelActiveDownloads();
          setIsDownloading(false);
        }}
        onDownloadLinkIntoAlbum={handleDownloadLinkIntoAlbum}
        onAddExistingTrackToAlbum={(track, albumId) => {
          setAlbums((prev) =>
            prev.map((a) => {
              if (a.id !== albumId) return a;
              if (a.tracks.some((t) => t.audioUri === track.audioUri)) return a;
              return {
                ...a,
                coverUri: a.coverUri || track.coverUri,
                tracks: [...a.tracks, { ...track, disabled: false }],
              };
            })
          );
        }}
      />
      )}

      {/* One UI 9 Settings Modal: mounted ONLY when open + live diagnostics metrics */}
      {settingsOpen && (
      <SettingsModal
        visible={true}
        settings={settings}
        accentRgb={accentRgb}
        mirrorRgb={mirrorRgb}
        albumCount={albums.length}
        trackCount={allUniqueTracks.length}
        colorCacheSize={colorCache.size}
        previewSamples={settingsPreviewSamples}
        historyEntries={playbackHistory}
        onPlayHistoryEntry={(entry) => {
          if (entry.track.isOnline && entry.track.onlineVideoId) {
            handlePlayOnlineTrack({
              kind: 'song',
              videoId: entry.track.onlineVideoId,
              title: entry.track.title,
              artist: entry.track.artist,
              subtitle: entry.track.artist,
              durationSec: entry.track.durationSec,
              thumbnailUrl: entry.track.coverUri || '',
            });
          } else {
            setActiveAlbumId(null);
            setActiveArtistKey(null);
            const hCtx = { type: 'other' as const };
            playbackContextRef.current = hCtx;
            setPlaybackContext(hCtx);
            originalQueueRef.current = [entry.track];
            loadAndPlayIndex([entry.track], 0, null);
          }
        }}
        onRemoveHistoryEntry={(id) => {
          setPlaybackHistory((prev) => {
            const next = prev.filter((e) => e.id !== id);
            savePlaybackHistory(next).catch(() => {});
            return next;
          });
        }}
        onClearHistory={() => {
          setPlaybackHistory([]);
          savePlaybackHistory([]).catch(() => {});
        }}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={handleUpdateSettings}
        onUpdateYtDlp={updateYtDlpBinary}
        onRescanFolders={handleRescanLocal}
        missingLinksCount={missingLinksCount}
        linkScanState={linkScanState}
        onStartLinkScan={handleStartLinkScan}
        onCancelLinkScan={handleCancelLinkScan}
        duplicateGroups={duplicateGroups}
        appVersion={appVersionInfo.versionName}
        appAbiLabel={appVersionInfo.is64Bit ? '64-bit (arm64)' : '32-bit'}
        updateCheckBusy={updateCheckBusy}
        updateStatusText={updateStatusText}
        availableUpdate={availableUpdate}
        updateDownloadPct={updateDownloadPct}
        pendingApkPath={pendingApkPath}
        onCheckUpdateManual={handleCheckUpdateManual}
        onInstallUpdate={handleInstallGitHubUpdate}
        onInstallPendingApk={handleInstallPendingApk}
        onPreviewDuplicateTrack={(tr) => {
          setActiveAlbumId(null);
          setActiveArtistKey(null);
          loadAndPlayIndex([tr], 0, null);
        }}
        onDeleteDuplicateCopy={handleDeleteDuplicateCopy}
        onCleanAllDuplicates={handleCleanAllDuplicates}
      />
      )}

      {/* Batch Add Selected Tracks to Another Playlist Sheet */}
      <DraggableBottomSheet
        visible={batchPlaylistPickerOpen}
        onClose={() => setBatchPlaylistPickerOpen(false)}
        lightTheme={false}
        maxHeightRatio={0.72}
        defaultOpenFraction={0.78}
        zIndex={82}
        header={
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={[styles.sheetTitle, { color: textPrimary, marginBottom: 0 }]}>
                {t('addToAnotherPlaylist')}
              </Text>
              <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12, marginTop: 2 }}>
                {t('selectedSongsSub', { count: albumSelectedTracks.length })}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setBatchPlaylistPickerOpen(false)}
              style={[styles.iconBtn, { width: 32, height: 32, backgroundColor: cardBg, borderColor: borderCol }]}
            >
              <X size={16} color={textPrimary} />
            </TouchableOpacity>
          </View>
        }
      >
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20 }}>
          {allSortedAlbums.filter((a) => a.id !== viewingAlbumId).length === 0 ? (
            <Text style={[styles.emptySub, { color: textSecondary, paddingVertical: 20 }]}>
              {t('createAnotherPlaylistHint')}
            </Text>
          ) : (
            allSortedAlbums
              .filter((a) => a.id !== viewingAlbumId)
              .map((targetAlb) => {
                const cover = targetAlb.coverUri || targetAlb.tracks[0]?.coverUri;
                return (
                  <TouchableOpacity
                    key={targetAlb.id}
                    activeOpacity={0.78}
                    onPress={() => handleBatchAddSelectedToAlbum(targetAlb.id)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      paddingVertical: 8,
                    }}
                  >
                    {cover ? (
                      <Image source={{ uri: cover }} fadeDuration={0} style={styles.songThumb} />
                    ) : (
                      <View style={[styles.songThumb, styles.coverFallback]}>
                        <Music size={16} color="#8f95a6" />
                      </View>
                    )}
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={[styles.songTitle, { color: textPrimary }]}>
                        {targetAlb.title}
                      </Text>
                      <Text numberOfLines={1} style={[styles.songSub, { color: textSecondary }]}>
                        {`${targetAlb.tracks.length} ${targetAlb.tracks.length === 1 ? t('songSingular') : t('songPlural')}`}
                      </Text>
                    </View>
                    <Plus size={18} color={accentColor} />
                  </TouchableOpacity>
                );
              })
          )}
        </ScrollView>
      </DraggableBottomSheet>

      {/* Batch Share Selected Tracks Sheet (Files / YTM Links / Copy Links) */}
      <DraggableBottomSheet
        visible={batchShareSheetOpen}
        onClose={() => {
          if (!batchLinkBusy) setBatchShareSheetOpen(false);
        }}
        lightTheme={false}
        maxHeightRatio={0.44}
        defaultOpenFraction={0.95}
        zIndex={82}
        header={
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={[styles.sheetTitle, { color: textPrimary, marginBottom: 0 }]}>
                {t('shareSelected')}
              </Text>
              <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12, marginTop: 2 }}>
                {batchLinkBusy
                  ? t('findingYtmLinks')
                  : t('selectedSongsSub', { count: albumSelectedTracks.length })}
              </Text>
            </View>
            {batchLinkBusy ? (
              <ActivityIndicator size="small" color={accentColor} />
            ) : (
              <TouchableOpacity
                onPress={() => setBatchShareSheetOpen(false)}
                style={[styles.iconBtn, { width: 32, height: 32, backgroundColor: cardBg, borderColor: borderCol }]}
              >
                <X size={16} color={textPrimary} />
              </TouchableOpacity>
            )}
          </View>
        }
      >
        <View style={{ paddingBottom: 14 }}>
          <TouchableOpacity
            disabled={batchLinkBusy}
            style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12, opacity: batchLinkBusy ? 0.5 : 1 }]}
            onPress={handleBatchShareFiles}
          >
            <Share2 size={18} color={textPrimary} />
            <Text style={[styles.sheetItemText, { color: textPrimary }]}>
              {t('shareFilesCount', { count: albumSelectedTracks.length })}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            disabled={batchLinkBusy}
            style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12, opacity: batchLinkBusy ? 0.5 : 1 }]}
            onPress={handleBatchShareLinks}
          >
            <Link2 size={18} color={textPrimary} />
            <Text style={[styles.sheetItemText, { color: textPrimary }]}>
              {t('shareYtmLinks')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            disabled={batchLinkBusy}
            style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12, opacity: batchLinkBusy ? 0.5 : 1 }]}
            onPress={handleBatchCopyLinks}
          >
            <Copy size={18} color={textPrimary} />
            <Text style={[styles.sheetItemText, { color: textPrimary }]}>
              {t('copyYtmLinks')}
            </Text>
          </TouchableOpacity>
        </View>
      </DraggableBottomSheet>

      {/* Subtle Floating Toast Pill */}
      {toastMsg && (
        <View
          pointerEvents="none"
          style={[styles.toastWrap, { top: Math.max(insets.top, 14) + 12 }]}
        >
          <View style={styles.toastPill}>
            <Text numberOfLines={2} style={styles.toastText}>
              {toastMsg}
            </Text>
          </View>
        </View>
      )}

      {/* GitHub Auto-Update Modal (Startup or Manual Check) */}
      <Modal
        visible={updatePromptOpen && availableUpdate !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (updateDownloadPct === null) setUpdatePromptOpen(false);
        }}
      >
        <View style={styles.dialogBackdrop}>
          <View
            style={[
              styles.dialogBox,
              {
                backgroundColor: '#181a22',
                borderWidth: 1,
                borderColor: borderCol,
              },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  backgroundColor: `rgba(${ar},${ag},${ab},0.18)`,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Download size={20} color={accentColor} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.dialogTitle, { color: textPrimary, marginBottom: 0 }]}>
                  {t('updateAvailableModalTitle')}
                </Text>
                <Text style={{ color: accentColor, fontSize: 12.5, fontWeight: '800', marginTop: 1 }}>
                  {`v${availableUpdate?.currentVersion || appVersionInfo.versionName} → v${availableUpdate?.latestVersion || ''}`}
                  {availableUpdate?.apkSizeMb ? ` • ${availableUpdate.apkSizeMb} MB` : ''}
                </Text>
              </View>
            </View>

            {!!availableUpdate?.releaseNotes && (
              <ScrollView
                style={{ maxHeight: 150, marginVertical: 4 }}
                showsVerticalScrollIndicator={false}
              >
                <Text style={{ color: textSecondary, fontSize: 13, lineHeight: 19 }}>
                  {availableUpdate.releaseNotes}
                </Text>
              </ScrollView>
            )}

            {updateDownloadPct !== null && (
              <View style={{ gap: 6, marginVertical: 4 }}>
                <Text style={{ color: textPrimary, fontSize: 12.5, fontWeight: '700' }}>
                  {updateStatusText || t('downloadingUpdatePct', { pct: updateDownloadPct })}
                </Text>
                <View
                  style={{
                    height: 6,
                    borderRadius: 99,
                    backgroundColor: borderCol,
                    overflow: 'hidden',
                  }}
                >
                  <View
                    style={{
                      width: `${Math.max(4, Math.min(100, updateDownloadPct))}%`,
                      height: '100%',
                      backgroundColor: accentColor,
                    }}
                  />
                </View>
              </View>
            )}

            <TouchableOpacity
              disabled={updateDownloadPct !== null}
              onPress={() => {
                if (pendingApkPath) {
                  handleInstallPendingApk();
                } else {
                  handleInstallGitHubUpdate();
                }
              }}
              style={[
                styles.dialogBtn,
                {
                  backgroundColor: accentColor,
                  opacity: updateDownloadPct !== null ? 0.6 : 1,
                  flexDirection: 'row',
                  gap: 8,
                  marginTop: 4,
                },
              ]}
            >
              {updateDownloadPct !== null ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <Download size={16} color="#ffffff" />
              )}
              <Text style={{ color: '#ffffff', fontWeight: '800', fontSize: 14 }}>
                {pendingApkPath
                  ? t('installDownloadedApkBtn')
                  : updateDownloadPct !== null
                    ? t('downloadingUpdatePct', { pct: updateDownloadPct })
                    : t('updateNowBtn')}
              </Text>
            </TouchableOpacity>

            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                disabled={updateDownloadPct !== null}
                onPress={() => {
                  const ver = availableUpdate?.latestVersion || '';
                  setUpdatePromptOpen(false);
                  if (ver) {
                    setSettings((s) => ({ ...s, ignoredUpdateVersion: ver }));
                  }
                }}
                style={[styles.dialogBtn, { flex: 1, backgroundColor: cardBg }]}
              >
                <Text style={{ color: textPrimary, fontWeight: '700', fontSize: 13 }}>
                  {t('ignoreBtn')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={updateDownloadPct !== null}
                onPress={() => {
                  setUpdatePromptOpen(false);
                  setSettings((s) => ({ ...s, autoUpdateCheckDisabled: true }));
                  showToast(t('canCheckInSettingsToast'));
                }}
                style={[styles.dialogBtn, { flex: 1.4, backgroundColor: cardBg }]}
              >
                <Text style={{ color: textSecondary, fontWeight: '700', fontSize: 12.5 }}>
                  {t('dontAskAgainBtn')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* New Album Modal */}
      <Modal
        visible={newAlbumOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setNewAlbumOpen(false)}
      >
        <View style={styles.dialogBackdrop}>
          <View style={[styles.dialogBox, { backgroundColor: '#181a22' }]}>
            <Text style={[styles.dialogTitle, { color: textPrimary }]}>{t('newPlaylistTitle')}</Text>
            <TextInput
              value={newAlbumName}
              onChangeText={setNewAlbumName}
              autoFocus
              placeholder={t('playlistNamePlaceholder')}
              placeholderTextColor={textSecondary}
              style={[styles.dialogInput, { color: textPrimary, borderColor: borderCol }]}
            />
            <View style={styles.dialogBtns}>
              <TouchableOpacity
                onPress={() => setNewAlbumOpen(false)}
                style={[styles.dialogBtn, { backgroundColor: cardBg }]}
              >
                <Text style={{ color: textPrimary, fontWeight: '700' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleCreateAlbum}
                style={[styles.dialogBtn, { backgroundColor: accentColor }]}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>{t('create')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Fluid One UI Draggable Home Song Options Sheet */}
      <DraggableBottomSheet
        visible={homeMenuTrack !== null}
        onClose={() => {
          setHomeMenuTrack(null);
          setHomeMenuSubView('actions');
        }}
        lightTheme={false}
        maxHeightRatio={homeMenuSubView === 'playlists' ? 0.72 : 0.56}
        defaultOpenFraction={homeMenuSubView === 'playlists' ? 0.78 : 0.96}
        zIndex={76}
        onBackIntercept={() => {
          if (homeMenuSubView === 'playlists') {
            setHomeMenuSubView('actions');
            return true;
          }
          return false;
        }}
        header={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {homeMenuSubView === 'playlists' && (
              <TouchableOpacity
                onPress={() => setHomeMenuSubView('actions')}
                style={[styles.iconBtn, { width: 32, height: 32, backgroundColor: cardBg, borderColor: borderCol }]}
              >
                <ChevronLeft size={18} color={textPrimary} />
              </TouchableOpacity>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={[styles.sheetTitle, { color: textPrimary, marginBottom: 0 }]}>
                {homeMenuSubView === 'playlists' ? t('addToPlaylist') : homeMenuTrack?.title || ''}
              </Text>
              {!!homeMenuTrack?.artist && (
                <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12, marginTop: 2 }}>
                  {homeMenuSubView === 'playlists' ? homeMenuTrack.title : homeMenuTrack.artist}
                </Text>
              )}
            </View>
            <TouchableOpacity
              onPress={() => {
                setHomeMenuTrack(null);
                setHomeMenuSubView('actions');
              }}
              style={[styles.iconBtn, { width: 32, height: 32, backgroundColor: cardBg, borderColor: borderCol }]}
            >
              <X size={16} color={textPrimary} />
            </TouchableOpacity>
          </View>
        }
      >
        {homeMenuSubView === 'playlists' ? (
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20 }}>
            {allSortedAlbums.length === 0 ? (
              <Text style={[styles.emptySub, { color: textSecondary, paddingVertical: 20 }]}>
                {t('createPlaylistFirstHint')}
              </Text>
            ) : (
              allSortedAlbums.map((targetAlb) => {
                const alreadyIn =
                  !!homeMenuTrack &&
                  targetAlb.tracks.some((t) => t.audioUri === homeMenuTrack.audioUri);
                const cover = targetAlb.coverUri || targetAlb.tracks[0]?.coverUri;
                return (
                  <TouchableOpacity
                    key={targetAlb.id}
                    activeOpacity={0.78}
                    onPress={() => {
                      if (homeMenuTrack && !alreadyIn) {
                        handleAddTrackToAlbum(homeMenuTrack, targetAlb.id);
                      }
                      setHomeMenuTrack(null);
                      setHomeMenuSubView('actions');
                    }}
                    style={[
                      {
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                        paddingVertical: 8,
                      },
                      alreadyIn && { opacity: 0.52 },
                    ]}
                  >
                    {cover ? (
                      <Image source={{ uri: cover }} fadeDuration={0} style={styles.songThumb} />
                    ) : (
                      <View style={[styles.songThumb, styles.coverFallback]}>
                        <Music size={16} color="#8f95a6" />
                      </View>
                    )}
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={[styles.songTitle, { color: textPrimary }]}>
                        {targetAlb.title}
                      </Text>
                      <Text numberOfLines={1} style={[styles.songSub, { color: textSecondary }]}>
                        {`${targetAlb.tracks.length} ${targetAlb.tracks.length === 1 ? t('songSingular') : t('songPlural')}`}
                      </Text>
                    </View>
                    {alreadyIn ? (
                      <Check size={18} color={accentColor} />
                    ) : (
                      <Plus size={18} color={accentColor} />
                    )}
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
        ) : (
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 16 }}>
            {homeMenuTrack?.isOnline && <>
              <TouchableOpacity style={[styles.sheetItem,{flexDirection:'row',alignItems:'center',gap:12}]} onPress={()=>{setHomeMenuTrack(null);handleSearchArtistOnline(homeMenuTrack.artist);}}>
                <User size={18} color={textPrimary}/><Text style={[styles.sheetItemText,{color:textPrimary}]}>{t('goArtist')}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.sheetItem,{flexDirection:'row',alignItems:'center',gap:12}]} onPress={()=>{setHomeMenuTrack(null);handleCopyTrackLink(homeMenuTrack);}}>
                <Copy size={18} color={textPrimary}/><Text style={[styles.sheetItemText,{color:textPrimary}]}>{t('copyLink')}</Text>
              </TouchableOpacity>
            </>}
            {homeMenuTrack?.isOnline && <TouchableOpacity style={[styles.sheetItem,{flexDirection:'row',alignItems:'center',gap:12}]} onPress={()=>{
              const album = albumsRef.current.find(a=>a.tracks.some(x=>x.id===homeMenuTrack.id));
              if (album || !homeMenuTrack.onlineVideoId) install(album?.title || 'Potlyfy',[homeMenuTrack]);
              else setOnlineDownloadItem({kind:'song',videoId:homeMenuTrack.onlineVideoId,title:homeMenuTrack.title,
                artist:homeMenuTrack.artist,durationSec:homeMenuTrack.durationSec,thumbnailUrl:homeMenuTrack.coverUri||'',subtitle:''});
              setHomeMenuTrack(null);
            }}><Download color={textPrimary} size={18}/><Text style={[styles.sheetItemText,{color:textPrimary}]}>{t('offlineBtn')}</Text></TouchableOpacity>}
            {homeMenuTrack && !homeMenuTrack.isOnline && (
              <TouchableOpacity
                style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
                onPress={() => {
                  const tr = homeMenuTrack;
                  handleToggleLikeTrack(tr);
                  setHomeMenuTrack(null);
                  setHomeMenuSubView('actions');
                }}
              >
                <Heart
                  size={18}
                  color={settings.likedTrackUris?.[homeMenuTrack.audioUri] ? accentColor : textPrimary}
                  fill={settings.likedTrackUris?.[homeMenuTrack.audioUri] ? accentColor : 'none'}
                />
                <Text style={[styles.sheetItemText, { color: textPrimary }]}>
                  {settings.likedTrackUris?.[homeMenuTrack.audioUri]
                    ? t('removeFromFavorites')
                    : t('addToFavorites')}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
              onPress={() => setHomeMenuSubView('playlists')}
            >
              <ListPlus size={18} color={textPrimary} />
              <Text style={[styles.sheetItemText, { color: textPrimary }]}>
                {t('addToPlaylist')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
              onPress={() => {
                const tr = homeMenuTrack;
                setHomeMenuTrack(null);
                setHomeMenuSubView('actions');
                if (!tr) return;
                enqueue(tr);
              }}
            >
              <Play size={18} color={textPrimary} />
              <Text style={[styles.sheetItemText, { color: textPrimary }]}>{t('playNext')}</Text>
            </TouchableOpacity>

            {!homeMenuTrack?.isOnline && <>
            <TouchableOpacity
              style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
              onPress={() => {
                const tr = homeMenuTrack;
                setHomeMenuTrack(null);
                setHomeMenuSubView('actions');
                if (tr) setCoverPickerTarget({ kind: 'track', track: tr });
              }}
            >
              <ImageIcon size={18} color={textPrimary} />
              <Text style={[styles.sheetItemText, { color: textPrimary }]}>
                {t('changeTrackCover')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
              onPress={() => {
                const tr = homeMenuTrack;
                setHomeMenuTrack(null);
                setHomeMenuSubView('actions');
                if (tr) handleShareTrack(tr);
              }}
            >
              <Share2 size={18} color={textPrimary} />
              <Text style={[styles.sheetItemText, { color: textPrimary }]}>{t('share')}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
              onPress={() => {
                const tr = homeMenuTrack;
                setHomeMenuTrack(null);
                setHomeMenuSubView('actions');
                if (tr) handleDeleteTrackFile(tr);
              }}
            >
              <Trash2 size={18} color="#ff4d4d" />
              <Text style={[styles.sheetItemText, { color: '#ff4d4d' }]}>
                {t('deleteTrackFromDevice')}
              </Text>
            </TouchableOpacity>
            </>}
          </ScrollView>
        )}
      </DraggableBottomSheet>

      {/* Fluid One UI Draggable Album Options Sheet */}
      <DraggableBottomSheet
        visible={albumMenuTarget !== null}
        onClose={() => setAlbumMenuTarget(null)}
        lightTheme={false}
        maxHeightRatio={0.50}
        defaultOpenFraction={0.96}
        zIndex={75}
        header={
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <Text numberOfLines={1} style={[styles.sheetTitle, { color: textPrimary, flex: 1, marginBottom: 0 }]}>
              {albumMenuTarget?.title || ''}
            </Text>
            <TouchableOpacity
              onPress={() => setAlbumMenuTarget(null)}
              style={[styles.iconBtn, { width: 32, height: 32, backgroundColor: cardBg, borderColor: borderCol }]}
            >
              <X size={16} color={textPrimary} />
            </TouchableOpacity>
          </View>
        }
      >
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 16 }}>
          {viewingAlbumId && albumMenuTarget?.id === viewingAlbumId && (
            <TouchableOpacity
              style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
              onPress={() => {
                setAlbumMenuTarget(null);
                setAlbumSearchOpen(true);
              }}
            >
              <Search size={18} color={textPrimary} />
              <Text style={[styles.sheetItemText, { color: textPrimary }]}>{t('searchSongsAction')}</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
            onPress={() => {
              if (!albumMenuTarget) return;
              const target = albumMenuTarget;
              setAlbumMenuTarget(null);
              setRenameAlbumTarget(target);
              setRenameAlbumInput(target.title);
            }}
          >
            <Pencil size={18} color={textPrimary} />
            <Text style={[styles.sheetItemText, { color: textPrimary }]}>{t('renamePlaylist')}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
            onPress={() => {
              if (!albumMenuTarget) return;
              const id = albumMenuTarget.id;
              setAlbumMenuTarget(null);
              setCoverPickerTarget({ kind: 'album', albumId: id });
            }}
          >
            <ImageIcon size={18} color={textPrimary} />
            <Text style={[styles.sheetItemText, { color: textPrimary }]}>{t('changeCoverPhoto')}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
            onPress={() => {
              if (!albumMenuTarget) return;
              const id = albumMenuTarget.id;
              setAlbums((prev) =>
                prev.map((a) => (a.id === id ? { ...a, pinned: !a.pinned } : a))
              );
              setAlbumMenuTarget(null);
            }}
          >
            <Pin size={18} color={textPrimary} />
            <Text style={[styles.sheetItemText, { color: textPrimary }]}>
              {albumMenuTarget?.pinned ? t('unpinFromTop') : t('pinToTop')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
            onPress={() => {
              if (!albumMenuTarget) return;
              const target = albumMenuTarget;
              setAlbumMenuTarget(null);
              handleUpdatePlaylist(target);
            }}
          >
            <RefreshCw size={18} color={textPrimary} />
            <Text style={[styles.sheetItemText, { color: textPrimary }]}>
              {t('updatePlaylistSongs')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
            onPress={() => {
              if (!albumMenuTarget) return;
              const { id, title, tracks } = albumMenuTarget;
              setAlbumMenuTarget(null);
              Alert.alert(
                t('deletePlaylistTitle'),
                t('deletePlaylistMsg', {
                  title,
                  count: tracks.length,
                  unit: tracks.length === 1 ? t('songSingular') : t('songPlural'),
                }),
                [
                  { text: t('cancel'), style: 'cancel' },
                  {
                    text: t('delete'),
                    style: 'destructive',
                    onPress: () => {
                      markAlbumDeleted(title, id).catch(() => {});
                      if (viewingAlbumId === id) setViewingAlbumId(null);
                      setAlbums((prev) => prev.filter((a) => a.id !== id));
                    },
                  },
                ]
              );
            }}
          >
            <Trash2 size={18} color="#ff6b6b" />
            <Text style={[styles.sheetItemText, { color: '#ff6b6b' }]}>{t('deletePlaylist')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </DraggableBottomSheet>

      {/* Artist Options Sheet (Change Photo / Merge Artists / Hide Artist) */}
      <DraggableBottomSheet
        visible={artistMenuTarget !== null}
        onClose={() => {
          setArtistMenuTarget(null);
          setArtistMenuSubView('actions');
          setArtistMergeQuery('');
        }}
        lightTheme={false}
        maxHeightRatio={artistMenuSubView === 'merge' ? 0.78 : 0.46}
        defaultOpenFraction={artistMenuSubView === 'merge' ? 0.84 : 0.96}
        zIndex={75}
        onBackIntercept={() => {
          if (artistMenuSubView === 'merge') {
            setArtistMenuSubView('actions');
            return true;
          }
          return false;
        }}
        header={
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            {artistMenuSubView === 'merge' && (
              <TouchableOpacity
                onPress={() => setArtistMenuSubView('actions')}
                style={[styles.iconBtn, { width: 32, height: 32, backgroundColor: cardBg, borderColor: borderCol }]}
              >
                <ChevronLeft size={16} color={textPrimary} />
              </TouchableOpacity>
            )}
            <Text numberOfLines={1} style={[styles.sheetTitle, { color: textPrimary, flex: 1, marginBottom: 0 }]}>
              {artistMenuSubView === 'merge'
                ? t('mergeArtistHeader', { name: artistMenuTarget?.name || '' })
                : artistMenuTarget?.name || ''}
            </Text>
            <TouchableOpacity
              onPress={() => {
                setArtistMenuTarget(null);
                setArtistMenuSubView('actions');
                setArtistMergeQuery('');
              }}
              style={[styles.iconBtn, { width: 32, height: 32, backgroundColor: cardBg, borderColor: borderCol }]}
            >
              <X size={16} color={textPrimary} />
            </TouchableOpacity>
          </View>
        }
      >
        {artistMenuSubView === 'merge' && artistMenuTarget ? (
          <View style={{ flex: 1 }}>
            <View
              style={[
                styles.searchExpandedBox,
                { width: '100%', marginBottom: 10, backgroundColor: cardBg, borderColor: borderCol },
              ]}
            >
              <Search size={15} color={textSecondary} />
              <TextInput
                value={artistMergeQuery}
                onChangeText={setArtistMergeQuery}
                placeholder={t('searchTargetArtistPlaceholder')}
                placeholderTextColor={textSecondary}
                style={[styles.searchExpandedInput, { color: textPrimary }]}
              />
              {!!artistMergeQuery && (
                <TouchableOpacity onPress={() => setArtistMergeQuery('')}>
                  <X size={15} color={textSecondary} />
                </TouchableOpacity>
              )}
            </View>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20 }}>
              {allArtists
                .filter((a) => {
                  if (a.key === artistMenuTarget.key) return false;
                  const q = artistMergeQuery.trim().toLowerCase();
                  return !q || a.name.toLowerCase().includes(q);
                })
                .map((targetArt) => (
                  <TouchableOpacity
                    key={targetArt.key}
                    style={[styles.artistRow, { height: 60 }]}
                    onPress={() => {
                      const srcKey = artistMenuTarget.key;
                      setArtistMenuTarget(null);
                      setArtistMenuSubView('actions');
                      setArtistMergeQuery('');
                      handleMergeArtists(srcKey, targetArt.key);
                    }}
                  >
                    {targetArt.coverUri ? (
                      <Image
                        source={{ uri: targetArt.coverUri }}
                        style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: '#1e2028' }}
                      />
                    ) : (
                      <View
                        style={[
                          styles.coverFallback,
                          { width: 42, height: 42, borderRadius: 21 },
                        ]}
                      >
                        <User size={18} color="#8f95a6" />
                      </View>
                    )}
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={[styles.songTitle, { color: textPrimary }]}>
                        {targetArt.name}
                      </Text>
                      <Text style={[styles.songSub, { color: textSecondary }]}>
                        {targetArt.tracks.length} {targetArt.tracks.length === 1 ? t('songSingular') : t('songPlural')}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))}
            </ScrollView>
          </View>
        ) : (
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 16 }}>
            <TouchableOpacity
              style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
              onPress={() => {
                if (!artistMenuTarget) return;
                const key = artistMenuTarget.key;
                setArtistMenuTarget(null);
                setCoverPickerTarget({ kind: 'artist', artistKey: key });
              }}
            >
              <ImageIcon size={18} color={textPrimary} />
              <Text style={[styles.sheetItemText, { color: textPrimary }]}>{t('changeArtistPhoto')}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
              onPress={() => {
                if (!artistMenuTarget) return;
                const target = artistMenuTarget;
                setArtistMenuTarget(null);
                setRenameArtistTarget(target);
                setRenameArtistInput(target.name);
              }}
            >
              <Pencil size={18} color={textPrimary} />
              <Text style={[styles.sheetItemText, { color: textPrimary }]}>{t('renameArtist')}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
              onPress={() => {
                setArtistMergeQuery('');
                setArtistMenuSubView('merge');
              }}
            >
              <GitMerge size={18} color={textPrimary} />
              <Text style={[styles.sheetItemText, { color: textPrimary }]}>
                {t('mergeWithAnotherArtist')}
              </Text>
            </TouchableOpacity>

            {artistMenuTarget &&
              Object.values(settings.artistAliases || {}).includes(artistMenuTarget.key) && (
                <TouchableOpacity
                  style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
                  onPress={() => {
                    const targetKey = artistMenuTarget.key;
                    setArtistMenuTarget(null);
                    setSettings((prev) => {
                      const next: Record<string, string> = {};
                      for (const [k, v] of Object.entries(prev.artistAliases || {})) {
                        if (v !== targetKey) next[k] = v;
                      }
                      return { ...prev, artistAliases: next };
                    });
                  }}
                >
                  <RotateCcw size={18} color={accentColor} />
                  <Text style={[styles.sheetItemText, { color: accentColor }]}>
                    {t('undoArtistMerges')}
                  </Text>
                </TouchableOpacity>
              )}

            {artistMenuTarget && settings.customArtistPhotos?.[artistMenuTarget.key] && (
              <TouchableOpacity
                style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
                onPress={() => {
                  const key = artistMenuTarget.key;
                  setArtistMenuTarget(null);
                  setSettings((prev) => {
                    const next = { ...(prev.customArtistPhotos || {}) };
                    delete next[key];
                    return { ...prev, customArtistPhotos: next };
                  });
                }}
              >
                <RefreshCw size={18} color={textSecondary} />
                <Text style={[styles.sheetItemText, { color: textSecondary }]}>
                  {t('restoreAutoPhoto')}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
              onPress={() => {
                if (!artistMenuTarget) return;
                const target = artistMenuTarget;
                setArtistMenuTarget(null);
                handleHideArtist(target);
              }}
            >
              <EyeOff size={18} color="#ff6b6b" />
              <Text style={[styles.sheetItemText, { color: '#ff6b6b' }]}>{t('hideArtist')}</Text>
            </TouchableOpacity>
          </ScrollView>
        )}
      </DraggableBottomSheet>

      {/* Download Online Track to Playlist Sheet */}
      <DraggableBottomSheet
        visible={onlineDownloadItem !== null}
        onClose={() => setOnlineDownloadItem(null)}
        lightTheme={false}
        maxHeightRatio={0.65}
        defaultOpenFraction={0.72}
        zIndex={76}
        header={
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={[styles.sheetTitle, { color: textPrimary, marginBottom: 0 }]}>
                {t('downloadOfflineTitle')}
              </Text>
              <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12 }}>
                {onlineDownloadItem?.title || ''}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setOnlineDownloadItem(null)}
              style={[styles.iconBtn, { width: 32, height: 32, backgroundColor: cardBg, borderColor: borderCol }]}
            >
              <X size={16} color={textPrimary} />
            </TouchableOpacity>
          </View>
        }
      >
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20 }}>
          <TouchableOpacity
            style={[styles.sheetItem, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
            onPress={() => {
              const item = onlineDownloadItem;
              setOnlineDownloadItem(null);
              if (item) handleDownloadOnlineSingleToFolder(item, 'Explore');
            }}
          >
            <Download size={18} color={accentColor} />
            <Text style={[styles.sheetItemText, { color: accentColor }]}>
              {t('exploreFolderFast')}
            </Text>
          </TouchableOpacity>

          {allSortedAlbums.map((alb) => (
            <TouchableOpacity
              key={alb.id}
              style={[styles.songRow, { paddingHorizontal: 4 }]}
              onPress={() => {
                const item = onlineDownloadItem;
                setOnlineDownloadItem(null);
                if (item) handleDownloadOnlineSingleToFolder(item, alb.title);
              }}
            >
              {alb.coverUri || alb.tracks[0]?.coverUri ? (
                <Image source={{ uri: alb.coverUri || alb.tracks[0]?.coverUri }} style={styles.songThumb} />
              ) : (
                <View style={[styles.songThumb, styles.coverFallback]}>
                  <Music size={16} color="#8f95a6" />
                </View>
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[styles.songTitle, { color: textPrimary }]}>
                  {alb.title}
                </Text>
                <Text style={[styles.songSub, { color: textSecondary }]}>
                  {`${alb.tracks.length} ${alb.tracks.length === 1 ? t('songSingular') : t('songPlural')}`}
                </Text>
              </View>
              <Download size={16} color={textSecondary} />
            </TouchableOpacity>
          ))}
        </ScrollView>
      </DraggableBottomSheet>

      {/* Rename Artist Dialog */}
      <Modal
        visible={renameArtistTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setRenameArtistTarget(null)}
      >
        <View style={styles.dialogBackdrop}>
          <View style={[styles.dialogBox, { backgroundColor: '#181a22' }]}>
            <Text style={[styles.dialogTitle, { color: textPrimary }]}>{t('renameArtist')}</Text>
            <TextInput
              value={renameArtistInput}
              onChangeText={setRenameArtistInput}
              autoFocus
              style={[styles.dialogInput, { color: textPrimary, borderColor: borderCol }]}
            />
            <View style={styles.dialogBtns}>
              <TouchableOpacity
                onPress={() => setRenameArtistTarget(null)}
                style={[styles.dialogBtn, { backgroundColor: cardBg }]}
              >
                <Text style={{ color: textPrimary, fontWeight: '700' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  const name = renameArtistInput.trim();
                  if (name && renameArtistTarget) {
                    const key = renameArtistTarget.key;
                    setSettings((prev) => ({
                      ...prev,
                      artistCustomNames: { ...(prev.artistCustomNames || {}), [key]: name },
                    }));
                  }
                  setRenameArtistTarget(null);
                }}
                style={[styles.dialogBtn, { backgroundColor: accentColor }]}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>{t('save')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Link Playlist URL Dialog (for 1-tap Update playlist songs) */}
      <Modal
        visible={linkPlaylistTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setLinkPlaylistTarget(null)}
      >
        <View style={styles.dialogBackdrop}>
          <View style={[styles.dialogBox, { backgroundColor: '#181a22' }]}>
            <Text style={[styles.dialogTitle, { color: textPrimary }]}>
              {t('linkPlaylistUrlTitle')}
            </Text>
            <Text style={{ color: textSecondary, fontSize: 12.5, marginBottom: 10 }}>
              {t('linkPlaylistUrlDesc')}
            </Text>
            <TextInput
              value={linkPlaylistInput}
              onChangeText={setLinkPlaylistInput}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="https://music.youtube.com/playlist?list=..."
              placeholderTextColor={textSecondary}
              style={[styles.dialogInput, { color: textPrimary, borderColor: borderCol }]}
            />
            <View style={styles.dialogBtns}>
              <TouchableOpacity
                onPress={() => setLinkPlaylistTarget(null)}
                style={[styles.dialogBtn, { backgroundColor: cardBg }]}
              >
                <Text style={{ color: textPrimary, fontWeight: '700' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  const target = linkPlaylistTarget;
                  const url = linkPlaylistInput.trim();
                  setLinkPlaylistTarget(null);
                  if (target && url) {
                    handleUpdatePlaylist(target, url);
                  }
                }}
                style={[styles.dialogBtn, { backgroundColor: accentColor }]}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>{t('update')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Rename Album Dialog */}
      <Modal
        visible={renameAlbumTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setRenameAlbumTarget(null)}
      >
        <View style={styles.dialogBackdrop}>
          <View style={[styles.dialogBox, { backgroundColor: '#181a22' }]}>
            <Text style={[styles.dialogTitle, { color: textPrimary }]}>{t('renamePlaylist')}</Text>
            <TextInput
              value={renameAlbumInput}
              onChangeText={setRenameAlbumInput}
              autoFocus
              style={[styles.dialogInput, { color: textPrimary, borderColor: borderCol }]}
            />
            <View style={styles.dialogBtns}>
              <TouchableOpacity
                onPress={() => setRenameAlbumTarget(null)}
                style={[styles.dialogBtn, { backgroundColor: cardBg }]}
              >
                <Text style={{ color: textPrimary, fontWeight: '700' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  const name = renameAlbumInput.trim();
                  if (name && renameAlbumTarget) {
                    const id = renameAlbumTarget.id;
                    setAlbums((prev) =>
                      prev.map((a) => (a.id === id ? { ...a, title: name } : a))
                    );
                  }
                  setRenameAlbumTarget(null);
                }}
                style={[styles.dialogBtn, { backgroundColor: accentColor }]}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>{t('save')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
    </LanguageProvider>
  );
}

export default function App() {
  return <MainApp />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b0b0e' },
  listContent: { paddingHorizontal: 18, paddingBottom: 112 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
    paddingBottom: 12,
  },
  libraryHeading: { fontSize: 30, fontWeight: '800', letterSpacing: -0.8 },
  topActions: { flexDirection: 'row', gap: 8 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
    position: 'relative',
  },
  tabItem: { paddingVertical: 6, position: 'relative' },
  tabLabel: { fontSize: 14.5, fontWeight: '800' },
  slidingTabIndicator: {
    position: 'absolute',
    left: 0,
    bottom: -1,
    height: 2.8,
    borderRadius: 99,
  },
  pcPlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  pcPlBtn: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 10,
  },
  searchIconPill: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchExpandedBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 36,
    width: 170,
  },
  searchExpandedInput: { flex: 1, fontSize: 13.5, paddingVertical: 0 },
  subBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
  },
  countLabel: { fontSize: 14, fontWeight: '700' },
  plusCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  albumsGridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: CARD_GAP,
  },
  speedDialGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  speedDialTile: {
    width: Math.floor((SCREEN_W - 36 - 16) / 3),
    aspectRatio: 1,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#1a1c24',
    position: 'relative',
  },
  speedDialImg: {
    width: '100%',
    height: '100%',
  },
  speedDialOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 6,
    paddingVertical: 5,
    backgroundColor: 'rgba(0,0,0,0.52)',
  },
  speedDialTitle: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
  },
  speedDialPin: {
    position: 'absolute',
    top: 5,
    right: 5,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(0,0,0,0.58)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  homeSecHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  homeSecTitle: {
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  homeSeeAllPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
  },
  homeSeeAllText: {
    fontSize: 12,
    fontWeight: '700',
  },
  albumCard: {
    width: CARD_W,
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
  },
  albumCoverWrap: { width: '100%', aspectRatio: 1, position: 'relative' },
  albumCoverImg: { width: '100%', height: '100%' },
  coverFallback: {
    backgroundColor: '#1d1f28',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: 'rgba(11,11,14,0.72)',
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  albumCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    gap: 6,
  },
  albumTitle: { fontSize: 14, fontWeight: '800' },
  albumCount: { fontSize: 11.5, fontWeight: '600', marginTop: 2 },
  cardMoreBtn: { padding: 4 },
  songRow: {
    height: 62,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 8,
    borderRadius: 14,
    marginBottom: 4,
  },
  songThumb: { width: 46, height: 46, borderRadius: 11, backgroundColor: '#1e2028' },
  artistRow: {
    height: ARTIST_ROW_H,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    paddingHorizontal: 8,
    borderRadius: 16,
  },
  artistAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#1e2028',
  },
  songTitle: { fontSize: 14.5, fontWeight: '700' },
  songSub: { fontSize: 12, fontWeight: '500', marginTop: 2 },
  emptyLibrary: {
    alignItems: 'center',
    paddingVertical: 48,
    paddingHorizontal: 20,
    gap: 10,
  },
  emptyTitle: { fontSize: 17, fontWeight: '800' },
  emptySub: { fontSize: 13, textAlign: 'center', lineHeight: 19 },
  ctaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 14,
    marginTop: 8,
  },
  ctaBtnText: { color: '#ffffff', fontWeight: '800', fontSize: 14 },
  ytmCard: {
    marginTop: 14,
    borderRadius: 22,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  ytmTitle: { fontSize: 16, fontWeight: '800' },
  ytmDesc: { fontSize: 12.5, lineHeight: 18 },
  ytmInput: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
  },
  ytmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 14,
  },
  ytmBtnText: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  ytmRefreshBtn: {
    width: 46,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialogBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  dialogBox: { width: '100%', borderRadius: 22, padding: 18 },
  dialogTitle: { fontSize: 16.5, fontWeight: '800', marginBottom: 12 },
  dialogInput: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14.5,
    marginBottom: 14,
  },
  dialogBtns: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
  dialogBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12 },
  sheetTitle: { fontSize: 16, fontWeight: '800', marginBottom: 12 },
  sheetItem: { paddingVertical: 13 },
  sheetItemText: { fontSize: 15, fontWeight: '600' },
  favoritesFolderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 18,
    borderWidth: 1,
    marginBottom: 12,
  },
  favoritesFolderBadge: {
    width: 44,
    height: 44,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  favTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 6,
  },
  favHero: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 20,
  },
  favHeroIconBox: {
    width: 112,
    height: 112,
    borderRadius: 30,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  favHeroTitle: {
    fontSize: 23,
    fontWeight: '800',
    letterSpacing: -0.4,
    marginTop: 14,
  },
  favHeroSub: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 4,
  },
  favActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginTop: 16,
  },
  favPlayBtn: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
  favShuffleBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectionBarOuter: {
    position: 'absolute',
    left: 5,
    right: 5,
    bottom: 14,
    zIndex: 25,
  },
  selectionBarWrap: {
    height: 61,
    borderRadius: 40,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    overflow: 'hidden',
    elevation: 12,
  },
  selectionBarBtn: {
    flex: 1,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  selectionBarLabel: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
    opacity: 0.92,
  },
  toastWrap: {
    position: 'absolute',
    left: 20,
    right: 20,
    alignItems: 'center',
    zIndex: 120,
  },
  toastPill: {
    backgroundColor: 'rgba(18,19,26,0.94)',
    borderColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 99,
    elevation: 10,
  },
  toastText: {
    color: '#f5f6f8',
    fontSize: 12.5,
    fontWeight: '700',
    textAlign: 'center',
  },
});
