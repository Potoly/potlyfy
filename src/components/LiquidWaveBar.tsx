import React, { useEffect, useState } from 'react';
import {
  DeviceEventEmitter,
  Platform,
  requireNativeComponent,
  StyleSheet,
  Text,
  UIManager,
  View,
  type ViewProps,
} from 'react-native';
import type { AudioPlaylist } from 'expo-audio';

interface NativeWaveProps extends ViewProps {
  duration: number;
  currentTime: number;
  isPlaying: boolean;
  playbackSpeed: number;
  volume: number;
  accentColor: string;
  lightTheme: boolean;
}

const hasNativeWave =
  Platform.OS === 'android' && !!UIManager.getViewManagerConfig?.('OneUiWaveBar');

const NativeOneUiWaveBar = hasNativeWave
  ? requireNativeComponent<NativeWaveProps>('OneUiWaveBar')
  : null;

interface LiquidWaveBarProps {
  playlist: AudioPlaylist;
  fallbackDuration: number;
  isPlaying: boolean;
  playbackSpeed?: number;
  deviceVolume: number;
  accentRgb: [number, number, number];
  lightTheme: boolean;
  onSeek: (seconds: number) => void;
}

export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const hex = (n: number) => clamp(n).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/**
 * Isolated leaf component that subscribes to AudioPlaylist time ticks without
 * forcing MainApp, AlbumDetailView, or NowPlayingModal to re-render 4x/sec!
 */
export const LiquidWaveBar: React.FC<LiquidWaveBarProps> = React.memo(
  ({
    playlist,
    fallbackDuration,
    isPlaying,
    playbackSpeed = 1.0,
    deviceVolume,
    accentRgb,
    lightTheme,
    onSeek,
  }) => {
    const [anchorTime, setAnchorTime] = useState(() => playlist.currentTime || 0);
    const [duration, setDuration] = useState(() => playlist.duration || fallbackDuration || 0);
    const [shownSec, setShownSec] = useState(() => Math.floor(playlist.currentTime || 0));

    useEffect(() => {
      if (fallbackDuration > 0 && duration <= 0) {
        setDuration(fallbackDuration);
      }
    }, [fallbackDuration, duration]);

    useEffect(() => {
      const sub = playlist.addListener('playlistStatusUpdate', (s) => {
        const nextDur = s.duration > 0 ? s.duration : fallbackDuration;
        if (Math.abs(nextDur - duration) > 0.5) {
          setDuration(nextDur);
        }
        // Only push anchor updates when drift > 0.45s or paused/seeked so native 120fps interpolation runs undisturbed!
        setAnchorTime((prev) => {
          if (!s.playing || Math.abs(s.currentTime - prev) > 0.65) {
            return s.currentTime;
          }
          return prev;
        });
      });
      const trackSub = playlist.addListener('trackChanged', () => {
        setAnchorTime(0);
        setShownSec(0);
        setDuration(playlist.duration || fallbackDuration || 0);
      });
      return () => {
        sub.remove();
        trackSub.remove();
      };
    }, [playlist, fallbackDuration, duration]);

    useEffect(() => {
      const scrubSub = DeviceEventEmitter.addListener(
        'OneUiWaveScrub',
        (ev: { seconds?: number }) => {
          if (typeof ev?.seconds === 'number') {
            setShownSec(Math.floor(ev.seconds));
          }
        }
      );
      const seekSub = DeviceEventEmitter.addListener(
        'OneUiWaveSeek',
        (ev: { seconds?: number }) => {
          if (typeof ev?.seconds === 'number') {
            setShownSec(Math.floor(ev.seconds));
            setAnchorTime(ev.seconds);
            onSeek(ev.seconds);
          }
        }
      );
      return () => {
        scrubSub.remove();
        seekSub.remove();
      };
    }, [onSeek]);

    const accentHex = rgbToHex(accentRgb);
    const labelColor = lightTheme ? 'rgba(20,19,24,0.62)' : 'rgba(245,246,248,0.62)';
    const effectiveDur = duration > 0 ? duration : fallbackDuration;

    return (
      <View style={styles.container}>
        {NativeOneUiWaveBar ? (
          <NativeOneUiWaveBar
            style={styles.nativeBar}
            duration={effectiveDur || 0}
            currentTime={anchorTime || 0}
            isPlaying={isPlaying}
            playbackSpeed={playbackSpeed}
            volume={deviceVolume}
            accentColor={accentHex}
            lightTheme={lightTheme}
          />
        ) : (
          <View style={styles.nativeBar} />
        )}

        <View style={styles.timeRow}>
          <Text style={[styles.timeText, { color: labelColor }]}>{formatTime(shownSec)}</Text>
          <Text style={[styles.timeText, { color: labelColor }]}>{formatTime(effectiveDur)}</Text>
        </View>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  container: {
    width: '100%',
    paddingHorizontal: 18,
  },
  nativeBar: {
    width: '100%',
    height: 58,
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    marginTop: 2,
  },
  timeText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
