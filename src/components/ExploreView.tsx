import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  ArrowLeft,
  ChevronRight,
  Compass,
  Download,
  Music,
  Play,
  RefreshCw,
  Search,
  User,
  X,
} from 'lucide-react-native';
import type { YtmCollectionDetail, YtmExploreItem, YtmExploreSection } from '../types/music';
import { ytmGetCollection, ytmGetHome, ytmPrefetchStreamUrl, ytmSearch } from '../native/YtmDownloader';
import { formatTime } from './LiquidWaveBar';

type ExploreFilter = 'songs' | 'albums' | 'playlists' | 'artists';

const FILTER_TABS: Array<{ id: ExploreFilter; label: string }> = [
  { id: 'songs', label: 'Músicas' },
  { id: 'albums', label: 'Álbuns' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'artists', label: 'Cantores' },
];

interface ExploreViewProps {
  accentRgb: [number, number, number];
  lightTheme: boolean;
  currentOnlineVideoId: string | null;
  loadingVideoId: string | null;
  isDownloading: boolean;
  downloadedVideoIds?: Set<string>;
  downloadedMetaKeys?: Set<string>;
  headerComponent?: React.ReactElement | null;
  isActive?: boolean;
  onPlayOnlineTrack: (item: YtmExploreItem, listContext?: YtmExploreItem[]) => void;
  onDownloadOnlineTrack: (item: YtmExploreItem) => void;
  onDownloadOnlineCollection: (sourceUrl: string, title: string) => void;
  onActiveCollectionCoverChange?: (coverUri: string | null) => void;
  initialSearch?: { query: string; filter?: ExploreFilter; tick: number } | null;
}

function normExploreMatchKey(title: string, artist: string): string {
  const cleanTitle = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*(official|oficial|video|visualizer|audio|lyric|clipe|hd|4k)[^)]*\)/gi, '')
    .replace(/\[[^\]]*(official|oficial|video|visualizer|audio|lyric|clipe|hd|4k)[^\]]*\]/gi, '')
    .replace(/[^a-z0-9]+/g, '');
  const primaryArtist = artist
    .split(/[,&]|feat\.?|ft\.?/i)[0]
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '');
  return `${cleanTitle}|${primaryArtist}`;
}

export const ExploreView: React.FC<ExploreViewProps> = React.memo(
  ({
    accentRgb,
    lightTheme,
    currentOnlineVideoId,
    loadingVideoId,
    isDownloading,
    downloadedVideoIds,
    downloadedMetaKeys,
    headerComponent,
    isActive = true,
    onPlayOnlineTrack,
    onDownloadOnlineTrack,
    onDownloadOnlineCollection,
    onActiveCollectionCoverChange,
    initialSearch,
  }) => {
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<ExploreFilter>('songs');
    const [homeSections, setHomeSections] = useState<YtmExploreSection[]>([]);
    const [homeLoading, setHomeLoading] = useState(false);
    const [searchResults, setSearchResults] = useState<YtmExploreItem[]>([]);
    const [searching, setSearching] = useState(false);
    const [activeCollection, setActiveCollection] = useState<YtmCollectionDetail | null>(null);
    const [collectionLoading, setCollectionLoading] = useState(false);
    const searchSeqRef = useRef(0);
    const collectionSeqRef = useRef(0);
    const homeLoadedRef = useRef(false);

    const [ar, ag, ab] = accentRgb;
    const accentColor = `rgb(${ar},${ag},${ab})`;
    const textPrimary = lightTheme ? '#141318' : '#f5f6f8';
    const textSecondary = lightTheme ? '#6e6c78' : 'rgba(245,246,248,0.62)';
    const cardBg = lightTheme ? 'rgba(255,255,255,0.82)' : 'rgba(255,255,255,0.06)';
    const borderCol = lightTheme ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.10)';

    const loadHome = useCallback(async (force = false) => {
      if (homeLoadedRef.current && !force) return;
      homeLoadedRef.current = true;
      setHomeLoading(true);
      try {
        const secs = await ytmGetHome();
        setHomeSections(secs);
        // Silently warm top 2 songs from home feed over HTTP/2 -> 0ms instant tap!
        const topHomeSongs = secs
          .flatMap((s) => s.items || [])
          .filter((it) => it.kind === 'song' && it.videoId)
          .slice(0, 2);
        for (const s of topHomeSongs) {
          if (s.videoId) ytmPrefetchStreamUrl(s.videoId).catch(() => {});
        }
      } finally {
        setHomeLoading(false);
      }
    }, []);

    useEffect(() => {
      if (isActive) {
        loadHome(false);
      }
    }, [isActive, loadHome]);

    // Sync open online collection cover into FrostedMirrorBg for 120 FPS adaptive ambient light!
    useEffect(() => {
      onActiveCollectionCoverChange?.(activeCollection?.thumbnailUrl || null);
      return () => {
        onActiveCollectionCoverChange?.(null);
      };
    }, [activeCollection?.thumbnailUrl, onActiveCollectionCoverChange]);

    // Hardware back closes an open online album/playlist/artist view cleanly
    useEffect(() => {
      if (!activeCollection && !collectionLoading) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setActiveCollection(null);
        setCollectionLoading(false);
        return true;
      });
      return () => sub.remove();
    }, [activeCollection, collectionLoading]);

    const runSearch = useCallback(async (q: string, f: ExploreFilter) => {
      const clean = q.trim();
      if (!clean) {
        setSearchResults([]);
        setSearching(false);
        return;
      }
      const seq = ++searchSeqRef.current;
      setSearching(true);
      try {
        const items = await ytmSearch(clean, f);
        if (seq === searchSeqRef.current) {
          setSearchResults(items);
          // Silently prefetch top 3 song results via native OkHttp HTTP/2 -> 0ms play on tap!
          const topSongs = items.filter((it) => it.kind === 'song' && it.videoId).slice(0, 3);
          for (const s of topSongs) {
            if (s.videoId) ytmPrefetchStreamUrl(s.videoId).catch(() => {});
          }
        }
      } finally {
        if (seq === searchSeqRef.current) {
          setSearching(false);
        }
      }
    }, []);

    useEffect(() => {
      if (!initialSearch || !initialSearch.query.trim()) return;
      const nextFilter = initialSearch.filter || 'artists';
      setActiveCollection(null);
      setCollectionLoading(false);
      setFilter(nextFilter);
      setQuery(initialSearch.query.trim());
      runSearch(initialSearch.query.trim(), nextFilter);
    }, [initialSearch?.tick, initialSearch?.query, initialSearch?.filter, runSearch]);

    useEffect(() => {
      const clean = query.trim();
      if (!clean) {
        searchSeqRef.current++;
        setSearchResults([]);
        setSearching(false);
        return;
      }
      const timer = setTimeout(() => {
        runSearch(clean, filter);
      }, 420);
      return () => clearTimeout(timer);
    }, [query, filter, runSearch]);

    const openCollection = useCallback(async (item: YtmExploreItem) => {
      if (!item.browseId) return;
      const seq = ++collectionSeqRef.current;
      setCollectionLoading(true);
      setActiveCollection({
        browseId: item.browseId,
        playlistId: item.playlistId,
        sourceUrl: item.playlistId
          ? `https://music.youtube.com/playlist?list=${item.playlistId}`
          : undefined,
        title: item.title,
        subtitle: item.subtitle || item.artist,
        thumbnailUrl: item.thumbnailUrl,
        tracks: [],
      });
      try {
        const detail = await ytmGetCollection(item.browseId);
        if (seq !== collectionSeqRef.current) return;
        if (detail) {
          setActiveCollection((prev) =>
            prev && prev.browseId === item.browseId
              ? {
                  ...detail,
                  thumbnailUrl: detail.thumbnailUrl || prev.thumbnailUrl,
                  title: detail.title || prev.title,
                }
              : prev
          );
          // Silently pre-warm top 3 songs via native OkHttp HTTP/2 while user glances at the album -> 0ms play!
          const topColSongs = (detail.tracks || [])
            .filter((t) => t.kind === 'song' && t.videoId)
            .slice(0, 3);
          for (const s of topColSongs) {
            if (s.videoId) ytmPrefetchStreamUrl(s.videoId).catch(() => {});
          }
        }
      } finally {
        if (seq === collectionSeqRef.current) {
          setCollectionLoading(false);
        }
      }
    }, []);

    const handleItemPress = useCallback(
      (item: YtmExploreItem, contextList?: YtmExploreItem[]) => {
        if (item.kind === 'song' && item.videoId) {
          onPlayOnlineTrack(item, contextList);
        } else if (item.browseId) {
          openCollection(item);
        }
      },
      [onPlayOnlineTrack, openCollection]
    );

    const isItemDownloaded = useCallback(
      (item: YtmExploreItem): boolean => {
        if (item.kind !== 'song') return false;
        if (item.videoId && downloadedVideoIds?.has(item.videoId)) return true;
        if (downloadedMetaKeys && downloadedMetaKeys.size > 0 && item.title) {
          const mk = normExploreMatchKey(item.title, item.artist || '');
          if (mk.length > 3 && downloadedMetaKeys.has(mk)) return true;
        }
        return false;
      },
      [downloadedVideoIds, downloadedMetaKeys]
    );

    const renderSongRow = (item: YtmExploreItem, contextList: YtmExploreItem[], keyStr: string) => {
      const isActive = !!item.videoId && item.videoId === currentOnlineVideoId;
      const isLoadingThis = !!item.videoId && item.videoId === loadingVideoId;
      const alreadyDownloaded = isItemDownloaded(item);
      return (
        <TouchableOpacity
          key={keyStr}
          activeOpacity={0.78}
          onPress={() => handleItemPress(item, contextList)}
          style={[
            styles.row,
            isActive && { backgroundColor: `rgba(${ar},${ag},${ab},0.16)` },
          ]}
        >
          <View style={styles.thumbWrap}>
            {item.thumbnailUrl ? (
              <Image source={{ uri: item.thumbnailUrl }} style={styles.rowThumb} />
            ) : (
              <View style={[styles.rowThumb, styles.fallback]}>
                <Music size={17} color="#8f95a6" />
              </View>
            )}
            {isLoadingThis && (
              <View style={styles.thumbLoadingOverlay}>
                <ActivityIndicator size="small" color="#ffffff" />
              </View>
            )}
          </View>

          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={[styles.rowTitle, { color: isActive ? accentColor : textPrimary }]}
            >
              {item.title}
            </Text>
            <Text numberOfLines={1} style={[styles.rowSub, { color: textSecondary }]}>
              {item.artist}
              {item.durationSec > 0 ? ` • ${formatTime(item.durationSec)}` : ''}
            </Text>
          </View>

          {item.kind === 'song' && item.videoId ? (
            <TouchableOpacity
              disabled={alreadyDownloaded}
              onPress={(e) => {
                e.stopPropagation();
                if (!alreadyDownloaded) onDownloadOnlineTrack(item);
              }}
              style={[
                styles.dlMiniBtn,
                {
                  backgroundColor: alreadyDownloaded
                    ? lightTheme
                      ? 'rgba(0,0,0,0.04)'
                      : 'rgba(255,255,255,0.03)'
                    : cardBg,
                  borderColor: borderCol,
                  opacity: alreadyDownloaded ? 0.3 : 1,
                },
              ]}
            >
              <Download size={15} color={alreadyDownloaded ? textSecondary : textPrimary} />
            </TouchableOpacity>
          ) : (
            <ChevronRight size={18} color={textSecondary} />
          )}
        </TouchableOpacity>
      );
    };

    // ---- Inline Online Collection Detail (Album / Playlist / Artist) ----
    if (activeCollection) {
      const songTracks = activeCollection.tracks.filter((t) => t.kind === 'song' && t.videoId);
      return (
        <View style={{ flex: 1 }}>
          <View style={styles.colTopBar}>
            <TouchableOpacity
              onPress={() => setActiveCollection(null)}
              style={[styles.circleBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
            >
              <ArrowLeft size={20} color={textPrimary} />
            </TouchableOpacity>
            <Text numberOfLines={1} style={[styles.colTopTitle, { color: textPrimary }]}>
              {activeCollection.title}
            </Text>
            <View style={{ width: 38 }} />
          </View>

          <FlatList
            data={songTracks}
            keyExtractor={(item, idx) => `${item.videoId || item.title}_${idx}`}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 120 }}
            ListHeaderComponent={
              <View style={styles.colHero}>
                {activeCollection.thumbnailUrl ? (
                  <Image
                    source={{ uri: activeCollection.thumbnailUrl }}
                    style={styles.colHeroCover}
                  />
                ) : (
                  <View style={[styles.colHeroCover, styles.fallback]}>
                    <Music size={54} color="rgba(255,255,255,0.3)" />
                  </View>
                )}
                <Text style={[styles.colHeroTitle, { color: textPrimary }]}>
                  {activeCollection.title}
                </Text>
                {!!activeCollection.subtitle && (
                  <Text style={[styles.colHeroSub, { color: textSecondary }]}>
                    {activeCollection.subtitle}
                  </Text>
                )}

                <View style={styles.colActions}>
                  <TouchableOpacity
                    disabled={songTracks.length === 0}
                    onPress={() => {
                      if (songTracks.length > 0) onPlayOnlineTrack(songTracks[0], songTracks);
                    }}
                    style={[
                      styles.colPrimaryBtn,
                      { backgroundColor: accentColor, opacity: songTracks.length === 0 ? 0.5 : 1 },
                    ]}
                  >
                    {loadingVideoId && songTracks.some((t) => t.videoId === loadingVideoId) ? (
                      <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                      <Play size={16} color="#ffffff" fill="#ffffff" />
                    )}
                    <Text style={styles.colPrimaryBtnText}>Ouvir online</Text>
                  </TouchableOpacity>

                  {!!activeCollection.sourceUrl && (
                    <TouchableOpacity
                      onPress={() =>
                        onDownloadOnlineCollection(
                          activeCollection.sourceUrl!,
                          activeCollection.title
                        )
                      }
                      style={[
                        styles.colSecondaryBtn,
                        {
                          backgroundColor: cardBg,
                          borderColor: borderCol,
                        },
                      ]}
                    >
                      <Download size={16} color={textPrimary} />
                      <Text style={[styles.colSecondaryBtnText, { color: textPrimary }]}>
                        {isDownloading ? 'Na fila' : 'Baixar tudo'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            }
            ListEmptyComponent={
              collectionLoading ? (
                <View style={styles.centerBox}>
                  <ActivityIndicator size="large" color={accentColor} />
                  <Text style={[styles.centerSub, { color: textSecondary }]}>
                    Carregando faixas do YouTube Music...
                  </Text>
                </View>
              ) : (
                <View style={styles.centerBox}>
                  <Text style={[styles.centerSub, { color: textSecondary }]}>
                    Nenhuma faixa encontrada nesta coleção.
                  </Text>
                </View>
              )
            }
            renderItem={({ item, index }) =>
              renderSongRow(item, songTracks, `${item.videoId}_${index}`)
            }
          />
        </View>
      );
    }

    // ---- Main Explore Feed & Live Search ----
    const hasQuery = query.trim().length > 0;

    return (
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 18,
          paddingTop: headerComponent ? 0 : 12,
          paddingBottom: 120,
        }}
      >
        {headerComponent || null}

        {/* Search Input */}
        <View style={[styles.searchBox, { backgroundColor: cardBg, borderColor: borderCol }]}>
          <Search size={17} color={textSecondary} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => runSearch(query, filter)}
            returnKeyType="search"
            placeholder="Buscar no YouTube Music..."
            placeholderTextColor={textSecondary}
            style={[styles.searchInput, { color: textPrimary }]}
          />
          {hasQuery && (
            <TouchableOpacity onPress={() => setQuery('')}>
              <X size={17} color={textSecondary} />
            </TouchableOpacity>
          )}
        </View>

        {/* Filter Chips */}
        {hasQuery && (
          <View style={styles.chipsRow}>
            {FILTER_TABS.map((tab) => {
              const active = filter === tab.id;
              return (
                <TouchableOpacity
                  key={tab.id}
                  onPress={() => setFilter(tab.id)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? accentColor : cardBg,
                      borderColor: active ? accentColor : borderCol,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: active ? '#ffffff' : textPrimary,
                      fontSize: 12.5,
                      fontWeight: '800',
                    }}
                  >
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {hasQuery ? (
          searching ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={accentColor} />
              <Text style={[styles.centerSub, { color: textSecondary }]}>
                Buscando no YouTube Music...
              </Text>
            </View>
          ) : searchResults.length === 0 ? (
            <View style={styles.centerBox}>
              <Compass size={38} color={textSecondary} />
              <Text style={[styles.centerTitle, { color: textPrimary }]}>Nenhum resultado</Text>
              <Text style={[styles.centerSub, { color: textSecondary }]}>
                Tente outro nome de música, cantor ou álbum.
              </Text>
            </View>
          ) : (
            <View style={{ marginTop: 4 }}>
              {searchResults.map((item, idx) => {
                if (item.kind === 'artist') {
                  return (
                    <TouchableOpacity
                      key={`art_${item.browseId || idx}`}
                      activeOpacity={0.78}
                      onPress={() => openCollection(item)}
                      style={styles.row}
                    >
                      {item.thumbnailUrl ? (
                        <Image source={{ uri: item.thumbnailUrl }} style={styles.artistThumb} />
                      ) : (
                        <View style={[styles.artistThumb, styles.fallback]}>
                          <User size={20} color="#8f95a6" />
                        </View>
                      )}
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={[styles.rowTitle, { color: textPrimary }]}>
                          {item.title}
                        </Text>
                        <Text numberOfLines={1} style={[styles.rowSub, { color: textSecondary }]}>
                          {item.subtitle || 'Cantor'}
                        </Text>
                      </View>
                      <ChevronRight size={18} color={textSecondary} />
                    </TouchableOpacity>
                  );
                }
                return renderSongRow(
                  item,
                  searchResults.filter((x) => x.kind === 'song' && x.videoId),
                  `sr_${item.videoId || item.browseId || idx}_${idx}`
                );
              })}
            </View>
          )
        ) : homeLoading && homeSections.length === 0 ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={accentColor} />
            <Text style={[styles.centerSub, { color: textSecondary }]}>
              Carregando novidades do YouTube Music...
            </Text>
          </View>
        ) : homeSections.length === 0 ? (
          <View style={styles.centerBox}>
            <Compass size={40} color={textSecondary} />
            <Text style={[styles.centerTitle, { color: textPrimary }]}>
              Explorar YouTube Music
            </Text>
            <Text style={[styles.centerSub, { color: textSecondary }]}>
              Conecte-se à internet para ouvir em streaming ou buscar novas faixas.
            </Text>
            <TouchableOpacity
              onPress={() => loadHome(true)}
              style={[styles.retryBtn, { backgroundColor: accentColor }]}
            >
              <RefreshCw size={15} color="#ffffff" />
              <Text style={{ color: '#ffffff', fontWeight: '800', fontSize: 13 }}>
                Tentar novamente
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={{ gap: 22, marginTop: 14 }}>
            {homeSections.map((sec, sIdx) => {
              const songsInSec = sec.items.filter((x) => x.kind === 'song' && x.videoId);
              return (
                <View key={`sec_${sIdx}_${sec.title}`}>
                  <Text style={[styles.sectionTitle, { color: textPrimary }]}>{sec.title}</Text>
                  {sec.layout === 'list' ? (
                    <View>
                      {sec.items
                        .slice(0, 8)
                        .map((item, idx) =>
                          renderSongRow(
                            item,
                            songsInSec,
                            `hs_${sIdx}_${item.videoId || item.browseId || idx}`
                          )
                        )}
                    </View>
                  ) : (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ gap: 12, paddingRight: 6 }}
                    >
                      {sec.items.map((item, idx) => (
                        <TouchableOpacity
                          key={`hc_${sIdx}_${item.browseId || item.videoId || idx}`}
                          activeOpacity={0.84}
                          onPress={() => handleItemPress(item, songsInSec)}
                          style={[styles.card, { backgroundColor: cardBg, borderColor: borderCol }]}
                        >
                          {item.thumbnailUrl ? (
                            <Image source={{ uri: item.thumbnailUrl }} style={styles.cardImg} />
                          ) : (
                            <View style={[styles.cardImg, styles.fallback]}>
                              <Music size={34} color="rgba(255,255,255,0.28)" />
                            </View>
                          )}
                          <View style={styles.cardFooter}>
                            <Text numberOfLines={1} style={[styles.cardTitle, { color: textPrimary }]}>
                              {item.title}
                            </Text>
                            <Text numberOfLines={1} style={[styles.cardSub, { color: textSecondary }]}>
                              {item.artist || item.subtitle}
                            </Text>
                          </View>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    );
  }
);

const styles = StyleSheet.create({
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    height: 44,
    marginTop: 12,
  },
  searchInput: {
    flex: 1,
    fontSize: 14.5,
    paddingVertical: 0,
  },
  chipsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
    marginBottom: 8,
  },
  chip: {
    flex: 1,
    height: 34,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.3,
    marginBottom: 10,
  },
  row: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 8,
    borderRadius: 14,
  },
  thumbWrap: {
    position: 'relative',
  },
  rowThumb: {
    width: 48,
    height: 48,
    borderRadius: 11,
    backgroundColor: '#1e2028',
  },
  artistThumb: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#1e2028',
  },
  thumbLoadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  rowSub: {
    fontSize: 12,
    marginTop: 2,
  },
  dlMiniBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    width: 144,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cardImg: {
    width: 144,
    height: 144,
  },
  cardFooter: {
    padding: 9,
  },
  cardTitle: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  cardSub: {
    fontSize: 11.5,
    marginTop: 2,
  },
  fallback: {
    backgroundColor: '#1d1f28',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerBox: {
    alignItems: 'center',
    paddingVertical: 54,
    paddingHorizontal: 20,
    gap: 10,
  },
  centerTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  centerSub: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 14,
    marginTop: 6,
  },
  colTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 8,
  },
  circleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colTopTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '800',
    textAlign: 'center',
  },
  colHero: {
    alignItems: 'center',
    paddingTop: 6,
    paddingBottom: 18,
  },
  colHeroCover: {
    width: 190,
    height: 190,
    borderRadius: 22,
    marginBottom: 14,
  },
  colHeroTitle: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
    textAlign: 'center',
    paddingHorizontal: 12,
  },
  colHeroSub: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 4,
    textAlign: 'center',
  },
  colActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  colPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 16,
  },
  colPrimaryBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '800',
  },
  colSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
  },
  colSecondaryBtnText: {
    fontSize: 14,
    fontWeight: '800',
  },
});
