import type { Album, Track } from '../types/music';
import { normalizeArtistKey, splitTrackArtists } from './artistParser';
import { tr } from '../i18n/translations';

export interface DuplicateTrackEntry {
  track: Track;
  score: number;
  isRecommendedKeep: boolean;
  folderName: string;
  extension: string;
  playlistNames: string[];
}

export interface DuplicateTrackGroup {
  id: string;
  reason: string;
  entries: DuplicateTrackEntry[];
  recommendedKeepUri: string;
}

function stripAccents(s: string): string {
  try {
    return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  } catch {
    return s;
  }
}

function extractYoutubeVideoId(url?: string): string {
  if (!url) return '';
  const m = url.match(/(?:v=|youtu\.be\/|\/shorts\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : '';
}

function normalizeTitleForDup(rawTitle: string): string {
  if (!rawTitle) return '';
  let s = stripAccents(rawTitle).toLowerCase();
  // Strip leading track numbers ("5. ", "07 - ")
  s = s.replace(/^\s*\d{1,2}\s*[.\-)]\s*/, '');
  // If "Artist - Song Title", use the Song Title part
  const dashIdx = s.search(/\s[-–—]\s/);
  if (dashIdx > 0 && dashIdx + 3 < s.length) {
    const right = s.slice(dashIdx + 3).trim();
    if (right.length >= 2) s = right;
  }
  // Strip YouTube / Visualizer / Official Video / feat / Mixtape / Prod noise
  s = s.replace(
    /\s*[\(\[][^\)\]]*(?:visualizer|video|oficial|official|audio|lyric|clipe|prod\.?|feat\.?|ft\.?|part\.?|mixtape|explicit|hd|4k|hq)[^\)\]]*[\)\]]/gi,
    ''
  );
  s = s.replace(/\s+(?:feat\.?|ft\.?|featuring|part\.?)\s+.*$/i, '');
  s = s.replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

function hexHamming(h1?: string, h2?: string): number {
  if (!h1 || !h2 || h1.length !== 16 || h2.length !== 16) return 64;
  if (h1 === h2) return 0;
  let dist = 0;
  for (let i = 0; i < 16; i += 4) {
    const v1 = parseInt(h1.slice(i, i + 4), 16);
    const v2 = parseInt(h2.slice(i, i + 4), 16);
    let x = (v1 ^ v2) & 0xffff;
    while (x !== 0) {
      x &= x - 1;
      dist++;
    }
  }
  return dist;
}

function decodePath(uri: string): string {
  const raw = uri.replace(/^file:\/\//, '');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function parseFolderAndExt(audioUri: string): { folderName: string; extension: string } {
  const decoded = decodePath(audioUri);
  const parts = decoded.split('/').filter(Boolean);
  const file = parts[parts.length - 1] || '';
  const folderName = parts.length >= 2 ? parts[parts.length - 2] : tr('library');
  const dot = file.lastIndexOf('.');
  const extension = dot > 0 ? file.slice(dot + 1).toUpperCase() : 'AUDIO';
  return { folderName, extension };
}

function durationsCompatible(a: number, b: number, maxDiffSec: number): boolean {
  if (!a || !b || a <= 0 || b <= 0) return true;
  return Math.abs(a - b) <= maxDiffSec;
}

function artistsOverlap(aKeys: Set<string>, bKeys: Set<string>): boolean {
  if (aKeys.size === 0 || bKeys.size === 0) return true;
  for (const k of aKeys) {
    if (bKeys.has(k)) return true;
  }
  return false;
}

function scoreTrackQuality(track: Track, ext: string, playlistCount: number): number {
  let score = 0;
  if (track.coverUri) score += 3;
  if (track.artist && track.artist.toLowerCase() !== 'artista desconhecido') score += 3;
  if (track.albumName) score += 2;
  if (track.youtubeUrl) score += 2;
  if (!/\((?:oficial|official|visualizer|video|clipe)/i.test(track.title)) score += 2;
  if (ext === 'M4A' || ext === 'FLAC') score += 1;
  score += Math.min(3, playlistCount);
  return score;
}

/**
 * Finds both obvious AND disguised duplicate tracks across the entire device library
 * (e.g., different folders, MP3 vs M4A, "(Oficial Visualizer)" vs clean title, same YouTube video ID).
 */
export function findDuplicateTrackGroups(
  tracks: Track[],
  albums: Album[]
): DuplicateTrackGroup[] {
  const n = tracks.length;
  if (n < 2) return [];

  // Map decoded path -> playlist titles referencing this copy
  const playlistsByPath = new Map<string, string[]>();
  for (const alb of albums) {
    for (const tr of alb.tracks) {
      const key = decodePath(tr.audioUri);
      const list = playlistsByPath.get(key) || [];
      if (!list.includes(alb.title)) list.push(alb.title);
      playlistsByPath.set(key, list);
    }
  }

  const normTitles = tracks.map((t) => normalizeTitleForDup(t.title));
  const ytIds = tracks.map((t) => extractYoutubeVideoId(t.youtubeUrl));
  const artistSets = tracks.map((t) => {
    const raw = (t.artist || '').trim();
    if (!raw || raw.toLowerCase() === 'artista desconhecido') return new Set<string>();
    const parts = splitTrackArtists(raw);
    return new Set(parts.map((p) => normalizeArtistKey(p)).filter(Boolean));
  });

  const parent = Array.from({ length: n }, (_, i) => i);
  const reasons = new Map<number, string>();
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a: number, b: number, reason: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      parent[rb] = ra;
      if (!reasons.has(ra)) reasons.set(ra, reason);
    }
  };

  // Pass 1 (O(N)): Exact same YouTube video ID
  const byYtId = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const id = ytIds[i];
    if (!id) continue;
    const first = byYtId.get(id);
    if (first !== undefined) {
      union(first, i, tr('dupReasonYtLink'));
    } else {
      byYtId.set(id, i);
    }
  }

  // Pass 2 (O(N) bucketed by normalized title): catches MP3 vs M4A, Visualizer vs Studio, different folders
  const byTitle = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const nt = normTitles[i];
    if (nt.length < 2) continue;
    let bucket = byTitle.get(nt);
    if (!bucket) {
      bucket = [];
      byTitle.set(nt, bucket);
    }
    bucket.push(i);
  }

  for (const bucket of byTitle.values()) {
    if (bucket.length < 2) continue;
    for (let aIdx = 0; aIdx < bucket.length; aIdx++) {
      const i = bucket[aIdx];
      for (let bIdx = aIdx + 1; bIdx < bucket.length; bIdx++) {
        const j = bucket[bIdx];
        if (find(i) === find(j)) continue;
        const ti = tracks[i];
        const tj = tracks[j];

        const sameArtist = artistsOverlap(artistSets[i], artistSets[j]);
        const sameCover =
          Boolean(ti.coverHash && tj.coverHash && hexHamming(ti.coverHash, tj.coverHash) <= 12);

        if (sameArtist && durationsCompatible(ti.durationSec, tj.durationSec, 8)) {
          union(i, j, tr('dupReasonTitleArtist'));
        } else if (sameCover && durationsCompatible(ti.durationSec, tj.durationSec, 6)) {
          union(i, j, tr('dupReasonTitleCover'));
        } else if (
          normTitles[i].length >= 5 &&
          ti.durationSec > 10 &&
          tj.durationSec > 10 &&
          Math.abs(ti.durationSec - tj.durationSec) <= 2.5
        ) {
          union(i, j, tr('dupReasonTitleDur'));
        }
      }
    }
  }

  const groupsMap = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let list = groupsMap.get(r);
    if (!list) {
      list = [];
      groupsMap.set(r, list);
    }
    list.push(i);
  }

  const out: DuplicateTrackGroup[] = [];
  let seq = 0;
  for (const [root, idxs] of groupsMap.entries()) {
    if (idxs.length < 2) continue;

    const entries: DuplicateTrackEntry[] = idxs.map((idx) => {
      const tr = tracks[idx];
      const { folderName, extension } = parseFolderAndExt(tr.audioUri);
      const playlistNames = playlistsByPath.get(decodePath(tr.audioUri)) || [];
      const score = scoreTrackQuality(tr, extension, playlistNames.length);
      return {
        track: tr,
        score,
        isRecommendedKeep: false,
        folderName,
        extension,
        playlistNames,
      };
    });

    entries.sort((a, b) => b.score - a.score);
    entries[0].isRecommendedKeep = true;

    out.push({
      id: `dup_${seq++}_${entries[0].track.id}`,
      reason: reasons.get(root) || tr('dupReasonGeneric'),
      entries,
      recommendedKeepUri: entries[0].track.audioUri,
    });
  }

  out.sort((a, b) => b.entries.length - a.entries.length);
  return out;
}
