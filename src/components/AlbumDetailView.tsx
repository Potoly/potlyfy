import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  FlatList,
  Image,
  LayoutAnimation,
  PanResponder,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  Cloud, Download, CircleCheck,
  ArrowLeft,
  Check,
  ChevronLeft,
  Heart,
  Image as ImageIcon,
  ListPlus,
  MoreVertical,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react-native';
import type { Album, MiniPlayerStyleConfig, Track } from '../types/music';
import { formatTime } from './LiquidWaveBar';
import { DraggableBottomSheet } from './DraggableBottomSheet';
import { PillFastScroller, type PillFastScrollerHandle } from './PillFastScroller';
import { useI18n } from '../i18n/translations';

function formatTotalDuration(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '';
  const totalMin = Math.round(totalSec / 60);
  if (totalMin < 1) return `${Math.max(1, Math.round(totalSec))}s`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) {
    return m > 0 ? `${h}h ${m}min` : `${h}h`;
  }
  return `${m}min`;
}

interface AlbumDetailViewProps {
  album: Album;
  onInstall: (song?: Track)=>void;
  progress?: number;
  allAlbums: Album[];
  currentTrackId: string | null;
  isThisAlbumActive: boolean;
  isPlaying: boolean;
  accentRgb: [number, number, number];
  glowRgb?: [number, number, number];
  lightTheme: boolean;
  searchOpen?: boolean;
  onCloseSearch?: () => void;
  onBack: () => void;
  onOpenAlbumMenu: () => void;
  onToggleAlbumPlayPause: () => void;
  onResumeAlbum: () => void;
  onPlayTrack: (trackIndex: number) => void;
  onOpenAddSongs: () => void;
  onToggleTrackDisabled: (trackId: string) => void;
  onRemoveTrack: (trackId: string) => void;
  onPlayNext: (track: Track) => void;
  onAddTrackToAlbum: (track: Track, targetAlbumId: string) => void;
  onShareTrack: (track: Track) => void;
  onChangeTrackCover?: (track: Track) => void;
  onDeleteTrackFile?: (track: Track) => void;
  scrollAnchorTick?: number;
  likedTrackUris?: Record<string, boolean>;
  onToggleLikeTrack?: (track: Track) => void;
  selectionResetTick?: number;
  onSelectionChange?: (selectedTracks: Track[], selectMode: boolean) => void;
  onEditAlbumCover?: () => void;
  onRenameAlbum?: (nextTitle: string) => void;
  miniStyle?: Partial<MiniPlayerStyleConfig>;
  mirrorRgb?: [number, number, number];
}

export const AlbumDetailView: React.FC<AlbumDetailViewProps> = React.memo(({
  album, onInstall, progress,
  allAlbums,
  currentTrackId,
  isThisAlbumActive,
  isPlaying,
  accentRgb,
  glowRgb,
  lightTheme,
  searchOpen = false,
  onCloseSearch,
  onBack,
  onOpenAlbumMenu,
  onToggleAlbumPlayPause,
  onResumeAlbum,
  onPlayTrack,
  onOpenAddSongs,
  onToggleTrackDisabled,
  onRemoveTrack,
  onPlayNext,
  onAddTrackToAlbum,
  onShareTrack,
  onChangeTrackCover,
  onDeleteTrackFile,
  scrollAnchorTick = 0,
  likedTrackUris,
  onToggleLikeTrack,
  selectionResetTick = 0,
  onSelectionChange,
  onEditAlbumCover,
  onRenameAlbum,
  miniStyle,
  mirrorRgb,
}) => {
  const { t } = useI18n();
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingTitleInline, setEditingTitleInline] = useState(false);
  const [inlineTitleDraft, setInlineTitleDraft] = useState(album.title);
  const [albumQuery, setAlbumQuery] = useState('');
  const [menuTrack, setMenuTrack] = useState<Track | null>(null);
  const [menuSubView, setMenuSubView] = useState<'actions' | 'playlists'>('actions');
  const flatListRef = useRef<FlatList<{ track: Track; origIndex: number }> | null>(null);
  const pillScrollerRef = useRef<PillFastScrollerHandle | null>(null);
  const scrollYAnim = useRef(new Animated.Value(0)).current;
  const headerHeightRef = useRef(440);
  const [headerHeight, setHeaderHeight] = useState(440);
  const [listViewportH, setListViewportH] = useState(620);

  const ROW_H = 66;
  const getTrackItemLayout = useCallback(
    (_: ArrayLike<{ track: Track; origIndex: number }> | null | undefined, index: number) => ({
      length: ROW_H,
      offset: ROW_H * index,
      index,
    }),
    []
  );

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const totalDurationLabel = useMemo(() => {
    const sum = album.tracks.reduce((acc, t) => acc + (t.durationSec > 0 ? t.durationSec : 0), 0);
    return formatTotalDuration(sum);
  }, [album.tracks]);

  const exitSelectMode = useCallback(() => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setSelectMode(false);
    setSelectedIds([]);
    setEditingTitleInline(false);
  }, []);

  useEffect(() => {
    setInlineTitleDraft(album.title);
  }, [album.title]);

  const commitInlineTitle = useCallback(() => {
    const clean = inlineTitleDraft.trim();
    setEditingTitleInline(false);
    if (clean && clean !== album.title && onRenameAlbum) {
      onRenameAlbum(clean);
    } else {
      setInlineTitleDraft(album.title);
    }
  }, [inlineTitleDraft, album.title, onRenameAlbum]);

  // Reset selection when parent completes a batch action or switches albums
  useEffect(() => {
    exitSelectMode();
  }, [album.id, selectionResetTick, exitSelectMode]);

  // Notify parent whenever selection state changes (to swap MiniPlayer with floating frosted-black action bar)
  useEffect(() => {
    if (!onSelectionChange) return;
    if (!selectMode || selectedIds.length === 0) {
      onSelectionChange([], selectMode);
      return;
    }
    const selTracks = album.tracks.filter((t) => selectedSet.has(t.id));
    onSelectionChange(selTracks, true);
  }, [selectMode, selectedIds, selectedSet, album.tracks, onSelectionChange]);

  // Clean up selection bar if AlbumDetailView unmounts
  useEffect(() => {
    return () => {
      onSelectionChange?.([], false);
    };
  }, [onSelectionChange]);

  // Hardware back exits multi-select mode first
  useEffect(() => {
    if (!selectMode) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      exitSelectMode();
      return true;
    });
    return () => sub.remove();
  }, [selectMode, exitSelectMode]);

  const toggleTrackSelected = useCallback((trackId: string) => {
    setSelectedIds((prev) =>
      prev.includes(trackId) ? prev.filter((id) => id !== trackId) : [...prev, trackId]
    );
  }, []);

  const indexedTracks = useMemo(() => {
    const q = searchOpen ? albumQuery.trim().toLowerCase() : '';
    const out: { track: Track; origIndex: number }[] = [];
    album.tracks.forEach((tr, origIndex) => {
      if (!q || tr.title.toLowerCase().includes(q) || tr.artist.toLowerCase().includes(q)) {
        out.push({ track: tr, origIndex });
      }
    });
    return out;
  }, [album.tracks, searchOpen, albumQuery]);

  const indexedTracksRef = useRef(indexedTracks);
  indexedTracksRef.current = indexedTracks;
  const currentTrackIdRef = useRef(currentTrackId);
  currentTrackIdRef.current = currentTrackId;
  const listViewportHeightRef = useRef(620);

  // Zero-hitch scroll anchor: uses exact fixed row height (66px) and jumps cleanly via scrollToOffset
  // so FlatList never triggers onScrollToIndexFailed or competes with the 120Hz player dismiss spring!
  useEffect(() => {
    if (!scrollAnchorTick) return;
    const targetId = currentTrackIdRef.current;
    if (!targetId) return;
    const list = indexedTracksRef.current;
    const idx = list.findIndex((entry) => entry.track.id === targetId);
    if (idx < 0) return;

    const ROW_H = 66;
    const headerH = searchOpen && albumQuery.trim().length > 0 ? 0 : headerHeightRef.current;
    const itemTop = headerH + idx * ROW_H;
    const targetOffset = Math.max(0, itemTop - Math.round(listViewportHeightRef.current * 0.34));
    const dist = Math.abs(targetOffset - scrollOffsetRef.current);

    // Already comfortably visible -> skip scroll completely (0 work!)
    if (dist < 42) return;

    // Instant jump while NowPlayingModal is still sliding down (or gentle scroll only if already nearby)
    flatListRef.current?.scrollToOffset({
      offset: targetOffset,
      animated: dist < ROW_H * 6,
    });
  }, [scrollAnchorTick, searchOpen, albumQuery]);

  // Pull-down gesture at top of track list smoothly returns to Albums screen
  const scrollOffsetRef = useRef(0);
  const pullY = useRef(new Animated.Value(0)).current;
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  const isFilteringSearch = searchOpen && albumQuery.trim().length > 0;
  const exactContentH = (isFilteringSearch ? 0 : headerHeight) + indexedTracks.length * ROW_H + 110;

  // Native-driven scroll event: drives PillFastScroller at locked 120Hz on the Android UI thread with ZERO JS lag!
  const handleNativeScroll = useMemo(
    () =>
      Animated.event(
        [{ nativeEvent: { contentOffset: { y: scrollYAnim } } }],
        {
          useNativeDriver: true,
          listener: (e: { nativeEvent: { contentOffset: { y: number } } }) => {
            scrollOffsetRef.current = e.nativeEvent.contentOffset.y;
            pillScrollerRef.current?.wake();
          },
        }
      ),
    [scrollYAnim]
  );

  const pullBackResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          scrollOffsetRef.current <= 2 && g.dy > 14 && g.dy > Math.abs(g.dx) * 1.35,
        onPanResponderMove: (_, g) => {
          if (g.dy > 0) {
            pullY.setValue(Math.min(180, g.dy * 0.72));
          }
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

  const readyOffline = album.tracks.length>0 && album.tracks.every(song=>!song.isOnline);
  const lastTrack = album.lastTrackId
    ? album.tracks.find((t) => t.id === album.lastTrackId && !t.disabled)
    : null;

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
      {/* Top Bar (transforms into multi-select counter header when Pencil mode is active) */}
      {selectMode ? (
        <View style={styles.topBar}>
          <View style={styles.selectHeaderLeft}>
            <TouchableOpacity
              delayPressIn={0}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
              onPress={exitSelectMode}
              style={[styles.iconBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
            >
              <X size={20} color={textPrimary} />
            </TouchableOpacity>
            <Text style={[styles.selectCountTitle, { color: textPrimary }]}>
              {selectedIds.length === 0
                ? t('selectSongs')
                : selectedIds.length === 1
                  ? t('selectedOne')
                  : t('selectedMany', { count: selectedIds.length })}
            </Text>
          </View>

          <TouchableOpacity
            delayPressIn={0}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
            onPress={() => {
              if (selectedIds.length >= indexedTracks.length && indexedTracks.length > 0) {
                setSelectedIds([]);
              } else {
                setSelectedIds(indexedTracks.map((e) => e.track.id));
              }
            }}
            style={[
              styles.selectAllPill,
              {
                backgroundColor:
                  selectedIds.length >= indexedTracks.length && indexedTracks.length > 0
                    ? `rgba(${ar},${ag},${ab},0.22)`
                    : cardBg,
                borderColor:
                  selectedIds.length >= indexedTracks.length && indexedTracks.length > 0
                    ? accentColor
                    : borderCol,
              },
            ]}
          >
            <Text
              style={{
                color:
                  selectedIds.length >= indexedTracks.length && indexedTracks.length > 0
                    ? accentColor
                    : textPrimary,
                fontSize: 12.5,
                fontWeight: '800',
              }}
            >
              {selectedIds.length >= indexedTracks.length && indexedTracks.length > 0
                ? t('clear')
                : t('all')}
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.topBar}>
          <TouchableOpacity
            delayPressIn={0}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
            onPress={onBack}
            style={[styles.iconBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
          >
            <ArrowLeft size={20} color={textPrimary} />
          </TouchableOpacity>
          {searchOpen ? (
            <View
              style={{
                flex: 1,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                marginHorizontal: 10,
                paddingHorizontal: 12,
                height: 40,
                borderRadius: 20,
                backgroundColor: cardBg,
                borderWidth: 1,
                borderColor: borderCol,
              }}
            >
              <Search size={16} color={textSecondary} />
              <TextInput
                value={albumQuery}
                onChangeText={setAlbumQuery}
                autoFocus
                placeholder={t('searchInPlaylistPlaceholder')}
                placeholderTextColor={textSecondary}
                style={{ flex: 1, fontSize: 14, color: textPrimary, paddingVertical: 0 }}
              />
              <TouchableOpacity
                onPress={() => {
                  setAlbumQuery('');
                  onCloseSearch?.();
                }}
              >
                <X size={16} color={textSecondary} />
              </TouchableOpacity>
            </View>
          ) : null}
          <TouchableOpacity
            delayPressIn={0}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
            onPress={onOpenAlbumMenu}
            style={[styles.iconBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
          >
            <MoreVertical size={20} color={textPrimary} />
          </TouchableOpacity>
        </View>
      )}

      <View style={{ flex: 1 }}>
      <Animated.FlatList
        ref={flatListRef as any}
        data={indexedTracks}
        keyExtractor={(entry) => entry.track.id}
        getItemLayout={getTrackItemLayout}
        initialNumToRender={16}
        maxToRenderPerBatch={14}
        windowSize={11}
        removeClippedSubviews={false}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height || 620;
          listViewportHeightRef.current = h;
          setListViewportH(h);
        }}
        onScroll={handleNativeScroll}
        contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 110 }}
        ListHeaderComponent={
          searchOpen && albumQuery.trim().length > 0 ? undefined : (
          <View
            onLayout={(e) => {
              const hh = Math.round(e.nativeEvent.layout.height);
              headerHeightRef.current = hh;
              if (Math.abs(hh - headerHeight) > 2) {
                setHeaderHeight(hh);
              }
            }}
          >
            {/* Clean hero cover — full-screen native OneUiAmbientBgView provides seamless unclipped ambient light */}
            <View style={styles.hero}>
              <TouchableOpacity
                activeOpacity={selectMode && onEditAlbumCover ? 0.8 : 1}
                disabled={!(selectMode && onEditAlbumCover)}
                onPress={() => onEditAlbumCover?.()}
                style={styles.heroCoverWrap}
              >
                {album.coverUri || album.tracks[0]?.coverUri ? (
                  <Image
                    source={{ uri: album.coverUri || album.tracks[0]?.coverUri }}
                    fadeDuration={0}
                    style={styles.heroCover}
                  />
                ) : (
                  <View style={[styles.heroCover, styles.coverFallback]}>
                    <Music size={58} color="rgba(255,255,255,0.3)" />
                  </View>
                )}
                {selectMode && onEditAlbumCover && (
                  <View style={[styles.coverEditBadge, { backgroundColor: accentColor }]}>
                    <Pencil size={15} color="#ffffff" />
                  </View>
                )}
              </TouchableOpacity>

              {selectMode && onRenameAlbum ? (
                editingTitleInline ? (
                  <View style={[styles.inlineRenameRow, { borderBottomColor: accentColor }]}>
                    <TextInput
                      value={inlineTitleDraft}
                      onChangeText={setInlineTitleDraft}
                      autoFocus
                      returnKeyType="done"
                      onSubmitEditing={commitInlineTitle}
                      onBlur={commitInlineTitle}
                      placeholder={t('playlistNamePlaceholder')}
                      placeholderTextColor={textSecondary}
                      style={[styles.inlineRenameInput, { color: textPrimary }]}
                    />
                    <TouchableOpacity
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      onPress={commitInlineTitle}
                      style={[styles.inlineRenameConfirm, { backgroundColor: accentColor }]}
                    >
                      <Check size={15} color="#ffffff" strokeWidth={3} />
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={() => {
                      setInlineTitleDraft(album.title);
                      setEditingTitleInline(true);
                    }}
                    style={[
                      styles.editableTitleWrap,
                      {
                        borderBottomColor: lightTheme
                          ? 'rgba(20,19,24,0.48)'
                          : 'rgba(245,246,248,0.58)',
                      },
                    ]}
                  >
                    <Text style={[styles.heroTitle, { color: textPrimary, marginTop: 0 }]}>
                      {album.title}
                    </Text>
                  </TouchableOpacity>
                )
              ) : (
                <Text style={[styles.heroTitle, { color: textPrimary }]}>{album.title}</Text>
              )}

              <Text style={[styles.heroSub, { color: textSecondary }]}>
                {`${album.tracks.length} ${album.tracks.length === 1 ? t('songSingular') : t('songPlural')}${totalDurationLabel ? ` • ${totalDurationLabel}` : ''}`}
              </Text>
            </View>

            {/* 3 Circular Action Buttons: [Pencil Multi-Select] [White Play] [+ Add Song/Link] */}
            <View style={styles.actionRow}>
              <TouchableOpacity
                delayPressIn={0}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
                onPress={() => {
                  if (selectMode) {
                    exitSelectMode();
                  } else {
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setSelectMode(true);
                  }
                }}
                style={[
                  styles.actionCircle,
                  {
                    backgroundColor: selectMode ? accentColor : cardBg,
                    borderColor: selectMode ? accentColor : borderCol,
                  },
                ]}
              >
                <Pencil size={19} color={selectMode ? '#ffffff' : textPrimary} />
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.85}
                onPress={onToggleAlbumPlayPause}
                style={styles.playWhiteCircle}
              >
                {isThisAlbumActive && isPlaying ? (
                  <Pause size={24} color="#0e0f13" fill="#0e0f13" />
                ) : (
                  <Play size={24} color="#0e0f13" fill="#0e0f13" style={{ transform: [{ translateX: 1.5 }] }} />
                )}
              </TouchableOpacity>

              <TouchableOpacity
                onPress={onOpenAddSongs}
                style={[styles.actionCircle, { backgroundColor: cardBg, borderColor: borderCol }]}
              >
                <Plus size={22} color={textPrimary} />
              </TouchableOpacity>
            </View>

            {!readyOffline && album.tracks.some((tr) => tr.isOnline) && (
              <TouchableOpacity
                disabled={progress != null}
                onPress={() => onInstall()}
                style={{
                  alignSelf: 'center',
                  borderRadius: 99,
                  paddingHorizontal: 16,
                  paddingVertical: 8,
                  marginTop: 12,
                  marginBottom: 4,
                  gap: 7,
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: cardBg,
                  borderColor: 'rgba(255,255,255,0.14)',
                  borderWidth: 1,
                }}
              >
                <Download size={15} color={textPrimary} />
                <Text
                  style={{
                    fontSize: 12.5,
                    fontWeight: '700',
                    color: textPrimary,
                  }}
                >
                  {progress != null ? `${progress}%` : t('offlineBtn')}
                </Text>
              </TouchableOpacity>
            )}

            {/* Resume Playlist Card */}
            {lastTrack && (
              <View style={[styles.resumeCard, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.resumeHeading, { color: textPrimary }]}>{t('resumePlaylist')}</Text>
                  <Text numberOfLines={1} style={[styles.resumeSub, { color: textSecondary }]}>
                    {lastTrack.title} • {lastTrack.artist}
                  </Text>
                </View>
                <TouchableOpacity onPress={onResumeAlbum} style={styles.resumePill}>
                  <Text style={styles.resumePillText}>{t('resumeBtn')}</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
          )
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyTitle, { color: textPrimary }]}>
              {searchOpen && albumQuery.trim() ? t('noSongsFound') : t('emptyPlaylistTitle')}
            </Text>
            <Text style={[styles.emptySub, { color: textSecondary }]}>
              {searchOpen && albumQuery.trim()
                ? t('tryAnotherSearch')
                : t('emptyPlaylistSub')}
            </Text>
          </View>
        }
        renderItem={({ item: entry }) => {
          const item = entry.track;
          const origIndex = entry.origIndex;
          const isCurrent = item.id === currentTrackId;
          const isDisabled = !!item.disabled;
          const isSelected = selectMode && selectedSet.has(item.id);

          return (
            <TouchableOpacity
              activeOpacity={0.78}
              onPress={() => {
                if (selectMode) {
                  toggleTrackSelected(item.id);
                } else if (!isDisabled) {
                  onPlayTrack(origIndex);
                }
              }}
              onLongPress={() => {
                if (!selectMode) setMenuTrack(item);
              }}
              style={[
                styles.trackRow,
                (isSelected || (!selectMode && isCurrent)) && {
                  backgroundColor: `rgba(${ar},${ag},${ab},0.15)`,
                },
                // Ghosted/faded appearance when disabled — NO strikethrough, NO "DESLIGADA" badge
                isDisabled && !selectMode && { opacity: 0.34 },
              ]}
            >
              {item.coverUri ? (
                <Image source={{ uri: item.coverUri }} style={styles.trackThumb} />
              ) : (
                <View style={[styles.trackThumb, styles.coverFallback]}>
                  <Music size={16} color="#8f95a6" />
                </View>
              )}

              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.trackTitle,
                    { color: isCurrent ? accentColor : textPrimary },
                  ]}
                >
                  {item.title}
                </Text>
                <Text numberOfLines={1} style={[styles.trackArtist, { color: textSecondary }]}>
                  {item.artist}
                  {item.durationSec > 0 ? ` • ${formatTime(item.durationSec)}` : ''}
                </Text>
              </View>

              {item.isOnline ? <Cloud size={15} color={textSecondary}/> : <CircleCheck size={14} color="#68dba6"/>}
              {selectMode ? (
                <TouchableOpacity
                  delayPressIn={0}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  onPress={() => toggleTrackSelected(item.id)}
                  style={[
                    styles.checkBubble,
                    {
                      borderColor: isSelected ? accentColor : textSecondary,
                      backgroundColor: isSelected ? accentColor : 'transparent',
                    },
                  ]}
                >
                  {isSelected && <Check size={14} color="#ffffff" strokeWidth={3} />}
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  delayPressIn={0}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  pressRetentionOffset={{ top: 32, bottom: 32, left: 32, right: 32 }}
                  onPress={() => setMenuTrack(item)}
                  style={styles.moreBtn}
                >
                  <MoreVertical size={18} color={textSecondary} />
                </TouchableOpacity>
              )}
            </TouchableOpacity>
          );
        }}
      />
      <PillFastScroller
        ref={pillScrollerRef}
        scrollYAnim={scrollYAnim}
        contentHeight={exactContentH}
        viewportHeight={listViewportH}
        bottomOffset={98}
        miniStyle={miniStyle}
        accentRgb={accentRgb}
        mirrorRgb={mirrorRgb || glowRgb || accentRgb}
        lightTheme={lightTheme}
        onScrollToRatio={(ratio) => {
          const maxS = Math.max(0, exactContentH - listViewportH);
          flatListRef.current?.scrollToOffset({
            offset: ratio * maxS,
            animated: false,
          });
        }}
      />
      </View>

      {/* Fluid One UI Draggable Track Options Sheet */}
      <DraggableBottomSheet
        visible={menuTrack !== null}
        onClose={() => {
          setMenuTrack(null);
          setMenuSubView('actions');
        }}
        lightTheme={false}
        maxHeightRatio={menuSubView === 'playlists' ? 0.72 : 0.62}
        defaultOpenFraction={menuSubView === 'playlists' ? 0.78 : 0.96}
        zIndex={70}
        onBackIntercept={() => {
          if (menuSubView === 'playlists') {
            setMenuSubView('actions');
            return true;
          }
          return false;
        }}
        header={
          <View style={styles.sheetHeaderRow}>
            {menuSubView === 'playlists' && (
              <TouchableOpacity
                onPress={() => setMenuSubView('actions')}
                style={[styles.sheetBackBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
              >
                <ChevronLeft size={18} color={textPrimary} />
              </TouchableOpacity>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={[styles.sheetTitle, { color: textPrimary }]}>
                {menuSubView === 'playlists' ? t('addToPlaylist') : menuTrack?.title || ''}
              </Text>
              {!!menuTrack?.artist && (
                <Text numberOfLines={1} style={[styles.sheetSub, { color: textSecondary }]}>
                  {menuSubView === 'playlists' ? menuTrack.title : menuTrack.artist}
                </Text>
              )}
            </View>
            <TouchableOpacity
              onPress={() => {
                setMenuTrack(null);
                setMenuSubView('actions');
              }}
              style={[styles.sheetBackBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
            >
              <X size={16} color={textPrimary} />
            </TouchableOpacity>
          </View>
        }
      >
        {menuSubView === 'playlists' ? (
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20 }}>
            {allAlbums.filter((a) => a.id !== album.id).length === 0 ? (
              <Text style={[styles.emptySub, { color: textSecondary, paddingVertical: 20 }]}>
                {t('createAnotherPlaylistHint')}
              </Text>
            ) : (
              allAlbums
                .filter((a) => a.id !== album.id)
                .map((targetAlb) => {
                  const alreadyIn =
                    !!menuTrack && targetAlb.tracks.some((t) => t.audioUri === menuTrack.audioUri);
                  const cover = targetAlb.coverUri || targetAlb.tracks[0]?.coverUri;
                  return (
                    <TouchableOpacity
                      key={targetAlb.id}
                      activeOpacity={0.78}
                      onPress={() => {
                        if (menuTrack && !alreadyIn) {
                          onAddTrackToAlbum(menuTrack, targetAlb.id);
                        }
                        setMenuTrack(null);
                        setMenuSubView('actions');
                      }}
                      style={[styles.playlistPickRow, alreadyIn && { opacity: 0.52 }]}
                    >
                      {cover ? (
                        <Image source={{ uri: cover }} fadeDuration={0} style={styles.trackThumb} />
                      ) : (
                        <View style={[styles.trackThumb, styles.coverFallback]}>
                          <Music size={16} color="#8f95a6" />
                        </View>
                      )}
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={[styles.trackTitle, { color: textPrimary }]}>
                          {targetAlb.title}
                        </Text>
                        <Text numberOfLines={1} style={[styles.trackArtist, { color: textSecondary }]}>
                          {`${targetAlb.tracks.length} ${targetAlb.tracks.length === 1 ? t('songSingular') : t('songPlural')}`}
                        </Text>
                      </View>
                      {alreadyIn ? (
                        <Check size={18} color={accentColor} />
                      ) : (
                        <Plus size={18} color={accentColor} />
                      )}
                    </TouchableOpacity>
                  );
                })
            )}
          </ScrollView>
        ) : (
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 16 }}>
            {menuTrack?.isOnline && <TouchableOpacity style={styles.sheetItem} onPress={()=>{onInstall(menuTrack);setMenuTrack(null);}}>
              <Download size={18} color={textPrimary}/><Text style={[styles.sheetItemText,{color:textPrimary}]}>{t('offlineBtn')}</Text>
            </TouchableOpacity>}
            {onToggleLikeTrack && menuTrack && !menuTrack.isOnline && (
              <TouchableOpacity
                style={styles.sheetItem}
                onPress={() => {
                  const tr = menuTrack;
                  onToggleLikeTrack(tr);
                  setMenuTrack(null);
                  setMenuSubView('actions');
                }}
              >
                <Heart
                  size={18}
                  color={likedTrackUris?.[menuTrack.audioUri] ? accentColor : textPrimary}
                  fill={likedTrackUris?.[menuTrack.audioUri] ? accentColor : 'none'}
                />
                <Text style={[styles.sheetItemText, { color: textPrimary }]}>
                  {likedTrackUris?.[menuTrack.audioUri]
                    ? t('removeFromFavorites')
                    : t('addToFavorites')}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.sheetItem}
              onPress={() => {
                if (menuTrack) onPlayNext(menuTrack);
                setMenuTrack(null);
                setMenuSubView('actions');
              }}
            >
              <Play size={18} color={textPrimary} />
              <Text style={[styles.sheetItemText, { color: textPrimary }]}>{t('playNext')}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.sheetItem}
              onPress={() => setMenuSubView('playlists')}
            >
              <ListPlus size={18} color={textPrimary} />
              <Text style={[styles.sheetItemText, { color: textPrimary }]}>
                {t('addToAnotherPlaylist')}
              </Text>
            </TouchableOpacity>

            {onChangeTrackCover && (
              <TouchableOpacity
                style={styles.sheetItem}
                onPress={() => {
                  const tr = menuTrack;
                  setMenuTrack(null);
                  setMenuSubView('actions');
                  if (tr) onChangeTrackCover(tr);
                }}
              >
                <ImageIcon size={18} color={textPrimary} />
                <Text style={[styles.sheetItemText, { color: textPrimary }]}>
                  {t('changeTrackCover')}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.sheetItem}
              onPress={() => {
                const tr = menuTrack;
                setMenuTrack(null);
                setMenuSubView('actions');
                if (tr) onShareTrack(tr);
              }}
            >
              <Share2 size={18} color={textPrimary} />
              <Text style={[styles.sheetItemText, { color: textPrimary }]}>{t('share')}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.sheetItem}
              onPress={() => {
                if (menuTrack) onToggleTrackDisabled(menuTrack.id);
                setMenuTrack(null);
                setMenuSubView('actions');
              }}
            >
              <Music size={18} color={textPrimary} />
              <Text style={[styles.sheetItemText, { color: textPrimary }]}>
                {menuTrack?.disabled ? t('stopIgnoring') : t('ignoreTrack')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.sheetItem}
              onPress={() => {
                if (menuTrack) onRemoveTrack(menuTrack.id);
                setMenuTrack(null);
                setMenuSubView('actions');
              }}
            >
              <X size={18} color="#ff8e8e" />
              <Text style={[styles.sheetItemText, { color: '#ff8e8e' }]}>
                {t('removeFromPlaylist')}
              </Text>
            </TouchableOpacity>

            {onDeleteTrackFile && !menuTrack?.isOnline && (
              <TouchableOpacity
                style={styles.sheetItem}
                onPress={() => {
                  const tr = menuTrack;
                  setMenuTrack(null);
                  setMenuSubView('actions');
                  if (tr) onDeleteTrackFile(tr);
                }}
              >
                <Trash2 size={18} color="#ff4d4d" />
                <Text style={[styles.sheetItemText, { color: '#ff4d4d' }]}>
                  {t('deleteTrackFromDevice')}
                </Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        )}
      </DraggableBottomSheet>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 6,
  },
  selectHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  selectCountTitle: {
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  selectAllPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 99,
    borderWidth: 1,
  },
  checkBubble: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 4,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hero: { alignItems: 'center', marginTop: 8, marginBottom: 18 },
  heroCoverWrap: {
    width: 242,
    height: 242,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  heroCover: {
    width: 242,
    height: 242,
    borderRadius: 26,
    backgroundColor: '#1e2028',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  coverFallback: {
    backgroundColor: '#1e2028',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    fontSize: 22,
    fontWeight: '800',
    marginTop: 14,
    textAlign: 'center',
    letterSpacing: -0.4,
  },
  coverEditBadge: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#ffffff',
    elevation: 6,
  },
  editableTitleWrap: {
    marginTop: 14,
    paddingHorizontal: 8,
    paddingBottom: 3,
    borderBottomWidth: 1.5,
  },
  inlineRenameRow: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: 2,
    paddingBottom: 4,
    paddingHorizontal: 6,
    minWidth: 180,
    maxWidth: '88%',
  },
  inlineRenameInput: {
    flex: 1,
    fontSize: 21,
    fontWeight: '800',
    textAlign: 'center',
    paddingVertical: 0,
    letterSpacing: -0.4,
  },
  inlineRenameConfirm: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroSub: { fontSize: 13, fontWeight: '600', marginTop: 4 },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 20,
    marginBottom: 18,
  },
  actionCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playWhiteCircle: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
  resumeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 14,
    borderRadius: 18,
    borderWidth: 1,
    marginBottom: 16,
  },
  resumeHeading: { fontSize: 14, fontWeight: '800' },
  resumeSub: { fontSize: 12, fontWeight: '500', marginTop: 2 },
  resumePill: {
    backgroundColor: '#ffffff',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 99,
  },
  resumePillText: { color: '#111218', fontSize: 12.5, fontWeight: '800' },
  trackRow: {
    height: 62,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 8,
    borderRadius: 14,
    marginBottom: 4,
  },
  trackThumb: {
    width: 46,
    height: 46,
    borderRadius: 11,
    backgroundColor: '#1e2028',
  },
  trackTitle: { fontSize: 14.5, fontWeight: '700' },
  trackArtist: { fontSize: 12, fontWeight: '500', marginTop: 2 },
  moreBtn: { padding: 8 },
  emptyBox: { alignItems: 'center', paddingVertical: 32, paddingHorizontal: 20 },
  emptyTitle: { fontSize: 16, fontWeight: '800' },
  emptySub: { fontSize: 13, textAlign: 'center', marginTop: 6, lineHeight: 19 },
  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sheetBackBtn: {
    width: 32,
    height: 32,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetTitle: { fontSize: 16, fontWeight: '800' },
  sheetSub: { fontSize: 12, fontWeight: '500', marginTop: 2 },
  sheetItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
  },
  sheetItemText: { fontSize: 15, fontWeight: '600' },
  playlistPickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
  },
});

AlbumDetailView.displayName = 'AlbumDetailView';
