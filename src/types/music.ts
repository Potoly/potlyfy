export interface Track {
  id: string;
  title: string;
  artist: string;
  albumName?: string;
  coverHash?: string;
  durationSec: number;
  audioUri: string;
  coverUri?: string;
  disabled?: boolean;
  addedAt: number;
  onlineVideoId?: string;
  isOnline?: boolean;
  spotifyId?: string;
  youtubeUrl?: string;
}

export interface Album {
  id: string;
  title: string;
  artist?: string;
  coverUri?: string;
  sourceUrl?: string;
  online?: boolean;
  accountSource?: boolean;
  pinned?: boolean;
  lastPlayedAt?: number;
  lastTrackId?: string;
  tracks: Track[];
  accentRgb?: [number, number, number];
  mirrorRgb?: [number, number, number];
}

export type QueueMode = 'replace_all' | 'replace_single' | 'append_end' | 'play_next';

export interface MiniPlayerStyleConfig {
  height: number; // 54..88 px
  radius: number; // 12..40 px
  marginX: number; // 4..24 px
  blur: number; // 0..55 (BlurView intensity)
  gradientOpacity: number; // 0..40 (%)
  darkOpacity: number; // 0..85 (%)
  borderOpacity: number; // 0..40 (%)
  sheenOpacity: number; // 0..25 (%)
  glassDistortion: boolean; // iOS-style AGSL optical glass lens distortion
  distortionStrength: number; // 0.4..1.5
}

export const DEFAULT_MINI_PLAYER_STYLE: MiniPlayerStyleConfig = {
  height: 61,
  radius: 40,
  marginX: 5,
  blur: 6,
  gradientOpacity: 9,
  darkOpacity: 70,
  borderOpacity: 18,
  sheenOpacity: 6,
  glassDistortion: false,
  distortionStrength: 1.0,
};

export interface SavedMiniPlayerPreset {
  id: string;
  name: string;
  style: MiniPlayerStyleConfig;
  showSkipButtons: boolean;
  savedAt: number;
}

export interface PlaybackHistoryEntry {
  id: string;
  track: Track;
  playedAt: number;
  contextType: 'playlist' | 'artist' | 'other';
  contextTitle?: string;
}

export function lightIntensityToLevel(intensity: number): number {
  const clamped = Math.max(0, Math.min(0.85, Number.isFinite(intensity) ? intensity : 0.42));
  return Math.max(0, Math.min(5, Math.round(clamped / 0.17)));
}

export function lightLevelToIntensity(level: number): number {
  const clamped = Math.max(0, Math.min(5, Math.round(level)));
  return Math.round(clamped * 17) / 100; // 0, 0.17, 0.34, 0.51, 0.68, 0.85
}

export type AppLanguage = 'en' | 'pt';

export interface AppSettings {
  language: AppLanguage; // 'en' (default) | 'pt'
  playbackSpeed: number; // 0.5 to 2.0
  crossfadeSec: number; // 0 to 12
  skipSilence: boolean;
  lockScreenControls: boolean;
  lyricsFollowTime?: boolean;
  noDuplicates: boolean;
  queueMode: QueueMode;
  lightIntensity: number; // 0 to 0.85
  lightBlur: number; // 35 to 120
  lightTheme: boolean;
  repeatMode: 'off' | 'all' | 'one';
  shuffle: boolean;
  downloadFormat: 'm4a' | 'mp3';
  minArtistTracks: number;
  hideBeatmakersAuto: boolean;
  fetchYoutubeArtistPhotos: boolean;
  hiddenArtists: Record<string, string>; // artistKey -> display name
  artistAliases?: Record<string, string>; // sourceArtistKey -> targetArtistKey
  artistCustomNames?: Record<string, string>; // artistKey -> custom display name
  customArtistPhotos: Record<string, string>; // artistKey -> local file:// URI
  ytArtistPhotos: Record<string, string>; // artistKey -> cached local file:// URI
  diagnosticsEnabled?: boolean; // Toggleable live performance diagnostics in Settings
  miniPlayerSkipButtons?: boolean; // Show < and > skip buttons on Mini-Player (default false)
  miniPlayerStyle?: Partial<MiniPlayerStyleConfig>; // User-customized Mini-Player glass & geometry
  savedMiniPlayerPresets?: SavedMiniPlayerPreset[]; // User-saved Mini-Player configurations
  likedTrackUris?: Record<string, boolean>; // audioUri -> liked flag for "Músicas favoritas"
  likedOnlineTracks?: Record<string, Track>; // audioUri -> cached Track metadata for liked online songs
  lastPermissionPromptAt?: number; // Timestamp of last missing-permissions reminder (throttled to ~3 days)
  autoUpdateCheckDisabled?: boolean; // User tapped "Não perguntar novamente" on startup update prompt
  ignoredUpdateVersion?: string; // Specific GitHub release version user tapped "Ignorar" on
}

export interface QueueJobSummary {
  jobId: string;
  title: string;
  format: string;
  kind: 'url' | 'pcsync';
}

export interface DownloadQueueState {
  active: QueueJobSummary | null;
  pending: QueueJobSummary[];
}

export interface StreamResolveMeta {
  url: string;
  ms: number;
  source: 'cache' | 'worker' | 'fallback';
}

export interface NativePerformanceStats {
  javaHeapUsedMb: number;
  javaHeapMaxMb: number;
  nativeHeapMb: number;
  coversCacheMb: number;
  coversCount: number;
  metaIndexKb: number;
  streamCacheCount: number;
  streamWorkerWarm: boolean;
  lastScanMs: number;
  lastScanTotalFiles: number;
  lastScanCacheHits: number;
  lastScanNewlyParsed: number;
}

export interface YtmExploreItem {
  spotifyId?: string;
  kind: 'song' | 'album' | 'playlist' | 'artist';
  videoId?: string;
  browseId?: string;
  playlistId?: string;
  title: string;
  artist: string;
  subtitle: string;
  durationSec: number;
  thumbnailUrl: string;
}

export interface YtmExploreSection {
  title: string;
  layout: 'carousel' | 'list';
  items: YtmExploreItem[];
}

export interface YtmCollectionDetail {
  browseId: string;
  playlistId?: string;
  sourceUrl?: string;
  title: string;
  subtitle: string;
  thumbnailUrl: string;
  tracks: YtmExploreItem[];
  albums?: YtmExploreItem[];
  singles?: YtmExploreItem[];
}

export interface DownloadProgressEvent {
  progress: number;
  etaSeconds: number;
  line: string;
  status: 'starting' | 'downloading' | 'processing' | 'paused' | 'done' | 'error';
}

export interface DownloadedTrackResult {
  filePath: string;
  coverPath: string;
  title: string;
  artist: string;
  albumName?: string;
  coverHash?: string;
  durationSec: number;
  youtubeUrl?: string;
}

export interface DownloadResult {
  folderName: string;
  folderPath: string;
  tracks: DownloadedTrackResult[];
}

export interface ColorResult {
  accent: [number, number, number];
  mirror: [number, number, number];
}

export const DEFAULT_SETTINGS: AppSettings = {
  language: 'en',
  playbackSpeed: 1.0,
  crossfadeSec: 0,
  skipSilence: false,
  lockScreenControls: true,
  lyricsFollowTime: true,
  noDuplicates: true,
  queueMode: 'replace_all',
  lightIntensity: 0.42,
  lightBlur: 76,
  lightTheme: false,
  repeatMode: 'off',
  shuffle: false,
  downloadFormat: 'm4a',
  minArtistTracks: 4,
  hideBeatmakersAuto: true,
  fetchYoutubeArtistPhotos: true,
  hiddenArtists: {},
  artistAliases: {},
  artistCustomNames: {},
  customArtistPhotos: {},
  ytArtistPhotos: {},
  diagnosticsEnabled: false,
  miniPlayerSkipButtons: false,
  miniPlayerStyle: DEFAULT_MINI_PLAYER_STYLE,
  savedMiniPlayerPresets: [],
  likedTrackUris: {},
  lastPermissionPromptAt: 0,
  autoUpdateCheckDisabled: false,
  ignoredUpdateVersion: '',
};
