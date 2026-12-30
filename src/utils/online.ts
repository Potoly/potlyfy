import { NativeModules } from 'react-native';
import type { Album, Track, YtmCollectionDetail, YtmExploreItem } from '../types/music';
import { ytmGetCollection } from '../native/YtmDownloader';
import { tr } from '../i18n/translations';
import { extractFeaturedArtistsFromTitle, normalizeArtistKey, splitTrackArtists } from './artistParser';

const spotify =
  /^(?:https?:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?(?:album|playlist)\/\w+|spotify:(?:album|playlist):\w+|https:\/\/spotify\.link\/\w+)/i;
const browse = (url: string) =>
  url.match(/\/browse\/([\w-]+)/)?.[1] ||
  (url.match(/[?&]list=([\w-]+)/)?.[1] ? 'VL' + url.match(/[?&]list=([\w-]+)/)![1] : '');
export const isCollection = (url: string) => spotify.test(url) || !!browse(url);
export const videoOf = (t: Track) => t.onlineVideoId || t.youtubeUrl?.match(/[?&]v=([\w-]+)/)?.[1];
export const watch = (videoId: string) => 'https://music.youtube.com/watch?v=' + videoId;
export async function videoFor(track: Track): Promise<string> {
  const id =
    videoOf(track) ||
    (await NativeModules.YtmDownloader.matchSong(track.title, track.artist, track.durationSec));
  if (!id) throw Error(tr('noMatch'));
  return id;
}
export function onlineTrack(item: YtmExploreItem): Track {
  const id = item.videoId ? 'ytm_' + item.videoId : 'spotify_' + item.spotifyId;
  return {
    id,
    title: item.title,
    artist: item.artist,
    durationSec: item.durationSec || 0,
    audioUri: 'potlyfy://' + id,
    coverUri: item.thumbnailUrl,
    isOnline: true,
    addedAt: Date.now(),
    onlineVideoId: item.videoId,
    spotifyId: item.spotifyId,
    youtubeUrl: item.videoId ? watch(item.videoId) : undefined,
  };
}
export async function collection(
  url: string,
  name?: string,
  detail?: YtmCollectionDetail
): Promise<Album> {
  const sp = spotify.test(url);
  const key = sp ? url.split('?')[0] : browse(url);
  const data: YtmCollectionDetail | null =
    detail ||
    (sp
      ? JSON.parse(await NativeModules.YtmDownloader.spotifyCollection(key))
      : await ytmGetCollection(key));
  const songs = data?.tracks.filter((x) => x.videoId || x.spotifyId) || [];
  if (!data || !songs.length) throw Error(tr('importFailed'));
  return {
    id: 'remote_' + (data.browseId || key),
    online: true,
    sourceUrl: data.sourceUrl || url,
    title: name?.trim() || data.title,
    coverUri: data.thumbnailUrl || songs[0].thumbnailUrl,
    tracks: [
      ...new Map(
        songs.map((item) => {
          const song = onlineTrack(item);
          return [song.id, song] as const;
        })
      ).values(),
    ],
  };
}

function stripAccents(s: string): string {
  try {
    return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  } catch {
    return s;
  }
}

const TITLE_NOISE_BRACKET_RE =
  /\s*[\(\[][^\)\]]*(?:official|oficial|video|visualizer|audio|lyric|lyrics|clipe|ao vivo|live|hd|4k|hq|prod\.?|feat\.?|ft\.?|featuring|part\.?|explicit|clean|bonus|mixtape)[^\)\]]*[\)\]]/gi;

/**
 * Produces normalized candidate titles so variations like
 * "Se eu não lembrar (Marina Sena, Bk)", "BK e Marina Sena - Se eu não lembrar",
 * and "01 - Se eu não lembrar (Oficial Visualizer)" all share a matching core key.
 */
export function normalizeTrackTitleCandidates(rawTitle: string): string[] {
  if (!rawTitle) return [];
  const base = stripAccents(rawTitle)
    .toLowerCase()
    .replace(/^\s*\d{1,3}\s*[.\-)]\s*/, '')
    .trim();

  const variants = new Set<string>();
  const cleanVariant = (s: string) =>
    s
      .replace(TITLE_NOISE_BRACKET_RE, '')
      .replace(/\s+(?:feat\.?|ft\.?|featuring|part\.?)\s+.*$/i, '')
      .replace(/[^a-z0-9]+/g, '')
      .trim();

  const fullClean = cleanVariant(base);
  if (fullClean.length >= 2) variants.add(fullClean);

  // Also strip ANY parenthetical/bracketed suffix (handles "(Marina Sena, Bk)"!)
  const noParens = base
    .replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '')
    .replace(/\s+(?:feat\.?|ft\.?|featuring|part\.?)\s+.*$/i, '')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
  if (noParens.length >= 2) variants.add(noParens);

  // If formatted as "Artist - Song", also add the Song side
  const dashIdx = base.search(/\s[-–—]\s/);
  if (dashIdx > 0 && dashIdx + 3 < base.length) {
    const right = base.slice(dashIdx + 3).trim();
    const rightClean = cleanVariant(right);
    if (rightClean.length >= 2) variants.add(rightClean);
    const rightNoParens = right
      .replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '')
      .replace(/[^a-z0-9]+/g, '')
      .trim();
    if (rightNoParens.length >= 2) variants.add(rightNoParens);
  }

  return Array.from(variants);
}

/**
 * Extracts normalized artist keys from artist field + any parenthetical/feat. credits in the title.
 */
export function extractTrackArtistKeysForMatch(rawArtist: string, rawTitle?: string): Set<string> {
  const keys = new Set<string>();
  const addFrom = (str: string) => {
    if (!str) return;
    for (const part of splitTrackArtists(str)) {
      const k = normalizeArtistKey(part).replace(/[^a-z0-9]+/g, '');
      if (k && k !== 'artistadesconhecido' && k !== 'unknownartist' && k.length >= 2) {
        keys.add(k);
      }
    }
  };
  addFrom(rawArtist);
  if (rawTitle) {
    for (const feat of extractFeaturedArtistsFromTitle(rawTitle)) {
      addFrom(feat);
    }
    // Also inspect short parentheticals like "(Marina Sena, Bk)"
    const parenRe = /[\(\[]([^\)\]]{2,70})[\)\]]/g;
    let m: RegExpExecArray | null;
    while ((m = parenRe.exec(rawTitle)) !== null) {
      if (m[1].includes(',') || /\s(?:e|&|and)\s/i.test(m[1])) {
        addFrom(m[1]);
      }
    }
  }
  return keys;
}

function artistsOverlapForMatch(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || b.size === 0) return true;
  for (const ka of a) {
    if (b.has(ka)) return true;
  }
  return false;
}

export interface DownloadedTrackIndex {
  byVideoId: Map<string, Track>;
  byTitleKey: Map<string, { track: Track; artistKeys: Set<string> }[]>;
}

export function buildDownloadedTrackIndex(files: Track[]): DownloadedTrackIndex {
  const byVideoId = new Map<string, Track>();
  const byTitleKey = new Map<string, { track: Track; artistKeys: Set<string> }[]>();
  for (const local of files) {
    if (local.isOnline) continue;
    const vid = videoOf(local);
    if (vid) byVideoId.set(vid, local);
    const artistKeys = extractTrackArtistKeysForMatch(local.artist || '', local.title || '');
    const titleKeys = normalizeTrackTitleCandidates(local.title || '');
    for (const tk of titleKeys) {
      let bucket = byTitleKey.get(tk);
      if (!bucket) {
        bucket = [];
        byTitleKey.set(tk, bucket);
      }
      bucket.push({ track: local, artistKeys });
    }
  }
  return { byVideoId, byTitleKey };
}

export function findLocalMatch(
  candidate: { title: string; artist: string; videoId?: string; durationSec?: number },
  index: DownloadedTrackIndex
): Track | null {
  if (candidate.videoId) {
    const exact = index.byVideoId.get(candidate.videoId);
    if (exact) return exact;
  }
  const titleKeys = normalizeTrackTitleCandidates(candidate.title || '');
  if (!titleKeys.length) return null;
  const candArtists = extractTrackArtistKeysForMatch(candidate.artist || '', candidate.title || '');
  const candDur = candidate.durationSec || 0;

  for (const tk of titleKeys) {
    const bucket = index.byTitleKey.get(tk);
    if (!bucket) continue;
    for (const entry of bucket) {
      const local = entry.track;
      const localDur = local.durationSec || 0;
      const durOk =
        !(localDur > 10 && candDur > 10) || Math.abs(localDur - candDur) <= 12;
      if (!durOk) continue;
      if (artistsOverlapForMatch(candArtists, entry.artistKeys)) {
        return local;
      }
    }
  }
  return null;
}

const meta = (t: Track) =>
  [t.title, t.artist].map((v) => (v || '').trim().normalize('NFKC').toLowerCase()).join('|');

export function linkLocal(albums: Album[], files: Track[]) {
  const index = buildDownloadedTrackIndex(files);
  return albums.map((album) => {
    if (!album.tracks.some((t) => t.isOnline)) return album;
    const seen = new Set<string>();
    const tracks = album.tracks
      .map((t) => {
        if (!t.isOnline) return t;
        const local = findLocalMatch(
          {
            title: t.title,
            artist: t.artist,
            videoId: videoOf(t),
            durationSec: t.durationSec,
          },
          index
        );
        if (!local) return t;
        return {
          ...t,
          isOnline: false,
          audioUri: local.audioUri,
          coverUri: local.coverUri || t.coverUri,
          youtubeUrl: local.youtubeUrl || t.youtubeUrl,
          durationSec: local.durationSec || t.durationSec,
        };
      })
      .filter((t) => !seen.has(t.audioUri) && !!seen.add(t.audioUri));
    return {
      ...album,
      tracks,
      coverUri:
        tracks.every((t) => !t.isOnline) && album.coverUri?.startsWith('http')
          ? tracks[0]?.coverUri || album.coverUri
          : album.coverUri,
    };
  });
}
export function mergeOnline(previous: Album[], next: Album, files: Track[], into?: string): Album[] {
  const old = previous.find((a) =>
    into ? a.id === into : a.id === next.id || (!!next.sourceUrl && a.sourceUrl === next.sourceUrl)
  );
  if (!old) {
    const merged = linkLocal([{ ...next, online: true }], files)[0];
    return [merged, ...previous];
  }
  if (into) {
    // Appending a collection into an existing user playlist: keep existing order first, then append YouTube order
    const byKey = new Map<string, Track>();
    for (const t of old.tracks) byKey.set(videoOf(t) || t.id, t);
    const ordered: Track[] = [...old.tracks];
    for (const t of next.tracks) {
      const k = videoOf(t) || t.id;
      if (!byKey.has(k)) {
        byKey.set(k, t);
        ordered.push(t);
      }
    }
    const merged = linkLocal([{ ...next, ...old, online: true, tracks: ordered }], files)[0];
    return previous.map((a) => (a.id === old.id ? merged : a));
  }
  // Importing or refreshing a YouTube/Spotify playlist: preserve exact YouTube/source track order!
  const oldByVid = new Map<string, Track>();
  const oldById = new Map<string, Track>();
  const oldByMeta = new Map<string, Track>();
  for (const t of old.tracks) {
    const vid = videoOf(t);
    if (vid) oldByVid.set(vid, t);
    oldById.set(t.id, t);
    oldByMeta.set(meta(t), t);
  }
  const usedOld = new Set<Track>();
  const ordered: Track[] = [];
  for (const t of next.tracks) {
    const matched = oldByVid.get(videoOf(t) || '') || oldById.get(t.id) || oldByMeta.get(meta(t));
    if (matched && !usedOld.has(matched)) {
      usedOld.add(matched);
      ordered.push(matched.isOnline ? { ...matched, ...t } : matched);
    } else {
      ordered.push(t);
    }
  }
  for (const t of old.tracks) {
    if (!usedOld.has(t)) ordered.push(t);
  }
  const merged = linkLocal([{ ...next, ...old, online: true, tracks: ordered }], files)[0];
  return previous.map((a) => (a.id === old.id ? merged : a));
}
