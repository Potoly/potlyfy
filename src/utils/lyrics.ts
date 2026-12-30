import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, NativeModules } from 'react-native';
import type { Track } from '../types/music';
import { diagnostic } from './diagnostics';

export type Lyric = { text: string; time?: number };
export type Lyrics = { synced: boolean; source?: 'lrclib' | 'ytm'; lines: Lyric[] };

const memCache = new Map<string, Lyrics | null>();
const inflight = new Map<string, Promise<Lyrics | null>>();

export function parseLrc(raw: string): Lyric[] {
  const lines: { text: string; time: number }[] = [];
  const adjustment = Number(raw.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] ?? 0) / 1000;
  for (const row of raw.split(/\r?\n/)) {
    const stamps = /\[(\d+):([0-5]\d)(?:[.:](\d+))?\]/g;
    const text = row.replace(stamps, '').trim();
    if (!text) continue;
    for (const [, m, s, f] of row.matchAll(stamps)) {
      lines.push({ text, time: +m * 60 + +s + Number('0.' + (f || '0')) - adjustment });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

type Match = {
  syncedLyrics?: string;
  plainLyrics?: string;
  duration?: number;
  trackName?: string;
  artistName?: string;
};

const normalize = (s = '') =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

function cleanSongTitle(raw: string): { title: string; inferredArtist?: string } {
  let s = (raw || '')
    .replace(/^\s*\d{1,3}\s*[-–—.)]\s*/, '')
    .replace(
      /\s*[\(\[][^)\]]*(?:official|oficial|video|vídeo|visualizer|audio|áudio|lyric|letra|clipe|hd|4k|prod\.?|feat\.?|ft\.?|part\.?|remaster|ao vivo|live|explicit|vers[aã]o|sped up|slowed|remix)[^)\]]*[\)\]]/gi,
      ' '
    )
    .replace(/\s+(?:feat\.?|ft\.?|part\.?|prod\.?)\s+.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  let inferredArtist: string | undefined;
  const parts = s.split(/\s+[-–—]\s+/);
  if (parts.length >= 2 && parts[0].length >= 2 && parts[1].length >= 2) {
    inferredArtist = parts[0].trim();
    s = parts.slice(1).join(' - ').trim();
  }
  return { title: s || raw.trim(), inferredArtist };
}

function cleanPrimaryArtist(raw: string): string {
  return (raw || '')
    .split(/•|·/)[0]
    .replace(/\s*-\s*Topic\s*$/i, '')
    .split(/,\s*|\s*&\s*|\s*\/\s*|\s+x\s+|\s+e\s+|\s+feat\.?\s+|\s+ft\.?\s+|\s+part\.?\s+/i)[0]
    .trim();
}

export const lyricKey = (t: Track) =>
  'lyrics:v3:' + JSON.stringify([t.title, t.artist, t.albumName, Math.round(t.durationSec || 0)]);

export function peekCachedLyrics(track: Track | null | undefined): Lyrics | null | undefined {
  if (!track) return undefined;
  const key = lyricKey(track);
  return memCache.has(key) ? memCache.get(key) : undefined;
}

async function lookup(path: string, signal?: AbortSignal): Promise<Match[]> {
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  signal?.addEventListener('abort', stop);
  const timer = setTimeout(stop, 5000);
  try {
    const res = await fetch('https://lrclib.net/api/' + path, {
      headers: { 'User-Agent': 'Potlyfy/1.10.0 (https://github.com/Potoly/potlyfy)' },
      signal: ctrl.signal,
    });
    if (!res.ok) {
      if (res.status !== 404) diagnostic('lyrics', 'LRCLIB HTTP ' + res.status);
      return [];
    }
    const data = await res.json();
    return Array.isArray(data) ? data : [data];
  } catch (e) {
    if (!signal?.aborted) diagnostic('lyrics', e);
    return [];
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

function titleMatches(matchName: string | undefined, targetTitle: string): boolean {
  const a = normalize(cleanSongTitle(matchName || '').title);
  const b = normalize(targetTitle);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a))) return true;
  return false;
}

function artistMatches(matchArtist: string | undefined, candidates: string[]): boolean {
  const normMatch = normalize(matchArtist || '');
  if (!normMatch) return false;
  for (const cand of candidates) {
    const n = normalize(cand);
    if (n.length >= 2 && (normMatch.includes(n) || n.includes(normMatch))) return true;
  }
  return false;
}

async function fetchLyricsCore(track: Track, signal?: AbortSignal): Promise<Lyrics | null> {
  const key = lyricKey(track);
  if (memCache.has(key)) return memCache.get(key) ?? null;

  try {
    const cached = JSON.parse((await AsyncStorage.getItem(key)) || 'null');
    if (cached?.lines?.length) {
      memCache.set(key, cached);
      return cached;
    }
  } catch (e) {
    diagnostic('lyrics', e);
  }

  const active = () => !signal?.aborted && AppState.currentState === 'active';
  const cleaned = cleanSongTitle(track.title);
  const primaryArtist = cleanPrimaryArtist(track.artist);
  const artistCandidates = [primaryArtist, cleaned.inferredArtist || ''].filter((v) => v.length >= 2);
  const bestArtist = primaryArtist || cleaned.inferredArtist || track.artist;
  const dur = Math.round(track.durationSec || 0);

  // Desktop-grade multi-rung LRCLIB search: exact /get -> structured /search -> open ?q= search (strongly prefers synced LRC!)
  const paths: { url: string; relaxArtist: boolean }[] = [
    {
      url:
        'get?track_name=' +
        encodeURIComponent(cleaned.title) +
        '&artist_name=' +
        encodeURIComponent(bestArtist) +
        (track.albumName ? '&album_name=' + encodeURIComponent(track.albumName) : '') +
        (dur > 0 ? '&duration=' + dur : ''),
      relaxArtist: false,
    },
    {
      url:
        'search?track_name=' +
        encodeURIComponent(cleaned.title) +
        '&artist_name=' +
        encodeURIComponent(bestArtist),
      relaxArtist: false,
    },
    {
      url:
        'search?q=' +
        encodeURIComponent(bestArtist ? `${cleaned.title} ${bestArtist}` : cleaned.title),
      relaxArtist: true,
    },
  ];

  if (cleaned.inferredArtist && normalize(cleaned.inferredArtist) !== normalize(bestArtist)) {
    paths.push({
      url: 'search?q=' + encodeURIComponent(`${cleaned.title} ${cleaned.inferredArtist}`),
      relaxArtist: true,
    });
  }

  let result: Lyrics | null = null;
  let plainFallback: Lyrics | null = null;

  for (const rung of paths) {
    if (!active()) return null;
    const matches = await lookup(rung.url, signal);
    if (!matches.length) continue;
    const diff = (x: Match) => (dur > 0 && x.duration ? Math.abs(x.duration - dur) : 0);
    const sorted = [...matches].sort((a, b) => {
      // Prioritize synced matches first, then closest duration
      const aSync = a.syncedLyrics ? 0 : 1;
      const bSync = b.syncedLyrics ? 0 : 1;
      if (aSync !== bSync) return aSync - bSync;
      return diff(a) - diff(b);
    });

    for (const match of sorted) {
      const maxDrift = rung.relaxArtist ? 14 : 10;
      if (dur > 0 && match.duration && diff(match) > maxDrift) continue;
      if (!titleMatches(match.trackName, cleaned.title)) continue;
      if (!rung.relaxArtist && artistCandidates.length > 0 && !artistMatches(match.artistName, artistCandidates)) {
        continue;
      }
      if (rung.relaxArtist && artistCandidates.length > 0 && !artistMatches(match.artistName, artistCandidates)) {
        // On open ?q= search, only allow artist mismatch if duration is very close (<= 5s)
        if (!(dur > 0 && match.duration && diff(match) <= 5)) continue;
      }
      if (match.syncedLyrics) {
        const lines = parseLrc(match.syncedLyrics);
        if (lines.length) {
          result = { synced: true, source: 'lrclib', lines };
          break;
        }
      }
      if (!plainFallback && match.plainLyrics?.trim()) {
        plainFallback = {
          synced: false,
          source: 'lrclib',
          lines: match.plainLyrics
            .trim()
            .split(/\r?\n/)
            .map((text) => ({ text })),
        };
      }
    }
    if (result) break;
  }

  if (!result && plainFallback) {
    result = plainFallback;
  }

  if (!result && active()) {
    const id = track.onlineVideoId || track.youtubeUrl?.match(/[?&]v=([\w-]+)/)?.[1] || '';
    const plain: string = await NativeModules.YtmDownloader?.plainLyrics?.(
      id,
      cleaned.title,
      bestArtist,
      dur
    );
    if (plain?.trim()) {
      result = {
        synced: false,
        source: 'ytm',
        lines: plain
          .trim()
          .split(/\r?\n/)
          .map((text) => ({ text })),
      };
    }
  }

  diagnostic(
    'lyrics',
    result
      ? result.synced
        ? 'LRCLIB synced'
        : result.source === 'lrclib'
          ? 'LRCLIB plain'
          : 'YouTube Music'
      : 'unavailable'
  );

  // Keep bounded in-memory cache (up to 60 tracks) for 0ms transitions
  if (memCache.size > 60) {
    const firstKey = memCache.keys().next().value;
    if (firstKey) memCache.delete(firstKey);
  }
  if (!signal?.aborted) {
    memCache.set(key, result);
  }
  if (result) {
    await AsyncStorage.setItem(key, JSON.stringify(result)).catch((e) => diagnostic('lyrics', e));
  }
  return result;
}

export function getLyrics(track: Track, signal?: AbortSignal): Promise<Lyrics | null> {
  const key = lyricKey(track);
  if (memCache.has(key)) return Promise.resolve(memCache.get(key) ?? null);
  const existing = inflight.get(key);
  if (existing) return existing;
  const p = fetchLyricsCore(track, signal).finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, p);
  return p;
}

export function prefetchLyrics(track: Track | null | undefined): void {
  if (!track || AppState.currentState !== 'active') return;
  const key = lyricKey(track);
  if (memCache.has(key) || inflight.has(key)) return;
  getLyrics(track).catch(() => {});
}
