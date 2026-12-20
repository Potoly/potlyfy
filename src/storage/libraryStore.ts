import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_SETTINGS,
  type Album,
  type AppSettings,
  type PlaybackHistoryEntry,
  type Track,
} from '../types/music';
import {
  scanOnDeviceMusicFolders,
  scanOnDeviceMusicFoldersFast,
  scanOnDeviceMusicFoldersIncremental,
} from '../native/YtmDownloader';

const KEY_ALBUMS = '@oneui_music_albums_v1';
const KEY_SETTINGS = '@oneui_music_settings_v1';
const KEY_DELETED = '@oneui_music_deleted_v1';
const KEY_LIBRARY_TRACKS = '@oneui_music_library_tracks_v1';
const KEY_HISTORY = '@oneui_music_history_v1';

export interface DeletedTombstones {
  folders: string[]; // lowercased folder/album names permanently hidden
  tracksByAlbum: Record<string, string[]>; // albumKey -> decoded file paths removed
}

const EMPTY_DELETED: DeletedTombstones = { folders: [], tracksByAlbum: {} };

export async function loadDeletedTombstones(): Promise<DeletedTombstones> {
  try {
    const raw = await AsyncStorage.getItem(KEY_DELETED);
    if (!raw) return { folders: [], tracksByAlbum: {} };
    const parsed = JSON.parse(raw);
    return {
      folders: Array.isArray(parsed?.folders) ? parsed.folders : [],
      tracksByAlbum: parsed?.tracksByAlbum && typeof parsed.tracksByAlbum === 'object' ? parsed.tracksByAlbum : {},
    };
  } catch {
    return { folders: [], tracksByAlbum: {} };
  }
}

export async function saveDeletedTombstones(data: DeletedTombstones): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY_DELETED, JSON.stringify(data));
  } catch {
    // ignore
  }
}

export async function markAlbumDeleted(albumTitle: string, albumId: string): Promise<void> {
  const cur = await loadDeletedTombstones();
  const keys = new Set(cur.folders);
  keys.add(albumTitle.trim().toLowerCase());
  if (albumId.startsWith('folder_')) {
    keys.add(albumId.slice('folder_'.length).trim().toLowerCase());
  }
  cur.folders = Array.from(keys);
  await saveDeletedTombstones(cur);
}

export async function unmarkAlbumDeleted(albumTitle: string): Promise<void> {
  const cur = await loadDeletedTombstones();
  const target = albumTitle.trim().toLowerCase();
  cur.folders = cur.folders.filter((f) => f !== target);
  await saveDeletedTombstones(cur);
}

export async function markTrackDeleted(albumTitle: string, albumId: string, audioUri: string): Promise<void> {
  const cur = await loadDeletedTombstones();
  const pathKey = safeDecodePathKey(audioUri);
  const albumKeys = [albumTitle.trim().toLowerCase()];
  if (albumId.startsWith('folder_')) {
    albumKeys.push(albumId.slice('folder_'.length).trim().toLowerCase());
  }
  for (const ak of albumKeys) {
    const list = new Set(cur.tracksByAlbum[ak] || []);
    list.add(pathKey);
    cur.tracksByAlbum[ak] = Array.from(list);
  }
  await saveDeletedTombstones(cur);
}

export async function loadPersistedState(): Promise<{
  albums: Album[];
  settings: AppSettings;
  libraryTracks: Track[];
}> {
  try {
    const [rawAlbums, rawSettings, rawLib] = await Promise.all([
      AsyncStorage.getItem(KEY_ALBUMS),
      AsyncStorage.getItem(KEY_SETTINGS),
      AsyncStorage.getItem(KEY_LIBRARY_TRACKS),
    ]);
    const albums: Album[] = rawAlbums ? JSON.parse(rawAlbums) : [];
    const parsedSettings = rawSettings ? JSON.parse(rawSettings) : {};
    const settings: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...parsedSettings,
      lightTheme: false, // Light theme removed — always Dark Frosted Mode
      language: parsedSettings?.language === 'pt' ? 'pt' : 'en',
    };
    let libraryTracks: Track[] = rawLib ? JSON.parse(rawLib) : [];
    // Seed libraryTracks seamlessly on first upgrade from existing albums so nothing is ever lost
    if (!Array.isArray(libraryTracks) || libraryTracks.length === 0) {
      const seen = new Set<string>();
      const seeded: Track[] = [];
      for (const a of albums) {
        for (const t of a.tracks) {
          const k = safeDecodePathKey(t.audioUri);
          if (!seen.has(k)) {
            seen.add(k);
            seeded.push(t);
          }
        }
      }
      libraryTracks = seeded;
    }
    return { albums, settings, libraryTracks };
  } catch {
    return { albums: [], settings: DEFAULT_SETTINGS, libraryTracks: [] };
  }
}

export async function saveLibraryTracks(tracks: Track[]): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY_LIBRARY_TRACKS, JSON.stringify(tracks));
  } catch {
    // ignore storage errors
  }
}

export async function saveAlbums(albums: Album[]): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY_ALBUMS, JSON.stringify(albums));
  } catch {
    // ignore storage errors
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY_SETTINGS, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export async function loadPlaybackHistory(): Promise<PlaybackHistoryEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY_HISTORY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function savePlaybackHistory(entries: PlaybackHistoryEntry[]): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY_HISTORY, JSON.stringify(entries.slice(0, 200)));
  } catch {
    // ignore storage errors
  }
}

export function makeTrackId(audioUri: string): string {
  let hash = 0;
  for (let i = 0; i < audioUri.length; i++) {
    hash = (hash * 31 + audioUri.charCodeAt(i)) | 0;
  }
  return `trk_${Math.abs(hash).toString(36)}_${audioUri.length}`;
}

export function makeAlbumId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 32);
  return `alb_${slug || 'pl'}_${Date.now().toString(36)}`;
}

function safeDecodePathKey(uri: string): string {
  const raw = uri.replace(/^file:\/\//, '');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function normalizeFileUri(uri: string): string {
  if (!uri || !uri.startsWith('file://')) return uri;
  const decoded = safeDecodePathKey(uri);
  return 'file://' + decoded.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

function applyScannedFolders(
  existingAlbums: Album[],
  scanned: Awaited<ReturnType<typeof scanOnDeviceMusicFolders>>,
  deleted: DeletedTombstones = EMPTY_DELETED
): Album[] {
  if (!scanned || scanned.length === 0) return existingAlbums;

  const deletedFolderSet = new Set(deleted.folders.map((f) => f.toLowerCase()));

  const updated = existingAlbums.map((a) => ({
    ...a,
    tracks: [...a.tracks],
  }));

  for (const folder of scanned) {
    const folderKey = folder.folderName.trim().toLowerCase();
    // Skip any album/folder the user explicitly deleted!
    if (deletedFolderSet.has(folderKey)) continue;

    const deletedTrackSet = new Set(deleted.tracksByAlbum[folderKey] || []);

    let album = updated.find(
      (a) =>
        a.title.toLowerCase() === folderKey ||
        a.id === `folder_${folder.folderName}`
    );

    if (!album) {
      const firstValidTrack = folder.tracks.find(
        (t) => !deletedTrackSet.has(safeDecodePathKey(t.filePath)) && t.coverPath
      );
      album = {
        id: `folder_${folder.folderName}`,
        title: folder.folderName,
        coverUri: firstValidTrack?.coverPath || undefined,
        sourceUrl: folder.sourceUrl || undefined,
        tracks: [],
      };
      updated.push(album);
    } else if (!album.sourceUrl && folder.sourceUrl) {
      album.sourceUrl = folder.sourceUrl;
    }

    // Match by decoded filesystem path AND normalized title+artist so duplicate .mp3/.m4a copies never appear twice!
    const normDedupKey = (title: string, artist: string) =>
      `${title}|${artist}`
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9|]+/g, '');
    const existingMap = new Map(album.tracks.map((t) => [safeDecodePathKey(t.audioUri), t]));
    const existingMetaSet = new Set(album.tracks.map((t) => normDedupKey(t.title, t.artist)));
    for (const raw of folder.tracks) {
      const key = safeDecodePathKey(raw.filePath);
      // Skip any track the user explicitly removed from this playlist!
      if (deletedTrackSet.has(key)) continue;

      const prev = existingMap.get(key);
      if (prev) {
        // Always upgrade audioUri to the properly encoded Uri.fromFile() string (fixes %, #, ? in filenames like "100% gueto")
        prev.audioUri = raw.filePath;
        if (raw.coverPath) prev.coverUri = raw.coverPath;
        if ((!prev.artist || prev.artist === 'Artista desconhecido') && raw.artist && raw.artist !== 'Artista desconhecido') {
          prev.artist = raw.artist;
          if (raw.title) prev.title = raw.title;
        }
        if (raw.albumName) prev.albumName = raw.albumName;
        if (raw.coverHash) prev.coverHash = raw.coverHash;
        if (raw.youtubeUrl) prev.youtubeUrl = raw.youtubeUrl;
        if (!prev.durationSec && raw.durationSec) prev.durationSec = raw.durationSec;
        continue;
      }
      const metaKey = normDedupKey(raw.title || '', raw.artist || 'Artista desconhecido');
      if (raw.title && raw.title.length >= 3 && existingMetaSet.has(metaKey)) {
        continue;
      }
      const track: Track = {
        id: makeTrackId(key),
        title: raw.title,
        artist: raw.artist || 'Artista desconhecido',
        albumName: raw.albumName || undefined,
        coverHash: raw.coverHash || undefined,
        durationSec: raw.durationSec || 0,
        audioUri: raw.filePath,
        coverUri: raw.coverPath || undefined,
        youtubeUrl: raw.youtubeUrl || undefined,
        addedAt: Date.now(),
      };
      album.tracks.push(track);
      existingMap.set(key, track);
      existingMetaSet.add(metaKey);
    }

    if (!album.coverUri) {
      const foundCover = album.tracks.find((t) => t.coverUri)?.coverUri;
      if (foundCover) album.coverUri = foundCover;
    }
  }

  return updated;
}

/**
 * Builds the complete device-wide libraryTracks list from EVERY audio file on disk
 * (even files removed from playlists or inside deleted playlist folders — so songs NEVER
 * disappear from "Músicas" or "Cantores" unless physically deleted from the device!).
 */
function applyScannedLibraryTracks(
  existingLibrary: Track[],
  existingAlbums: Album[],
  scanned: Awaited<ReturnType<typeof scanOnDeviceMusicFolders>>
): Track[] {
  const byPath = new Map<string, Track>();
  for (const t of existingLibrary) {
    byPath.set(safeDecodePathKey(t.audioUri), { ...t });
  }
  for (const a of existingAlbums) {
    for (const t of a.tracks) {
      const k = safeDecodePathKey(t.audioUri);
      if (!byPath.has(k)) byPath.set(k, { ...t });
    }
  }

  if (!scanned || scanned.length === 0) {
    return Array.from(byPath.values());
  }

  const diskPaths = new Set<string>();
  for (const folder of scanned) {
    for (const raw of folder.tracks) {
      const key = safeDecodePathKey(raw.filePath);
      diskPaths.add(key);
      const prev = byPath.get(key);
      if (prev) {
        prev.audioUri = raw.filePath;
        if (raw.coverPath) prev.coverUri = raw.coverPath;
        if (
          (!prev.artist || prev.artist === 'Artista desconhecido') &&
          raw.artist &&
          raw.artist !== 'Artista desconhecido'
        ) {
          prev.artist = raw.artist;
          if (raw.title) prev.title = raw.title;
        }
        if (raw.albumName) prev.albumName = raw.albumName;
        if (raw.coverHash) prev.coverHash = raw.coverHash;
        if (raw.youtubeUrl) prev.youtubeUrl = raw.youtubeUrl;
        if (!prev.durationSec && raw.durationSec) prev.durationSec = raw.durationSec;
      } else {
        byPath.set(key, {
          id: makeTrackId(key),
          title: raw.title,
          artist: raw.artist || 'Artista desconhecido',
          albumName: raw.albumName || undefined,
          coverHash: raw.coverHash || undefined,
          durationSec: raw.durationSec || 0,
          audioUri: raw.filePath,
          coverUri: raw.coverPath || undefined,
          youtubeUrl: raw.youtubeUrl || undefined,
          addedAt: Date.now(),
        });
      }
    }
  }

  // Prune entries whose underlying managed file was physically deleted on disk
  const result: Track[] = [];
  for (const [pathKey, tr] of byPath.entries()) {
    const isManagedPath =
      pathKey.includes('/YtmPlaylists/') || pathKey.includes('/OneUIMusic/');
    if (isManagedPath && !diskPaths.has(pathKey)) {
      continue;
    }
    result.push(tr);
  }
  return result;
}

export async function mergeOnDeviceLibraryFast(existingAlbums: Album[]): Promise<Album[]> {
  const [scanned, deleted] = await Promise.all([
    scanOnDeviceMusicFoldersFast(),
    loadDeletedTombstones(),
  ]);
  return applyScannedFolders(existingAlbums, scanned, deleted);
}

/**
 * Merges on-device music folders (scanned natively from Android Music/YtmPlaylists & Music/OneUIMusic)
 * with persisted user albums (preserving custom names, pins, disabled tracks, custom covers, lastPlayedAt,
 * and permanently respecting deleted albums/tracks) AND keeps all device songs in libraryTracks.
 */
export async function mergeOnDeviceLibrary(
  existingAlbums: Album[],
  existingLibrary: Track[] = []
): Promise<{ albums: Album[]; libraryTracks: Track[] }> {
  const [scanned, deleted] = await Promise.all([
    scanOnDeviceMusicFolders(),
    loadDeletedTombstones(),
  ]);
  const albums = applyScannedFolders(existingAlbums, scanned, deleted);
  const libraryTracks = applyScannedLibraryTracks(existingLibrary, albums, scanned);
  return { albums, libraryTracks };
}

/**
 * Incremental boot sync (~15ms when 0 files changed):
 * Skips MediaMetadataRetriever, bridge transfer, and React re-renders completely when nothing changed on disk!
 */
export async function mergeOnDeviceLibraryIncremental(
  existingAlbums: Album[],
  forceFull = false,
  existingLibrary: Track[] = []
): Promise<{
  albums: Album[];
  libraryTracks: Track[];
  changed: boolean;
  scannedMs: number;
  totalFiles: number;
  cacheHits: number;
  newlyParsed: number;
}> {
  const [res, deleted] = await Promise.all([
    scanOnDeviceMusicFoldersIncremental(forceFull),
    loadDeletedTombstones(),
  ]);
  if (!res.changed && existingAlbums.length > 0 && existingLibrary.length > 0) {
    return {
      albums: existingAlbums,
      libraryTracks: existingLibrary,
      changed: false,
      scannedMs: res.scannedMs,
      totalFiles: res.totalFiles,
      cacheHits: res.cacheHits,
      newlyParsed: res.newlyParsed,
    };
  }
  const merged = applyScannedFolders(existingAlbums, res.folders, deleted);
  const libraryTracks = applyScannedLibraryTracks(existingLibrary, merged, res.folders);
  return {
    albums: merged,
    libraryTracks,
    changed: true,
    scannedMs: res.scannedMs,
    totalFiles: res.totalFiles,
    cacheHits: res.cacheHits,
    newlyParsed: res.newlyParsed,
  };
}

export async function getStorageSizeKb(): Promise<number> {
  try {
    const [a, s, d] = await Promise.all([
      AsyncStorage.getItem(KEY_ALBUMS),
      AsyncStorage.getItem(KEY_SETTINGS),
      AsyncStorage.getItem(KEY_DELETED),
    ]);
    const totalBytes = (a?.length || 0) + (s?.length || 0) + (d?.length || 0);
    return Math.round((totalBytes / 1024) * 10) / 10;
  } catch {
    return 0;
  }
}
