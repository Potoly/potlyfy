import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Animated,
  FlatList,
  Image,
  PanResponder,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  ArrowLeft, Download, Cloud, CircleCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Heart,
  Image as ImageIcon,
  ListPlus,
  MoreVertical,
  Music,
  Pause,
  Play,
  Search,
  Share2,
  Shuffle,
  Trash2,
  User,
} from 'lucide-react-native';
import type { Album, Track } from '../types/music';
import {
  groupArtistDiscography,
  orderTracksByAlbumProximity,
  type ArtistGroup,
  type ArtistReleaseGroup,
} from '../utils/artistParser';
import { recordPerfEvent } from '../utils/perfMonitor';
import {
  ytmGetArtistDiscography,
  type OfficialArtistRelease,
} from '../native/YtmDownloader';
import { formatTime } from './LiquidWaveBar';
import { DraggableBottomSheet } from './DraggableBottomSheet';
import { useI18n } from '../i18n/translations';

const DISCO_CACHE_KEY = '@potlyfy_artist_disco_v1';
const DISCO_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const memoryDiscoCache = new Map<string, { ts: number; releases: OfficialArtistRelease[] }>();

const ARTIST_TRACK_ROW_H = 66;

interface ArtistTrackRowProps {
  item: Track;
  index: number;
  isCurrent: boolean;
  accentRgb: [number, number, number];
  accentColor: string;
  textPrimary: string;
  textSecondary: string;
  onPlayTrack: (index: number) => void;
  onOpenMenu: (track: Track) => void;
}

const ArtistTrackRow: React.FC<ArtistTrackRowProps> = React.memo(
  ({
    item,
    index,
    isCurrent,
    accentRgb,
    accentColor,
    textPrimary,
    textSecondary,
    onPlayTrack,
    onOpenMenu,
  }) => (
    <TouchableOpacity
      activeOpacity={0.78}
      onPress={() => onPlayTrack(index)}
      onLongPress={() => onOpenMenu(item)}
      style={[
        styles.trackRow,
        isCurrent && {
          backgroundColor: `rgba(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]},0.15)`,
        },
      ]}
    >
      {item.coverUri ? (
        <Image source={{ uri: item.coverUri }} fadeDuration={0} style={styles.trackThumb} />
      ) : (
        <View style={[styles.trackThumb, styles.coverFallback]}>
          <Music size={16} color="#8f95a6" />
        </View>
      )}

      <View style={styles.trackMeta}>
        <Text
          numberOfLines={1}
          style={[styles.trackTitle, { color: isCurrent ? accentColor : textPrimary }]}
        >
          {item.title}
        </Text>
        <Text numberOfLines={1} style={[styles.trackArtist, { color: textSecondary }]}>
          {item.artist}
          {item.durationSec > 0 ? ` • ${formatTime(item.durationSec)}` : ''}
        </Text>
      </View>
      {item.isOnline ? <Cloud size={15} color={textSecondary}/> : <CircleCheck size={14} color="#68dba6"/>}

      <TouchableOpacity
        delayPressIn={0}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
        onPress={(e) => {
          e.stopPropagation();
          onOpenMenu(item);
        }}
        style={styles.moreBtn}
      >
        <MoreVertical size={18} color={textSecondary} />
      </TouchableOpacity>
    </TouchableOpacity>
  )
);

interface ArtistDetailViewProps {
  artist: ArtistGroup;
  allAlbums: Album[];
  currentTrackId: string | null;
  isThisArtistActive: boolean;
  isPlaying: boolean;
  accentRgb: [number, number, number];
  lightTheme: boolean;
  onBack: () => void;
  onOpenArtistMenu: () => void;
  onChangeArtistPhoto: () => void;
  onToggleArtistPlayPause: (orderedTracks: Track[]) => void;
  onShuffleArtist: (orderedTracks: Track[]) => void;
  onPlayTrack: (trackIndex: number, orderedTracks: Track[]) => void;
  onDownload: (track:Track)=>void;
  onPlayNext: (track: Track) => void;
  onAddTrackToAlbum: (track: Track, targetAlbumId: string) => void;
  onShareTrack: (track: Track) => void;
  onChangeTrackCover?: (track: Track) => void;
  onDeleteTrackFile?: (track: Track) => void;
  likedTrackUris?: Record<string, boolean>;
  onToggleLikeTrack?: (track: Track) => void;
  onSearchArtistOnline?: (artistName: string) => void;
  onOpenReleaseAsAlbum?: (release: ArtistReleaseGroup) => void;
}

export const ArtistDetailView: React.FC<ArtistDetailViewProps> = React.memo(
  ({
    artist,
    allAlbums,
    currentTrackId,
    isThisArtistActive,
    isPlaying,
    accentRgb,
    onBack,
    onOpenArtistMenu,
    onChangeArtistPhoto,
    onToggleArtistPlayPause,
    onShuffleArtist,
    onPlayTrack,
    onPlayNext, onDownload,
    onAddTrackToAlbum,
    onShareTrack,
    onChangeTrackCover,
    onDeleteTrackFile,
    likedTrackUris,
    onToggleLikeTrack,
    onSearchArtistOnline,
    onOpenReleaseAsAlbum,
  }) => {
    const { t } = useI18n();
    const [menuTrack, setMenuTrack] = useState<Track | null>(null);
    const [menuSubView, setMenuSubView] = useState<'actions' | 'playlists'>('actions');
    const [officialReleases, setOfficialReleases] = useState<OfficialArtistRelease[]>(
      () => memoryDiscoCache.get(artist.key)?.releases || []
    );

    // Universal official discography sync (runs AFTER all artist aliases/merges are resolved, cached 7d offline!)
    useEffect(() => {
      let cancelled = false;
      const cacheKey = artist.key;
      const mem = memoryDiscoCache.get(cacheKey);
      if (mem && Date.now() - mem.ts < DISCO_CACHE_TTL_MS) {
        setOfficialReleases(mem.releases);
        return;
      }
      setOfficialReleases(mem?.releases || []);

      (async () => {
        try {
          const rawStore = await AsyncStorage.getItem(DISCO_CACHE_KEY);
          const allCached: Record<string, { ts: number; releases: OfficialArtistRelease[] }> =
            rawStore ? JSON.parse(rawStore) : {};
          const entry = allCached[cacheKey];
          if (entry && Array.isArray(entry.releases) && Date.now() - entry.ts < DISCO_CACHE_TTL_MS) {
            memoryDiscoCache.set(cacheKey, entry);
            if (!cancelled) setOfficialReleases(entry.releases);
            return;
          }
          const fetched = await ytmGetArtistDiscography(artist.name);
          if (cancelled || !fetched || fetched.length === 0) return;
          const nextEntry = { ts: Date.now(), releases: fetched };
          memoryDiscoCache.set(cacheKey, nextEntry);
          setOfficialReleases(fetched);
          allCached[cacheKey] = nextEntry;
          AsyncStorage.setItem(DISCO_CACHE_KEY, JSON.stringify(allCached)).catch(() => {});
        } catch {
          // offline or unavailable: local fallback clustering stays active
        }
      })();

      return () => {
        cancelled = true;
      };
    }, [artist.key, artist.name]);

    const scrollOffsetRef = useRef(0);
    const pullY = useRef(new Animated.Value(0)).current;
    const onBackRef = useRef(onBack);
    onBackRef.current = onBack;

    const pullBackResponder = useMemo(
      () =>
        PanResponder.create({
          onMoveShouldSetPanResponder: (_, g) =>
            scrollOffsetRef.current <= 2 && g.dy > 14 && g.dy > Math.abs(g.dx) * 1.35,
          onPanResponderMove: (_, g) => {
            if (g.dy > 0) pullY.setValue(Math.min(180, g.dy * 0.72));
          },
          onPanResponderRelease: (_, g) => {
            if (g.dy > 88 || g.vy > 0.75) {
              Animated.timing(pullY, {
                toValue: 260,
                duration: 190,
                useNativeDriver: true,
              }).start(() => {
                pullY.setValue(0);
                onBackRef.current();
              });
            } else {
              Animated.spring(pullY, {
                toValue: 0,
                stiffness: 280,
                damping: 24,
                useNativeDriver: true,
              }).start();
            }
          },
          onPanResponderTerminate: () => {
            Animated.spring(pullY, { toValue: 0, useNativeDriver: true }).start();
          },
        }),
      [pullY]
    );

    const [ar, ag, ab] = accentRgb;
    const accentColor = `rgb(${ar},${ag},${ab})`;
    const textPrimary = '#f5f6f8';
    const textSecondary = 'rgba(245,246,248,0.62)';
    const cardBg = 'rgba(255,255,255,0.06)';
    const borderCol = 'rgba(255,255,255,0.09)';

    const orderedTracks = useMemo(() => {
      const t0 = Date.now();
      const res = orderTracksByAlbumProximity(artist.tracks);
      recordPerfEvent('artists', `Group albums: ${artist.name}`, Date.now() - t0, `${res.length} tracks`);
      return res;
    }, [artist.tracks, artist.name]);

    const discography = useMemo(
      () => groupArtistDiscography(orderedTracks, officialReleases),
      [orderedTracks, officialReleases]
    );

    const handlePressRelease = useCallback(
      (rel: ArtistReleaseGroup) => {
        if (rel.tracks.length === 1) {
          const single = rel.tracks[0];
          const idx = orderedTracks.findIndex((t) => t.audioUri === single.audioUri);
          if (idx >= 0) {
            onPlayTrack(idx, orderedTracks);
          } else {
            onPlayTrack(0, rel.tracks);
          }
          return;
        }
        onOpenReleaseAsAlbum?.(rel);
      },
      [orderedTracks, onPlayTrack, onOpenReleaseAsAlbum]
    );

    const handlePlayRow = useCallback(
      (idx: number) => {
        onPlayTrack(idx, orderedTracks);
      },
      [onPlayTrack, orderedTracks]
    );

    const handleOpenMenu = useCallback((track: Track) => {
      setMenuSubView('actions');
      setMenuTrack(track);
    }, []);

    const getItemLayout = useCallback(
      (_: ArrayLike<Track> | null | undefined, index: number) => ({
        length: ARTIST_TRACK_ROW_H,
        offset: ARTIST_TRACK_ROW_H * index,
        index,
      }),
      []
    );

    const renderItem = useCallback(
      ({ item, index }: { item: Track; index: number }) => (
        <ArtistTrackRow
          item={item}
          index={index}
          isCurrent={item.id === currentTrackId}
          accentRgb={accentRgb}
          accentColor={accentColor}
          textPrimary={textPrimary}
          textSecondary={textSecondary}
          onPlayTrack={handlePlayRow}
          onOpenMenu={handleOpenMenu}
        />
      ),
      [
        currentTrackId,
        accentRgb,
        accentColor,
        textPrimary,
        textSecondary,
        handlePlayRow,
        handleOpenMenu,
      ]
    );

    return (
      <Animated.View
        style={[
          styles.root,
          {
            transform: [{ translateY: pullY }],
            opacity: pullY.interpolate({
              inputRange: [0, 220],
              outputRange: [1, 0.45],
              extrapolate: 'clamp',
            }),
          },
        ]}
        {...pullBackResponder.panHandlers}
      >
        <View style={styles.topBar}>
          <TouchableOpacity
            onPress={onBack}
            style={[styles.iconBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
          >
            <ArrowLeft size={20} color={textPrimary} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onOpenArtistMenu}
            style={[styles.iconBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
          >
            <MoreVertical size={20} color={textPrimary} />
          </TouchableOpacity>
        </View>

        <FlatList
          data={orderedTracks}
          keyExtractor={(item) => item.audioUri}
          renderItem={renderItem}
          getItemLayout={getItemLayout}
          initialNumToRender={14}
          maxToRenderPerBatch={12}
          windowSize={7}
          removeClippedSubviews
          scrollEventThrottle={16}
          onScroll={(e) => {
            scrollOffsetRef.current = e.nativeEvent.contentOffset.y;
          }}
          contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 110 }}
          ListHeaderComponent={
            <View>
              <View style={styles.hero}>
                <TouchableOpacity activeOpacity={0.85} onPress={onChangeArtistPhoto} style={styles.avatarWrap}>
                  {artist.coverUri ? (
                    <Image source={{ uri: artist.coverUri }} fadeDuration={0} style={styles.avatar} />
                  ) : (
                    <View style={[styles.avatar, styles.coverFallback]}>
                      <User size={56} color="rgba(255,255,255,0.34)" />
                    </View>
                  )}
                </TouchableOpacity>
                <Text style={[styles.heroTitle, { color: textPrimary }]}>{artist.name}</Text>
                <Text style={[styles.heroSub, { color: textSecondary }]}>
                  {orderedTracks.length} {orderedTracks.length === 1 ? t('songSingular') : t('songPlural')}
                </Text>

                <View style={styles.actionRow}>
                  <TouchableOpacity
                    activeOpacity={0.82}
                    delayPressIn={0}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    onPress={() => onShuffleArtist(orderedTracks)}
                    style={[styles.actionCircle, { backgroundColor: cardBg, borderColor: borderCol }]}
                  >
                    <Shuffle size={19} color={textPrimary} />
                  </TouchableOpacity>

                  <TouchableOpacity
                    activeOpacity={0.85}
                    delayPressIn={0}
                    onPress={() => onToggleArtistPlayPause(orderedTracks)}
                    style={styles.playWhiteCircle}
                  >
                    {isThisArtistActive && isPlaying ? (
                      <Pause size={24} color="#0e0f13" fill="#0e0f13" />
                    ) : (
                      <Play
                        size={24}
                        color="#0e0f13"
                        fill="#0e0f13"
                        style={{ transform: [{ translateX: 1.5 }] }}
                      />
                    )}
                  </TouchableOpacity>

                  {onSearchArtistOnline && (
                    <TouchableOpacity
                      activeOpacity={0.82}
                      delayPressIn={0}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      onPress={() => onSearchArtistOnline(artist.name)}
                      style={[styles.actionCircle, { backgroundColor: cardBg, borderColor: borderCol }]}
                    >
                      <Search size={19} color={textPrimary} />
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              {/* Albums Horizontal Carousel */}
              {discography.albums.length > 0 && (
                <View style={styles.discogSection}>
                  <View style={styles.discogHeaderRow}>
                    <Text style={[styles.discogTitle, { color: textPrimary }]}>{t('albumsHeading')}</Text>
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.discogCarousel}
                  >
                    {discography.albums.map((rel) => (
                      <TouchableOpacity
                        key={rel.id}
                        activeOpacity={0.82}
                        delayPressIn={0}
                        onPress={() => handlePressRelease(rel)}
                        style={styles.discogCard}
                      >
                        {rel.coverUri ? (
                          <Image source={{ uri: rel.coverUri }} fadeDuration={0} style={styles.discogCover} />
                        ) : (
                          <View style={[styles.discogCover, styles.coverFallback]}>
                            <Music size={34} color="rgba(255,255,255,0.28)" />
                          </View>
                        )}
                        <Text numberOfLines={1} style={[styles.discogCardTitle, { color: textPrimary }]}>
                          {rel.title}
                        </Text>
                        <Text numberOfLines={1} style={[styles.discogCardSub, { color: textSecondary }]}>
                          {rel.subtitle}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>
              )}

              {/* Singles & EPs Horizontal Carousel */}
              {discography.singlesAndEps.length > 0 && (
                <View style={styles.discogSection}>
                  <View style={styles.discogHeaderRow}>
                    <Text style={[styles.discogTitle, { color: textPrimary }]}>{t('singlesAndEpsHeading')}</Text>
                    <ChevronRight size={18} color={textSecondary} />
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.discogCarousel}
                  >
                    {discography.singlesAndEps.map((rel) => (
                      <TouchableOpacity
                        key={rel.id}
                        activeOpacity={0.82}
                        delayPressIn={0}
                        onPress={() => handlePressRelease(rel)}
                        style={styles.discogCard}
                      >
                        {rel.coverUri ? (
                          <Image source={{ uri: rel.coverUri }} fadeDuration={0} style={styles.discogCover} />
                        ) : (
                          <View style={[styles.discogCover, styles.coverFallback]}>
                            <Music size={34} color="rgba(255,255,255,0.28)" />
                          </View>
                        )}
                        <Text numberOfLines={1} style={[styles.discogCardTitle, { color: textPrimary }]}>
                          {rel.title}
                        </Text>
                        <Text numberOfLines={1} style={[styles.discogCardSub, { color: textSecondary }]}>
                          {rel.subtitle}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>
              )}

              {orderedTracks.length > 0 && (
                <Text style={[styles.allSongsHeading, { color: textPrimary }]}>
                  {t('songsHeading')}
                </Text>
              )}
            </View>
          }
        />

        <DraggableBottomSheet
          visible={!!menuTrack}
          onClose={() => {
            setMenuTrack(null);
            setMenuSubView('actions');
          }}
          lightTheme={false}
          maxHeightRatio={0.68}
          defaultOpenFraction={0.64}
          header={
            menuTrack ? (
              menuSubView === 'actions' ? (
                <View style={styles.menuHeader}>
                  {menuTrack.coverUri ? (
                    <Image source={{ uri: menuTrack.coverUri }} style={styles.menuThumb} />
                  ) : (
                    <View style={[styles.menuThumb, styles.coverFallback]}>
                      <Music size={18} color="#8f95a6" />
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={[styles.menuTitle, { color: textPrimary }]}>
                      {menuTrack.title}
                    </Text>
                    <Text numberOfLines={1} style={[styles.menuSub, { color: textSecondary }]}>
                      {menuTrack.artist}
                    </Text>
                  </View>
                </View>
              ) : (
                <View style={styles.subHeaderRow}>
                  <TouchableOpacity
                    onPress={() => setMenuSubView('actions')}
                    style={[styles.subBackBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
                  >
                    <ChevronLeft size={18} color={textPrimary} />
                  </TouchableOpacity>
                  <Text style={[styles.subHeaderTitle, { color: textPrimary }]}>
                    {t('addToPlaylist')}
                  </Text>
                </View>
              )
            ) : null
          }
        >
          {menuTrack &&
            (menuSubView === 'actions' ? (
              <View style={styles.menuSheetInner}>
                {menuTrack.isOnline && <TouchableOpacity style={styles.menuItem} onPress={()=>{onDownload(menuTrack);setMenuTrack(null);}}>
                  <Download size={18} color={textPrimary}/><Text style={[styles.menuItemText,{color:textPrimary}]}>{t('offlineBtn')}</Text>
                </TouchableOpacity>}
                {!menuTrack.isOnline && onToggleLikeTrack && (
                  <TouchableOpacity
                    style={styles.menuItem}
                    onPress={() => {
                      const tr = menuTrack;
                      onToggleLikeTrack(tr);
                      setMenuTrack(null);
                    }}
                  >
                    <Heart
                      size={18}
                      color={likedTrackUris?.[menuTrack.audioUri] ? accentColor : textPrimary}
                      fill={likedTrackUris?.[menuTrack.audioUri] ? accentColor : 'none'}
                    />
                    <Text style={[styles.menuItemText, { color: textPrimary }]}>
                      {likedTrackUris?.[menuTrack.audioUri]
                        ? t('removeFromFavorites')
                        : t('addToFavorites')}
                    </Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={() => {
                    onPlayNext(menuTrack);
                    setMenuTrack(null);
                  }}
                >
                  <Play size={18} color={textPrimary} />
                  <Text style={[styles.menuItemText, { color: textPrimary }]}>
                    {t('playNext')}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={() => setMenuSubView('playlists')}
                >
                  <ListPlus size={18} color={textPrimary} />
                  <Text style={[styles.menuItemText, { color: textPrimary }]}>
                    {t('addToPlaylist')}
                  </Text>
                </TouchableOpacity>

                {onChangeTrackCover && (
                  <TouchableOpacity
                    style={styles.menuItem}
                    onPress={() => {
                      const tr = menuTrack;
                      setMenuTrack(null);
                      onChangeTrackCover(tr);
                    }}
                  >
                    <ImageIcon size={18} color={textPrimary} />
                    <Text style={[styles.menuItemText, { color: textPrimary }]}>
                      {t('changeTrackCover')}
                    </Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={() => {
                    const tr = menuTrack;
                    setMenuTrack(null);
                    onShareTrack(tr);
                  }}
                >
                  <Share2 size={18} color={textPrimary} />
                  <Text style={[styles.menuItemText, { color: textPrimary }]}>
                    {t('shareFile')}
                  </Text>
                </TouchableOpacity>

                {!menuTrack.isOnline && onDeleteTrackFile && (
                  <TouchableOpacity
                    style={styles.menuItem}
                    onPress={() => {
                      const tr = menuTrack;
                      setMenuTrack(null);
                      onDeleteTrackFile(tr);
                    }}
                  >
                    <Trash2 size={18} color="#ff4d4d" />
                    <Text style={[styles.menuItemText, { color: '#ff4d4d' }]}>
                      {t('deleteTrackFromDevice')}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              <View style={styles.menuSheetInner}>
                <ScrollView style={{ maxHeight: 280 }} showsVerticalScrollIndicator={false}>
                  {allAlbums.map((alb) => {
                    const alreadyIn = alb.tracks.some((t) => t.audioUri === menuTrack.audioUri);
                    return (
                      <TouchableOpacity
                        key={alb.id}
                        disabled={alreadyIn}
                        onPress={() => {
                          onAddTrackToAlbum(menuTrack, alb.id);
                          setMenuTrack(null);
                          setMenuSubView('actions');
                        }}
                        style={[styles.playlistPickRow, alreadyIn && { opacity: 0.45 }]}
                      >
                        {alb.coverUri || alb.tracks[0]?.coverUri ? (
                          <Image
                            source={{ uri: alb.coverUri || alb.tracks[0]?.coverUri }}
                            style={styles.playlistPickThumb}
                          />
                        ) : (
                          <View style={[styles.playlistPickThumb, styles.coverFallback]}>
                            <Music size={15} color="#8f95a6" />
                          </View>
                        )}
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text numberOfLines={1} style={[styles.menuItemText, { color: textPrimary }]}>
                            {alb.title}
                          </Text>
                          <Text style={{ fontSize: 12, color: textSecondary }}>
                            {`${alb.tracks.length} ${alb.tracks.length === 1 ? t('songSingular') : t('songPlural')}`}
                          </Text>
                        </View>
                        {alreadyIn && <Check size={18} color={accentColor} />}
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            ))}
        </DraggableBottomSheet>
      </Animated.View>
    );
  }
);

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 6,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hero: {
    alignItems: 'center',
    paddingTop: 6,
    paddingBottom: 20,
  },
  avatarWrap: {
    width: 176,
    height: 176,
    borderRadius: 88,
    overflow: 'hidden',
    marginBottom: 14,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  avatar: {
    width: '100%',
    height: '100%',
  },
  coverFallback: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    fontSize: 23,
    fontWeight: '800',
    letterSpacing: -0.4,
    textAlign: 'center',
    paddingHorizontal: 16,
  },
  heroSub: {
    fontSize: 13.5,
    fontWeight: '600',
    marginTop: 4,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
    marginTop: 18,
  },
  playWhiteCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#f5f6f8',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
  actionCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  discogSection: {
    marginTop: 6,
    marginBottom: 18,
  },
  discogHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  discogTitle: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  discogCarousel: {
    gap: 12,
    paddingRight: 8,
  },
  discogCard: {
    width: 152,
  },
  discogCover: {
    width: 152,
    height: 152,
    borderRadius: 12,
    backgroundColor: '#1e2028',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  discogCardTitle: {
    fontSize: 14,
    fontWeight: '700',
    marginTop: 8,
  },
  discogCardSub: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
  },
  allSongsHeading: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.4,
    marginBottom: 10,
  },
  releasePlayPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
  },
  trackRow: {
    height: ARTIST_TRACK_ROW_H,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 8,
    borderRadius: 14,
  },
  trackThumb: {
    width: 48,
    height: 48,
    borderRadius: 11,
  },
  trackMeta: {
    flex: 1,
    minWidth: 0,
  },
  trackTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  trackArtist: {
    fontSize: 12.5,
    marginTop: 2,
  },
  moreBtn: {
    padding: 8,
  },
  menuSheetInner: {
    paddingHorizontal: 20,
    paddingBottom: 14,
  },
  menuHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.1)',
    marginBottom: 8,
  },
  menuThumb: {
    width: 46,
    height: 46,
    borderRadius: 10,
  },
  menuTitle: {
    fontSize: 15.5,
    fontWeight: '800',
  },
  menuSub: {
    fontSize: 12.5,
    marginTop: 2,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
  },
  menuItemText: {
    fontSize: 15,
    fontWeight: '600',
  },
  subHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  subBackBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subHeaderTitle: {
    fontSize: 16,
    fontWeight: '800',
  },
  playlistPickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  playlistPickThumb: {
    width: 42,
    height: 42,
    borderRadius: 10,
  },
});

ArtistTrackRow.displayName = 'ArtistTrackRow';
ArtistDetailView.displayName = 'ArtistDetailView';
