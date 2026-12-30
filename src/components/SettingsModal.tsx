import { shareDiagnostics } from '../utils/diagnostics';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import {
  Activity,
  ArrowDownCircle,
  ArrowLeft,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  FolderSync,
  Globe,
  History,
  Link2,
  ListMusic,
  Music,
  Palette,
  Pause,
  Play,
  RefreshCw,
  Save,
  Sliders,
  Sparkles,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react-native';
import {
  DEFAULT_MINI_PLAYER_STYLE,
  lightIntensityToLevel,
  lightLevelToIntensity,
  type AppSettings,
  type MiniPlayerStyleConfig,
  type NativePerformanceStats,
  type PlaybackHistoryEntry,
  type QueueMode,
  type SavedMiniPlayerPreset,
  type Track,
} from '../types/music';
import type { DuplicateTrackGroup } from '../utils/duplicateDetector';
import type { GitHubUpdateInfo } from '../utils/githubUpdater';
import { formatTime } from './LiquidWaveBar';
import { SmoothSlider } from './SmoothSlider';
import { FrostedMirrorBg } from './FrostedMirrorBg';
import {
  clearNativePerformanceCaches,
  getNativePerformanceStats,
} from '../native/YtmDownloader';
import { getStorageSizeKb } from '../storage/libraryStore';
import {
  clearPerfLog,
  getPerfSnapshot,
  measureFpsSample,
  type PerfCategory,
  type PerfSnapshot,
} from '../utils/perfMonitor';
import { useSafeAreaInsets } from '../utils/safeArea';
import { useI18n, type AppLanguage } from '../i18n/translations';

export interface PreviewCoverSample {
  label: string;
  title: string;
  artist: string;
  coverUri?: string;
  accentRgb: [number, number, number];
  mirrorRgb: [number, number, number];
}

interface SettingsModalProps {
  visible: boolean;
  settings: AppSettings;
  accentRgb: [number, number, number];
  mirrorRgb?: [number, number, number];
  albumCount?: number;
  trackCount?: number;
  colorCacheSize?: number;
  previewSamples?: PreviewCoverSample[];
  historyEntries?: PlaybackHistoryEntry[];
  onPlayHistoryEntry?: (entry: PlaybackHistoryEntry) => void;
  onRemoveHistoryEntry?: (id: string) => void;
  onClearHistory?: () => void;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUpdateYtDlp: () => Promise<string>;
  onRescanFolders: () => Promise<void>;
  missingLinksCount?: number;
  linkScanState?: {
    running: boolean;
    done: number;
    total: number;
    found: number;
    currentTitle: string;
  };
  onStartLinkScan?: () => void;
  onCancelLinkScan?: () => void;
  duplicateGroups?: DuplicateTrackGroup[];
  onPreviewDuplicateTrack?: (track: Track) => void;
  onDeleteDuplicateCopy?: (removeTrack: Track, keepTrack: Track) => Promise<void>;
  onCleanAllDuplicates?: () => Promise<number>;
  appVersion?: string;
  appAbiLabel?: string;
  updateCheckBusy?: boolean;
  updateStatusText?: string;
  availableUpdate?: GitHubUpdateInfo | null;
  updateDownloadPct?: number | null;
  pendingApkPath?: string | null;
  onCheckUpdateManual?: () => void;
  onInstallUpdate?: () => void;
  onInstallPendingApk?: () => void;
}

type SettingsSubView =
  | 'main'
  | 'personalization'
  | 'lighting'
  | 'miniplayer'
  | 'playback'
  | 'queue'
  | 'history'
  | 'artists_cat'
  | 'hidden_artists'
  | 'merged_artists'
  | 'library_cat'
  | 'duplicates'
  | 'language'
  | 'diagnostics';

const PARENT_VIEW: Record<SettingsSubView, SettingsSubView | null> = {
  main: null,
  personalization: 'main',
  lighting: 'personalization',
  miniplayer: 'personalization',
  playback: 'main',
  queue: 'playback',
  history: 'main',
  artists_cat: 'main',
  hidden_artists: 'artists_cat',
  merged_artists: 'artists_cat',
  library_cat: 'main',
  duplicates: 'library_cat',
  language: 'main',
  diagnostics: 'main',
};

const QUEUE_OPTION_KEYS: { id: QueueMode; labelKey: 'queueReplaceAll' | 'queueReplaceSingle' | 'queueAppendEnd' | 'queuePlayNext' }[] = [
  { id: 'replace_all', labelKey: 'queueReplaceAll' },
  { id: 'replace_single', labelKey: 'queueReplaceSingle' },
  { id: 'append_end', labelKey: 'queueAppendEnd' },
  { id: 'play_next', labelKey: 'queuePlayNext' },
];

const HIT_SLOP_SM = { top: 10, bottom: 10, left: 10, right: 10 };
const PRESS_RETENTION = { top: 36, bottom: 36, left: 36, right: 36 };

const MINI_PRESETS: { id: string; labelKey: 'presetDefault' | 'presetIosGlass' | 'presetCrystal' | 'presetSmoked'; style: Partial<MiniPlayerStyleConfig> }[] = [
  {
    id: 'default',
    labelKey: 'presetDefault',
    style: {
      height: DEFAULT_MINI_PLAYER_STYLE.height,
      radius: DEFAULT_MINI_PLAYER_STYLE.radius,
      marginX: DEFAULT_MINI_PLAYER_STYLE.marginX,
      blur: DEFAULT_MINI_PLAYER_STYLE.blur,
      gradientOpacity: DEFAULT_MINI_PLAYER_STYLE.gradientOpacity,
      darkOpacity: DEFAULT_MINI_PLAYER_STYLE.darkOpacity,
      borderOpacity: DEFAULT_MINI_PLAYER_STYLE.borderOpacity,
      sheenOpacity: DEFAULT_MINI_PLAYER_STYLE.sheenOpacity,
    },
  },
  {
    id: 'ios_glass',
    labelKey: 'presetIosGlass',
    style: {
      height: 64,
      radius: 40,
      marginX: 8,
      blur: 14,
      gradientOpacity: 10,
      darkOpacity: 32,
      borderOpacity: 12,
      sheenOpacity: 6,
      glassDistortion: true,
      distortionStrength: 1.1,
    },
  },
  {
    id: 'crystal',
    labelKey: 'presetCrystal',
    style: {
      height: 66,
      radius: 34,
      marginX: 8,
      blur: 12,
      gradientOpacity: 6,
      darkOpacity: 18,
      borderOpacity: 12,
      sheenOpacity: 4,
    },
  },
  {
    id: 'smoked',
    labelKey: 'presetSmoked',
    style: {
      height: 61,
      radius: 40,
      marginX: 5,
      blur: 8,
      gradientOpacity: 9,
      darkOpacity: 74,
      borderOpacity: 14,
      sheenOpacity: 4,
    },
  },
];

function formatHistoryDayGroup(ts: number): 'dayToday' | 'dayYesterday' | 'dayOlder' {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;
  if (ts >= todayStart) return 'dayToday';
  if (ts >= yesterdayStart) return 'dayYesterday';
  return 'dayOlder';
}

function formatHistoryClock(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export const SettingsModal: React.FC<SettingsModalProps> = React.memo(
  ({
    visible,
    settings,
    accentRgb,
    mirrorRgb,
    albumCount = 0,
    trackCount = 0,
    colorCacheSize = 0,
    previewSamples,
    historyEntries = [],
    onPlayHistoryEntry,
    onRemoveHistoryEntry,
    onClearHistory,
    onClose,
    onUpdateSettings,
    onUpdateYtDlp,
    onRescanFolders,
    missingLinksCount = 0,
    linkScanState,
    onStartLinkScan,
    onCancelLinkScan,
    duplicateGroups = [],
    onPreviewDuplicateTrack,
    onDeleteDuplicateCopy,
    onCleanAllDuplicates,
    appVersion = '1.10.0',
    appAbiLabel = '64-bit',
    updateCheckBusy = false,
    updateStatusText = '',
    availableUpdate = null,
    updateDownloadPct = null,
    pendingApkPath = null,
    onCheckUpdateManual,
    onInstallUpdate,
    onInstallPendingApk,
  }) => {
    const insets = useSafeAreaInsets();
    const { t, lang } = useI18n();
    const [subView, setSubView] = useState<SettingsSubView>('main');
    const [cleaningDups, setCleaningDups] = useState(false);
    const [updatingYtDlp, setUpdatingYtDlp] = useState(false);
    const [ytDlpMsg, setYtDlpMsg] = useState('');
    const [perfSnap, setPerfSnap] = useState<PerfSnapshot>(() => getPerfSnapshot());
    const [nativeStats, setNativeStats] = useState<NativePerformanceStats | null>(null);
    const [storageKb, setStorageKb] = useState<number>(0);
    const [fpsSample, setFpsSample] = useState<number | null>(null);
    const [diagLoading, setDiagLoading] = useState(false);

    // Live lighting & Mini-Player preview cover index + save preset state
    const [previewIdx, setPreviewIdx] = useState(0);
    const [savingPresetOpen, setSavingPresetOpen] = useState(false);
    const [presetNameInput, setPresetNameInput] = useState('');

    const refreshDiagnostics = useCallback(async () => {
      setDiagLoading(true);
      setPerfSnap(getPerfSnapshot());
      try {
        const [ns, skb, fps] = await Promise.all([
          getNativePerformanceStats(),
          getStorageSizeKb(),
          measureFpsSample(850),
        ]);
        setNativeStats(ns);
        setStorageKb(skb);
        setFpsSample(fps);
        setPerfSnap(getPerfSnapshot());
      } finally {
        setDiagLoading(false);
      }
    }, []);

    useEffect(() => {
      if (visible && subView === 'diagnostics') {
        refreshDiagnostics();
      }
    }, [visible, subView, refreshDiagnostics]);

    useEffect(() => {
      if (!visible) {
        setSubView('main');
        setSavingPresetOpen(false);
        setPresetNameInput('');
      }
    }, [visible]);

    const [ar, ag, ab] = accentRgb;
    const accentColor = `rgb(${ar},${ag},${ab})`;
    const bgCol = '#0b0c10';
    const cardBg = 'rgba(255,255,255,0.06)';
    const textPrimary = '#f5f6f8';
    const textSecondary = 'rgba(245,246,248,0.58)';
    const borderCol = 'rgba(255,255,255,0.09)';

    const lightLevel = lightIntensityToLevel(settings.lightIntensity);
    const minArtistTracks = Math.max(1, Math.round(settings.minArtistTracks ?? 4));
    const minArtistDisplay = Math.max(0, minArtistTracks - 1);

    const queueSummary = t(
      QUEUE_OPTION_KEYS.find((q) => q.id === settings.queueMode)?.labelKey || 'queueReplaceAll'
    );

    const hiddenArtistEntries = Object.entries(settings.hiddenArtists || {});
    const mergedArtistEntries = Object.entries(settings.artistAliases || {});
    const savedMiniPresets = useMemo(() => settings.savedMiniPlayerPresets || [], [settings.savedMiniPlayerPresets]);

    const effectiveSamples = useMemo<PreviewCoverSample[]>(() => {
      if (previewSamples && previewSamples.length > 0) {
        return previewSamples;
      }
      return [
        {
          label: t('sampleCurrent'),
          title: t('samplePlaying'),
          artist: 'Potlyfy',
          accentRgb,
          mirrorRgb: mirrorRgb || accentRgb,
        },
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
        },
      ];
    }, [previewSamples, accentRgb, mirrorRgb, t]);

    const activeSample = effectiveSamples[previewIdx % effectiveSamples.length] || effectiveSamples[0];

    const handleRequestClose = useCallback(() => {
      const parent = PARENT_VIEW[subView];
      if (parent) {
        setSubView(parent);
        return;
      }
      onClose();
    }, [subView, onClose]);

    const handleClose = useCallback(() => {
      setSubView('main');
      onClose();
    }, [onClose]);

    const handleUpdateYtDlp = async () => {
      setUpdatingYtDlp(true);
      setYtDlpMsg('');
      try {
        const res = await onUpdateYtDlp();
        setYtDlpMsg(t('ytDlpEngineStatus', { res }));
      } catch (e: any) {
        setYtDlpMsg(e?.message || String(e));
      } finally {
        setUpdatingYtDlp(false);
      }
    };

    const handleUnhideArtist = (artistKey: string) => {
      const next = { ...(settings.hiddenArtists || {}) };
      delete next[artistKey];
      onUpdateSettings({ hiddenArtists: next });
    };

    const handleUnmergeArtist = (sourceKey: string) => {
      const next = { ...(settings.artistAliases || {}) };
      delete next[sourceKey];
      onUpdateSettings({ artistAliases: next });
    };

    const miniStyle: MiniPlayerStyleConfig = useMemo(
      () => ({
        ...DEFAULT_MINI_PLAYER_STYLE,
        ...(settings.miniPlayerStyle || {}),
      }),
      [settings.miniPlayerStyle]
    );

    const updateMiniStyle = useCallback(
      (patch: Partial<MiniPlayerStyleConfig>) => {
        onUpdateSettings({
          miniPlayerStyle: {
            ...DEFAULT_MINI_PLAYER_STYLE,
            ...(settings.miniPlayerStyle || {}),
            ...patch,
          },
        });
      },
      [onUpdateSettings, settings.miniPlayerStyle]
    );

    const handleSaveMiniPreset = useCallback(() => {
      const name = presetNameInput.trim() || t('myStyleDefaultName', { n: savedMiniPresets.length + 1 });
      const entry: SavedMiniPlayerPreset = {
        id: `mp_${Date.now().toString(36)}`,
        name,
        style: { ...miniStyle },
        showSkipButtons: Boolean(settings.miniPlayerSkipButtons),
        savedAt: Date.now(),
      };
      onUpdateSettings({
        savedMiniPlayerPresets: [entry, ...savedMiniPresets].slice(0, 12),
      });
      setPresetNameInput('');
      setSavingPresetOpen(false);
    }, [presetNameInput, savedMiniPresets, miniStyle, settings.miniPlayerSkipButtons, onUpdateSettings, t]);

    const handleDeleteMiniPreset = useCallback(
      (id: string) => {
        onUpdateSettings({
          savedMiniPlayerPresets: savedMiniPresets.filter((p) => p.id !== id),
        });
      },
      [savedMiniPresets, onUpdateSettings]
    );

    const groupedHistory = useMemo(() => {
      const groups: { key: 'dayToday' | 'dayYesterday' | 'dayOlder'; label: string; items: PlaybackHistoryEntry[] }[] = [
        { key: 'dayToday', label: t('dayToday'), items: [] },
        { key: 'dayYesterday', label: t('dayYesterday'), items: [] },
        { key: 'dayOlder', label: t('dayOlder'), items: [] },
      ];
      for (const entry of historyEntries) {
        const g = formatHistoryDayGroup(entry.playedAt);
        const bucket = groups.find((x) => x.key === g);
        if (bucket) bucket.items.push(entry);
      }
      return groups.filter((g) => g.items.length > 0);
    }, [historyEntries, t]);

    const headerTitle =
      subView === 'personalization'
        ? t('catPersonalization')
        : subView === 'lighting'
          ? t('catLighting')
          : subView === 'miniplayer'
            ? t('catMiniPlayer')
            : subView === 'playback'
              ? t('catPlayback')
              : subView === 'queue'
                ? t('catQueue')
                : subView === 'history'
                  ? t('catHistory')
                  : subView === 'artists_cat'
                    ? t('catArtists')
                    : subView === 'hidden_artists'
                      ? t('catHiddenArtists')
                      : subView === 'merged_artists'
                        ? t('catMergedArtists')
                        : subView === 'library_cat'
                          ? t('catLibrary')
                          : subView === 'duplicates'
                            ? t('catDuplicates')
                            : subView === 'language'
                              ? t('catLanguage')
                              : subView === 'diagnostics'
                                ? t('catDiagnostics')
                                : t('settingsTitle');

    const renderStepperBtn = (
      symbol: '-' | '+',
      disabled: boolean,
      onPress: () => void
    ) => (
      <TouchableOpacity
        disabled={disabled}
        delayPressIn={0}
        hitSlop={HIT_SLOP_SM}
        pressRetentionOffset={PRESS_RETENTION}
        style={[
          styles.stepBtn,
          {
            borderColor: borderCol,
            opacity: disabled ? 0.3 : 1,
            backgroundColor: disabled ? 'rgba(255,255,255,0.03)' : 'transparent',
          },
        ]}
        onPress={onPress}
      >
        <Text
          style={[
            styles.stepTxt,
            { color: disabled ? textSecondary : textPrimary },
          ]}
        >
          {symbol}
        </Text>
      </TouchableOpacity>
    );

    const [sar, sag, sab] = activeSample.accentRgb;
    const sampleAccentColor = `rgb(${sar},${sag},${sab})`;

    return (
      <Modal
        visible={visible}
        animationType="fade"
        statusBarTranslucent
        onRequestClose={handleRequestClose}
      >
        <View
          style={[
            styles.screen,
            {
              backgroundColor: bgCol,
              paddingTop: Math.max(insets.top, 12),
              paddingBottom: insets.bottom,
            },
          ]}
        >
          {/* Clean Full-Screen Header */}
          <View style={styles.header}>
            <TouchableOpacity
              delayPressIn={0}
              hitSlop={HIT_SLOP_SM}
              pressRetentionOffset={PRESS_RETENTION}
              onPress={handleRequestClose}
              style={[styles.backBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
            >
              <ArrowLeft size={20} color={textPrimary} />
            </TouchableOpacity>
            <Text style={[styles.headerTitle, { color: textPrimary, flex: 1 }]}>{headerTitle}</Text>
            {subView === 'history' && historyEntries.length > 0 && onClearHistory && (
              <TouchableOpacity
                delayPressIn={0}
                onPress={() => {
                  Alert.alert(
                    t('clearHistoryTitle'),
                    t('clearHistoryMsg'),
                    [
                      { text: t('cancel'), style: 'cancel' },
                      {
                        text: t('clear'),
                        style: 'destructive',
                        onPress: () => onClearHistory(),
                      },
                    ]
                  );
                }}
                style={[styles.restoreChip, { borderColor: borderCol, backgroundColor: cardBg }]}
              >
                <Text style={{ color: textPrimary, fontSize: 12, fontWeight: '700' }}>
                  {t('clear')}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {/* ================= MAIN CATEGORY MENU (YouTube Music Clean Style) ================= */}
          {subView === 'main' ? (
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              {/* Clean Brand Strip */}
              <View style={[styles.brandBanner, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <View style={[styles.brandBadge, { backgroundColor: `rgba(${ar},${ag},${ab},0.20)` }]}>
                  <Music size={22} color={accentColor} />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={[styles.brandTitle, { color: textPrimary }]}>Potlyfy</Text>
                    <View style={[styles.dupBestBadge, { backgroundColor: `rgba(${ar},${ag},${ab},0.20)` }]}>
                      <Text style={{ color: accentColor, fontSize: 11, fontWeight: '800' }}>
                        v{appVersion}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.itemSub, { color: textSecondary }]}>
                    {`${albumCount} ${albumCount === 1 ? t('playlistSingular').toLowerCase() : t('playlistPlural').toLowerCase()} • ${trackCount} ${trackCount === 1 ? t('songSingular') : t('songPlural')} • ${appAbiLabel}`}
                  </Text>
                </View>
              </View>

              {/* Categories ordered by daily relevance */}
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol, marginTop: 14 }]}>
                <TouchableOpacity
                  delayPressIn={0}
                  onPress={() => setSubView('personalization')}
                  style={styles.catRow}
                >
                  <View style={[styles.catIconWrap, { backgroundColor: `rgba(${ar},${ag},${ab},0.14)` }]}>
                    <Palette size={20} color={textPrimary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.catTitle, { color: textPrimary }]}>{t('catPersonalization')}</Text>
                    <Text numberOfLines={1} style={[styles.itemSub, { color: textSecondary }]}>
                      {t('summaryPersonalization', { level: lightLevel })}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>

                <TouchableOpacity
                  delayPressIn={0}
                  onPress={() => setSubView('playback')}
                  style={[styles.catRow, { borderTopWidth: 1, borderTopColor: borderCol }]}
                >
                  <View style={[styles.catIconWrap, { backgroundColor: `rgba(${ar},${ag},${ab},0.14)` }]}>
                    <Sliders size={20} color={textPrimary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.catTitle, { color: textPrimary }]}>{t('catPlayback')}</Text>
                    <Text numberOfLines={1} style={[styles.itemSub, { color: textSecondary }]}>
                      {t('summaryPlayback', {
                        fade: settings.crossfadeSec === 0 ? t('off') : `${settings.crossfadeSec}s`,
                        speed:
                          lang === 'pt'
                            ? settings.playbackSpeed.toFixed(1).replace('.', ',')
                            : settings.playbackSpeed.toFixed(1),
                      })}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>

                <TouchableOpacity
                  delayPressIn={0}
                  onPress={() => setSubView('history')}
                  style={[styles.catRow, { borderTopWidth: 1, borderTopColor: borderCol }]}
                >
                  <View style={[styles.catIconWrap, { backgroundColor: `rgba(${ar},${ag},${ab},0.14)` }]}>
                    <History size={20} color={textPrimary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.catTitle, { color: textPrimary }]}>{t('catHistory')}</Text>
                    <Text numberOfLines={1} style={[styles.itemSub, { color: textSecondary }]}>
                      {historyEntries.length === 0
                        ? t('summaryHistoryEmpty')
                        : t('summaryHistoryCount', { count: historyEntries.length })}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>

                <TouchableOpacity
                  delayPressIn={0}
                  onPress={() => setSubView('artists_cat')}
                  style={[styles.catRow, { borderTopWidth: 1, borderTopColor: borderCol }]}
                >
                  <View style={[styles.catIconWrap, { backgroundColor: `rgba(${ar},${ag},${ab},0.14)` }]}>
                    <Users size={20} color={textPrimary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.catTitle, { color: textPrimary }]}>{t('catArtists')}</Text>
                    <Text numberOfLines={1} style={[styles.itemSub, { color: textSecondary }]}>
                      {t('summaryArtists', {
                        min: minArtistDisplay,
                        hidden: hiddenArtistEntries.length,
                        merged: mergedArtistEntries.length,
                      })}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>

                <TouchableOpacity
                  delayPressIn={0}
                  onPress={() => setSubView('library_cat')}
                  style={[styles.catRow, { borderTopWidth: 1, borderTopColor: borderCol }]}
                >
                  <View style={[styles.catIconWrap, { backgroundColor: `rgba(${ar},${ag},${ab},0.14)` }]}>
                    <Download size={20} color={textPrimary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.catTitle, { color: textPrimary }]}>{t('catLibrary')}</Text>
                    <Text numberOfLines={1} style={[styles.itemSub, { color: duplicateGroups.length > 0 ? accentColor : textSecondary }]}>
                      {duplicateGroups.length > 0
                        ? t('summaryLibraryDups', {
                            count: duplicateGroups.length,
                            fmt: settings.downloadFormat.toUpperCase(),
                          })
                        : t('summaryLibraryClean', {
                            fmt: settings.downloadFormat.toUpperCase(),
                          })}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>

                <TouchableOpacity
                  delayPressIn={0}
                  onPress={() => setSubView('language')}
                  style={[styles.catRow, { borderTopWidth: 1, borderTopColor: borderCol }]}
                >
                  <View style={[styles.catIconWrap, { backgroundColor: `rgba(${ar},${ag},${ab},0.14)` }]}>
                    <Globe size={20} color={textPrimary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.catTitle, { color: textPrimary }]}>{t('catLanguage')}</Text>
                    <Text numberOfLines={1} style={[styles.itemSub, { color: textSecondary }]}>
                      {lang === 'pt' ? t('langPortuguese') : t('langEnglish')}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>

                <TouchableOpacity
                  delayPressIn={0}
                  onPress={() => setSubView('diagnostics')}
                  style={[styles.catRow, { borderTopWidth: 1, borderTopColor: borderCol }]}
                >
                  <View style={[styles.catIconWrap, { backgroundColor: `rgba(${ar},${ag},${ab},0.14)` }]}>
                    <Activity size={20} color={textPrimary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.catTitle, { color: textPrimary }]}>{t('catDiagnostics')}</Text>
                    <Text numberOfLines={1} style={[styles.itemSub, { color: settings.diagnosticsEnabled ? accentColor : textSecondary }]}>
                      {settings.diagnosticsEnabled
                        ? t('summaryDiagActive')
                        : t('summaryDiagIdle')}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>
              </View>

              {/* Updates & Version Card */}
              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('updatesAndVersionSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <TouchableOpacity
                  delayPressIn={0}
                  disabled={updateCheckBusy || updateDownloadPct !== null}
                  onPress={() => {
                    if (pendingApkPath && onInstallPendingApk) {
                      onInstallPendingApk();
                    } else if (availableUpdate?.hasUpdate && onInstallUpdate) {
                      onInstallUpdate();
                    } else {
                      onCheckUpdateManual?.();
                    }
                  }}
                  style={styles.catRow}
                >
                  <View style={[styles.catIconWrap, { backgroundColor: `rgba(${ar},${ag},${ab},0.16)` }]}>
                    {updateCheckBusy || updateDownloadPct !== null ? (
                      <ActivityIndicator size="small" color={accentColor} />
                    ) : (
                      <ArrowDownCircle size={20} color={availableUpdate?.hasUpdate ? accentColor : textPrimary} />
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.catTitle, { color: textPrimary }]}>
                      {pendingApkPath
                        ? t('installDownloadedUpdate')
                        : updateDownloadPct !== null
                          ? t('downloadingUpdatePct', { pct: updateDownloadPct })
                          : availableUpdate?.hasUpdate
                            ? t('updateToVersion', { ver: availableUpdate.latestVersion })
                            : t('checkGitHubUpdates')}
                    </Text>
                    <Text numberOfLines={2} style={[styles.itemSub, { color: availableUpdate?.hasUpdate ? accentColor : textSecondary }]}>
                      {updateStatusText || t('currentVersionLine', { ver: appVersion, abi: appAbiLabel })}
                    </Text>
                    {updateDownloadPct !== null && (
                      <View
                        style={{
                          height: 4,
                          borderRadius: 99,
                          backgroundColor: borderCol,
                          overflow: 'hidden',
                          marginTop: 7,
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
                    )}
                  </View>
                  {!updateCheckBusy && updateDownloadPct === null && (
                    <ChevronRight size={18} color={textSecondary} />
                  )}
                </TouchableOpacity>

                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('checkUpdatesOnStart')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('checkUpdatesOnStartSub')}
                    </Text>
                  </View>
                  <Switch
                    value={!settings.autoUpdateCheckDisabled}
                    onValueChange={(v) =>
                      onUpdateSettings({
                        autoUpdateCheckDisabled: !v,
                        ...(v ? { ignoredUpdateVersion: '' } : {}),
                      })
                    }
                    thumbColor="#ffffff"
                    trackColor={{ false: 'rgba(140,145,160,0.34)', true: accentColor }}
                  />
                </View>
              </View>
            </ScrollView>
          ) : subView === 'personalization' ? (
            /* ================= PERSONALIZATION HUB ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('liveAppearanceSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <TouchableOpacity
                  delayPressIn={0}
                  onPress={() => setSubView('lighting')}
                  style={styles.catRow}
                >
                  <View style={[styles.catIconWrap, { backgroundColor: `rgba(${ar},${ag},${ab},0.16)` }]}>
                    <Sun size={20} color={textPrimary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.catTitle, { color: textPrimary }]}>
                      {t('lightingCardTitle')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('lightingCardSub', { level: lightLevel })}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>

                <TouchableOpacity
                  delayPressIn={0}
                  onPress={() => setSubView('miniplayer')}
                  style={[styles.catRow, { borderTopWidth: 1, borderTopColor: borderCol }]}
                >
                  <View style={[styles.catIconWrap, { backgroundColor: `rgba(${ar},${ag},${ab},0.16)` }]}>
                    <Sparkles size={20} color={textPrimary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.catTitle, { color: textPrimary }]}>
                      {t('catMiniPlayer')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('miniPlayerCardSub', {
                        height: miniStyle.height,
                        blur: miniStyle.blur,
                        glass: miniStyle.glassDistortion ? t('glassIosOn') : t('glassDefault'),
                        arrows: settings.miniPlayerSkipButtons ? t('arrowsActiveSuffix') : '',
                      })}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>
              </View>
            </ScrollView>
          ) : subView === 'lighting' ? (
            /* ================= LIVE AMBIENT LIGHTING STUDIO ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              {/* Live Real-Time Lighting Preview Stage */}
              <View
                style={[
                  styles.lightingStage,
                  {
                    borderColor: borderCol,
                    backgroundColor: '#0b0b0e',
                  },
                ]}
              >
                <FrostedMirrorBg
                  coverUri={activeSample.coverUri}
                  accentRgb={activeSample.accentRgb}
                  mirrorRgb={activeSample.mirrorRgb}
                  intensity={settings.lightIntensity}
                  blurPx={settings.lightBlur}
                  lightTheme={false}
                />

                <View style={styles.lightingStageInner}>
                  <View style={styles.lightingStageHeader}>
                    <Text
                      style={{
                        color: '#f5f6f8',
                        fontSize: 17,
                        fontWeight: '800',
                      }}
                    >
                      Potlyfy
                    </Text>
                    <View
                      style={[
                        styles.lightingBadge,
                        { backgroundColor: 'rgba(255,255,255,0.12)' },
                      ]}
                    >
                      <Text
                        style={{
                          color: '#f5f6f8',
                          fontSize: 11.5,
                          fontWeight: '800',
                        }}
                      >
                        {t('lightBadge', { level: lightLevel })}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.lightingHeroPreview}>
                    {activeSample.coverUri ? (
                      <Image
                        source={{ uri: activeSample.coverUri }}
                        fadeDuration={0}
                        style={styles.lightingCover}
                      />
                    ) : (
                      <View
                        style={[
                          styles.lightingCover,
                          {
                            backgroundColor: sampleAccentColor,
                            alignItems: 'center',
                            justifyContent: 'center',
                          },
                        ]}
                      >
                        <Music size={34} color="#ffffff" />
                      </View>
                    )}
                    <Text
                      numberOfLines={1}
                      style={{
                        color: '#f5f6f8',
                        fontSize: 15,
                        fontWeight: '800',
                        marginTop: 10,
                      }}
                    >
                      {activeSample.title}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={{
                        color: 'rgba(245,246,248,0.68)',
                        fontSize: 12,
                        marginTop: 2,
                      }}
                    >
                      {activeSample.artist}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.lightingMockCard,
                      {
                        backgroundColor: 'rgba(255,255,255,0.08)',
                        borderColor: 'rgba(255,255,255,0.10)',
                      },
                    ]}
                  >
                    <View style={[styles.lightingPlayDot, { backgroundColor: sampleAccentColor }]}>
                      <Play size={13} color="#ffffff" fill="#ffffff" style={{ transform: [{ translateX: 1 }] }} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{
                          color: '#f5f6f8',
                          fontSize: 12.5,
                          fontWeight: '700',
                        }}
                      >
                        {t('liveMirrorPreviewTitle')}
                      </Text>
                      <Text
                        style={{
                          color: 'rgba(245,246,248,0.6)',
                          fontSize: 11,
                        }}
                      >
                        {t('darkFrostedMode')}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>

              {/* Cover Sample Tester */}
              {effectiveSamples.length > 1 && (
                <>
                  <Text style={[styles.secLabel, { color: textSecondary }]}>{t('testAnotherCover')}</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
                  >
                    {effectiveSamples.map((sample, idx) => {
                      const active = idx === previewIdx % effectiveSamples.length;
                      return (
                        <TouchableOpacity
                          key={`${sample.label}_${idx}`}
                          delayPressIn={0}
                          onPress={() => setPreviewIdx(idx)}
                          style={[
                            styles.presetChip,
                            {
                              backgroundColor: active ? accentColor : cardBg,
                              borderColor: active ? accentColor : borderCol,
                            },
                          ]}
                        >
                          <Text
                            numberOfLines={1}
                            style={{
                              color: active ? '#ffffff' : textPrimary,
                              fontSize: 12.5,
                              fontWeight: '700',
                            }}
                          >
                            {sample.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </>
              )}

              {/* Light Intensity 0 to 5 */}
              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('lightingSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <View style={styles.itemRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('lightIntensityLabel')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('lightIntensitySub')}
                    </Text>
                  </View>
                  <View style={styles.stepRow}>
                    {renderStepperBtn('-', lightLevel <= 0, () =>
                      onUpdateSettings({
                        lightIntensity: lightLevelToIntensity(Math.max(0, lightLevel - 1)),
                      })
                    )}
                    <Text style={[styles.stepVal, { color: accentColor }]}>{lightLevel}</Text>
                    {renderStepperBtn('+', lightLevel >= 5, () =>
                      onUpdateSettings({
                        lightIntensity: lightLevelToIntensity(Math.min(5, lightLevel + 1)),
                      })
                    )}
                  </View>
                </View>

                <View style={{ borderTopWidth: 1, borderTopColor: borderCol }}>
                  <SmoothSlider
                    label={t('sliderAdjustLabel')}
                    valueLabel={`${lightLevel} / 5`}
                    value={lightLevel}
                    min={0}
                    max={5}
                    step={1}
                    accentColor={accentColor}
                    textPrimary={textPrimary}
                    borderCol={borderCol}
                    onChange={(v) =>
                      onUpdateSettings({
                        lightIntensity: lightLevelToIntensity(Math.round(v)),
                      })
                    }
                  />
                </View>
              </View>
            </ScrollView>
          ) : subView === 'miniplayer' ? (
            /* ================= MINI-PLAYER LIVE STUDIO ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
              keyboardShouldPersistTaps="handled"
            >
              {/* Live Mini-Player Interactive Preview */}
              <View style={[styles.miniPreviewStage, { borderColor: borderCol }]}>
                <LinearGradient
                  colors={[`rgba(${sar},${sag},${sab},0.36)`, 'rgba(11,12,16,0.96)']}
                  start={{ x: 0.5, y: 0 }}
                  end={{ x: 0.5, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <View style={styles.previewMockRows}>
                  <View style={styles.previewMockRow}>
                    <View style={[styles.previewMockThumb, { backgroundColor: `rgba(${sar},${sag},${sab},0.65)` }]} />
                    <View style={{ flex: 1, gap: 5 }}>
                      <View style={[styles.previewMockLine, { width: '58%' }]} />
                      <View style={[styles.previewMockLine, { width: '38%', opacity: 0.45 }]} />
                    </View>
                  </View>
                  <View style={styles.previewMockRow}>
                    <View style={[styles.previewMockThumb, { backgroundColor: 'rgba(235,96,130,0.65)' }]} />
                    <View style={{ flex: 1, gap: 5 }}>
                      <View style={[styles.previewMockLine, { width: '66%' }]} />
                      <View style={[styles.previewMockLine, { width: '44%', opacity: 0.45 }]} />
                    </View>
                  </View>
                </View>

                <View
                  style={{
                    marginHorizontal: miniStyle.marginX,
                    height: miniStyle.height,
                    borderRadius: miniStyle.radius,
                    borderWidth: miniStyle.borderOpacity > 0 ? 1 : 0,
                    borderColor: `rgba(255,255,255,${Math.min(0.6, miniStyle.borderOpacity / 100).toFixed(2)})`,
                    overflow: 'hidden',
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingHorizontal: 11,
                    gap: 11,
                  }}
                >
                  <LinearGradient
                    colors={[
                      `rgba(${sar},${sag},${sab},${(miniStyle.gradientOpacity / 100).toFixed(3)})`,
                      `rgba(${sar},${sag},${sab},${((miniStyle.gradientOpacity * 0.55) / 100).toFixed(3)})`,
                      `rgba(8,10,15,${(miniStyle.darkOpacity / 100).toFixed(3)})`,
                    ]}
                    locations={[0, 0.48, 1]}
                    start={{ x: 0, y: 0.15 }}
                    end={{ x: 1, y: 0.85 }}
                    style={StyleSheet.absoluteFill}
                  />
                  {miniStyle.sheenOpacity > 0 && (
                    <LinearGradient
                      colors={[
                        `rgba(255,255,255,${(miniStyle.sheenOpacity / 100).toFixed(3)})`,
                        'rgba(255,255,255,0)',
                        `rgba(255,255,255,${((miniStyle.sheenOpacity * 0.25) / 100).toFixed(3)})`,
                      ]}
                      locations={[0, 0.46, 1]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 0.18, y: 1 }}
                      style={StyleSheet.absoluteFill}
                    />
                  )}
                  {activeSample.coverUri ? (
                    <Image
                      source={{ uri: activeSample.coverUri }}
                      fadeDuration={0}
                      style={{
                        width: Math.round(Math.max(38, Math.min(58, miniStyle.height - 21))),
                        height: Math.round(Math.max(38, Math.min(58, miniStyle.height - 21))),
                        borderRadius: Math.round(Math.max(38, Math.min(58, miniStyle.height - 21)) * 0.28),
                      }}
                    />
                  ) : (
                    <View
                      style={{
                        width: Math.round(Math.max(38, Math.min(58, miniStyle.height - 21))),
                        height: Math.round(Math.max(38, Math.min(58, miniStyle.height - 21))),
                        borderRadius: Math.round(Math.max(38, Math.min(58, miniStyle.height - 21)) * 0.28),
                        backgroundColor: `rgba(${sar},${sag},${sab},0.85)`,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Music size={17} color="#ffffff" />
                    </View>
                  )}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: '#f5f6f8', fontSize: miniStyle.height >= 70 ? 15 : 14, fontWeight: '700' }}>
                      {activeSample.title}
                    </Text>
                    <Text numberOfLines={1} style={{ color: 'rgba(245,246,248,0.68)', fontSize: 11.8, marginTop: 1 }}>
                      {miniStyle.glassDistortion
                        ? t('iosDistortionActiveLabel')
                        : t('blurAndDarkSummary', { blur: miniStyle.blur, dark: miniStyle.darkOpacity })}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    {settings.miniPlayerSkipButtons && <ChevronLeft size={19} color="#f5f6f8" />}
                    <View
                      style={{
                        width: Math.round(Math.max(36, Math.min(50, miniStyle.height - 23))),
                        height: Math.round(Math.max(36, Math.min(50, miniStyle.height - 23))),
                        borderRadius: 99,
                        backgroundColor: sampleAccentColor,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Pause size={16} color="#ffffff" fill="#ffffff" />
                    </View>
                    {settings.miniPlayerSkipButtons && <ChevronRight size={19} color="#f5f6f8" />}
                  </View>
                </View>
              </View>

              {/* Save Current Configuration + Saved Custom Presets */}
              <View style={styles.hiddenTopRow}>
                <Text style={[styles.secLabel, { color: textSecondary, marginBottom: 0 }]}>
                  {t('savedAndBuiltInStyles')}
                </Text>
                <TouchableOpacity
                  delayPressIn={0}
                  onPress={() => setSavingPresetOpen((v) => !v)}
                  style={[
                    styles.saveConfigBtn,
                    { backgroundColor: accentColor },
                  ]}
                >
                  <Save size={13} color="#ffffff" />
                  <Text style={{ color: '#ffffff', fontSize: 12, fontWeight: '800' }}>
                    {t('saveConfigBtn')}
                  </Text>
                </TouchableOpacity>
              </View>

              {savingPresetOpen && (
                <View
                  style={[
                    styles.groupCard,
                    { backgroundColor: cardBg, borderColor: accentColor, padding: 12, gap: 10, marginTop: 8 },
                  ]}
                >
                  <TextInput
                    value={presetNameInput}
                    onChangeText={setPresetNameInput}
                    placeholder={t('presetNamePlaceholder')}
                    placeholderTextColor={textSecondary}
                    autoFocus
                    style={[
                      styles.presetInput,
                      { color: textPrimary, borderColor: borderCol },
                    ]}
                  />
                  <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                    <TouchableOpacity
                      onPress={() => {
                        setSavingPresetOpen(false);
                        setPresetNameInput('');
                      }}
                      style={[styles.restoreChip, { borderColor: borderCol }]}
                    >
                      <Text style={{ color: textPrimary, fontSize: 12.5, fontWeight: '700' }}>
                        {t('cancel')}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={handleSaveMiniPreset}
                      style={[styles.restoreChip, { backgroundColor: accentColor, borderColor: accentColor }]}
                    >
                      <Text style={{ color: '#ffffff', fontSize: 12.5, fontWeight: '800' }}>
                        {t('saveNowBtn')}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {savedMiniPresets.length > 0 && (
                <View style={[styles.presetRow, { marginTop: 10 }]}>
                  {savedMiniPresets.map((sp) => (
                    <View
                      key={sp.id}
                      style={[
                        styles.savedPresetChip,
                        { backgroundColor: `rgba(${ar},${ag},${ab},0.16)`, borderColor: accentColor },
                      ]}
                    >
                      <TouchableOpacity
                        delayPressIn={0}
                        onPress={() =>
                          onUpdateSettings({
                            miniPlayerStyle: { ...sp.style },
                            miniPlayerSkipButtons: sp.showSkipButtons,
                          })
                        }
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}
                      >
                        <Bookmark size={12} color={accentColor} />
                        <Text style={{ color: textPrimary, fontSize: 12.5, fontWeight: '800' }}>
                          {sp.name}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        hitSlop={HIT_SLOP_SM}
                        onPress={() => handleDeleteMiniPreset(sp.id)}
                        style={{ marginLeft: 4 }}
                      >
                        <X size={13} color={textSecondary} />
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}

              <View style={[styles.presetRow, { marginTop: 8 }]}>
                {MINI_PRESETS.map((p) => (
                  <TouchableOpacity
                    key={p.id}
                    delayPressIn={0}
                    onPress={() => updateMiniStyle(p.style)}
                    style={[styles.presetChip, { backgroundColor: cardBg, borderColor: borderCol }]}
                  >
                    <Text style={{ color: textPrimary, fontSize: 12.5, fontWeight: '700' }}>
                      {t(p.labelKey)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* iOS Liquid Glass Distortion + Skip Arrows */}
              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('glassAndControlsSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <View style={styles.itemRow}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Sparkles size={15} color={accentColor} />
                      <Text style={[styles.itemTitle, { color: textPrimary }]}>
                        {t('iosGlassDistortion')}
                      </Text>
                    </View>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('iosGlassDistortionSub')}
                    </Text>
                  </View>
                  <Switch
                    value={Boolean(miniStyle.glassDistortion)}
                    onValueChange={(v) => updateMiniStyle({ glassDistortion: v })}
                    thumbColor="#ffffff"
                    trackColor={{ false: 'rgba(140,145,160,0.34)', true: accentColor }}
                  />
                </View>

                {miniStyle.glassDistortion && (
                  <View style={{ borderTopWidth: 1, borderTopColor: borderCol }}>
                    <SmoothSlider
                      label={t('distortionStrengthLabel')}
                      valueLabel={`${Math.round((miniStyle.distortionStrength ?? 1) * 100)}%`}
                      value={miniStyle.distortionStrength ?? 1}
                      min={0.4}
                      max={1.5}
                      step={0.05}
                      accentColor={accentColor}
                      textPrimary={textPrimary}
                      borderCol={borderCol}
                      onChange={(v) => updateMiniStyle({ distortionStrength: v })}
                    />
                  </View>
                )}

                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('miniSkipArrows')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('miniSkipArrowsSub')}
                    </Text>
                  </View>
                  <Switch
                    value={Boolean(settings.miniPlayerSkipButtons)}
                    onValueChange={(v) => onUpdateSettings({ miniPlayerSkipButtons: v })}
                    thumbColor="#ffffff"
                    trackColor={{ false: 'rgba(140,145,160,0.34)', true: accentColor }}
                  />
                </View>
              </View>

              {/* Geometry & Glass Sliders */}
              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('sizeAndLookSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <SmoothSlider
                  label={t('sliderHeight')}
                  valueLabel={`${miniStyle.height} px`}
                  value={miniStyle.height}
                  min={54}
                  max={88}
                  step={1}
                  accentColor={accentColor}
                  textPrimary={textPrimary}
                  borderCol={borderCol}
                  onChange={(v) => updateMiniStyle({ height: Math.round(v) })}
                />
                <View style={{ borderTopWidth: 1, borderTopColor: borderCol }}>
                  <SmoothSlider
                    label={t('sliderRadius')}
                    valueLabel={`${miniStyle.radius} px`}
                    value={miniStyle.radius}
                    min={12}
                    max={40}
                    step={1}
                    accentColor={accentColor}
                    textPrimary={textPrimary}
                    borderCol={borderCol}
                    onChange={(v) => updateMiniStyle({ radius: Math.round(v) })}
                  />
                </View>
                <View style={{ borderTopWidth: 1, borderTopColor: borderCol }}>
                  <SmoothSlider
                    label={t('sliderMarginX')}
                    valueLabel={`${miniStyle.marginX} px`}
                    value={miniStyle.marginX}
                    min={4}
                    max={24}
                    step={1}
                    accentColor={accentColor}
                    textPrimary={textPrimary}
                    borderCol={borderCol}
                    onChange={(v) => updateMiniStyle({ marginX: Math.round(v) })}
                  />
                </View>
                <View style={{ borderTopWidth: 1, borderTopColor: borderCol }}>
                  <SmoothSlider
                    label={t('sliderBlur')}
                    valueLabel={`${miniStyle.blur}`}
                    value={miniStyle.blur}
                    min={0}
                    max={55}
                    step={1}
                    accentColor={accentColor}
                    textPrimary={textPrimary}
                    borderCol={borderCol}
                    onChange={(v) => updateMiniStyle({ blur: Math.round(v) })}
                  />
                </View>
                <View style={{ borderTopWidth: 1, borderTopColor: borderCol }}>
                  <SmoothSlider
                    label={t('sliderGradient')}
                    valueLabel={`${miniStyle.gradientOpacity}%`}
                    value={miniStyle.gradientOpacity}
                    min={0}
                    max={40}
                    step={1}
                    accentColor={accentColor}
                    textPrimary={textPrimary}
                    borderCol={borderCol}
                    onChange={(v) => updateMiniStyle({ gradientOpacity: Math.round(v) })}
                  />
                </View>
                <View style={{ borderTopWidth: 1, borderTopColor: borderCol }}>
                  <SmoothSlider
                    label={t('sliderDarkBg')}
                    valueLabel={`${miniStyle.darkOpacity}%`}
                    value={miniStyle.darkOpacity}
                    min={0}
                    max={85}
                    step={1}
                    accentColor={accentColor}
                    textPrimary={textPrimary}
                    borderCol={borderCol}
                    onChange={(v) => updateMiniStyle({ darkOpacity: Math.round(v) })}
                  />
                </View>
                <View style={{ borderTopWidth: 1, borderTopColor: borderCol }}>
                  <SmoothSlider
                    label={t('sliderGlassBorder')}
                    valueLabel={`${miniStyle.borderOpacity}%`}
                    value={miniStyle.borderOpacity}
                    min={0}
                    max={40}
                    step={1}
                    accentColor={accentColor}
                    textPrimary={textPrimary}
                    borderCol={borderCol}
                    onChange={(v) => updateMiniStyle({ borderOpacity: Math.round(v) })}
                  />
                </View>
                <View style={{ borderTopWidth: 1, borderTopColor: borderCol }}>
                  <SmoothSlider
                    label={t('sliderGlassSheen')}
                    valueLabel={`${miniStyle.sheenOpacity}%`}
                    value={miniStyle.sheenOpacity}
                    min={0}
                    max={25}
                    step={1}
                    accentColor={accentColor}
                    textPrimary={textPrimary}
                    borderCol={borderCol}
                    onChange={(v) => updateMiniStyle({ sheenOpacity: Math.round(v) })}
                  />
                </View>
              </View>

              <TouchableOpacity
                delayPressIn={0}
                onPress={() => onUpdateSettings({ miniPlayerStyle: { ...DEFAULT_MINI_PLAYER_STYLE } })}
                style={[styles.resetFullBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
              >
                <Text style={{ color: accentColor, fontSize: 13.5, fontWeight: '800' }}>
                  {t('resetMiniPlayerBtn')}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          ) : subView === 'playback' ? (
            /* ================= PLAYBACK CATEGORY ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('audioAndTransitionSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <SmoothSlider
                  label={t('crossfadeLabel')}
                  subtitle={t('crossfadeSub')}
                  valueLabel={settings.crossfadeSec === 0 ? t('off') : `${settings.crossfadeSec}s`}
                  value={settings.crossfadeSec}
                  min={0}
                  max={12}
                  step={1}
                  accentColor={accentColor}
                  textPrimary={textPrimary}
                  textSecondary={textSecondary}
                  borderCol={borderCol}
                  onChange={(v) => onUpdateSettings({ crossfadeSec: Math.round(v) })}
                />

                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <Text style={[styles.itemTitle, { color: textPrimary }]}>
                    {t('playbackSpeedLabel')}
                  </Text>
                  <View style={styles.stepRow}>
                    {renderStepperBtn('-', settings.playbackSpeed <= 0.5, () =>
                      onUpdateSettings({
                        playbackSpeed: Math.max(
                          0.5,
                          Math.round((settings.playbackSpeed - 0.1) * 10) / 10
                        ),
                      })
                    )}
                    <Text style={[styles.stepVal, { color: accentColor }]}>
                      {lang === 'pt'
                        ? `${settings.playbackSpeed.toFixed(1).replace('.', ',')}x`
                        : `${settings.playbackSpeed.toFixed(1)}x`}
                    </Text>
                    {renderStepperBtn('+', settings.playbackSpeed >= 2.0, () =>
                      onUpdateSettings({
                        playbackSpeed: Math.min(
                          2.0,
                          Math.round((settings.playbackSpeed + 0.1) * 10) / 10
                        ),
                      })
                    )}
                  </View>
                </View>

                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <Text style={[styles.itemTitle, { color: textPrimary, flex: 1 }]}>
                    {t('skipSilenceLabel')}
                  </Text>
                  <Switch
                    value={settings.skipSilence}
                    onValueChange={(v) => onUpdateSettings({ skipSilence: v })}
                    thumbColor="#ffffff"
                    trackColor={{ false: 'rgba(140,145,160,0.34)', true: accentColor }}
                  />
                </View>

                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <Text style={[styles.itemTitle, { color: textPrimary, flex: 1 }]}>
                    {t('lockScreenControlsLabel')}
                  </Text>
                  <Switch
                    value={settings.lockScreenControls}
                    onValueChange={(v) => onUpdateSettings({ lockScreenControls: v })}
                    thumbColor="#ffffff"
                    trackColor={{ false: 'rgba(140,145,160,0.34)', true: accentColor }}
                  />
                </View>

                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('lyricsFollowTimeLabel')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('lyricsFollowTimeSub')}
                    </Text>
                  </View>
                  <Switch
                    value={settings.lyricsFollowTime !== false}
                    onValueChange={(v) => onUpdateSettings({ lyricsFollowTime: v })}
                    thumbColor="#ffffff"
                    trackColor={{ false: 'rgba(140,145,160,0.34)', true: accentColor }}
                  />
                </View>
              </View>

              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('queueSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <TouchableOpacity
                  delayPressIn={0}
                  pressRetentionOffset={PRESS_RETENTION}
                  onPress={() => setSubView('queue')}
                  style={styles.itemRow}
                >
                  <ListMusic size={18} color={textSecondary} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('queueSettingsLabel')}
                    </Text>
                    <Text style={[styles.itemSub, { color: accentColor }]}>{queueSummary}</Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>

                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('noDuplicatesLabel')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('noDuplicatesSub')}
                    </Text>
                  </View>
                  <Switch
                    value={settings.noDuplicates}
                    onValueChange={(v) => onUpdateSettings({ noDuplicates: v })}
                    thumbColor="#ffffff"
                    trackColor={{ false: 'rgba(140,145,160,0.34)', true: accentColor }}
                  />
                </View>
              </View>
            </ScrollView>
          ) : subView === 'queue' ? (
            /* ================= QUEUE MODE SUBVIEW ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('playbackModeSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                {QUEUE_OPTION_KEYS.map((opt, idx) => {
                  const selected = settings.queueMode === opt.id;
                  return (
                    <TouchableOpacity
                      key={opt.id}
                      onPress={() => onUpdateSettings({ queueMode: opt.id })}
                      style={[
                        styles.itemRow,
                        idx > 0 && { borderTopWidth: 1, borderTopColor: borderCol },
                      ]}
                    >
                      <Text style={[styles.itemTitle, { color: textPrimary, flex: 1 }]}>
                        {t(opt.labelKey)}
                      </Text>
                      <View
                        style={[
                          styles.radioOuter,
                          { borderColor: selected ? accentColor : textSecondary },
                        ]}
                      >
                        {selected && (
                          <View style={[styles.radioInner, { backgroundColor: accentColor }]} />
                        )}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          ) : subView === 'history' ? (
            /* ================= PLAYBACK HISTORY SUBVIEW ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              {groupedHistory.length === 0 ? (
                <View style={styles.emptyHidden}>
                  <Clock size={40} color={textSecondary} />
                  <Text style={[styles.itemTitle, { color: textPrimary }]}>
                    {t('historyEmptyTitle')}
                  </Text>
                  <Text style={[styles.itemSub, { color: textSecondary, textAlign: 'center' }]}>
                    {t('historyEmptySub')}
                  </Text>
                </View>
              ) : (
                groupedHistory.map((group) => (
                  <View key={group.key}>
                    <Text style={[styles.secLabel, { color: textSecondary }]}>
                      {group.label} ({group.items.length})
                    </Text>
                    <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                      {group.items.map((entry, idx) => (
                        <TouchableOpacity
                          key={entry.id}
                          activeOpacity={0.78}
                          onPress={() => {
                            onPlayHistoryEntry?.(entry);
                            handleClose();
                          }}
                          style={[
                            styles.dupEntryRow,
                            idx > 0 && { borderTopWidth: 1, borderTopColor: borderCol },
                          ]}
                        >
                          {entry.track.coverUri ? (
                            <Image
                              source={{ uri: entry.track.coverUri }}
                              fadeDuration={0}
                              style={styles.dupThumb}
                            />
                          ) : (
                            <View style={[styles.dupThumb, { backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' }]}>
                              <Music size={16} color={textSecondary} />
                            </View>
                          )}
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={[styles.itemTitle, { color: textPrimary, fontSize: 13.5 }]}>
                              {entry.track.title}
                            </Text>
                            <Text numberOfLines={1} style={[styles.itemSub, { color: textSecondary }]}>
                              {entry.track.artist}
                              {entry.contextTitle ? ` • ${entry.contextTitle}` : ''}
                            </Text>
                            <Text style={{ color: textSecondary, fontSize: 11, marginTop: 1, opacity: 0.78 }}>
                              {formatHistoryClock(entry.playedAt)}
                              {entry.track.isOnline ? ` • ${t('online')}` : ''}
                            </Text>
                          </View>
                          {onRemoveHistoryEntry && (
                            <TouchableOpacity
                              hitSlop={HIT_SLOP_SM}
                              onPress={(e) => {
                                e.stopPropagation();
                                onRemoveHistoryEntry(entry.id);
                              }}
                              style={{ padding: 6 }}
                            >
                              <X size={16} color={textSecondary} />
                            </TouchableOpacity>
                          )}
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                ))
              )}
            </ScrollView>
          ) : subView === 'artists_cat' ? (
            /* ================= ARTISTS CATEGORY ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('displayAndFiltersSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <View style={styles.itemRow}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('minTracksArtistLabel')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('minTracksArtistSub')}
                    </Text>
                  </View>
                  <View style={styles.stepRow}>
                    {renderStepperBtn('-', minArtistTracks <= 1, () =>
                      onUpdateSettings({ minArtistTracks: Math.max(1, minArtistTracks - 1) })
                    )}
                    <Text style={[styles.stepVal, { color: accentColor }]}>
                      {`> ${minArtistDisplay}`}
                    </Text>
                    {renderStepperBtn('+', false, () =>
                      onUpdateSettings({ minArtistTracks: minArtistTracks + 1 })
                    )}
                  </View>
                </View>

                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('hideBeatmakersLabel')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('hideBeatmakersSub')}
                    </Text>
                  </View>
                  <Switch
                    value={settings.hideBeatmakersAuto !== false}
                    onValueChange={(v) => onUpdateSettings({ hideBeatmakersAuto: v })}
                    thumbColor="#ffffff"
                    trackColor={{ false: 'rgba(140,145,160,0.34)', true: accentColor }}
                  />
                </View>

                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('fetchYtArtistPhotosLabel')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('fetchYtArtistPhotosSub')}
                    </Text>
                  </View>
                  <Switch
                    value={settings.fetchYoutubeArtistPhotos !== false}
                    onValueChange={(v) => onUpdateSettings({ fetchYoutubeArtistPhotos: v })}
                    thumbColor="#ffffff"
                    trackColor={{ false: 'rgba(140,145,160,0.34)', true: accentColor }}
                  />
                </View>
              </View>

              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('managementSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <TouchableOpacity
                  delayPressIn={0}
                  pressRetentionOffset={PRESS_RETENTION}
                  onPress={() => setSubView('hidden_artists')}
                  style={styles.itemRow}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('hiddenArtistsManual')}
                    </Text>
                    <Text style={[styles.itemSub, { color: accentColor }]}>
                      {hiddenArtistEntries.length === 0
                        ? t('noneHidden')
                        : t('hiddenArtistsCount', { count: hiddenArtistEntries.length })}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>

                <TouchableOpacity
                  delayPressIn={0}
                  pressRetentionOffset={PRESS_RETENTION}
                  onPress={() => setSubView('merged_artists')}
                  style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('mergedArtistsTitle')}
                    </Text>
                    <Text style={[styles.itemSub, { color: accentColor }]}>
                      {mergedArtistEntries.length === 0
                        ? t('noActiveMerges')
                        : t('activeMergesCount', { count: mergedArtistEntries.length })}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>
              </View>
            </ScrollView>
          ) : subView === 'hidden_artists' ? (
            /* ================= HIDDEN ARTISTS ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              {hiddenArtistEntries.length === 0 ? (
                <View style={styles.emptyHidden}>
                  <Text style={[styles.itemTitle, { color: textPrimary }]}>
                    {t('emptyHiddenArtistsTitle')}
                  </Text>
                  <Text style={[styles.itemSub, { color: textSecondary, textAlign: 'center' }]}>
                    {t('emptyHiddenArtistsSub')}
                  </Text>
                </View>
              ) : (
                <>
                  <View style={styles.hiddenTopRow}>
                    <Text style={[styles.secLabel, { color: textSecondary, marginBottom: 0 }]}>
                      {t('hiddenArtistsCount', { count: hiddenArtistEntries.length })}
                    </Text>
                    <TouchableOpacity onPress={() => onUpdateSettings({ hiddenArtists: {} })}>
                      <Text style={{ color: accentColor, fontSize: 13, fontWeight: '800' }}>
                        {t('restoreAll')}
                      </Text>
                    </TouchableOpacity>
                  </View>
                  <View
                    style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}
                  >
                    {hiddenArtistEntries.map(([key, name], idx) => (
                      <View
                        key={key}
                        style={[
                          styles.itemRow,
                          idx > 0 && { borderTopWidth: 1, borderTopColor: borderCol },
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[styles.itemTitle, { color: textPrimary, flex: 1 }]}
                        >
                          {name}
                        </Text>
                        <TouchableOpacity
                          onPress={() => handleUnhideArtist(key)}
                          style={[
                            styles.restoreChip,
                            { borderColor: accentColor, backgroundColor: `rgba(${ar},${ag},${ab},0.14)` },
                          ]}
                        >
                          <Text style={{ color: accentColor, fontSize: 12.5, fontWeight: '800' }}>
                            {t('showBtn')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                </>
              )}
            </ScrollView>
          ) : subView === 'merged_artists' ? (
            /* ================= MERGED ARTISTS ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              {mergedArtistEntries.length === 0 ? (
                <View style={styles.emptyHidden}>
                  <Text style={[styles.itemTitle, { color: textPrimary }]}>
                    {t('emptyMergedArtistsTitle')}
                  </Text>
                  <Text style={[styles.itemSub, { color: textSecondary, textAlign: 'center' }]}>
                    {t('emptyMergedArtistsSub')}
                  </Text>
                </View>
              ) : (
                <>
                  <View style={styles.hiddenTopRow}>
                    <Text style={[styles.secLabel, { color: textSecondary, marginBottom: 0 }]}>
                      {t('activeMergesCount', { count: mergedArtistEntries.length })}
                    </Text>
                    <TouchableOpacity onPress={() => onUpdateSettings({ artistAliases: {} })}>
                      <Text style={{ color: accentColor, fontSize: 13, fontWeight: '800' }}>
                        {t('undoAll')}
                      </Text>
                    </TouchableOpacity>
                  </View>
                  <View
                    style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}
                  >
                    {mergedArtistEntries.map(([srcKey, targetKey], idx) => (
                      <View
                        key={srcKey}
                        style={[
                          styles.itemRow,
                          idx > 0 && { borderTopWidth: 1, borderTopColor: borderCol },
                        ]}
                      >
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text numberOfLines={1} style={[styles.itemTitle, { color: textPrimary }]}>
                            {srcKey}
                          </Text>
                          <Text numberOfLines={1} style={[styles.itemSub, { color: textSecondary }]}>
                            {t('mergedIntoLabel', { target: targetKey })}
                          </Text>
                        </View>
                        <TouchableOpacity
                          onPress={() => handleUnmergeArtist(srcKey)}
                          style={[
                            styles.restoreChip,
                            { borderColor: accentColor, backgroundColor: `rgba(${ar},${ag},${ab},0.14)` },
                          ]}
                        >
                          <Text style={{ color: accentColor, fontSize: 12.5, fontWeight: '800' }}>
                            {t('undoBtn')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                </>
              )}
            </ScrollView>
          ) : subView === 'library_cat' ? (
            /* ================= LIBRARY & DOWNLOADS CATEGORY ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('organizationSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <TouchableOpacity
                  delayPressIn={0}
                  pressRetentionOffset={PRESS_RETENTION}
                  onPress={() => setSubView('duplicates')}
                  style={styles.itemRow}
                >
                  <Copy size={18} color={duplicateGroups.length > 0 ? accentColor : textSecondary} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('checkDuplicatesLabel')}
                    </Text>
                    <Text style={[styles.itemSub, { color: duplicateGroups.length > 0 ? accentColor : textSecondary }]}>
                      {duplicateGroups.length === 0
                        ? t('noDuplicatesDetected')
                        : t('duplicatesDetectedCount', { count: duplicateGroups.length })}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>

                <TouchableOpacity
                  delayPressIn={0}
                  pressRetentionOffset={PRESS_RETENTION}
                  onPress={() => {
                    onRescanFolders();
                    handleClose();
                  }}
                  style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}
                >
                  <FolderSync size={18} color={textSecondary} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('rescanFoldersLabel')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('rescanFoldersSub')}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>
              </View>

              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('offlineDownloadsSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <View style={styles.itemRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('downloadFormatLabel')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {settings.downloadFormat === 'mp3'
                        ? t('downloadFormatMp3Desc')
                        : t('downloadFormatM4aDesc')}
                    </Text>
                  </View>
                </View>

                <View style={[styles.themeRow, { paddingTop: 0 }]}>
                  <TouchableOpacity
                    delayPressIn={0}
                    pressRetentionOffset={PRESS_RETENTION}
                    onPress={() => onUpdateSettings({ downloadFormat: 'm4a' })}
                    style={[
                      styles.themeBtn,
                      {
                        backgroundColor:
                          settings.downloadFormat !== 'mp3' ? accentColor : 'transparent',
                        borderColor:
                          settings.downloadFormat !== 'mp3' ? accentColor : borderCol,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: settings.downloadFormat !== 'mp3' ? '#fff' : textPrimary,
                        fontWeight: '700',
                      }}
                    >
                      {t('fmtM4aFastLabel')}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    delayPressIn={0}
                    pressRetentionOffset={PRESS_RETENTION}
                    onPress={() => onUpdateSettings({ downloadFormat: 'mp3' })}
                    style={[
                      styles.themeBtn,
                      {
                        backgroundColor:
                          settings.downloadFormat === 'mp3' ? accentColor : 'transparent',
                        borderColor:
                          settings.downloadFormat === 'mp3' ? accentColor : borderCol,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: settings.downloadFormat === 'mp3' ? '#fff' : textPrimary,
                        fontWeight: '700',
                      }}
                    >
                      {t('fmtMp3UniversalLabel')}
                    </Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  delayPressIn={0}
                  pressRetentionOffset={PRESS_RETENTION}
                  disabled={!onStartLinkScan || (missingLinksCount === 0 && !linkScanState?.running)}
                  onPress={() => {
                    if (linkScanState?.running) {
                      onCancelLinkScan?.();
                    } else {
                      onStartLinkScan?.();
                    }
                  }}
                  style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}
                >
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('scanLinksLabel')}
                    </Text>
                    <Text numberOfLines={2} style={[styles.itemSub, { color: textSecondary }]}>
                      {linkScanState?.running
                        ? t('scanLinksRunning', {
                            done: linkScanState.done,
                            total: linkScanState.total,
                            found: linkScanState.found,
                            cur: linkScanState.currentTitle ? ` • ${linkScanState.currentTitle}` : '',
                          })
                        : missingLinksCount === 0
                          ? t('scanLinksAllDone')
                          : t('scanLinksMissing', { count: missingLinksCount })}
                    </Text>
                    {linkScanState?.running && linkScanState.total > 0 && (
                      <View
                        style={{
                          height: 4,
                          borderRadius: 99,
                          backgroundColor: borderCol,
                          overflow: 'hidden',
                          marginTop: 7,
                        }}
                      >
                        <View
                          style={{
                            width: `${Math.min(100, Math.round((linkScanState.done / linkScanState.total) * 100))}%`,
                            height: '100%',
                            backgroundColor: accentColor,
                          }}
                        />
                      </View>
                    )}
                  </View>
                  {linkScanState?.running ? (
                    <View
                      style={[
                        styles.restoreChip,
                        { borderColor: '#ff6b6b', backgroundColor: 'rgba(255,107,107,0.14)' },
                      ]}
                    >
                      <Text style={{ color: '#ff6b6b', fontSize: 12, fontWeight: '800' }}>
                        {t('stopBtn')}
                      </Text>
                    </View>
                  ) : (
                    <Link2 size={18} color={missingLinksCount > 0 ? accentColor : textSecondary} />
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  delayPressIn={0}
                  pressRetentionOffset={PRESS_RETENTION}
                  disabled={updatingYtDlp}
                  onPress={handleUpdateYtDlp}
                  style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('updateYtDlpLabel')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {ytDlpMsg || t('updateYtDlpSub')}
                    </Text>
                  </View>
                  {updatingYtDlp ? (
                    <ActivityIndicator size="small" color={accentColor} />
                  ) : (
                    <RefreshCw size={18} color={accentColor} />
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          ) : subView === 'language' ? (
            /* ================= LANGUAGE SUBVIEW ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('languageSectionTitle')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                {(
                  [
                    { id: 'en' as AppLanguage, title: 'English', sub: 'Default • Full English interface' },
                    { id: 'pt' as AppLanguage, title: 'Português (Brasil)', sub: 'Interface completa em Português' },
                  ]
                ).map((opt, idx) => {
                  const selected = lang === opt.id;
                  return (
                    <TouchableOpacity
                      key={opt.id}
                      delayPressIn={0}
                      onPress={() => onUpdateSettings({ language: opt.id })}
                      style={[
                        styles.itemRow,
                        idx > 0 && { borderTopWidth: 1, borderTopColor: borderCol },
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.itemTitle, { color: textPrimary }]}>
                          {opt.title}
                        </Text>
                        <Text style={[styles.itemSub, { color: textSecondary }]}>
                          {opt.sub}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.radioOuter,
                          { borderColor: selected ? accentColor : textSecondary },
                        ]}
                      >
                        {selected && (
                          <View style={[styles.radioInner, { backgroundColor: accentColor }]} />
                        )}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          ) : subView === 'duplicates' ? (
            /* ================= DUPLICATES ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              {duplicateGroups.length === 0 ? (
                <View style={styles.emptyHidden}>
                  <Check size={40} color={accentColor} />
                  <Text style={[styles.itemTitle, { color: textPrimary, textAlign: 'center' }]}>
                    {t('dupEmptyTitle')}
                  </Text>
                  <Text style={[styles.itemSub, { color: textSecondary, textAlign: 'center', marginTop: 4 }]}>
                    {t('dupEmptySub')}
                  </Text>
                </View>
              ) : (
                <>
                  <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol, padding: 14, gap: 10 }]}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('dupGroupsFoundTitle', { count: duplicateGroups.length })}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('dupGroupsFoundSub')}
                    </Text>
                    <TouchableOpacity
                      disabled={cleaningDups}
                      delayPressIn={0}
                      onPress={() => {
                        const redundantCount = duplicateGroups.reduce(
                          (acc, g) => acc + Math.max(0, g.entries.length - 1),
                          0
                        );
                        Alert.alert(
                          t('dupCleanAllTitle'),
                          t('dupCleanAllMsg', { count: redundantCount }),
                          [
                            { text: t('cancel'), style: 'cancel' },
                            {
                              text: t('dupCleanNowBtn'),
                              style: 'destructive',
                              onPress: async () => {
                                if (!onCleanAllDuplicates) return;
                                setCleaningDups(true);
                                try {
                                  const removed = await onCleanAllDuplicates();
                                  Alert.alert(
                                    t('dupCleanDoneTitle'),
                                    t('dupCleanDoneMsg', { count: removed })
                                  );
                                } finally {
                                  setCleaningDups(false);
                                }
                              },
                            },
                          ]
                        );
                      }}
                      style={[
                        styles.dupCleanAllBtn,
                        { backgroundColor: accentColor, opacity: cleaningDups ? 0.6 : 1 },
                      ]}
                    >
                      {cleaningDups ? (
                        <ActivityIndicator size="small" color="#ffffff" />
                      ) : (
                        <Trash2 size={15} color="#ffffff" />
                      )}
                      <Text style={{ color: '#ffffff', fontSize: 13.5, fontWeight: '800' }}>
                        {cleaningDups ? t('dupCleaningBtn') : t('dupCleanAllBtnLabel')}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {duplicateGroups.map((group) => {
                    const bestEntry = group.entries[0];
                    return (
                      <View
                        key={group.id}
                        style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol, marginTop: 12 }]}
                      >
                        <View style={[styles.dupGroupHeader, { borderBottomColor: borderCol }]}>
                          <Copy size={14} color={accentColor} />
                          <Text numberOfLines={1} style={{ color: accentColor, fontSize: 12, fontWeight: '800', flex: 1 }}>
                            {group.reason} • {group.entries.length} {t('copyPlural')}
                          </Text>
                        </View>
                        {group.entries.map((entry, idx) => {
                          const keepFallback =
                            entry.track.audioUri === bestEntry.track.audioUri
                              ? group.entries[1]?.track || bestEntry.track
                              : bestEntry.track;
                          return (
                            <View
                              key={entry.track.audioUri}
                              style={[
                                styles.dupEntryRow,
                                idx > 0 && { borderTopWidth: 1, borderTopColor: borderCol },
                              ]}
                            >
                              {entry.track.coverUri ? (
                                <Image
                                  source={{ uri: entry.track.coverUri }}
                                  fadeDuration={0}
                                  style={styles.dupThumb}
                                />
                              ) : (
                                <View style={[styles.dupThumb, { backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' }]}>
                                  <Music size={16} color={textSecondary} />
                                </View>
                              )}
                              <View style={{ flex: 1, minWidth: 0 }}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                  <Text numberOfLines={1} style={[styles.itemTitle, { color: textPrimary, fontSize: 13.5, flexShrink: 1 }]}>
                                    {entry.track.title}
                                  </Text>
                                  {entry.isRecommendedKeep && (
                                    <View style={[styles.dupBestBadge, { backgroundColor: `rgba(${ar},${ag},${ab},0.22)` }]}>
                                      <Text style={{ color: accentColor, fontSize: 10, fontWeight: '800' }}>
                                        {t('best')}
                                      </Text>
                                    </View>
                                  )}
                                </View>
                                <Text numberOfLines={1} style={[styles.itemSub, { color: textSecondary }]}>
                                  {entry.track.artist}
                                  {entry.track.durationSec > 0 ? ` • ${formatTime(entry.track.durationSec)}` : ''}
                                </Text>
                                <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 11, marginTop: 2, opacity: 0.85 }}>
                                  {`${entry.extension} • ${entry.folderName} • ${
                                    entry.playlistNames.length > 0
                                      ? t('dupInPlaylists', { names: entry.playlistNames.join(', ') })
                                      : t('dupOutsidePlaylists')
                                  }`}
                                </Text>
                              </View>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                {onPreviewDuplicateTrack && (
                                  <TouchableOpacity
                                    delayPressIn={0}
                                    onPress={() => onPreviewDuplicateTrack(entry.track)}
                                    style={[styles.dupActionBtn, { borderColor: borderCol }]}
                                  >
                                    <Play size={14} color={textPrimary} fill={textPrimary} />
                                  </TouchableOpacity>
                                )}
                                <TouchableOpacity
                                  delayPressIn={0}
                                  disabled={cleaningDups}
                                  onPress={() => {
                                    Alert.alert(
                                      t('dupRemoveTitle'),
                                      t('dupRemoveMsg', {
                                        title: entry.track.title,
                                        ext: entry.extension,
                                        folder: entry.folderName,
                                        keep: keepFallback.title,
                                      }),
                                      [
                                        { text: t('cancel'), style: 'cancel' },
                                        {
                                          text: t('dupRemoveConfirm'),
                                          style: 'destructive',
                                          onPress: () => {
                                            onDeleteDuplicateCopy?.(entry.track, keepFallback);
                                          },
                                        },
                                      ]
                                    );
                                  }}
                                  style={[styles.dupActionBtn, { borderColor: 'rgba(255,77,77,0.35)' }]}
                                >
                                  <Trash2 size={14} color="#ff5c5c" />
                                </TouchableOpacity>
                              </View>
                            </View>
                          );
                        })}
                      </View>
                    );
                  })}
                </>
              )}
            </ScrollView>
          ) : (
            /* ================= DIAGNOSTICS ================= */
            <ScrollView
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              overScrollMode="never"
            >
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <View style={styles.itemRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('diagRunLiveLabel')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {settings.diagnosticsEnabled
                        ? t('diagRunLiveOn')
                        : t('diagRunLiveOff')}
                    </Text>
                  </View>
                  <Switch
                    value={Boolean(settings.diagnosticsEnabled)}
                    onValueChange={(v) => {
                      onUpdateSettings({ diagnosticsEnabled: v });
                      setTimeout(() => setPerfSnap(getPerfSnapshot()), 60);
                    }}
                    thumbColor="#ffffff"
                    trackColor={{ false: 'rgba(140,145,160,0.34)', true: accentColor }}
                  />
                </View>

                <TouchableOpacity style={styles.itemRow} onPress={() => shareDiagnostics().catch(() => Alert.alert(t('logError')))}>
                  <Text style={[styles.itemTitle, { color: accentColor }]}>{t('shareLogs')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={diagLoading}
                  onPress={refreshDiagnostics}
                  style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('diagRefreshNow')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('diagRefreshSub')}
                    </Text>
                  </View>
                  {diagLoading ? (
                    <ActivityIndicator size="small" color={accentColor} />
                  ) : (
                    <RefreshCw size={18} color={accentColor} />
                  )}
                </TouchableOpacity>
              </View>

              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('diagEngineSummary')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <View style={styles.itemRow}>
                  <Text style={[styles.itemTitle, { color: textPrimary, flex: 1 }]}>{t('diagFpsMeasured')}</Text>
                  <Text style={{ color: accentColor, fontWeight: '800', fontSize: 13.5 }}>
                    {fpsSample !== null ? `${fpsSample} fps` : t('diagMeasuring')}
                  </Text>
                </View>
                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <Text style={[styles.itemTitle, { color: textPrimary, flex: 1 }]}>{t('diagBootOpen')}</Text>
                  <Text style={{ color: textPrimary, fontWeight: '700', fontSize: 13 }}>
                    {perfSnap.bootReadyMs !== null ? `${perfSnap.bootReadyMs} ms` : '--'}
                  </Text>
                </View>
                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>{t('diagLastScan')}</Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {perfSnap.lastScanSummary}
                    </Text>
                  </View>
                </View>
                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <Text style={[styles.itemTitle, { color: textPrimary, flex: 1 }]}>{t('diagStreamWorker')}</Text>
                  <Text style={{ color: nativeStats?.streamWorkerWarm ? accentColor : textSecondary, fontWeight: '800', fontSize: 12.5 }}>
                    {nativeStats?.streamWorkerWarm ? t('diagWarm') : t('diagWarming')}
                  </Text>
                </View>
                <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: borderCol }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>{t('diagMemoryCaches')}</Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {nativeStats
                        ? `Java ${nativeStats.javaHeapUsedMb}/${nativeStats.javaHeapMaxMb} MB • Native ${nativeStats.nativeHeapMb} MB • Covers ${nativeStats.coversCacheMb} MB (${nativeStats.coversCount})`
                        : t('diagLoadingNative')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {`${albumCount} playlists • ${trackCount} ${t('trackPlural')} • Storage ${storageKb} KB • Colors ${colorCacheSize} • Streams ${nativeStats?.streamCacheCount ?? 0}`}
                    </Text>
                  </View>
                </View>
              </View>

              <Text style={[styles.secLabel, { color: textSecondary }]}>{t('diagTimingsSec')}</Text>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                {(
                  [
                    ['online', t('diagCatOnline')],
                    ['transition', t('diagCatTransition')],
                    ['colors', t('diagCatColors')],
                    ['shuffle', t('diagCatShuffle')],
                    ['artists', t('diagCatArtists')],
                  ] as [PerfCategory, string][]
                ).map(([cat, label], idx) => {
                  const st = perfSnap.summaries[cat];
                  return (
                    <View
                      key={cat}
                      style={[
                        styles.itemRow,
                        idx > 0 && { borderTopWidth: 1, borderTopColor: borderCol },
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.itemTitle, { color: textPrimary }]}>{label}</Text>
                        <Text style={[styles.itemSub, { color: textSecondary }]}>
                          {st.count > 0
                            ? t('diagSamples', { count: st.count, max: st.maxMs })
                            : t('diagNoSamples')}
                        </Text>
                      </View>
                      <Text style={{ color: st.count > 0 ? accentColor : textSecondary, fontWeight: '800', fontSize: 13 }}>
                        {st.count > 0 ? `${st.lastMs} ms (${st.avgMs} ms)` : '--'}
                      </Text>
                    </View>
                  );
                })}
              </View>

              <View style={styles.hiddenTopRow}>
                <Text style={[styles.secLabel, { color: textSecondary, marginBottom: 0 }]}>
                  {t('diagRecentEvents', { count: perfSnap.recent.length })}
                </Text>
                {perfSnap.recent.length > 0 && (
                  <TouchableOpacity
                    onPress={() => {
                      clearPerfLog();
                      setPerfSnap(getPerfSnapshot());
                    }}
                  >
                    <Text style={{ color: accentColor, fontSize: 12.5, fontWeight: '800' }}>
                      {t('diagClearLog')}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                {perfSnap.recent.length === 0 ? (
                  <View style={styles.itemRow}>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('diagRecentEmpty')}
                    </Text>
                  </View>
                ) : (
                  perfSnap.recent.slice(0, 20).map((ev, idx) => {
                    const d = new Date(ev.ts);
                    const hh = String(d.getHours()).padStart(2, '0');
                    const mm = String(d.getMinutes()).padStart(2, '0');
                    const ss = String(d.getSeconds()).padStart(2, '0');
                    return (
                      <View
                        key={ev.id}
                        style={[
                          styles.itemRow,
                          idx > 0 && { borderTopWidth: 1, borderTopColor: borderCol },
                        ]}
                      >
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text numberOfLines={1} style={[styles.itemTitle, { color: textPrimary, fontSize: 13.5 }]}>
                            {ev.label}
                          </Text>
                          <Text numberOfLines={1} style={[styles.itemSub, { color: textSecondary }]}>
                            {`${hh}:${mm}:${ss}${ev.detail ? ` • ${ev.detail}` : ''}`}
                          </Text>
                        </View>
                        <Text style={{ color: accentColor, fontWeight: '800', fontSize: 13 }}>
                          {ev.ms} ms
                        </Text>
                      </View>
                    );
                  })
                )}
              </View>

              <View style={[styles.groupCard, { backgroundColor: cardBg, borderColor: borderCol, marginTop: 14 }]}>
                <TouchableOpacity
                  onPress={async () => {
                    await clearNativePerformanceCaches();
                    refreshDiagnostics();
                  }}
                  style={styles.itemRow}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: textPrimary }]}>
                      {t('diagClearCachesTitle')}
                    </Text>
                    <Text style={[styles.itemSub, { color: textSecondary }]}>
                      {t('diagClearCachesSub')}
                    </Text>
                  </View>
                  <Trash2 size={17} color={textSecondary} />
                </TouchableOpacity>
              </View>
            </ScrollView>
          )}
        </View>
      </Modal>
    );
  }
);

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 14,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  scroll: {
    paddingHorizontal: 18,
    paddingBottom: 42,
  },
  brandBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    padding: 14,
    borderRadius: 20,
    borderWidth: 1,
  },
  brandBadge: {
    width: 46,
    height: 46,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  catRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  catIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catTitle: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  secLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    marginTop: 18,
    marginBottom: 8,
    marginLeft: 4,
  },
  groupCard: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  itemTitle: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  itemSub: {
    fontSize: 12.2,
    marginTop: 2,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepTxt: {
    fontSize: 18,
    fontWeight: '700',
  },
  stepVal: {
    minWidth: 44,
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  themeRow: {
    flexDirection: 'row',
    gap: 10,
    padding: 12,
  },
  themeBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 11,
    height: 11,
    borderRadius: 6,
  },
  emptyHidden: {
    alignItems: 'center',
    paddingVertical: 64,
    paddingHorizontal: 22,
    gap: 10,
  },
  hiddenTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 6,
  },
  restoreChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  saveConfigBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
  },
  presetInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  lightingStage: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
    height: 270,
  },
  lightingStageInner: {
    flex: 1,
    padding: 14,
    justifyContent: 'space-between',
  },
  lightingStageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  lightingBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
  },
  lightingHeroPreview: {
    alignItems: 'center',
  },
  lightingCover: {
    width: 96,
    height: 96,
    borderRadius: 16,
  },
  lightingMockCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 14,
    borderWidth: 1,
  },
  lightingPlayDot: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniPreviewStage: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
    paddingTop: 14,
    paddingBottom: 14,
    justifyContent: 'flex-end',
    minHeight: 168,
  },
  previewMockRows: {
    paddingHorizontal: 16,
    gap: 10,
    marginBottom: -28,
    opacity: 0.72,
  },
  previewMockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  previewMockThumb: {
    width: 38,
    height: 38,
    borderRadius: 10,
  },
  previewMockLine: {
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetChip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  savedPresetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: 1,
  },
  resetFullBtn: {
    marginTop: 14,
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dupCleanAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 14,
    marginTop: 2,
  },
  dupGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: 1,
  },
  dupEntryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  dupThumb: {
    width: 44,
    height: 44,
    borderRadius: 10,
  },
  dupBestBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  dupActionBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

SettingsModal.displayName = 'SettingsModal';
