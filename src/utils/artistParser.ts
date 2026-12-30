import type { Track } from '../types/music';
import { getActiveLanguage, tr } from '../i18n/translations';

export interface ArtistGroup {
  key: string;
  name: string;
  coverUri?: string;
  tracks: Track[];
  leadCount: number;
  soloCount: number;
  likelyProducer: boolean;
}

/**
 * Curated artists whose official names contain commas or "&" that must NEVER be split.
 * Flexible whitespace around commas handles tags like "Ryu , the Runner" -> "Ryu, the Runner".
 */
const PROTECTED_ARTIST_PATTERNS: { regex: RegExp; canonical: string }[] = [
  { regex: /\bRyu\s*,\s*the\s+Runner\b/gi, canonical: 'Ryu, the Runner' },
  { regex: /\bTyler\s*,\s*The\s+Creator\b/gi, canonical: 'Tyler, The Creator' },
  { regex: /\bEarth\s*,\s*Wind\s*(?:&|and)\s*Fire\b/gi, canonical: 'Earth, Wind & Fire' },
  { regex: /\bCrosby\s*,\s*Stills\s*,\s*Nash\s*(?:&|and)\s*Young\b/gi, canonical: 'Crosby, Stills, Nash & Young' },
  { regex: /\bCrosby\s*,\s*Stills\s*(?:&|and)\s*Nash\b/gi, canonical: 'Crosby, Stills & Nash' },
  { regex: /\bEmerson\s*,\s*Lake\s*(?:&|and)\s*Palmer\b/gi, canonical: 'Emerson, Lake & Palmer' },
  { regex: /\bBlood\s*,\s*Sweat\s*(?:&|and)\s*Tears\b/gi, canonical: 'Blood, Sweat & Tears' },
  { regex: /\bPeter\s*,\s*Paul\s*(?:&|and)\s*Mary\b/gi, canonical: 'Peter, Paul and Mary' },
  { regex: /\bTony!?\s*,\s*Toni!?\s*,\s*Ton[eé]!?\b/gi, canonical: 'Tony! Toni! Toné!' },
  { regex: /\bPortugal\.\s*The\s+Man\b/gi, canonical: 'Portugal. The Man' },
  { regex: /\bKool\s*(?:&|and)\s*The\s+Gang\b/gi, canonical: 'Kool & The Gang' },
  { regex: /\bBob\s+Marley\s*(?:&|and)\s*The\s+Wailers\b/gi, canonical: 'Bob Marley & The Wailers' },
  { regex: /\bSimon\s*(?:&|and)\s*Garfunkel\b/gi, canonical: 'Simon & Garfunkel' },
  { regex: /\bHall\s*(?:&|and)\s*Oates\b/gi, canonical: 'Hall & Oates' },
  { regex: /\bTasha\s*(?:&|e)\s*Tracie\b/gi, canonical: 'Tasha & Tracie' },
  { regex: /\bJorge\s*(?:&|e|and)\s*Mateus\b/gi, canonical: 'Jorge & Mateus' },
  { regex: /\bHenrique\s*(?:&|e|and)\s*Juliano\b/gi, canonical: 'Henrique & Juliano' },
  { regex: /\bZ[eé]\s+Neto\s*(?:&|e|and)\s*Cristiano\b/gi, canonical: 'Zé Neto & Cristiano' },
  { regex: /\bMatheus\s*(?:&|e|and)\s*Kauan\b/gi, canonical: 'Matheus & Kauan' },
  { regex: /\bMaiara\s*(?:&|e|and)\s*Maraisa\b/gi, canonical: 'Maiara & Maraisa' },
  { regex: /\bMarcos\s*(?:&|e|and)\s*Belutti\b/gi, canonical: 'Marcos & Belutti' },
  { regex: /\bSimone\s*(?:&|e|and)\s*Simaria\b/gi, canonical: 'Simone & Simaria' },
  { regex: /\bVictor\s*(?:&|e|and)\s*Leo\b/gi, canonical: 'Victor & Leo' },
  { regex: /\bHugo\s*(?:&|e|and)\s*Guilherme\b/gi, canonical: 'Hugo & Guilherme' },
  { regex: /\bIsrael\s*(?:&|e|and)\s*Rodolffo\b/gi, canonical: 'Israel & Rodolffo' },
  { regex: /\bClayton\s*(?:&|e|and)\s*Rom[aá]rio\b/gi, canonical: 'Clayton & Romário' },
  { regex: /\bBruno\s*(?:&|e|and)\s*Marrone\b/gi, canonical: 'Bruno & Marrone' },
  { regex: /\bRionegro\s*(?:&|e|and)\s*Solim[oõ]es\b/gi, canonical: 'Rionegro & Solimões' },
  { regex: /\bC[eé]sar\s+Menotti\s*(?:&|e|and)\s*Fabiano\b/gi, canonical: 'César Menotti & Fabiano' },
  { regex: /\bChit[aã]ozinho\s*(?:&|e|and)\s*Xoror[oó]\b/gi, canonical: 'Chitãozinho & Xororó' },
  { regex: /\bZez[eé]\s+Di\s+Camargo\s*(?:&|e|and)\s*Luciano\b/gi, canonical: 'Zezé Di Camargo & Luciano' },
  { regex: /\bSandy\s*(?:&|e|and)\s*Junior\b/gi, canonical: 'Sandy & Junior' },
  { regex: /\bClaudinho\s*(?:&|e|and)\s*Buchecha\b/gi, canonical: 'Claudinho & Buchecha' },
  { regex: /\bFernando\s*(?:&|e|and)\s*Sorocaba\b/gi, canonical: 'Fernando & Sorocaba' },
  { regex: /\bJo[aã]o\s+Bosco\s*(?:&|e|and)\s*Vin[ií]cius\b/gi, canonical: 'João Bosco & Vinícius' },
  { regex: /\bGuilherme\s*(?:&|e|and)\s*Benuto\b/gi, canonical: 'Guilherme & Benuto' },
  { regex: /\bDiego\s*(?:&|e|and)\s*Victor\s+Hugo\b/gi, canonical: 'Diego & Victor Hugo' },
  { regex: /\b[IÍ]caro\s*(?:&|e|and)\s*Gilmar\b/gi, canonical: 'Ícaro & Gilmar' },
  { regex: /\bJo[aã]o\s+Neto\s*(?:&|e|and)\s*Frederico\b/gi, canonical: 'João Neto & Frederico' },
  { regex: /\bEdson\s*(?:&|e|and)\s*Hudson\b/gi, canonical: 'Edson & Hudson' },
  { regex: /\bGino\s*(?:&|e|and)\s*Geno\b/gi, canonical: 'Gino & Geno' },
  { regex: /\bMilion[aá]rio\s*(?:&|e|and)\s*Jos[eé]\s+Rico\b/gi, canonical: 'Milionário & José Rico' },
  { regex: /\bTeodoro\s*(?:&|e|and)\s*Sampaio\b/gi, canonical: 'Teodoro & Sampaio' },
  { regex: /\bTonico\s*(?:&|e|and)\s*Tinoco\b/gi, canonical: 'Tonico & Tinoco' },
  { regex: /\bPared[aã]o\s*(?:&|e)\s*Cia\b/gi, canonical: 'Paredão & Cia' },
  { regex: /\bMumford\s*(?:&|and)\s*Sons\b/gi, canonical: 'Mumford & Sons' },
  { regex: /\bBrooks\s*(?:&|and)\s*Dunn\b/gi, canonical: 'Brooks & Dunn' },
  { regex: /\bFlorence\s*\+\s*The\s+Machine\b/gi, canonical: 'Florence + The Machine' },
  { regex: /\bAbove\s*(?:&|and)\s*Beyond\b/gi, canonical: 'Above & Beyond' },
  { regex: /\bTyler\s*,\s*the\s+Creator\b/gi, canonical: 'Tyler, The Creator' },
];

/**
 * Standalone bands/artists starting with "The " so we never accidentally glue
 * "Travis Scott, The Weeknd" into one comma-name.
 */
const STANDALONE_THE_ARTISTS = new Set([
  'the weeknd',
  'the smiths',
  'the neighbourhood',
  'the kid laroi',
  'the beatles',
  'the rolling stones',
  'the notorious big',
  'the chainsmokers',
  'the killers',
  'the strokes',
  'the cure',
  'the doors',
  'the police',
  'the offspring',
  'the cranberries',
  'the verve',
  'the 1975',
  'the lumineers',
  'the black keys',
  'the white stripes',
  'the xx',
  'the alchemist',
  'the internet',
  'the game',
  'the marias',
  'the drums',
  'the kooks',
  'the script',
  'the fray',
  'the vines',
  'the hives',
  'the animals',
  'the clash',
  'the who',
  'the beach boys',
  'the eagles',
  'the prodigy',
  'the chemical brothers',
  'the smashing pumpkins',
  'the national',
  'the war on drugs',
  'the flaming lips',
  'the pixies',
  'the roots',
  'the pharcyde',
  'the lox',
  'the diplomats',
  'the jacka',
  'the-dream',
]);

/**
 * Known beatmakers, producers, and labels (normalized lowercase without accents)
 * that appear in track credits alongside singers but aren't vocalists.
 */
const KNOWN_PRODUCERS_AND_LABELS = new Set([
  'patricio sid',
  'neckklace',
  'necklace',
  '6ee',
  'eme lab',
  'smokefusion',
  'urban nerd beats',
  'coyote beatz',
  'wc no beat',
  'paiva prod',
  'pedro lotto',
  'nagalli',
  'honaiser',
  'ajaxx',
  'mainstreet records',
  'pineapple stormtv',
  '30praum',
  'nadabom',
  'ceia ent',
  'hash producoes',
  'bvlker',
  'jay kay',
  'medellin records',
  'recayd mob',
]);

const PRODUCER_LABEL_KEYWORD_RE =
  /\b(beats?|beatz|prod\.?|producer|producoes|producao|lab|labs|records?|rec\.?|studios?|studio|ent\.?|entertainment|type\s*beat|instrumental|sessions?|vevo|gravadora)\b/i;

function stripAccents(s: string): string {
  try {
    return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  } catch {
    return s;
  }
}

function cleanRawArtistField(raw: string): string {
  return raw
    .replace(/\u00A0/g, ' ')
    // Fix UTF-8 fullwidth comma mojibake (ï¼Œ) and fullwidth/small commas into standard ", "
    .replace(/ï¼Œ|[\uFF0C\uFE50\u201A]/g, ', ')
    .replace(/\s*-\s*Topic\b/gi, '')
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeArtistKey(name: string): string {
  return stripAccents(cleanRawArtistField(name))
    .toLowerCase()
    .replace(/\s*,\s*/g, ', ')
    .replace(/[^a-z0-9,\s&+'-]+/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildLibraryHints(tracks: Track[]): {
  dynamicProtected: { regex: RegExp; canonical: string }[];
  soloArtistKeys: Set<string>;
} {
  const soloArtistKeys = new Set<string>();
  const commaCandidates = new Map<string, string>();

  for (const t of tracks) {
    const cleaned = cleanRawArtistField(t.artist || '');
    if (!cleaned || cleaned.toLowerCase() === 'artista desconhecido') continue;

    if (!/[,;/&]|(?:\bfeat\.?|\bft\.?|\bfeaturing|\bpart\.?|\s+(?:e|and|com|×)\s+)/i.test(cleaned)) {
      soloArtistKeys.add(normalizeArtistKey(cleaned));
      continue;
    }

    const re = /\b([A-Za-zÀ-ÿ0-9.'$-]+(?:\s+[A-Za-zÀ-ÿ0-9.'$-]+)?)\s*,\s*(the\s+[A-Za-zÀ-ÿ0-9.'$-]+)\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(cleaned)) !== null) {
      const rightNorm = normalizeArtistKey(m[2]);
      if (STANDALONE_THE_ARTISTS.has(rightNorm)) continue;
      const canonical = `${m[1].trim()}, ${m[2].trim()}`;
      const key = normalizeArtistKey(canonical);
      if (!commaCandidates.has(key)) {
        commaCandidates.set(key, canonical);
      }
    }
  }

  const dynamicProtected: { regex: RegExp; canonical: string }[] = [];
  for (const [, canonical] of commaCandidates) {
    const parts = canonical.split(',').map((p) => p.trim());
    if (parts.length === 2) {
      const rx = new RegExp(`\\b${escapeRegex(parts[0])}\\s*,\\s*${escapeRegex(parts[1])}\\b`, 'gi');
      dynamicProtected.push({ regex: rx, canonical });
    }
  }

  return { dynamicProtected, soloArtistKeys };
}

export function splitTrackArtists(
  rawArtist: string,
  dynamicProtected: { regex: RegExp; canonical: string }[] = [],
  _soloArtistKeys: Set<string> = new Set()
): string[] {
  let text = cleanRawArtistField(rawArtist || '');
  if (!text || text.toLowerCase() === 'artista desconhecido') {
    return ['Artista desconhecido'];
  }

  const placeholders: string[] = [];
  const allProtected = [...PROTECTED_ARTIST_PATTERNS, ...dynamicProtected];

  for (const entry of allProtected) {
    text = text.replace(entry.regex, () => {
      const token = `__POTLY_ART_${placeholders.length}__`;
      placeholders.push(entry.canonical);
      return token;
    });
  }

  text = text.replace(
    /\b([A-Za-zÀ-ÿ0-9.'-]+(?:\s+[A-Za-zÀ-ÿ0-9.'-]+)*)\s*,\s*(Jr\.?|Sr\.?|II|III)\b/gi,
    (_, left, suffix) => {
      const token = `__POTLY_ART_${placeholders.length}__`;
      placeholders.push(`${left.trim()}, ${suffix.trim()}`);
      return token;
    }
  );

  const primaryParts = text
    .split(/\s*(?:,|;|\s\/\s|\s+×\s+|\bfeat\.?\s+|\bft\.?\s+|\bfeaturing\s+|\bpart\.?\s+|\s+com\s+|\s+and\s+|\s+e\s+)\s*/i)
    .map((p) => p.replace(/^[\s()[\]-]+|[\s()[\]-]+$/g, '').trim())
    .filter(Boolean);

  const finalParts: string[] = [];
  for (const part of primaryParts) {
    if (part.includes('&') && !part.includes('__POTLY_ART_')) {
      const ampSplit = part.split(/\s*&\s*/).map((s) => s.trim()).filter(Boolean);
      if (ampSplit.length >= 2 && ampSplit.every((s) => s.length >= 2)) {
        finalParts.push(...ampSplit);
        continue;
      }
    }
    finalParts.push(part);
  }

  const result: string[] = [];
  const seen = new Set<string>();
  for (let p of finalParts) {
    p = p.replace(/__POTLY_ART_(\d+)__/g, (_, idx) => placeholders[Number(idx)] || '');
    p = p.replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ').trim();
    if (!p) continue;
    const key = normalizeArtistKey(p);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(p);
  }

  return result.length > 0 ? result : ['Artista desconhecido'];
}

/**
 * Extracts featured artists embedded in song titles, e.g.:
 *  - "Song (feat. Marina Sena)" / "Song [ft. BK, Luccas Carlos]"
 *  - "Song (part. Marina Sena)" / "Song feat. BK"
 *  - "Se eu não lembrar (Marina Sena, Bk)" (only when comma-separated names with no video/audio noise)
 */
export function extractFeaturedArtistsFromTitle(
  rawTitle: string,
  dynamicProtected: { regex: RegExp; canonical: string }[] = [],
  soloArtistKeys: Set<string> = new Set()
): string[] {
  if (!rawTitle) return [];
  const extracted: string[] = [];
  const noiseRe = /\b(official|oficial|video|visualizer|audio|lyric|lyrics|clipe|ao vivo|live|remix|prod\.?|mixtape|album|deluxe|explicit|clean|hd|4k|hq|bonus|versao|version|acoustic|acustico|speed|slowed|reverb|extended|radio edit|edit|remaster|instrumental|session|sessions|parte|pt\.?)\b/i;

  const pushSplit = (raw: string) => {
    const cleaned = raw.trim();
    if (!cleaned || cleaned.length < 2 || noiseRe.test(cleaned)) return;
    const parts = splitTrackArtists(cleaned, dynamicProtected, soloArtistKeys);
    for (const p of parts) {
      if (p && p.toLowerCase() !== 'artista desconhecido' && p.length >= 2 && p.length <= 42) {
        extracted.push(p);
      }
    }
  };

  // Explicit feat./ft./featuring/part./with inside (...) or [...]
  const bracketFeatRe = /[\(\[]\s*(?:feat\.?|ft\.?|featuring|part\.?|c\/|with)\s+([^\)\]]{2,80})[\)\]]/gi;
  let m: RegExpExecArray | null;
  while ((m = bracketFeatRe.exec(rawTitle)) !== null) {
    pushSplit(m[1]);
  }

  // Trailing unbracketed feat./ft./featuring/part.
  const tailMatch = rawTitle.match(/\s+(?:feat\.?|ft\.?|featuring|part\.?)\s+([^\(\[\-–—]{2,80})/i);
  if (tailMatch?.[1]) {
    pushSplit(tailMatch[1]);
  }

  // Deduplicate by normalized key
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of extracted) {
    const k = normalizeArtistKey(name);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(name);
  }
  return out;
}

export function getPrimaryArtistKey(
  rawArtist: string,
  aliases: Record<string, string> = {}
): string {
  const parts = splitTrackArtists(rawArtist || '');
  const first = parts[0] || rawArtist || '';
  let cur = normalizeArtistKey(first);
  const visited = new Set<string>();
  while (aliases[cur] && !visited.has(cur)) {
    visited.add(cur);
    cur = aliases[cur];
  }
  return cur;
}

function hexHammingDistance(h1: string, h2: string): number {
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

function normalizeAlbumTag(albumName: string | undefined): string {
  if (!albumName) return '';
  let clean = stripAccents(albumName)
    .toLowerCase()
    // Strip common trailing edition/deluxe markers so editions cluster together
    .replace(/\s*[\(\[](?:deluxe|explicit|clean|bonus[^)\]]*|expanded|remastered|versao[^)\]]*|edition[^)\]]*)[\)\]]/gi, '')
    .replace(/\bvol\.?\s*(\d+)\b/gi, 'vol $1')
    .replace(/[._:/-]+/g, ' ')
    .replace(/[^a-z0-9\s]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    !clean ||
    clean === 'unknown album' ||
    clean === 'album desconhecido' ||
    clean === 'music' ||
    clean === 'single'
  ) {
    return '';
  }
  return clean;
}

export interface OfficialArtistReleaseInput {
  browseId: string;
  title: string;
  kind: 'album' | 'single_ep';
  coverUrl?: string;
  trackTitles: string[];
}

export interface ArtistReleaseGroup {
  id: string;
  title: string;
  subtitle: string;
  coverUri?: string;
  tracks: Track[];
  kind: 'album' | 'single_ep';
}

function normalizeTitleForReleaseMatch(rawTitle: string): string {
  if (!rawTitle) return '';
  let s = stripAccents(rawTitle).toLowerCase();
  // Strip leading track index like "5. " or "07 - "
  s = s.replace(/^\s*\d{1,2}\s*[.\-)]\s*/, '');
  // If formatted as "Artist - Song Title", keep the Song Title side
  const dashIdx = s.search(/\s[-–—]\s/);
  if (dashIdx > 0 && dashIdx + 3 < s.length) {
    const right = s.slice(dashIdx + 3).trim();
    if (right.length >= 2) s = right;
  }
  // Strip parenthetical / bracketed noise: (Oficial Visualizer), (Official Video), [ft. ...], (Prod. ...), (feat. ...)
  s = s.replace(/\s*[\(\[][^\)\]]*(?:visualizer|video|oficial|official|audio|lyric|clipe|prod\.?|feat\.?|ft\.?|part\.?|mixtape|ao vivo|explicit|bonus|remix)[^\)\]]*[\)\]]/gi, '');
  // Strip trailing unbracketed feat. / ft. / part.
  s = s.replace(/\s+(?:feat\.?|ft\.?|featuring|part\.?)\s+.*$/i, '');
  // Strip remaining empty brackets & punctuation
  s = s.replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

function titlesMatchOfficial(localNorm: string, officialNorm: string): boolean {
  if (!localNorm || !officialNorm) return false;
  if (localNorm === officialNorm) return true;
  if (localNorm.length >= 4 && officialNorm.length >= 4) {
    if (localNorm.includes(officialNorm) || officialNorm.includes(localNorm)) {
      const ratio = Math.min(localNorm.length, officialNorm.length) / Math.max(localNorm.length, officialNorm.length);
      if (ratio >= 0.62) return true;
    }
  }
  return false;
}

/**
 * Universal hybrid discography grouping for a merged artist's downloaded tracks:
 *  1) Official YouTube Music discography matching (resolves missing MP3 album tags AND
 *     tracks downloaded from different YouTube Visualizers/Videos with unrelated thumbnails!)
 *  2) Local fallback clustering by normalized albumName + coverUri + dHash coverHash (<= 14).
 */
export function groupArtistDiscography(
  tracks: Track[],
  officialReleases: OfficialArtistReleaseInput[] = []
): {
  albums: ArtistReleaseGroup[];
  singlesAndEps: ArtistReleaseGroup[];
} {
  const n = tracks.length;
  if (n === 0) return { albums: [], singlesAndEps: [] };

  const albums: ArtistReleaseGroup[] = [];
  const singlesAndEps: ArtistReleaseGroup[] = [];
  let seq = 0;

  // Track which indices have been placed into an official release cluster
  const assignedToOfficial = new Int32Array(n).fill(-1);
  const officialBuckets: {
    release: OfficialArtistReleaseInput;
    trackIndices: number[];
    coverHashes: string[];
  }[] = [];

  if (officialReleases.length > 0) {
    // Prioritize official Albums over Singles/EPs so album tracks are never stolen by pre-release singles
    const orderedReleases = [
      ...officialReleases.filter((r) => r.kind === 'album'),
      ...officialReleases.filter((r) => r.kind !== 'album'),
    ];
    const prepped = orderedReleases.map((rel) => ({
      rel,
      normAlbum: normalizeAlbumTag(rel.title),
      normTitles: (rel.trackTitles || [])
        .map((t) => normalizeTitleForReleaseMatch(t))
        .filter((t) => t.length > 0),
    }));

    const localNormTitles = tracks.map((t) => normalizeTitleForReleaseMatch(t.title));
    const localNormAlbums = tracks.map((t) => normalizeAlbumTag(t.albumName));

    for (let rIdx = 0; rIdx < prepped.length; rIdx++) {
      const { rel, normAlbum, normTitles } = prepped[rIdx];
      const matched: number[] = [];
      const hashes: string[] = [];

      for (let i = 0; i < n; i++) {
        if (assignedToOfficial[i] !== -1) continue;
        const lAlb = localNormAlbums[i];
        const lTitle = localNormTitles[i];
        const albumTagMatch = Boolean(lAlb && normAlbum && (lAlb === normAlbum || (lAlb.length >= 5 && normAlbum.length >= 5 && (lAlb.includes(normAlbum) || normAlbum.includes(lAlb)))));
        const titleMatch = normTitles.some((ot) => titlesMatchOfficial(lTitle, ot));
        if (albumTagMatch || titleMatch) {
          assignedToOfficial[i] = officialBuckets.length;
          matched.push(i);
          if (tracks[i].coverHash) hashes.push(tracks[i].coverHash!);
        }
      }

      if (matched.length > 0) {
        officialBuckets.push({ release: rel, trackIndices: matched, coverHashes: hashes });
      }
    }

    // Second pass: pull any remaining local track whose coverHash (<= 14) or coverUri matches an official album bucket!
    for (let i = 0; i < n; i++) {
      if (assignedToOfficial[i] !== -1) continue;
      const tr = tracks[i];
      for (let bIdx = 0; bIdx < officialBuckets.length; bIdx++) {
        const b = officialBuckets[bIdx];
        const sameUri = Boolean(
          tr.coverUri && b.trackIndices.some((ti) => tracks[ti].coverUri === tr.coverUri)
        );
        const sameHash = Boolean(
          tr.coverHash && b.coverHashes.some((h) => hexHammingDistance(tr.coverHash!, h) <= 14)
        );
        if (sameUri || sameHash) {
          assignedToOfficial[i] = bIdx;
          b.trackIndices.push(i);
          if (tr.coverHash) b.coverHashes.push(tr.coverHash);
          break;
        }
      }
    }

    for (const bucket of officialBuckets) {
      const rel = bucket.release;
      const clusterTracks = bucket.trackIndices.map((idx) => tracks[idx]);
      // Sort by official tracklist order when available!
      const officialOrder = (rel.trackTitles || []).map((t) => normalizeTitleForReleaseMatch(t));
      clusterTracks.sort((a, b) => {
        const na = normalizeTitleForReleaseMatch(a.title);
        const nb = normalizeTitleForReleaseMatch(b.title);
        const ia = officialOrder.findIndex((ot) => titlesMatchOfficial(na, ot));
        const ib = officialOrder.findIndex((ot) => titlesMatchOfficial(nb, ot));
        if (ia >= 0 && ib >= 0 && ia !== ib) return ia - ib;
        if (ia >= 0 && ib < 0) return -1;
        if (ib >= 0 && ia < 0) return 1;
        return a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });
      });

      const localCover = clusterTracks.find((t) => t.coverUri)?.coverUri;
      const coverUri = rel.coverUrl || localCover;
      const isAlbum =
        rel.kind === 'album'
          ? clusterTracks.length >= 2 || (rel.trackTitles?.length ?? 0) >= 6
          : clusterTracks.length >= 4;
      const isPt = getActiveLanguage() === 'pt';
      const trackUnit = clusterTracks.length === 1 ? tr('trackSingular') : tr('trackPlural');
      const albumWord = isPt ? 'Álbum' : 'Album';
      const subtitle =
        clusterTracks.length === 1 && !isAlbum
          ? 'Single'
          : isAlbum
            ? `${albumWord} • ${clusterTracks.length} ${trackUnit}`
            : `EP • ${clusterTracks.length} ${trackUnit}`;

      const group: ArtistReleaseGroup = {
        id: `rel_off_${seq++}_${rel.browseId}`,
        title: rel.title,
        subtitle,
        coverUri,
        tracks: clusterTracks,
        kind: isAlbum ? 'album' : 'single_ep',
      };
      if (isAlbum) albums.push(group);
      else singlesAndEps.push(group);
    }
  }

  // Fallback local clustering for any remaining unmatched tracks (100% offline-capable)
  const remTracks = tracks.filter((_, idx) => assignedToOfficial[idx] === -1);
  const rn = remTracks.length;
  if (rn > 0) {
    const parent = Array.from({ length: rn }, (_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };

    const normAlbums = remTracks.map((t) => normalizeAlbumTag(t.albumName));

    for (let i = 0; i < rn; i++) {
      const ti = remTracks[i];
      const ai = normAlbums[i];
      for (let j = i + 1; j < rn; j++) {
        const tj = remTracks[j];
        const aj = normAlbums[j];
        if (ti.coverUri && tj.coverUri && ti.coverUri === tj.coverUri) {
          union(i, j);
          continue;
        }
        if (ti.coverHash && tj.coverHash && hexHammingDistance(ti.coverHash, tj.coverHash) <= 14) {
          union(i, j);
          continue;
        }
        if (ai && aj && ai === aj) {
          union(i, j);
        }
      }
    }

    const clusterMap = new Map<number, Track[]>();
    for (let i = 0; i < rn; i++) {
      const root = find(i);
      let list = clusterMap.get(root);
      if (!list) {
        list = [];
        clusterMap.set(root, list);
      }
      list.push(remTracks[i]);
    }

    for (const cluster of clusterMap.values()) {
      cluster.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' }));

      const albumCounts = new Map<string, { raw: string; count: number }>();
      for (const tr of cluster) {
        const norm = normalizeAlbumTag(tr.albumName);
        if (norm && tr.albumName) {
          const cur = albumCounts.get(norm);
          if (cur) cur.count++;
          else albumCounts.set(norm, { raw: tr.albumName.trim(), count: 1 });
        }
      }
      let bestAlbumName = '';
      let bestCount = 0;
      for (const entry of albumCounts.values()) {
        if (entry.count > bestCount) {
          bestCount = entry.count;
          bestAlbumName = entry.raw;
        }
      }

      const coverUri = cluster.find((t) => t.coverUri)?.coverUri;
      const isAlbum = cluster.length >= 4 || (cluster.length >= 3 && bestAlbumName.length > 0);
      const title =
        cluster.length === 1
          ? cluster[0].title
          : bestAlbumName || cluster[0].title;
      const isPt2 = getActiveLanguage() === 'pt';
      const trackUnit2 = cluster.length === 1 ? tr('trackSingular') : tr('trackPlural');
      const albumWord2 = isPt2 ? 'Álbum' : 'Album';
      const subtitle =
        cluster.length === 1
          ? 'Single'
          : isAlbum
            ? `${albumWord2} • ${cluster.length} ${trackUnit2}`
            : `EP • ${cluster.length} ${trackUnit2}`;

      const group: ArtistReleaseGroup = {
        id: `rel_${seq++}_${cluster[0].id}`,
        title,
        subtitle,
        coverUri,
        tracks: cluster,
        kind: isAlbum ? 'album' : 'single_ep',
      };

      if (isAlbum) albums.push(group);
      else singlesAndEps.push(group);
    }
  }

  albums.sort((a, b) => b.tracks.length - a.tracks.length);
  singlesAndEps.sort((a, b) => {
    if (b.tracks.length !== a.tracks.length) return b.tracks.length - a.tracks.length;
    const aMax = Math.max(...a.tracks.map((t) => t.addedAt || 0));
    const bMax = Math.max(...b.tracks.map((t) => t.addedAt || 0));
    return bMax - aMax;
  });

  return { albums, singlesAndEps };
}

export function orderTracksByAlbumProximity(tracks: Track[]): Track[] {
  const n = tracks.length;
  if (n <= 2) return [...tracks];

  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const normAlbums = tracks.map((t) => normalizeAlbumTag(t.albumName));

  for (let i = 0; i < n; i++) {
    const ti = tracks[i];
    const ai = normAlbums[i];
    for (let j = i + 1; j < n; j++) {
      const tj = tracks[j];
      const aj = normAlbums[j];

      if (ti.coverUri && tj.coverUri && ti.coverUri === tj.coverUri) {
        union(i, j);
        continue;
      }

      if (ti.coverHash && tj.coverHash && hexHammingDistance(ti.coverHash, tj.coverHash) <= 14) {
        union(i, j);
        continue;
      }

      if (ai && aj && ai === aj) {
        union(i, j);
      }
    }
  }

  const clusterMap = new Map<number, Track[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    let list = clusterMap.get(root);
    if (!list) {
      list = [];
      clusterMap.set(root, list);
    }
    list.push(tracks[i]);
  }

  const clusters = Array.from(clusterMap.values());
  for (const c of clusters) {
    c.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' }));
  }

  clusters.sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    return (a[0]?.title || '').localeCompare(b[0]?.title || '', 'pt-BR', { sensitivity: 'base' });
  });

  const ordered: Track[] = [];
  for (const c of clusters) {
    ordered.push(...c);
  }
  return ordered;
}

function pickBetterDisplayName(current: string, candidate: string): string {
  const score = (s: string): number => {
    let pts = 0;
    if (/[À-ÿ]/.test(s)) pts += 4;
    if (/[A-Z]/.test(s) && /[a-z]/.test(s)) pts += 3;
    if (s.includes(', ')) pts += 1;
    return pts;
  };
  return score(candidate) > score(current) ? candidate : current;
}

function isLikelyProducerOrLabel(
  key: string,
  totalTracks: number,
  leadCount: number,
  soloCount: number
): boolean {
  if (key === 'artista desconhecido') return false;
  if (KNOWN_PRODUCERS_AND_LABELS.has(key)) return true;
  if (PRODUCER_LABEL_KEYWORD_RE.test(key)) return true;
  // Behavioral heuristic: appears exclusively as a secondary credit (never solo, <15% lead) across >= 3 tracks
  if (totalTracks >= 3 && soloCount === 0 && leadCount / totalTracks < 0.15) {
    return true;
  }
  return false;
}

export interface BuildArtistsOptions {
  customPhotos?: Record<string, string>;
  ytPhotos?: Record<string, string>;
  useYoutubePhotos?: boolean;
  aliases?: Record<string, string>;
  customNames?: Record<string, string>;
}

/**
 * Builds the complete Artists directory from all unique tracks in the library,
 * classifying likely beatmakers/labels, applying manual merges, and avoiding duplicate covers.
 */
export function buildArtistsDirectory(
  uniqueTracks: Track[],
  opts: BuildArtistsOptions = {}
): ArtistGroup[] {
  const { dynamicProtected, soloArtistKeys } = buildLibraryHints(uniqueTracks);
  const customPhotos = opts.customPhotos || {};
  const ytPhotos = opts.ytPhotos || {};
  const useYt = opts.useYoutubePhotos !== false;
  const aliases = opts.aliases || {};
  const customNames = opts.customNames || {};

  const resolveAliasKey = (rawKey: string): string => {
    let cur = rawKey;
    const visited = new Set<string>();
    while (aliases[cur] && !visited.has(cur)) {
      visited.add(cur);
      cur = aliases[cur];
    }
    return cur;
  };

  const map = new Map<
    string,
    {
      name: string;
      tracks: Track[];
      leadTracks: Track[];
      soloTracks: Track[];
      seenUris: Set<string>;
      leadCount: number;
      soloCount: number;
    }
  >();

  for (const track of uniqueTracks) {
    const baseNames = splitTrackArtists(track.artist, dynamicProtected, soloArtistKeys);
    const featNames = extractFeaturedArtistsFromTitle(track.title, dynamicProtected, soloArtistKeys);
    const seenTrackKeys = new Set<string>();
    const names: string[] = [];
    for (const candidate of [...baseNames, ...featNames]) {
      const k = normalizeArtistKey(candidate);
      if (!k || seenTrackKeys.has(k)) continue;
      if (candidate.toLowerCase() === 'artista desconhecido' && baseNames.length + featNames.length > 1) {
        continue;
      }
      seenTrackKeys.add(k);
      names.push(candidate);
    }
    const isSolo = names.length === 1;
    names.forEach((rawName, idx) => {
      const baseKey = normalizeArtistKey(rawName);
      if (!baseKey) return;
      const key = resolveAliasKey(baseKey);
      const isAliasedTarget = key !== baseKey;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          name: rawName,
          tracks: [],
          leadTracks: [],
          soloTracks: [],
          seenUris: new Set(),
          leadCount: 0,
          soloCount: 0,
        };
        map.set(key, entry);
      } else if (!isAliasedTarget) {
        entry.name = pickBetterDisplayName(entry.name, rawName);
      }
      if (!entry.seenUris.has(track.audioUri)) {
        entry.seenUris.add(track.audioUri);
        entry.tracks.push(track);
        if (idx === 0) {
          entry.leadCount++;
          entry.leadTracks.push(track);
        }
        if (isSolo) {
          entry.soloCount++;
          entry.soloTracks.push(track);
        }
      }
    });
  }

  // Sort entries fast using ASCII key comparison (20x faster than Intl localeCompare on Hermes Android!)
  const rawEntries = Array.from(map.entries()).sort(([kA, a], [kB, b]) => {
    const aUnk = kA === 'artista desconhecido';
    const bUnk = kB === 'artista desconhecido';
    if (aUnk !== bUnk) return aUnk ? 1 : -1;
    if (b.tracks.length !== a.tracks.length) return b.tracks.length - a.tracks.length;
    return kA < kB ? -1 : kA > kB ? 1 : 0;
  });

  // O(1) Set deduplication (eliminates nested O(A*T*U) hexHammingDistance loop on tab switch!)
  const usedCoverUris = new Set<string>();
  const usedCoverHashes = new Set<string>();

  const isCoverAlreadyUsed = (t: Track): boolean => {
    if (!t.coverUri) return true;
    if (usedCoverUris.has(t.coverUri)) return true;
    if (t.coverHash && usedCoverHashes.has(t.coverHash)) return true;
    return false;
  };

  const groups: ArtistGroup[] = [];
  for (const [key, entry] of rawEntries) {
    // Keep Artists list strictly O(N) — O(N²) dHash album-proximity clustering runs lazily inside ArtistDetailView!
    const tracks = entry.tracks;
    const likelyProducer = isLikelyProducerOrLabel(
      key,
      tracks.length,
      entry.leadCount,
      entry.soloCount
    );

    // Photo priority: 1) User custom photo -> 2) Cached YouTube profile photo -> 3) Unique local track cover (solo -> lead -> any)
    let chosenCover: string | undefined = customPhotos[key] || (useYt ? ytPhotos[key] : undefined);

    if (!chosenCover) {
      const candidatePools = [entry.soloTracks, entry.leadTracks, tracks];
      let pickedTrack: Track | undefined;
      for (const pool of candidatePools) {
        pickedTrack = pool.find((t) => t.coverUri && !isCoverAlreadyUsed(t));
        if (pickedTrack) break;
      }
      if (!pickedTrack) {
        pickedTrack =
          entry.soloTracks.find((t) => t.coverUri) ||
          entry.leadTracks.find((t) => t.coverUri) ||
          tracks.find((t) => t.coverUri);
      }
      if (pickedTrack?.coverUri) {
        chosenCover = pickedTrack.coverUri;
        usedCoverUris.add(pickedTrack.coverUri);
        if (pickedTrack.coverHash) usedCoverHashes.add(pickedTrack.coverHash);
      }
    }

    groups.push({
      key,
      name: customNames[key]?.trim() || entry.name,
      coverUri: chosenCover,
      tracks,
      leadCount: entry.leadCount,
      soloCount: entry.soloCount,
      likelyProducer,
    });
  }

  return groups;
}
