import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  NativeModules,
  View,
  Text,
  Image,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { Bell, RefreshCw, CheckCheck } from 'lucide-react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Track, YtmExploreItem } from '../types/music';
import { ytmGetHome, ytmGetSimilarSongs, ytmSearch } from '../native/YtmDownloader';
import { DraggableBottomSheet } from './DraggableBottomSheet';
import { useI18n } from '../i18n/translations';
import { diagnostic } from '../utils/diagnostics';

type Feed = { library: YtmExploreItem[]; explore: YtmExploreItem[]; similar?: YtmExploreItem[]; at: number };
const key = (x: YtmExploreItem) => x.videoId || x.browseId || '';
const storageKey = 'music:news:v1';
const seenKey = 'music:read:v1';

function extractSeedVideoId(t: Track): string {
  if (t.onlineVideoId) return t.onlineVideoId;
  const m = t.youtubeUrl?.match(/[?&]v=([A-Za-z0-9_-]{11})/);
  return m?.[1] || '';
}

export function useMusicNews(
  active: boolean,
  artists: { name: string }[],
  tracks: Track[],
  preferredArtistNames: string[] = [],
  seedTracks: Track[] = []
) {
  const [feed, setFeed] = useState<Feed>({ library: [], explore: [], similar: [], at: 0 });
  const [read, setRead] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const loading = useRef(false);
  const names = useRef<string[]>([]);
  const seedsRef = useRef<Track[]>([]);
  useEffect(() => {
    const clean = (s: string) => s.trim();
    const preferred = preferredArtistNames.map(clean).filter(Boolean);
    const rankedLib = [...artists]
      .sort((a: any, b: any) => (b.tracks?.length || 0) - (a.tracks?.length || 0))
      .map((a) => clean(a.name))
      .filter(Boolean);
    names.current = [
      ...new Set([
        ...preferred,
        ...rankedLib.slice(0, 6),
        ...tracks.slice(0, 6).map((t) => clean(t.artist)),
      ]),
    ]
      .filter((n) => n && n.toLowerCase() !== 'artista desconhecido')
      .slice(0, 6);
    seedsRef.current = seedTracks.length > 0 ? seedTracks : tracks;
  }, [artists, tracks, preferredArtistNames, seedTracks]);
  useEffect(() => {
    AsyncStorage.multiGet([storageKey, seenKey])
      .then(([cached, seen]) => {
        if (cached[1]) setFeed(JSON.parse(cached[1]));
        if (seen[1]) setRead(JSON.parse(seen[1]));
      })
      .catch((e) => diagnostic('news', e))
      .finally(() => setLoaded(true));
  }, []);
  const refresh = useCallback(async () => {
    if (loading.current || AppState.currentState !== 'active') return;
    loading.current = true;
    setBusy(true);
    try {
      const sections = await ytmGetHome();
      const releases = sections
        .filter((s) => /lançamento|release|novidade|novos álbuns/i.test(s.title))
        .flatMap((s) => s.items)
        .filter((x) => x.kind !== 'artist' && key(x))
        .slice(0, 20);
      const library: YtmExploreItem[] = [];
      for (const name of names.current) {
        if (AppState.currentState !== 'active') return;
        const recent: YtmExploreItem[] = JSON.parse(
          await NativeModules.YtmDownloader.recentReleases(name)
        );
        library.push(...recent.slice(0, 3));
      }
      // Build genuine similar-songs radio mix from the user's top listened/favorite tracks (RDAMVM<videoId>)
      const pickedSeeds: string[] = [];
      const seenSeedArtists = new Set<string>();
      const candidatePool = seedsRef.current.slice(0, 40);
      for (const t of candidatePool) {
        if (pickedSeeds.length >= 4) break;
        const artKey = (t.artist || '').split(/[,&]|feat\.?|ft\.?|\s+e\s+/i)[0].trim().toLowerCase();
        if (artKey && seenSeedArtists.has(artKey) && candidatePool.length > 6) continue;
        let vid = extractSeedVideoId(t);
        if (!vid && t.title && AppState.currentState === 'active') {
          const found = await ytmSearch(`${t.title} ${artKey}`.trim(), 'songs').catch(() => []);
          vid = found[0]?.videoId || '';
        }
        if (vid && !pickedSeeds.includes(vid)) {
          pickedSeeds.push(vid);
          if (artKey) seenSeedArtists.add(artKey);
        }
      }
      const similarBuckets = await Promise.all(
        pickedSeeds.map((vid) => ytmGetSimilarSongs(vid).catch(() => []))
      );
      const interleaved: YtmExploreItem[] = [];
      const maxLen = similarBuckets.reduce((m, b) => Math.max(m, b.length), 0);
      const usedSim = new Set<string>(pickedSeeds);
      for (let i = 0; i < maxLen && interleaved.length < 18; i++) {
        for (const bucket of similarBuckets) {
          const item = bucket[i];
          if (item?.videoId && !usedSim.has(item.videoId)) {
            usedSim.add(item.videoId);
            interleaved.push(item);
          }
        }
      }
      if (AppState.currentState !== 'active') return;
      const seen = new Set<string>();
      const unique = (x: YtmExploreItem) => !!key(x) && !seen.has(key(x)) && !!seen.add(key(x));
      if (!library.length && !releases.length && !interleaved.length) return;
      const next: Feed = {
        library: library.filter(unique),
        explore: releases.filter(unique),
        similar: interleaved,
        at: Date.now(),
      };
      setFeed(next);
      await AsyncStorage.setItem(storageKey, JSON.stringify(next));
      diagnostic('radio', `Refreshed Home feed: similar=${interleaved.length}, library=${next.library.length}, releases=${next.explore.length}, seeds=${pickedSeeds.length}`);
    } catch (e) {
      diagnostic('news', e);
    } finally {
      loading.current = false;
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    const stale = Date.now() - feed.at > 6 * 3600000;
    const missingSimilar = !feed.similar || feed.similar.length === 0;
    if (active && loaded && (stale || missingSimilar)) void Promise.resolve().then(refresh);
  }, [active, loaded, feed.at, feed.similar, refresh]);
  const mark = useCallback(
    (items: YtmExploreItem[]) => {
      const next = [...new Set([...items.map(key), ...read])].slice(0, 500);
      setRead(next);
      AsyncStorage.setItem(seenKey, JSON.stringify(next)).catch((e) => diagnostic('news', e));
    },
    [read]
  );
  return useMemo(() => ({ ...feed, busy, read, mark, refresh }), [feed, busy, read, mark, refresh]);
}

export function NewsButton({
  news,
  onPlay,
}: {
  news: ReturnType<typeof useMusicNews>;
  onPlay: (item: YtmExploreItem) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const all = [...news.library, ...news.explore];
  const count = all.filter((x) => !news.read.includes(key(x))).length;
  return (
    <>
      <TouchableOpacity accessibilityLabel={t('newMusic')} style={s.bell} onPress={() => setOpen(true)}>
        <Bell size={18} color="white" />
        {!!count && <Text style={s.badge}>{count}</Text>}
      </TouchableOpacity>
      <DraggableBottomSheet
        visible={open}
        lightTheme={false}
        onClose={() => setOpen(false)}
        header={<Text style={[s.title, { fontSize: 22 }]}>{t('newMusic')}</Text>}
      >
        <View style={s.row}>
          <TouchableOpacity disabled={news.busy} onPress={news.refresh} style={s.action}>
            {news.busy ? <ActivityIndicator size="small" /> : <RefreshCw size={16} color="white" />}
            <Text style={s.label}>{t('refreshNow')}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => news.mark(all)} style={s.action}>
            <CheckCheck color="white" size={17} />
            <Text style={s.label}>{t('readAll')}</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 120 }}>
          {!all.length && !news.busy && <Text style={s.title}>{t('noReleases')}</Text>}
          {[news.library, news.explore].map(
            (list, i) =>
              !!list.length && (
                <View key={i}>
                  <Text style={s.title}>{i ? t('discoverReleases') : t('yourArtists')}</Text>
                  {list.map((x) => (
                    <TouchableOpacity
                      key={key(x)}
                      style={s.row}
                      onPress={() => {
                        news.mark([x]);
                        setOpen(false);
                        onPlay(x);
                      }}
                    >
                      {!!x.thumbnailUrl && (
                        <Image
                          source={{ uri: x.thumbnailUrl }}
                          style={{ width: 48, height: 48, borderRadius: 13 }}
                        />
                      )}
                      <View style={{ flex: 1 }}>
                        <Text
                          numberOfLines={1}
                          style={{ color: 'white', fontSize: 16, fontWeight: '700' }}
                        >
                          {x.title}
                        </Text>
                        <Text numberOfLines={1} style={{ color: '#ffffffa0' }}>
                          {x.artist}
                        </Text>
                      </View>
                      {!news.read.includes(key(x)) && (
                        <View
                          style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#7bd9ff' }}
                        />
                      )}
                    </TouchableOpacity>
                  ))}
                </View>
              )
          )}
        </ScrollView>
      </DraggableBottomSheet>
    </>
  );
}
const s = StyleSheet.create({
  bell: {
    width: 38,
    height: 38,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderColor: 'rgba(255,255,255,0.10)',
    borderWidth: 1,
    borderRadius: 13,
    justifyContent: 'center',
    alignItems: 'center',
  },
  badge: {
    position: 'absolute',
    right: -3,
    top: -3,
    minWidth: 18,
    textAlign: 'center',
    lineHeight: 17,
    borderRadius: 12,
    fontWeight: '800',
    color: '#0b1120',
    backgroundColor: '#98ddff',
    fontSize: 10,
  },
  row: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 18,
  },
  action: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 10,
    borderRadius: 20,
    alignItems: 'center',
    backgroundColor: '#ffffff12',
  },
  label: { fontWeight: '600', fontSize: 12, color: '#fff' },
  title: { marginHorizontal: 18, marginVertical: 12, fontSize: 17, fontWeight: '800', color: 'white' },
});
