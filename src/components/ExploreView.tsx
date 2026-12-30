import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState,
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
  ArrowLeft, Plus, MoreVertical, Check,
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
import { findLocalMatch, type DownloadedTrackIndex } from '../utils/online';
import { formatTime } from './LiquidWaveBar';
import { useI18n } from '../i18n/translations';

type ExploreFilter = 'songs' | 'albums' | 'playlists' | 'artists';

const FILTER_TABS: { id: ExploreFilter; labelKey: 'exploreFilterSongs' | 'exploreFilterAlbums' | 'exploreFilterPlaylists' | 'exploreFilterArtists' }[] = [
  { id: 'songs', labelKey: 'exploreFilterSongs' },
  { id: 'albums', labelKey: 'exploreFilterAlbums' },
  { id: 'playlists', labelKey: 'exploreFilterPlaylists' },
  { id: 'artists', labelKey: 'exploreFilterArtists' },
];

interface ExploreViewProps {
  accentRgb: [number, number, number];
  lightTheme: boolean;
  currentOnlineVideoId: string | null;
  loadingVideoId: string | null;
  downloadedVideoIds?: Set<string>;
  downloadedMetaKeys?: Set<string>;
  downloadedTrackIndex?: DownloadedTrackIndex;
  headerComponent?: React.ReactElement | null;
  renderPlaylistsSection?: (isOffline: boolean) => React.ReactNode;
  isActive?: boolean;
  onOnlineStatusChange?: (online: boolean) => void;
  onPlayOnlineTrack: (item: YtmExploreItem, listContext?: YtmExploreItem[]) => void;
  jobs:string[];
  downloadPct:number;
  onInstall:(detail:YtmCollectionDetail)=>void;
  onOptions: (item: YtmExploreItem) => void;
  onSave: (url:string,name?:string,into?:string,detail?:YtmCollectionDetail)=>void;
  recommendations: YtmExploreItem[];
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
    currentOnlineVideoId,
    loadingVideoId,
    downloadedVideoIds,
    downloadedMetaKeys,
    downloadedTrackIndex,
    headerComponent,
    renderPlaylistsSection,
    isActive = true,
    onOnlineStatusChange,
    onPlayOnlineTrack,
    onOptions, onSave, recommendations, jobs, downloadPct, onInstall,
    onActiveCollectionCoverChange,
    initialSearch,
  }) => {
    const { t } = useI18n();
    const [query, setQuery] = useState('');
    const [searchResults, setSearchResults] = useState<YtmExploreItem[]>([]);
    const [searching, setSearching] = useState(false);
    const [recent,setRecent] = useState<string[]>([]);
    useEffect(()=>{
      AsyncStorage.getItem('explore:recent').then(raw=>{
        if (raw) setRecent(JSON.parse(raw));
      }).catch(()=>{});
    },[]);
    const remember = useCallback((value:string)=>{
      const q=value.trim();
      if (!q) return;
      if (recent[0]===q) return;
      const next=[q,...recent.filter(r=>r.toLowerCase()!==q.toLowerCase())].slice(0,10);
      setRecent(next);
      AsyncStorage.setItem('explore:recent',JSON.stringify(next)).catch(()=>{});
    },[recent]);
    useEffect(()=>{
      if (!isActive || !query.trim() || !searchResults.length || searching) return;
      const timer=setTimeout(()=>remember(query),1200);
      return ()=>clearTimeout(timer);
    },[query,searchResults,searching,isActive,remember]);

    const [filter, setFilter] = useState<ExploreFilter>('songs');
    const [homeSections, setHomeSections] = useState<YtmExploreSection[]>([]);
    const [homeLoading, setHomeLoading] = useState(false);
    const [homeTried, setHomeTried] = useState(false);
    const [activeCollection, setActiveCollection] = useState<YtmCollectionDetail | null>(null);
    const [collectionLoading, setCollectionLoading] = useState(false);
    const [showAllArtistSongs, setShowAllArtistSongs] = useState(false);
    const searchSeqRef = useRef(0);
    const collectionSeqRef = useRef(0);
    const homeLoadedRef = useRef(false);

    const [ar, ag, ab] = accentRgb;
    const accentColor = `rgb(${ar},${ag},${ab})`;
    const textPrimary = '#f5f6f8';
    const textSecondary = 'rgba(245,246,248,0.62)';
    const cardBg = 'rgba(255,255,255,0.06)';
    const borderCol = 'rgba(255,255,255,0.10)';

    const loadHome = useCallback(async (force = false) => {
      if (homeLoadedRef.current && !force) return;
      homeLoadedRef.current = true;
      setHomeLoading(true);
      try {
        const secs = await ytmGetHome();
        setHomeSections(secs);
        onOnlineStatusChange?.(secs.length > 0);
        if (secs.length === 0) {
          // Allow silent re-attempt next time Home becomes active (e.g. after reconnecting to Wi-Fi)
          homeLoadedRef.current = false;
        }
        // Silently warm top 2 songs from home feed over HTTP/2 -> 0ms instant tap!
        const topHomeSongs = secs
          .flatMap((s) => s.items || [])
          .filter((it) => it.kind === 'song' && it.videoId)
          .slice(0, 2);
        for (const s of topHomeSongs) {
          if (AppState.currentState==='active' && s.videoId) ytmPrefetchStreamUrl(s.videoId).catch(() => {});
        }
      } finally {
        setHomeTried(true);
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
            if (AppState.currentState==='active' && s.videoId) ytmPrefetchStreamUrl(s.videoId).catch(() => {});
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

    }, [initialSearch]);

    useEffect(() => {
      if (!isActive) return;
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
    }, [query, filter, runSearch,isActive]);

    const openCollection = useCallback(async (item: YtmExploreItem) => {
      if (!item.browseId) return;
      const seq = ++collectionSeqRef.current;
      setShowAllArtistSongs(false);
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
            if (AppState.currentState==='active' && s.videoId) ytmPrefetchStreamUrl(s.videoId).catch(() => {});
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
        if (downloadedTrackIndex) {
          if (
            findLocalMatch(
              {
                title: item.title,
                artist: item.artist || '',
                videoId: item.videoId,
                durationSec: item.durationSec,
              },
              downloadedTrackIndex
            )
          ) {
            return true;
          }
        }
        if (item.videoId && downloadedVideoIds?.has(item.videoId)) return true;
        if (downloadedMetaKeys && downloadedMetaKeys.size > 0 && item.title) {
          const mk = normExploreMatchKey(item.title, item.artist || '');
          if (mk.length > 3 && downloadedMetaKeys.has(mk)) return true;
        }
        return false;
      },
      [downloadedTrackIndex, downloadedVideoIds, downloadedMetaKeys]
    );

    const actions = (item:YtmExploreItem) => {
      const song = item.kind==='song';
      if (item.kind==='artist') return <ChevronRight size={17} color={textSecondary}/>;
      return <TouchableOpacity accessibilityLabel={song?t('moreOptions'):t('saveOnline')}
        onPress={e=>{
          e.stopPropagation();
          remember(query);
          if (song) onOptions(item);
          else onSave('https://music.youtube.com/browse/'+(item.browseId || 'VL'+item.playlistId),item.title);
        }} style={[styles.dlMiniBtn,{borderColor:borderCol,backgroundColor:cardBg}]}>
        {song?<MoreVertical color={textPrimary} size={18}/>:<Plus color={textPrimary} size={19}/>}
      </TouchableOpacity>;
    };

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

          {alreadyDownloaded && <Check size={14} color="#68dba6"/>}
          {actions(item)}
        </TouchableOpacity>
      );
    };

    // ---- Inline Online Collection Detail (Album / Playlist / Artist) ----
    if (activeCollection) {
      const isArtistPage = activeCollection.browseId.startsWith('UC');
      const songTracks = activeCollection.tracks.filter((t) => t.kind === 'song' && t.videoId);
      const displayedSongs =
        isArtistPage && !showAllArtistSongs ? songTracks.slice(0, 5) : songTracks;
      const artistAlbums = activeCollection.albums || [];
      const artistSingles = activeCollection.singles || [];
      const readyOffline = songTracks.length>0 && songTracks.every(isItemDownloaded);
      const busy = jobs.includes(activeCollection.title);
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
            data={displayedSongs}
            keyExtractor={(item, idx) => `${item.videoId || item.title}_${idx}`}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 120 }}
            ListHeaderComponent={
              <View style={styles.colHero}>
                {activeCollection.thumbnailUrl ? (
                  <Image
                    source={{ uri: activeCollection.thumbnailUrl }}
                    style={[
                      styles.colHeroCover,
                      isArtistPage && { borderRadius: 95 },
                    ]}
                  />
                ) : (
                  <View
                    style={[
                      styles.colHeroCover,
                      styles.fallback,
                      isArtistPage && { borderRadius: 95 },
                    ]}
                  >
                    {isArtistPage ? (
                      <User size={54} color="rgba(255,255,255,0.3)" />
                    ) : (
                      <Music size={54} color="rgba(255,255,255,0.3)" />
                    )}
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

                {/* Harmonious One UI Dark Frosted Hero Actions: [+ Save] [Crisp White Play] [Download / Offline] */}
                <View style={styles.colHeroActionsRow}>
                  {!isArtistPage && songTracks.length > 0 && (
                    <View style={styles.colHeroActionSlot}>
                      <TouchableOpacity
                        activeOpacity={0.8}
                        delayPressIn={0}
                        accessibilityLabel={t('saveOnline')}
                        onPress={() =>
                          onSave(
                            activeCollection.sourceUrl ||
                              'https://music.youtube.com/browse/' + activeCollection.browseId,
                            activeCollection.title,
                            undefined,
                            activeCollection
                          )
                        }
                        style={[
                          styles.colHeroSideCircle,
                          { backgroundColor: cardBg, borderColor: 'rgba(255,255,255,0.14)' },
                        ]}
                      >
                        <Plus size={20} color={textPrimary} />
                      </TouchableOpacity>
                      <Text numberOfLines={1} style={[styles.colHeroActionLabel, { color: textSecondary }]}>
                        {t('saveShort')}
                      </Text>
                    </View>
                  )}

                  <View style={styles.colHeroActionSlot}>
                    <TouchableOpacity
                      activeOpacity={0.86}
                      delayPressIn={0}
                      disabled={songTracks.length === 0}
                      accessibilityLabel={t('playOnline')}
                      onPress={() => {
                        if (songTracks.length > 0) onPlayOnlineTrack(songTracks[0], songTracks);
                      }}
                      style={[
                        styles.colHeroPlayCircle,
                        { opacity: songTracks.length === 0 ? 0.45 : 1 },
                      ]}
                    >
                      {loadingVideoId && songTracks.some((t) => t.videoId === loadingVideoId) ? (
                        <ActivityIndicator size="small" color="#0e0f13" />
                      ) : (
                        <Play
                          size={24}
                          color="#0e0f13"
                          fill="#0e0f13"
                          style={{ transform: [{ translateX: 1.5 }] }}
                        />
                      )}
                    </TouchableOpacity>
                    <Text numberOfLines={1} style={[styles.colHeroActionLabel, { color: textPrimary }]}>
                      {t('playShort')}
                    </Text>
                  </View>

                  {!isArtistPage && songTracks.length > 0 && !readyOffline && (
                    <View style={styles.colHeroActionSlot}>
                      <TouchableOpacity
                        activeOpacity={0.8}
                        delayPressIn={0}
                        disabled={busy}
                        accessibilityLabel={t('offlineBtn')}
                        onPress={() => onInstall(activeCollection)}
                        style={[
                          styles.colHeroSideCircle,
                          busy
                            ? {
                                backgroundColor: `rgba(${ar},${ag},${ab},0.20)`,
                                borderColor: `rgba(${ar},${ag},${ab},0.46)`,
                              }
                            : {
                                backgroundColor: cardBg,
                                borderColor: 'rgba(255,255,255,0.14)',
                              },
                        ]}
                      >
                        {busy ? (
                          <Text style={{ color: '#ffffff', fontSize: 11.5, fontWeight: '800' }}>
                            {jobs[0] === activeCollection.title ? `${downloadPct}%` : '…'}
                          </Text>
                        ) : (
                          <Download size={19} color={textPrimary} />
                        )}
                      </TouchableOpacity>
                      <Text numberOfLines={1} style={[styles.colHeroActionLabel, { color: textSecondary }]}>
                        {busy
                          ? jobs[0] === activeCollection.title
                            ? `${downloadPct}%`
                            : t('inQueueShort')
                          : t('downloadShort')}
                      </Text>
                    </View>
                  )}
                </View>

                {isArtistPage && songTracks.length > 0 && (
                  <View style={styles.artistSectionHeader}>
                    <Text style={[styles.sectionTitle, { color: textPrimary, marginBottom: 0 }]}>
                      {t('artistTop5')}
                    </Text>
                    {songTracks.length > 5 && (
                      <TouchableOpacity
                        activeOpacity={0.76}
                        onPress={() => setShowAllArtistSongs((prev) => !prev)}
                        style={[styles.artistMorePill, { backgroundColor: cardBg, borderColor: borderCol }]}
                      >
                        <Text style={{ color: textPrimary, fontSize: 12, fontWeight: '700' }}>
                          {showAllArtistSongs ? t('close') : t('homeSeeAll')}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>
            }
            ListFooterComponent={
              isArtistPage && (artistAlbums.length > 0 || artistSingles.length > 0) ? (
                <View style={{ gap: 22, marginTop: 22 }}>
                  {artistAlbums.length > 0 && (
                    <View>
                      <Text style={[styles.sectionTitle, { color: textPrimary }]}>
                        {t('albumsHeading')}
                      </Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={{ gap: 12, paddingRight: 6 }}
                      >
                        {artistAlbums.map((item, idx) => (
                          <TouchableOpacity
                            key={`aa_${item.browseId || idx}`}
                            activeOpacity={0.84}
                            onPress={() => openCollection(item)}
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
                                {item.subtitle || item.artist}
                              </Text>
                            </View>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    </View>
                  )}

                  {artistSingles.length > 0 && (
                    <View>
                      <Text style={[styles.sectionTitle, { color: textPrimary }]}>
                        {t('singlesAndEpsHeading')}
                      </Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={{ gap: 12, paddingRight: 6 }}
                      >
                        {artistSingles.map((item, idx) => (
                          <TouchableOpacity
                            key={`as_${item.browseId || idx}`}
                            activeOpacity={0.84}
                            onPress={() => openCollection(item)}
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
                                {item.subtitle || item.artist}
                              </Text>
                            </View>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    </View>
                  )}
                </View>
              ) : undefined
            }
            ListEmptyComponent={
              collectionLoading ? (
                <View style={styles.centerBox}>
                  <ActivityIndicator size="large" color={accentColor} />
                  <Text style={[styles.centerSub, { color: textSecondary }]}>
                    {t('loadingCollectionTracks')}
                  </Text>
                </View>
              ) : (
                <View style={styles.centerBox}>
                  <Text style={[styles.centerSub, { color: textSecondary }]}>
                    {t('emptyCollectionTracks')}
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

    // ---- Main Unified Home Feed (Playlists on top + Explore recommendations below) & Live Search ----
    const hasQuery = query.trim().length > 0;
    const isOfflineHome = homeTried && !homeLoading && homeSections.length === 0;
    const hasOnlineRecommendations = homeSections.length > 0;

    return (
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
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
            onSubmitEditing={() => {remember(query);runSearch(query,filter);}}
            returnKeyType="search"
            placeholder={t('exploreSearchPlaceholder')}
            placeholderTextColor={textSecondary}
            style={[styles.searchInput, { color: textPrimary }]}
          />
          {hasQuery && (
            <TouchableOpacity onPress={() => setQuery('')}>
              <X size={17} color={textSecondary} />
            </TouchableOpacity>
          )}
        </View>

        {/* User's Playlists at the top of Home (shows all saved playlists when offline, compact top grid when online) */}
        {!hasQuery && renderPlaylistsSection && (
          <View style={{ marginTop: 14 }}>
            {renderPlaylistsSection(isOfflineHome)}
          </View>
        )}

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
                    {t(tab.labelKey)}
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
                {t('exploreSearching')}
              </Text>
            </View>
          ) : searchResults.length === 0 ? (
            <View style={styles.centerBox}>
              <Compass size={38} color={textSecondary} />
              <Text style={[styles.centerTitle, { color: textPrimary }]}>{t('exploreNoResults')}</Text>
              <Text style={[styles.centerSub, { color: textSecondary }]}>
                {t('exploreNoResultsSub')}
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
                          {item.subtitle || t('artistSingular')}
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
        ) : homeLoading && !hasOnlineRecommendations ? (
          renderPlaylistsSection ? (
            <View style={{ alignItems: 'center', paddingVertical: 20 }}>
              <ActivityIndicator size="small" color={textSecondary} />
            </View>
          ) : (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={accentColor} />
              <Text style={[styles.centerSub, { color: textSecondary }]}>
                {t('exploreLoadingHome')}
              </Text>
            </View>
          )
        ) : !hasOnlineRecommendations ? (
          renderPlaylistsSection ? null : (
            <View style={styles.centerBox}>
              <Compass size={40} color={textSecondary} />
              <Text style={[styles.centerTitle, { color: textPrimary }]}>
                {t('exploreOfflineTitle')}
              </Text>
              <Text style={[styles.centerSub, { color: textSecondary }]}>
                {t('exploreOfflineSub')}
              </Text>
              <TouchableOpacity
                onPress={() => loadHome(true)}
                style={[styles.retryBtn, { backgroundColor: accentColor }]}
              >
                <RefreshCw size={15} color="#ffffff" />
                <Text style={{ color: '#ffffff', fontWeight: '800', fontSize: 13 }}>
                  {t('tryAgain')}
                </Text>
              </TouchableOpacity>
            </View>
          )
        ) : (
          <View style={{ gap: 22, marginTop: 22 }}>
            {[recent, [...new Set([...recommendations.map(i=>i.artist), 'Pop','Rock','Hip hop','Jazz','Indie'])].filter(Boolean).slice(0,8)].map((values,i)=>
              values.length>0 && <View key={`chips_${i}`}>
                <Text style={[styles.sectionTitle,{color:textPrimary}]}>{i?t('quickSearch'):t('recentSearches')}</Text>
                <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8}}>
                  {values.map(value=><TouchableOpacity key={value} onPress={()=>{setQuery(value);remember(value);}}
                    style={{paddingHorizontal:14,paddingVertical:9,backgroundColor:cardBg,borderRadius:22,borderWidth:1,borderColor:borderCol}}>
                    <Text numberOfLines={1} style={{color:textPrimary,maxWidth:180}}>{value}</Text>
                  </TouchableOpacity>)}
                </ScrollView>
              </View>
            )}
            {!!recommendations.length && (
              <View>
                <Text style={[styles.sectionTitle,{color:textPrimary}]}>{t('homeRecommendedForYou')}</Text>
                {recommendations
                  .slice(0, 12)
                  .map((item, idx) =>
                    renderSongRow(
                      item,
                      recommendations.filter((x) => x.kind === 'song' && x.videoId),
                      `rec_${item.browseId || item.videoId || item.title}_${idx}`
                    )
                  )}
              </View>
            )}
            {homeSections
              .filter((sec) => {
                // Avoid dumping random/generic unrelated hits when we have personalized artist recommendations
                if (recommendations.length >= 4) {
                  return !/em alta no brasil|top brasil|global|chart|trending/i.test(sec.title);
                }
                return true;
              })
              .map((sec, sIdx) => {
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
                          <View style={{position:'absolute',right:6,top:6,borderRadius:22,backgroundColor:'#101016cc'}}>{actions(item)}</View>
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
  colHeroActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 24,
    marginTop: 18,
  },
  colHeroActionSlot: {
    alignItems: 'center',
    minWidth: 64,
    gap: 6,
  },
  colHeroPlayCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
  colHeroSideCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colHeroActionLabel: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  artistSectionHeader: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 24,
    marginBottom: 4,
  },
  artistMorePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
});

ExploreView.displayName = 'ExploreView';
