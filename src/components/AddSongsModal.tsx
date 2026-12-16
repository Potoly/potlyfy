import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Check, Download, Link2, Music, Search, X } from 'lucide-react-native';
import type { Album, DownloadProgressEvent, Track } from '../types/music';
import { formatTime } from './LiquidWaveBar';
import { DraggableBottomSheet } from './DraggableBottomSheet';

const LIB_ROW_H = 60;

interface LibraryTrackRowProps {
  item: Track;
  alreadyIn: boolean;
  accentColor: string;
  textPrimary: string;
  textSecondary: string;
  onAdd: (track: Track) => void;
}

const LibraryTrackRow: React.FC<LibraryTrackRowProps> = React.memo(
  ({ item, alreadyIn, accentColor, textPrimary, textSecondary, onAdd }) => (
    <TouchableOpacity
      disabled={alreadyIn}
      onPress={() => onAdd(item)}
      style={[styles.libRow, alreadyIn && { opacity: 0.45 }]}
    >
      {item.coverUri ? (
        <Image source={{ uri: item.coverUri }} fadeDuration={0} style={styles.libThumb} />
      ) : (
        <View style={[styles.libThumb, styles.thumbFallback]}>
          <Music size={16} color="#8f95a6" />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={[styles.libTitle, { color: textPrimary }]}>
          {item.title}
        </Text>
        <Text numberOfLines={1} style={[styles.libArtist, { color: textSecondary }]}>
          {item.artist}
          {item.durationSec > 0 ? ` • ${formatTime(item.durationSec)}` : ''}
        </Text>
      </View>
      {alreadyIn ? (
        <Check size={18} color={accentColor} />
      ) : (
        <Text style={[styles.addChip, { color: accentColor }]}>Adicionar</Text>
      )}
    </TouchableOpacity>
  )
);

interface AddSongsModalProps {
  visible: boolean;
  targetAlbum: Album | null;
  allLibraryTracks: Track[];
  accentRgb: [number, number, number];
  lightTheme: boolean;
  isDownloading: boolean;
  downloadProgress: DownloadProgressEvent | null;
  onClose: () => void;
  onTogglePauseDownload?: () => void;
  onCancelDownload?: () => void;
  onDownloadLinkIntoAlbum: (url: string, albumId: string, singleOnly: boolean) => Promise<void>;
  onAddExistingTrackToAlbum: (track: Track, albumId: string) => void;
}

export const AddSongsModal: React.FC<AddSongsModalProps> = React.memo(
  ({
    visible,
    targetAlbum,
    allLibraryTracks,
    accentRgb,
    lightTheme,
    isDownloading,
    downloadProgress,
    onClose,
    onTogglePauseDownload,
    onCancelDownload,
    onDownloadLinkIntoAlbum,
    onAddExistingTrackToAlbum,
  }) => {
    const [tab, setTab] = useState<'link' | 'library'>('link');
    const [urlInput, setUrlInput] = useState('');
    const [search, setSearch] = useState('');
    const [statusMsg, setStatusMsg] = useState('');

    const [ar, ag, ab] = accentRgb;
    const accentColor = `rgb(${ar},${ag},${ab})`;
    const cardBg = lightTheme ? '#ffffff' : 'rgba(255,255,255,0.06)';
    const textPrimary = lightTheme ? '#141318' : '#f5f6f8';
    const textSecondary = lightTheme ? '#6e6c78' : 'rgba(245,246,248,0.62)';
    const borderCol = lightTheme ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.10)';

    const existingIds = useMemo(
      () => new Set((targetAlbum?.tracks || []).map((t) => t.audioUri)),
      [targetAlbum]
    );

    const filteredTracks = useMemo(() => {
      const q = search.trim().toLowerCase();
      const seen = new Set<string>();
      return allLibraryTracks.filter((t) => {
        if (seen.has(t.audioUri)) return false;
        seen.add(t.audioUri);
        if (!q) return true;
        return t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q);
      });
    }, [allLibraryTracks, search]);

    const handleAddTrack = useCallback(
      (item: Track) => {
        if (targetAlbum) onAddExistingTrackToAlbum(item, targetAlbum.id);
      },
      [targetAlbum, onAddExistingTrackToAlbum]
    );

    const renderLibItem = useCallback(
      ({ item }: { item: Track }) => (
        <LibraryTrackRow
          item={item}
          alreadyIn={existingIds.has(item.audioUri)}
          accentColor={accentColor}
          textPrimary={textPrimary}
          textSecondary={textSecondary}
          onAdd={handleAddTrack}
        />
      ),
      [existingIds, accentColor, textPrimary, textSecondary, handleAddTrack]
    );

    const getLibItemLayout = useCallback(
      (_: ArrayLike<Track> | null | undefined, index: number) => ({
        length: LIB_ROW_H,
        offset: LIB_ROW_H * index,
        index,
      }),
      []
    );

    if (!targetAlbum) return null;

    const handleDownload = async () => {
      const clean = urlInput.trim();
      if (!clean || isDownloading) return;
      setStatusMsg('');
      const isPlaylistLink =
        (clean.includes('/playlist?list=') && !clean.includes('watch?v=')) ||
        /open\.spotify\.com\/(?:intl-[a-z0-9-]+\/)?(playlist|album)\//i.test(clean);
      try {
        await onDownloadLinkIntoAlbum(clean, targetAlbum.id, !isPlaylistLink);
        setUrlInput('');
        setStatusMsg('Música adicionada à playlist com sucesso (sem play automático).');
      } catch (e: any) {
        setStatusMsg(`Erro ao baixar: ${e?.message || String(e)}`);
      }
    };

    return (
      <DraggableBottomSheet
        visible={visible}
        onClose={onClose}
        lightTheme={lightTheme}
        maxHeightRatio={0.86}
        defaultOpenFraction={0.80}
        header={
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: textPrimary }]}>Adicionar música</Text>
              <Text numberOfLines={1} style={[styles.subtitle, { color: textSecondary }]}>
                Playlist: {targetAlbum.title}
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
        {/* Tabs: Colar link | Da biblioteca */}
        <View style={[styles.tabBar, { backgroundColor: cardBg, borderColor: borderCol }]}>
          <TouchableOpacity
            onPress={() => setTab('link')}
            style={[styles.tabBtn, tab === 'link' && { backgroundColor: accentColor }]}
          >
            <Link2 size={15} color={tab === 'link' ? '#ffffff' : textSecondary} />
            <Text style={[styles.tabText, { color: tab === 'link' ? '#ffffff' : textSecondary }]}>
              Colar link
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setTab('library')}
            style={[styles.tabBtn, tab === 'library' && { backgroundColor: accentColor }]}
          >
            <Music size={15} color={tab === 'library' ? '#ffffff' : textSecondary} />
            <Text
              style={[styles.tabText, { color: tab === 'library' ? '#ffffff' : textSecondary }]}
            >
              Da biblioteca
            </Text>
          </TouchableOpacity>
        </View>

        {tab === 'link' ? (
          <View style={styles.linkPane}>
            <Text style={[styles.helpText, { color: textSecondary }]}>
              Cole o link de uma música, álbum ou playlist do YouTube Music ou Spotify. O app baixa em segundo plano com capa 1:1 e adiciona nesta playlist.
            </Text>

            <TextInput
              value={urlInput}
              onChangeText={setUrlInput}
              placeholder="Cole o link do YouTube Music ou Spotify..."
              placeholderTextColor={textSecondary}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.urlInput,
                { color: textPrimary, backgroundColor: cardBg, borderColor: borderCol },
              ]}
            />

            <TouchableOpacity
              disabled={!urlInput.trim()}
              onPress={handleDownload}
              style={[
                styles.downloadBtn,
                {
                  backgroundColor: accentColor,
                  opacity: !urlInput.trim() ? 0.55 : 1,
                },
              ]}
            >
              <Download size={18} color="#ffffff" />
              <Text style={styles.downloadBtnText}>
                {isDownloading ? 'Adicionar à fila de download' : 'Baixar e adicionar na playlist'}
              </Text>
            </TouchableOpacity>

            {isDownloading && downloadProgress && (
              <View style={[styles.progressBox, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <View style={styles.progressHead}>
                  <Text style={[styles.progressPct, { color: accentColor }]}>
                    {Math.round(downloadProgress.progress)}%
                  </Text>
                  <Text style={[styles.progressStatus, { color: textSecondary }]}>
                    {downloadProgress.status === 'paused'
                      ? 'Pausado'
                      : downloadProgress.status === 'processing'
                        ? 'Finalizando áudio + capa...'
                        : 'Baixando...'}
                  </Text>
                </View>
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.max(4, Math.min(100, downloadProgress.progress))}%`,
                        backgroundColor: accentColor,
                      },
                    ]}
                  />
                </View>
                <Text numberOfLines={2} style={[styles.progressLine, { color: textSecondary }]}>
                  {downloadProgress.line}
                </Text>
                {(onTogglePauseDownload || onCancelDownload) && (
                  <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                    {onTogglePauseDownload && (
                      <TouchableOpacity
                        onPress={onTogglePauseDownload}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 10,
                          backgroundColor: cardBg,
                          borderWidth: 1,
                          borderColor: borderCol,
                        }}
                      >
                        <Text style={{ color: textPrimary, fontSize: 12, fontWeight: '800' }}>
                          {downloadProgress.status === 'paused' ? 'Retomar' : 'Pausar'}
                        </Text>
                      </TouchableOpacity>
                    )}
                    {onCancelDownload && (
                      <TouchableOpacity
                        onPress={onCancelDownload}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 10,
                          backgroundColor: 'rgba(255,107,107,0.16)',
                        }}
                      >
                        <Text style={{ color: '#ff6b6b', fontSize: 12, fontWeight: '800' }}>
                          Cancelar
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>
            )}

            {!!statusMsg && (
              <Text
                style={[
                  styles.statusMsg,
                  { color: statusMsg.startsWith('Erro') ? '#ff6b6b' : accentColor },
                ]}
              >
                {statusMsg}
              </Text>
            )}
          </View>
        ) : (
          <View style={{ flex: 1 }}>
            <View style={[styles.searchRow, { backgroundColor: cardBg, borderColor: borderCol }]}>
              <Search size={16} color={textSecondary} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Buscar música na biblioteca..."
                placeholderTextColor={textSecondary}
                style={[styles.searchInput, { color: textPrimary }]}
              />
            </View>

            <FlatList
              data={filteredTracks}
              keyExtractor={(item) => item.audioUri}
              renderItem={renderLibItem}
              getItemLayout={getLibItemLayout}
              initialNumToRender={12}
              maxToRenderPerBatch={10}
              windowSize={5}
              removeClippedSubviews
              contentContainerStyle={{ paddingBottom: 20 }}
            />
          </View>
        )}
      </DraggableBottomSheet>
    );
  }
);

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center' },
  title: { fontSize: 18, fontWeight: '800' },
  subtitle: { fontSize: 12.5, fontWeight: '600', marginTop: 2 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBar: {
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: 1,
    padding: 4,
    marginBottom: 14,
    gap: 6,
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
  },
  tabText: { fontSize: 13.5, fontWeight: '700' },
  linkPane: { gap: 12 },
  helpText: { fontSize: 13, lineHeight: 19 },
  urlInput: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 14,
  },
  downloadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 14,
  },
  downloadBtnText: { color: '#ffffff', fontSize: 14.5, fontWeight: '800' },
  progressBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  progressHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progressPct: { fontSize: 14, fontWeight: '800' },
  progressStatus: { fontSize: 12, fontWeight: '600' },
  progressTrack: {
    height: 6,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: 99 },
  progressLine: { fontSize: 11.5 },
  statusMsg: { fontSize: 13, fontWeight: '700', marginTop: 4 },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  searchInput: { flex: 1, paddingVertical: 10, fontSize: 14 },
  libRow: {
    height: LIB_ROW_H,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  libThumb: { width: 44, height: 44, borderRadius: 10, backgroundColor: '#1e2028' },
  thumbFallback: { alignItems: 'center', justifyContent: 'center' },
  libTitle: { fontSize: 14, fontWeight: '700' },
  libArtist: { fontSize: 12, marginTop: 2 },
  addChip: { fontSize: 12.5, fontWeight: '800' },
});
