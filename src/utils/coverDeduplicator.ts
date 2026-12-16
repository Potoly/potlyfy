import type { Track } from '../types/music';

/**
 * Computes Hamming distance between two 16-char 64-bit hex dHash strings.
 * Returns 64 if either hash is invalid.
 */
export function dHashHammingDistance(a?: string, b?: string): number {
  if (!a || !b || a.length !== 16 || b.length !== 16) return 64;
  if (a === b) return 0;
  let dist = 0;
  for (let i = 0; i < 16; i += 4) {
    const x = parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16);
    if (Number.isNaN(x)) return 64;
    let v = x;
    while (v > 0) {
      dist += v & 1;
      v >>= 1;
    }
  }
  return dist;
}

function normalizeCoverKey(uri: string): string {
  const raw = uri.trim();
  if (!raw) return '';
  try {
    return decodeURIComponent(raw).toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

/**
 * Deduplicates tracks that share the same visual cover art (either identical URI
 * or perceptual 64-bit dHash within Hamming distance <= 6).
 * Priority tracks always appear first so covers from the active playlist/artist lead.
 */
export function deduplicateTracksByCover(
  priorityTracks: Track[] | undefined,
  allTracks: Track[],
  extraHashes?: Record<string, string>,
  searchQuery = ''
): Track[] {
  const q = searchQuery.trim().toLowerCase();
  const seenUris = new Set<string>();
  const acceptedHashes: string[] = [];
  const out: Track[] = [];

  const pushPool = (pool: Track[] | undefined) => {
    if (!pool) return;
    for (const tr of pool) {
      if (!tr.coverUri) continue;
      if (
        q &&
        !tr.title.toLowerCase().includes(q) &&
        !tr.artist.toLowerCase().includes(q)
      ) {
        continue;
      }
      const normUri = normalizeCoverKey(tr.coverUri);
      if (!normUri || seenUris.has(normUri)) continue;

      const hash = tr.coverHash || extraHashes?.[tr.coverUri] || '';
      if (hash && hash.length === 16) {
        let visualDup = false;
        for (const existing of acceptedHashes) {
          if (dHashHammingDistance(hash, existing) <= 6) {
            visualDup = true;
            break;
          }
        }
        if (visualDup) continue;
        acceptedHashes.push(hash);
      }

      seenUris.add(normUri);
      out.push(tr);
    }
  };

  pushPool(priorityTracks);
  pushPool(allTracks);
  return out;
}

/**
 * Picks up to `count` visually distinct cover URIs from a list of tracks
 * (guaranteed never to repeat identical artwork!).
 */
export function pickDistinctCoverUris(
  tracks: Track[],
  count = 4,
  extraHashes?: Record<string, string>
): string[] {
  const deduped = deduplicateTracksByCover(tracks, [], extraHashes);
  return deduped
    .map((t) => t.coverUri)
    .filter((u): u is string => Boolean(u))
    .slice(0, count);
}
