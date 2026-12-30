import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import type {
  ColorResult,
  DownloadProgressEvent,
  DownloadQueueState,
  DownloadResult,
  DownloadedTrackResult,
  NativePerformanceStats,
  QueueJobSummary,
  StreamResolveMeta,
  YtmCollectionDetail,
  YtmExploreItem,
  YtmExploreSection,
} from '../types/music';

export interface PcPlaylistSummary {
  name: string;
  trackCount: number;
}

export interface PcSyncResult {
  downloaded: number;
  skipped: number;
  total: number;
}

interface NativeYtmDownloaderSpec {
  initEngine(): Promise<boolean>;
  updateYtDlp(): Promise<string>;
  getMusicRootDir(): Promise<string>;
  downloadUrl(
    url: string,
    folderName: string,
    isSingleTrack: boolean,
    format?: string,
    existingTracksJson?: string
  ): Promise<DownloadResult>;
  togglePauseDownloads?(): Promise<boolean>;
  cancelDownloads?(): Promise<boolean>;
  cancelQueuedJob?(jobId: string): Promise<boolean>;
  getActiveDownloadState?(): Promise<{ isRunning: boolean; isPaused?: boolean; progress: number; line: string; status: string }>;
  getDownloadQueueState?(): Promise<{
    active: QueueJobSummary | null;
    pending: QueueJobSummary[];
    isRunning: boolean;
    isPaused?: boolean;
    progress: number;
    line: string;
    status: string;
  }>;
  fetchPcLibrary(serverUrl: string): Promise<PcPlaylistSummary[]>;
  syncFromPc(serverUrl: string, playlistName: string): Promise<PcSyncResult>;
  scanLocalLibraryFast(): Promise<{ folderName: string; folderPath: string; sourceUrl?: string; tracks: DownloadedTrackResult[] }[]>;
  scanLocalLibrary(): Promise<{ folderName: string; folderPath: string; sourceUrl?: string; tracks: DownloadedTrackResult[] }[]>;
  scanLocalLibraryIncremental?(forceFull: boolean): Promise<{
    changed: boolean;
    scannedMs: number;
    totalFiles: number;
    cacheHits: number;
    newlyParsed: number;
    folders: { folderName: string; folderPath: string; sourceUrl?: string; tracks: DownloadedTrackResult[] }[];
  }>;
  getPerformanceStats?(): Promise<NativePerformanceStats>;
  clearPerformanceCaches?(): Promise<boolean>;
  extractColors(imageUri: string): Promise<ColorResult>;
  cropCoverToSquare(sourceUri: string, destFileName: string): Promise<string>;
  createCollageCover?(sourceUris: string[], destFileName: string): Promise<string>;
  computeCoverHashesBatch?(uris: string[]): Promise<Record<string, string>>;
  fetchArtistPhoto?(artistName: string): Promise<string>;
  shareAudioFile?(audioUri: string, title: string): Promise<boolean>;
  shareMultipleAudioFiles?(audioUris: string[], title: string): Promise<boolean>;
  copyToClipboard?(text: string): Promise<boolean>;
  findYouTubeMusicLink?(title: string, artist: string, durationSec: number, audioUri: string): Promise<string>;
  deleteAudioFile?(audioUri: string): Promise<boolean>;
  savePlaylistSourceUrl?(folderName: string, url: string): Promise<boolean>;
  ytmSearch?(query: string, filter: string): Promise<string>;
  ytmGetSimilarSongs?(videoId: string): Promise<string>;
  ytmGetHome?(): Promise<string>;
  ytmGetCollection?(browseId: string): Promise<string>;
  ytmGetArtistDiscography?(artistName: string): Promise<string>;
  ytmResolveStreamUrl?(videoId: string): Promise<string>;
  ytmResolveStreamWithMeta?(videoId: string): Promise<StreamResolveMeta>;
  ytmPrefetchStreamUrl?(videoId: string): Promise<boolean>;
  getDeviceVolume?(): Promise<number>;
  getAppVersionInfo?(): Promise<{
    versionName: string;
    versionCode: number;
    primaryAbi: string;
    is64Bit: boolean;
  }>;
  downloadAndInstallUpdate?(
    apkUrl: string,
    fileName: string
  ): Promise<{ status: 'installing' | 'need_install_permission'; apkPath: string }>;
  installDownloadedApk?(
    apkPath: string
  ): Promise<{ status: 'installing' | 'need_install_permission'; apkPath: string }>;
  addListener?(eventName: string): void;
  removeListeners?(count: number): void;
}

const NativeMod = NativeModules.YtmDownloader as NativeYtmDownloaderSpec | undefined;

export const isNativeDownloaderAvailable = Platform.OS === 'android' && !!NativeMod;

const emitter = isNativeDownloaderAvailable && NativeMod
  ? new NativeEventEmitter(NativeMod as any)
  : null;

export function subscribeDownloadProgress(
  listener: (event: DownloadProgressEvent) => void
): () => void {
  if (!emitter) return () => {};
  const sub = emitter.addListener('YtmDownloadProgress', (ev: unknown) =>
    listener(ev as DownloadProgressEvent)
  );
  return () => sub.remove();
}

export function subscribeDownloadFinished(
  listener: (event: { jobId: string; ok: boolean; message: string; count: number }) => void
): () => void {
  if (!emitter) return () => {};
  const sub = emitter.addListener('YtmDownloadFinished', (ev: any) =>
    listener({
      jobId: String(ev?.jobId || ''),
      ok: Boolean(ev?.ok),
      message: String(ev?.message || ''),
      count: Number(ev?.count || 0),
    })
  );
  return () => sub.remove();
}

export async function togglePauseDownloads(): Promise<boolean> {
  if (!NativeMod || !NativeMod.togglePauseDownloads) return false;
  try {
    return await NativeMod.togglePauseDownloads();
  } catch {
    return false;
  }
}

export async function cancelActiveDownloads(): Promise<boolean> {
  if (!NativeMod || !NativeMod.cancelDownloads) return false;
  try {
    return await NativeMod.cancelDownloads();
  } catch {
    return false;
  }
}

export async function getActiveDownloadState(): Promise<{
  isRunning: boolean;
  progress: number;
  line: string;
  status: string;
}> {
  if (!NativeMod || !NativeMod.getActiveDownloadState) {
    return { isRunning: false, progress: 0, line: '', status: 'idle' };
  }
  try {
    return await NativeMod.getActiveDownloadState();
  } catch {
    return { isRunning: false, progress: 0, line: '', status: 'idle' };
  }
}

export function subscribeDeviceVolume(listener: (volume: number) => void): () => void {
  if (!emitter) return () => {};
  const sub = emitter.addListener('YtmVolumeChanged', (ev: any) => {
    if (typeof ev?.volume === 'number') listener(ev.volume);
  });
  return () => sub.remove();
}

export async function getDeviceVolume(): Promise<number> {
  if (!NativeMod || !NativeMod.getDeviceVolume) return 0.75;
  try {
    return await NativeMod.getDeviceVolume();
  } catch {
    return 0.75;
  }
}

export async function initDownloaderEngine(): Promise<boolean> {
  if (!NativeMod) return false;
  return NativeMod.initEngine();
}

export async function updateYtDlpBinary(): Promise<string> {
  if (!NativeMod) return 'unavailable';
  return NativeMod.updateYtDlp();
}

export async function getMusicRootDir(): Promise<string> {
  if (!NativeMod) return '';
  return NativeMod.getMusicRootDir();
}

export function subscribeDownloadQueue(
  listener: (state: DownloadQueueState) => void
): () => void {
  if (!emitter) return () => {};
  const sub = emitter.addListener('YtmQueueChanged', (ev: any) => {
    listener({
      active: ev?.active || null,
      pending: Array.isArray(ev?.pending) ? ev.pending : [],
    });
  });
  return () => sub.remove();
}

export async function cancelQueuedDownload(jobId: string): Promise<boolean> {
  if (!NativeMod || !NativeMod.cancelQueuedJob) return false;
  try {
    return await NativeMod.cancelQueuedJob(jobId);
  } catch {
    return false;
  }
}

export async function getDownloadQueueState(): Promise<DownloadQueueState & {
  isRunning: boolean;
  isPaused?: boolean;
  progress: number;
  line: string;
  status: string;
}> {
  if (!NativeMod || !NativeMod.getDownloadQueueState) {
    return { active: null, pending: [], isRunning: false, progress: 0, line: '', status: 'idle' };
  }
  try {
    return await NativeMod.getDownloadQueueState();
  } catch {
    return { active: null, pending: [], isRunning: false, progress: 0, line: '', status: 'idle' };
  }
}

export async function downloadYouTubeUrl(
  url: string,
  folderName: string,
  isSingleTrack: boolean,
  format: 'm4a' | 'mp3' = 'm4a',
  existingTracksJson?: string
): Promise<DownloadResult> {
  if (!NativeMod) {
    throw new Error('Módulo nativo yt-dlp disponível apenas no APK Android compilado.');
  }
  return NativeMod.downloadUrl(
    url.trim(),
    folderName,
    isSingleTrack,
    format,
    existingTracksJson || ''
  );
}

export async function fetchPcPlaylists(serverUrl: string): Promise<PcPlaylistSummary[]> {
  if (!NativeMod) return [];
  return NativeMod.fetchPcLibrary(serverUrl.trim());
}

export async function syncPlaylistFromPc(
  serverUrl: string,
  playlistName: string = ''
): Promise<PcSyncResult> {
  if (!NativeMod) {
    throw new Error('Sincronização nativa disponível apenas no APK Android.');
  }
  return NativeMod.syncFromPc(serverUrl.trim(), playlistName);
}

export async function scanOnDeviceMusicFoldersFast(): Promise<
  { folderName: string; folderPath: string; sourceUrl?: string; tracks: DownloadedTrackResult[] }[]
> {
  if (!NativeMod || !NativeMod.scanLocalLibraryFast) return [];
  return NativeMod.scanLocalLibraryFast();
}

export async function scanOnDeviceMusicFolders(): Promise<
  { folderName: string; folderPath: string; sourceUrl?: string; tracks: DownloadedTrackResult[] }[]
> {
  if (!NativeMod) return [];
  return NativeMod.scanLocalLibrary();
}

export async function scanOnDeviceMusicFoldersIncremental(forceFull = false): Promise<{
  changed: boolean;
  scannedMs: number;
  totalFiles: number;
  cacheHits: number;
  newlyParsed: number;
  folders: { folderName: string; folderPath: string; sourceUrl?: string; tracks: DownloadedTrackResult[] }[];
}> {
  if (!NativeMod) {
    return { changed: false, scannedMs: 0, totalFiles: 0, cacheHits: 0, newlyParsed: 0, folders: [] };
  }
  if (NativeMod.scanLocalLibraryIncremental) {
    return NativeMod.scanLocalLibraryIncremental(forceFull);
  }
  const t0 = Date.now();
  const folders = await NativeMod.scanLocalLibrary();
  const totalFiles = folders.reduce((acc, f) => acc + f.tracks.length, 0);
  return {
    changed: true,
    scannedMs: Date.now() - t0,
    totalFiles,
    cacheHits: 0,
    newlyParsed: totalFiles,
    folders,
  };
}

export async function getNativePerformanceStats(): Promise<NativePerformanceStats | null> {
  if (!NativeMod || !NativeMod.getPerformanceStats) return null;
  try {
    return await NativeMod.getPerformanceStats();
  } catch {
    return null;
  }
}

export async function clearNativePerformanceCaches(): Promise<boolean> {
  if (!NativeMod || !NativeMod.clearPerformanceCaches) return false;
  try {
    return await NativeMod.clearPerformanceCaches();
  } catch {
    return false;
  }
}

export async function extractCoverColors(imageUri: string): Promise<ColorResult> {
  if (!NativeMod || !imageUri) {
    return { accent: [215, 85, 55], mirror: [210, 215, 225] };
  }
  try {
    return await NativeMod.extractColors(imageUri);
  } catch {
    return { accent: [215, 85, 55], mirror: [210, 215, 225] };
  }
}

export async function cropCoverToSquare(sourceUri: string, destFileName: string): Promise<string> {
  if (!NativeMod) return sourceUri;
  try {
    return await NativeMod.cropCoverToSquare(sourceUri, destFileName);
  } catch {
    return sourceUri;
  }
}

export async function createCollageCover(
  sourceUris: string[],
  destFileName: string
): Promise<string> {
  if (!NativeMod || !NativeMod.createCollageCover || sourceUris.length === 0) return '';
  try {
    return (await NativeMod.createCollageCover(sourceUris, destFileName)) || '';
  } catch {
    return '';
  }
}

export async function computeCoverHashesBatch(
  uris: string[]
): Promise<Record<string, string>> {
  if (!NativeMod || !NativeMod.computeCoverHashesBatch || uris.length === 0) return {};
  try {
    const res = await NativeMod.computeCoverHashesBatch(uris);
    return res && typeof res === 'object' ? res : {};
  } catch {
    return {};
  }
}

export interface AppVersionInfo {
  versionName: string;
  versionCode: number;
  primaryAbi: string;
  is64Bit: boolean;
}

export async function getAppVersionInfo(): Promise<AppVersionInfo> {
  if (!NativeMod || !NativeMod.getAppVersionInfo) {
    return { versionName: '1.10.0', versionCode: 29, primaryAbi: 'arm64-v8a', is64Bit: true };
  }
  try {
    return await NativeMod.getAppVersionInfo();
  } catch {
    return { versionName: '1.10.0', versionCode: 29, primaryAbi: 'arm64-v8a', is64Bit: true };
  }
}

export interface UpdateInstallResult {
  status: 'installing' | 'need_install_permission';
  apkPath: string;
}

export async function downloadAndInstallUpdate(
  apkUrl: string,
  fileName: string
): Promise<UpdateInstallResult> {
  if (!NativeMod || !NativeMod.downloadAndInstallUpdate) {
    throw new Error('Atualização automática disponível apenas no APK Android.');
  }
  return NativeMod.downloadAndInstallUpdate(apkUrl, fileName);
}

export async function installDownloadedApk(apkPath: string): Promise<UpdateInstallResult> {
  if (!NativeMod || !NativeMod.installDownloadedApk) {
    throw new Error('Instalador disponível apenas no APK Android.');
  }
  return NativeMod.installDownloadedApk(apkPath);
}

export async function fetchArtistPhoto(artistName: string): Promise<string> {
  if (!NativeMod || !NativeMod.fetchArtistPhoto) return '';
  try {
    return (await NativeMod.fetchArtistPhoto(artistName)) || '';
  } catch {
    return '';
  }
}

export async function shareAudioFile(audioUri: string, title: string): Promise<boolean> {
  if (!NativeMod || !NativeMod.shareAudioFile) return false;
  try {
    return await NativeMod.shareAudioFile(audioUri, title);
  } catch {
    return false;
  }
}

export async function shareMultipleAudioFiles(audioUris: string[], title: string): Promise<boolean> {
  if (!NativeMod || !NativeMod.shareMultipleAudioFiles || audioUris.length === 0) return false;
  try {
    return await NativeMod.shareMultipleAudioFiles(audioUris, title);
  } catch {
    return false;
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (!NativeMod || !NativeMod.copyToClipboard) return false;
  try {
    return await NativeMod.copyToClipboard(text);
  } catch {
    return false;
  }
}

export async function findYouTubeMusicLink(
  title: string,
  artist: string,
  durationSec = 0,
  audioUri = ''
): Promise<string> {
  if (!NativeMod || !NativeMod.findYouTubeMusicLink) return '';
  try {
    const res = await withTimeout(
      NativeMod.findYouTubeMusicLink(title, artist, durationSec || 0, audioUri || ''),
      12000,
      ''
    );
    return (res || '').trim();
  } catch {
    return '';
  }
}

export async function deleteAudioFile(audioUri: string): Promise<boolean> {
  if (!NativeMod || !NativeMod.deleteAudioFile) return false;
  try {
    return await NativeMod.deleteAudioFile(audioUri);
  } catch {
    return false;
  }
}

export async function savePlaylistSourceUrl(folderName: string, url: string): Promise<boolean> {
  if (!NativeMod || !NativeMod.savePlaylistSourceUrl) return false;
  try {
    return await NativeMod.savePlaylistSourceUrl(folderName, url);
  } catch {
    return false;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallbackValue?: T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (fallbackValue !== undefined) {
        resolve(fallbackValue);
      } else {
        reject(new Error('Tempo limite excedido ao conectar no YouTube Music.'));
      }
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        if (fallbackValue !== undefined) {
          resolve(fallbackValue);
        } else {
          reject(err);
        }
      }
    );
  });
}

export async function ytmSearch(
  query: string,
  filter: 'songs' | 'albums' | 'playlists' | 'artists' = 'songs'
): Promise<YtmExploreItem[]> {
  if (!NativeMod || !NativeMod.ytmSearch) return [];
  try {
    const raw = await withTimeout(NativeMod.ytmSearch(query.trim(), filter), 14000, '[]');
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function ytmGetSimilarSongs(videoId: string): Promise<YtmExploreItem[]> {
  if (!NativeMod || !NativeMod.ytmGetSimilarSongs || !videoId) return [];
  try {
    const raw = await NativeMod.ytmGetSimilarSongs(videoId);
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? (parsed as YtmExploreItem[]) : [];
  } catch {
    return [];
  }
}

export async function ytmGetHome(): Promise<YtmExploreSection[]> {
  if (!NativeMod || !NativeMod.ytmGetHome) return [];
  try {
    const raw = await withTimeout(NativeMod.ytmGetHome(), 15000, '[]');
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function ytmGetCollection(browseId: string): Promise<YtmCollectionDetail | null> {
  if (!NativeMod || !NativeMod.ytmGetCollection) return null;
  try {
    const raw = await NativeMod.ytmGetCollection(browseId.trim());
    if (!raw) return null;
    return JSON.parse(raw) as YtmCollectionDetail;
  } catch {
    return null;
  }
}

export async function ytmResolveStreamUrl(videoId: string): Promise<string> {
  if (!NativeMod || !NativeMod.ytmResolveStreamUrl) {
    throw new Error('Streaming online disponível apenas no APK Android.');
  }
  return withTimeout(NativeMod.ytmResolveStreamUrl(videoId.trim()), 35000);
}

export async function ytmResolveStreamWithMeta(videoId: string): Promise<StreamResolveMeta> {
  if (!NativeMod) {
    throw new Error('Streaming online disponível apenas no APK Android.');
  }
  if (NativeMod.ytmResolveStreamWithMeta) {
    return withTimeout(NativeMod.ytmResolveStreamWithMeta(videoId.trim()), 35000);
  }
  const t0 = Date.now();
  const url = await ytmResolveStreamUrl(videoId);
  return { url, ms: Date.now() - t0, source: 'fallback' };
}

export interface OfficialArtistRelease {
  browseId: string;
  title: string;
  kind: 'album' | 'single_ep';
  coverUrl?: string;
  trackTitles: string[];
}

export async function ytmGetArtistDiscography(artistName: string): Promise<OfficialArtistRelease[]> {
  if (!NativeMod || !NativeMod.ytmGetArtistDiscography) return [];
  const clean = artistName.trim();
  if (clean.length < 2) return [];
  try {
    const raw = await withTimeout(NativeMod.ytmGetArtistDiscography(clean), 12000, '[]');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfficialArtistRelease[]) : [];
  } catch {
    return [];
  }
}

export async function ytmPrefetchStreamUrl(videoId: string): Promise<boolean> {
  if (!NativeMod || !NativeMod.ytmPrefetchStreamUrl) return false;
  try {
    return await withTimeout(NativeMod.ytmPrefetchStreamUrl(videoId.trim()), 24000, false);
  } catch {
    return false;
  }
}


