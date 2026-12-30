import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Image,
  PanResponder,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { ChevronDown, MicVocal, Minus, Plus } from 'lucide-react-native';
import type { AudioPlaylist } from 'expo-audio';
import type { Track } from '../types/music';
import { useI18n } from '../i18n/translations';
import { getLyrics, lyricKey, peekCachedLyrics, type Lyrics } from '../utils/lyrics';
import { diagnostic } from '../utils/diagnostics';

export interface LyricsState {
  key: string | null;
  data: Lyrics | null;
  loading: boolean;
}

export function useLyrics(track: Track | null, enabled: boolean): LyricsState {
  const key = track ? lyricKey(track) : null;
  const cachedNow = track ? peekCachedLyrics(track) : undefined;
  const [loaded, setLoaded] = useState<{ key: string; value: Lyrics | null } | undefined>(() =>
    key && cachedNow !== undefined ? { key, value: cachedNow } : undefined
  );
  const current = useRef(track);
  useEffect(() => {
    current.current = track;
  }, [track]);

  useEffect(() => {
    if (!enabled || !key || !current.current) return;
    const hit = peekCachedLyrics(current.current);
    if (hit !== undefined) {
      setLoaded({ key, value: hit });
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    getLyrics(current.current, controller.signal)
      .then((value) => {
        if (!cancelled && !controller.signal.aborted) {
          setLoaded({ key, value });
        }
      })
      .catch((e) => {
        diagnostic('lyrics', e);
        if (!cancelled) setLoaded({ key, value: null });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [key, enabled]);

  if (!key) return { key: null, data: null, loading: false };
  if (cachedNow !== undefined) return { key, data: cachedNow, loading: false };
  if (loaded?.key === key) return { key, data: loaded.value, loading: false };
  return { key, data: null, loading: enabled };
}

type Props = {
  data: Lyrics | null;
  loading: boolean;
  track: Track;
  playlist: AudioPlaylist;
  color: string;
  close: () => void;
  seek: (time: number) => void;
  active: boolean;
  followPlainTime?: boolean;
};

export function LyricsPane({
  data,
  loading,
  track,
  playlist,
  color,
  close,
  seek,
  active,
  followPlainTime = true,
}: Props) {
  const { t } = useI18n();
  const [offset, setOffset] = useState(0);
  const [index, setIndex] = useState(-1);
  const scroll = useRef<React.ElementRef<typeof ScrollView>>(null);
  const positions = useRef<number[]>([]);
  const height = useRef(0);
  const manual = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const selected = useRef(-1);
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const prevTrackIdRef = useRef(track.id);

  // Pinch-inward (zoom-out) inside Lyrics smoothly closes Lyrics
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchFiredRef = useRef(false);
  const closeRef = useRef(close);
  closeRef.current = close;

  const pinchCloseResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (evt) => evt.nativeEvent.touches.length === 2,
        onPanResponderGrant: (evt) => {
          pinchFiredRef.current = false;
          const touches = evt.nativeEvent.touches;
          if (touches.length === 2) {
            pinchStartDistRef.current = Math.hypot(
              touches[1].pageX - touches[0].pageX,
              touches[1].pageY - touches[0].pageY
            );
          } else {
            pinchStartDistRef.current = null;
          }
        },
        onPanResponderMove: (evt) => {
          const touches = evt.nativeEvent.touches;
          if (touches.length !== 2 || pinchFiredRef.current) return;
          const d = Math.hypot(
            touches[1].pageX - touches[0].pageX,
            touches[1].pageY - touches[0].pageY
          );
          if (pinchStartDistRef.current == null) {
            pinchStartDistRef.current = d;
            return;
          }
          if (pinchStartDistRef.current > 40 && (d / pinchStartDistRef.current <= 0.80 || pinchStartDistRef.current - d >= 44)) {
            pinchFiredRef.current = true;
            closeRef.current();
          }
        },
        onPanResponderRelease: () => {
          pinchStartDistRef.current = null;
          pinchFiredRef.current = false;
        },
        onPanResponderTerminate: () => {
          pinchStartDistRef.current = null;
          pinchFiredRef.current = false;
        },
      }),
    []
  );

  // Smooth cross-fade & reset when switching songs inside Lyrics (NEVER exits Lyrics!)
  useEffect(() => {
    if (prevTrackIdRef.current !== track.id) {
      prevTrackIdRef.current = track.id;
      setOffset(0);
      setIndex(-1);
      positions.current = [];
      manual.current = false;
      clearTimeout(timer.current);
      scroll.current?.scrollTo({ y: 0, animated: false });
      fadeAnim.setValue(0.18);
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 210,
        useNativeDriver: true,
      }).start();
    }
  }, [track.id, fadeAnim]);

  useEffect(() => {
    selected.current = index;
  }, [index]);

  const nonEmptyIndices = useMemo(() => {
    if (!data?.lines) return [];
    const out: number[] = [];
    data.lines.forEach((l, i) => {
      if (l.text.trim().length > 0) out.push(i);
    });
    return out;
  }, [data]);

  const follow = useCallback(() => {
    const y = positions.current[selected.current];
    if (!manual.current && y != null) {
      scroll.current?.scrollTo({ y: Math.max(0, y - height.current * 0.36), animated: true });
    }
  }, []);

  useEffect(follow, [index, follow]);

  useEffect(() => {
    if (!active) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => back.remove();
  }, [close, active]);

  const canFollowTime = Boolean(data && data.lines.length > 0 && (data.synced || followPlainTime));

  useEffect(() => {
    if (!active || !data || !data.lines.length || !canFollowTime) return;
    const update = (time: number, durFromStatus?: number) => {
      if (data.synced) {
        let lo = 0;
        let hi = data.lines.length;
        const tNow = time + 0.14 + offset;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if ((data.lines[mid].time ?? 0) <= tNow) lo = mid + 1;
          else hi = mid;
        }
        setIndex(lo - 1);
      } else if (followPlainTime && nonEmptyIndices.length > 0) {
        // Desktop-style smooth proportional time following for plain/YouTube Music fallback lyrics
        const dur = (durFromStatus && durFromStatus > 0 ? durFromStatus : playlist.duration) || track.durationSec || 0;
        if (dur <= 0) {
          setIndex(nonEmptyIndices[0]);
          return;
        }
        const progress = Math.max(0, Math.min(0.9999, time / dur));
        const slot = Math.floor(progress * nonEmptyIndices.length);
        setIndex(nonEmptyIndices[Math.min(nonEmptyIndices.length - 1, slot)]);
      }
    };
    update(playlist.currentTime, playlist.duration);
    const sub = playlist.addListener('playlistStatusUpdate', (st) => update(st.currentTime, st.duration));
    return () => {
      sub.remove();
      clearTimeout(timer.current);
      manual.current = false;
    };
  }, [playlist, offset, data, active, canFollowTime, followPlainTime, nonEmptyIndices, track.durationSec]);

  function pause() {
    clearTimeout(timer.current);
    manual.current = true;
  }

  function resume() {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      manual.current = false;
      follow();
    }, 4000);
  }

  const hasLines = Boolean(data && data.lines.length > 0);
  const sourceLabel = !data
    ? ''
    : data.synced
      ? t('synced')
      : followPlainTime
        ? t('lyricsAutoSyncChip', { source: data.source === 'lrclib' ? 'LRCLIB' : 'YouTube Music' })
        : data.source === 'lrclib'
          ? 'LRCLIB'
          : 'YouTube Music';

  return (
    <View style={{ flex: 1, paddingHorizontal: 16 }} {...pinchCloseResponder.panHandlers}>
      <View style={s.header}>
        <TouchableOpacity accessibilityLabel={t('close')} onPress={close} style={s.btn}>
          <ChevronDown color="white" />
        </TouchableOpacity>
        {!!track.coverUri && (
          <Image source={{ uri: track.coverUri }} fadeDuration={0} style={{ width: 38, height: 38, borderRadius: 12 }} />
        )}
        <View style={{ flex: 1, marginHorizontal: 9 }}>
          <Text numberOfLines={1} style={{ color: 'white', fontWeight: '700' }}>
            {track.title}
          </Text>
          <Text numberOfLines={1} style={{ color: '#ffffffa8', fontSize: 12 }}>
            {track.artist}
          </Text>
        </View>
        {Boolean(data?.synced) && (
          <>
            <TouchableOpacity
              style={s.btn}
              accessibilityLabel={t('earlier')}
              onPress={() => setOffset((v) => Math.max(-5, Number((v - 0.25).toFixed(2))))}
            >
              <Minus size={17} color="white" />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setOffset(0)}>
              <Text style={{ color: 'white', fontVariant: ['tabular-nums'], minWidth: 32, textAlign: 'center' }}>
                {offset === 0 ? '0s' : `${offset > 0 ? '+' : ''}${offset}s`}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={s.btn}
              accessibilityLabel={t('laterOffset')}
              onPress={() => setOffset((v) => Math.min(5, Number((v + 0.25).toFixed(2))))}
            >
              <Plus size={17} color="white" />
            </TouchableOpacity>
          </>
        )}
      </View>

      <Animated.View style={{ flex: 1, opacity: fadeAnim }}>
        {loading && !hasLines ? (
          <View style={s.emptyWrap}>
            <ActivityIndicator size="large" color={color} />
            <Text style={s.emptySub}>{t('lyricsLoading')}</Text>
          </View>
        ) : !hasLines ? (
          <View style={s.emptyWrap}>
            <View style={s.emptyIconCircle}>
              <MicVocal size={28} color="rgba(255,255,255,0.65)" />
            </View>
            <Text style={s.emptyTitle}>{t('lyricsUnavailable')}</Text>
            <Text style={s.emptySub}>{t('lyricsUnavailableSub')}</Text>
          </View>
        ) : (
          <ScrollView
            ref={scroll}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 10, paddingTop: 28, paddingBottom: 96 }}
            onLayout={(e) => {
              height.current = e.nativeEvent.layout.height;
              follow();
            }}
            onScrollBeginDrag={pause}
            onScrollEndDrag={resume}
            onMomentumScrollBegin={() => {
              if (manual.current) pause();
            }}
            onMomentumScrollEnd={() => {
              if (manual.current) resume();
            }}
          >
            {data!.lines.map(({ time, text }, i) => {
              const isActiveLine = canFollowTime && index === i;
              const opacityVal = canFollowTime
                ? index < 0
                  ? 0.65
                  : Math.max(0.24, 1 - Math.abs(index - i) * 0.23)
                : 0.94;
              return (
                <TouchableOpacity
                  key={`${track.id}_${i}`}
                  disabled={time == null}
                  onLayout={(e) => {
                    positions.current[i] = e.nativeEvent.layout.y;
                    if (i === selected.current) follow();
                  }}
                  onPress={() => {
                    if (time == null) return;
                    manual.current = false;
                    seek(Math.max(0, time - offset));
                  }}
                  style={{ paddingVertical: 11 }}
                >
                  <Text
                    style={[
                      s.line,
                      { opacity: opacityVal },
                      isActiveLine && {
                        textShadowColor: color,
                        textShadowRadius: 10,
                        textShadowOffset: { width: 0, height: 0 },
                      },
                    ]}
                  >
                    {text}
                  </Text>
                </TouchableOpacity>
              );
            })}
            {!!sourceLabel && <Text style={s.source}>{sourceLabel}</Text>}
          </ScrollView>
        )}
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff12',
    borderRadius: 32,
    borderColor: '#ffffff24',
    borderWidth: 1,
    padding: 8,
    marginTop: 10,
  },
  btn: { width: 36, height: 40, alignItems: 'center', justifyContent: 'center' },
  line: { color: 'white', fontWeight: '800', fontSize: 26, lineHeight: 34 },
  source: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.38)',
    marginTop: 20,
    paddingBottom: 12,
    textAlign: 'left',
  },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 10,
  },
  emptyIconCircle: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptySub: {
    color: 'rgba(255,255,255,0.62)',
    fontSize: 13.5,
    textAlign: 'center',
    lineHeight: 19,
  },
});
