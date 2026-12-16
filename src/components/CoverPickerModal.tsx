import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  FlatList,
  Image,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Check, Grid2x2, Image as ImageIcon, Search, X } from 'lucide-react-native';
import type { Track } from '../types/music';
import { DraggableBottomSheet } from './DraggableBottomSheet';
import {
  deduplicateTracksByCover,
  pickDistinctCoverUris,
} from '../utils/coverDeduplicator';
import {
  computeCoverHashesBatch,
  createCollageCover,
} from '../native/YtmDownloader';

const { width: SCREEN_W } = Dimensions.get('window');
const CELL_GAP = 10;
const CELL_SIZE = Math.floor((SCREEN_W - 36 - CELL_GAP * 2) / 3);
const GRID_ROW_H = CELL_SIZE + 22 + CELL_GAP;

interface CoverGridCellProps {
  item: Track;
  textPrimary: string;
  accentColor: string;
  selectionIndex: number; // -1 if not selected in collage mode, 0..3 if selected
  onPick: (coverUri: string) => void;
}

const CoverGridCell: React.FC<CoverGridCellProps> = React.memo(
  ({ item, textPrimary, accentColor, selectionIndex, onPick }) => (
    <TouchableOpacity
      activeOpacity={0.82}
      onPress={() => {
        if (item.coverUri) onPick(item.coverUri);
      }}
      style={styles.gridCell}
    >
      <View style={styles.cellImgWrap}>
        <Image source={{ uri: item.coverUri }} fadeDuration={0} style={styles.cellImg} />
        {selectionIndex >= 0 && (
          <View style={[styles.selOverlay, { borderColor: accentColor }]}>
            <View style={[styles.selBadge, { backgroundColor: accentColor }]}>
              <Text style={styles.selBadgeTxt}>{selectionIndex + 1}</Text>
            </View>
          </View>
        )}
      </View>
      <Text numberOfLines={1} style={[styles.cellTitle, { color: textPrimary }]}>
        {item.title}
      </Text>
    </TouchableOpacity>
  )
);

interface CoverPickerModalProps {
  visible: boolean;
  title: string;
  allTracks: Track[];
  priorityTracks?: Track[];
  accentRgb: [number, number, number];
  lightTheme: boolean;
  /** Enables 2x2 4-cover mosaic collage mode (for playlists) */
  allowCollage?: boolean;
  collageFileKey?: string;
  onClose: () => void;
  onPickFromGallery: () => void;
  onCopyCoverUri: (coverUri: string) => void;
}

export const CoverPickerModal: React.FC<CoverPickerModalProps> = React.memo(
  ({
    visible,
    title,
    allTracks,
    priorityTracks,
    accentRgb,
    lightTheme,
    allowCollage = false,
    collageFileKey = 'playlist_collage',
    onClose,
    onPickFromGallery,
    onCopyCoverUri,
  }) => {
    const [search, setSearch] = useState('');
    const [extraHashes, setExtraHashes] = useState<Record<string, string>>({});
    const [collageMode, setCollageMode] = useState(false);
    const [selectedCollageUris, setSelectedCollageUris] = useState<string[]>([]);
    const [buildingCollage, setBuildingCollage] = useState(false);

    // Compute missing perceptual dHashes on the fly so visually identical covers NEVER repeat!
    useEffect(() => {
      if (!visible) return;
      const missing: string[] = [];
      const seen = new Set<string>();
      const collectMissing = (pool?: Track[]) => {
        if (!pool) return;
        for (const tr of pool) {
          if (
            tr.coverUri &&
            !tr.coverHash &&
            !extraHashes[tr.coverUri] &&
            !seen.has(tr.coverUri)
          ) {
            seen.add(tr.coverUri);
            missing.push(tr.coverUri);
          }
        }
      };
      collectMissing(priorityTracks);
      collectMissing(allTracks);
      if (missing.length === 0) return;

      let cancelled = false;
      computeCoverHashesBatch(missing.slice(0, 120)).then((map) => {
        if (cancelled) return;
        if (map && Object.keys(map).length > 0) {
          setExtraHashes((prev) => ({ ...prev, ...map }));
        }
      });
      return () => {
        cancelled = true;
      };
    }, [visible, priorityTracks, allTracks, extraHashes]);

    // Reset collage mode when reopened
    useEffect(() => {
      if (!visible) {
        setCollageMode(false);
        setSelectedCollageUris([]);
        setBuildingCollage(false);
      }
    }, [visible]);

    const [ar, ag, ab] = accentRgb;
    const accentColor = `rgb(${ar},${ag},${ab})`;
    const cardBg = lightTheme ? '#ffffff' : 'rgba(255,255,255,0.06)';
    const textPrimary = lightTheme ? '#141318' : '#f5f6f8';
    const textSecondary = lightTheme ? '#6e6c78' : 'rgba(245,246,248,0.62)';
    const borderCol = lightTheme ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.10)';

    const coverItems = useMemo(
      () => deduplicateTracksByCover(priorityTracks, allTracks, extraHashes, search),
      [priorityTracks, allTracks, extraHashes, search]
    );

    const autoCollageUris = useMemo(
      () =>
        allowCollage
          ? pickDistinctCoverUris(priorityTracks || allTracks, 4, extraHashes)
          : [],
      [allowCollage, priorityTracks, allTracks, extraHashes]
    );

    const applyCollageUris = useCallback(
      async (uris: string[]) => {
        if (uris.length === 0 || buildingCollage) return;
        setBuildingCollage(true);
        try {
          const outUri = await createCollageCover(uris, collageFileKey);
          if (outUri) {
            onCopyCoverUri(outUri);
            onClose();
          }
        } finally {
          setBuildingCollage(false);
        }
      },
      [buildingCollage, collageFileKey, onCopyCoverUri, onClose]
    );

    const handlePickCover = useCallback(
      (uri: string) => {
        if (collageMode) {
          setSelectedCollageUris((prev) => {
            if (prev.includes(uri)) {
              return prev.filter((u) => u !== uri);
            }
            if (prev.length >= 4) {
              return [...prev.slice(1), uri];
            }
            return [...prev, uri];
          });
          return;
        }
        onCopyCoverUri(uri);
        onClose();
      },
      [collageMode, onCopyCoverUri, onClose]
    );

    const renderItem = useCallback(
      ({ item }: { item: Track }) => {
        const selIdx = collageMode && item.coverUri ? selectedCollageUris.indexOf(item.coverUri) : -1;
        return (
          <CoverGridCell
            item={item}
            textPrimary={textPrimary}
            accentColor={accentColor}
            selectionIndex={selIdx}
            onPick={handlePickCover}
          />
        );
      },
      [collageMode, selectedCollageUris, textPrimary, accentColor, handlePickCover]
    );

    const getItemLayout = useCallback(
      (_: ArrayLike<Track> | null | undefined, rowIndex: number) => ({
        length: GRID_ROW_H,
        offset: GRID_ROW_H * rowIndex,
        index: rowIndex,
      }),
      []
    );

    const previewCollageUris = collageMode
      ? selectedCollageUris
      : autoCollageUris;

    return (
      <DraggableBottomSheet
        visible={visible}
        onClose={onClose}
        lightTheme={lightTheme}
        maxHeightRatio={0.88}
        defaultOpenFraction={0.84}
        header={
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: textPrimary }]}>{title}</Text>
              <Text style={[styles.sub, { color: textSecondary }]}>
                {collageMode
                  ? `Escolha até 4 capas únicas para o mosaico (${selectedCollageUris.length}/4)`
                  : 'Escolha da galeria ou copie a capa de outra música'}
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={[styles.closeBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
            >
              <X size={18} color={textPrimary} />
            </TouchableOpacity>
          </View>
        }
      >
        {/* Option 1: Pick from phone gallery */}
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => {
            onClose();
            onPickFromGallery();
          }}
          style={[styles.galleryBtn, { backgroundColor: accentColor }]}
        >
          <ImageIcon size={18} color="#ffffff" />
          <Text style={styles.galleryBtnText}>Escolher foto da galeria</Text>
        </TouchableOpacity>

        {/* Option 2 (Playlists): 2x2 Mosaic of 4 unique song covers */}
        {allowCollage && autoCollageUris.length >= 2 && (
          <View
            style={[
              styles.collageCard,
              { backgroundColor: cardBg, borderColor: collageMode ? accentColor : borderCol },
            ]}
          >
            <View style={styles.collageMiniGrid}>
              {[0, 1, 2, 3].map((idx) => {
                const u = previewCollageUris[idx];
                return u ? (
                  <Image
                    key={idx}
                    source={{ uri: u }}
                    fadeDuration={0}
                    style={styles.collageMiniTile}
                  />
                ) : (
                  <View key={idx} style={[styles.collageMiniTile, { backgroundColor: 'rgba(128,132,148,0.18)' }]} />
                );
              })}
            </View>

            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Grid2x2 size={14} color={accentColor} />
                <Text style={[styles.collageTitle, { color: textPrimary }]}>
                  Mosaico 4 capas
                </Text>
              </View>
              <Text numberOfLines={2} style={[styles.collageSub, { color: textSecondary }]}>
                {collageMode
                  ? selectedCollageUris.length > 0
                    ? `${selectedCollageUris.length} capa(s) selecionada(s) abaixo`
                    : 'Toque em 2 a 4 capas abaixo sem repetir'
                  : 'Usa 4 capas diferentes das músicas da playlist'}
              </Text>
              <View style={styles.collageBtns}>
                {collageMode ? (
                  <>
                    <TouchableOpacity
                      disabled={selectedCollageUris.length < 2 || buildingCollage}
                      onPress={() => applyCollageUris(selectedCollageUris)}
                      style={[
                        styles.collageActionBtn,
                        {
                          backgroundColor: accentColor,
                          opacity: selectedCollageUris.length < 2 || buildingCollage ? 0.45 : 1,
                        },
                      ]}
                    >
                      {buildingCollage ? (
                        <ActivityIndicator size="small" color="#ffffff" />
                      ) : (
                        <Check size={13} color="#ffffff" />
                      )}
                      <Text style={styles.collageActionTxt}>Aplicar mosaico</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => {
                        setCollageMode(false);
                        setSelectedCollageUris([]);
                      }}
                      style={[styles.collageGhostBtn, { borderColor: borderCol }]}
                    >
                      <Text style={{ color: textPrimary, fontSize: 12, fontWeight: '700' }}>
                        Cancelar
                      </Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <TouchableOpacity
                      disabled={buildingCollage}
                      onPress={() => applyCollageUris(autoCollageUris)}
                      style={[
                        styles.collageActionBtn,
                        { backgroundColor: accentColor, opacity: buildingCollage ? 0.5 : 1 },
                      ]}
                    >
                      {buildingCollage ? (
                        <ActivityIndicator size="small" color="#ffffff" />
                      ) : (
                        <Grid2x2 size={13} color="#ffffff" />
                      )}
                      <Text style={styles.collageActionTxt}>Usar 4 da playlist</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => {
                        setCollageMode(true);
                        setSelectedCollageUris(autoCollageUris.slice(0, 4));
                      }}
                      style={[styles.collageGhostBtn, { borderColor: borderCol }]}
                    >
                      <Text style={{ color: textPrimary, fontSize: 12, fontWeight: '700' }}>
                        Escolher 4
                      </Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            </View>
          </View>
        )}

        {/* Option 3: Copy cover from another song (deduplicated visually — never repeats!) */}
        <Text style={[styles.sectionLabel, { color: textSecondary }]}>
          {collageMode
            ? `Capas únicas disponíveis (${coverItems.length})`
            : `Copiar capa de outra música (${coverItems.length} únicas)`}
        </Text>

        <View style={[styles.searchBox, { backgroundColor: cardBg, borderColor: borderCol }]}>
          <Search size={15} color={textSecondary} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Buscar música ou artista..."
            placeholderTextColor={textSecondary}
            style={[styles.searchInput, { color: textPrimary }]}
          />
          {!!search && (
            <TouchableOpacity onPress={() => setSearch('')}>
              <X size={15} color={textSecondary} />
            </TouchableOpacity>
          )}
        </View>

        <FlatList
          data={coverItems}
          numColumns={3}
          keyExtractor={(item) => item.coverUri || item.id}
          renderItem={renderItem}
          getItemLayout={getItemLayout}
          extraData={selectedCollageUris}
          initialNumToRender={15}
          maxToRenderPerBatch={15}
          windowSize={9}
          removeClippedSubviews={false}
          columnWrapperStyle={{ gap: CELL_GAP, marginBottom: CELL_GAP }}
          contentContainerStyle={{ paddingBottom: 24 }}
          showsVerticalScrollIndicator={false}
        />
      </DraggableBottomSheet>
    );
  }
);

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center' },
  title: { fontSize: 18, fontWeight: '800' },
  sub: { fontSize: 12.5, marginTop: 2 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  galleryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 14,
    marginBottom: 12,
  },
  galleryBtnText: { color: '#ffffff', fontSize: 14.5, fontWeight: '800' },
  collageCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 12,
  },
  collageMiniGrid: {
    width: 66,
    height: 66,
    borderRadius: 12,
    overflow: 'hidden',
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  collageMiniTile: {
    width: 33,
    height: 33,
  },
  collageTitle: {
    fontSize: 14,
    fontWeight: '800',
  },
  collageSub: {
    fontSize: 11.5,
    marginTop: 2,
  },
  collageBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  collageActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
  },
  collageActionTxt: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '800',
  },
  collageGhostBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  sectionLabel: { fontSize: 12.5, fontWeight: '700', marginBottom: 8 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  searchInput: { flex: 1, paddingVertical: 9, fontSize: 13.5 },
  gridCell: { width: CELL_SIZE, height: CELL_SIZE + 22 },
  cellImgWrap: {
    width: CELL_SIZE,
    height: CELL_SIZE,
    borderRadius: 14,
    overflow: 'hidden',
  },
  cellImg: {
    width: CELL_SIZE,
    height: CELL_SIZE,
    borderRadius: 14,
    backgroundColor: '#1e2028',
  },
  selOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 14,
    borderWidth: 2.5,
    backgroundColor: 'rgba(0,0,0,0.22)',
    alignItems: 'flex-end',
    padding: 6,
  },
  selBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selBadgeTxt: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '800',
  },
  cellTitle: {
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 4,
    height: 16,
    textAlign: 'center',
  },
});
