import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  FlatList,
  Image,
  Modal,
  PanResponder,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type { AudioPlaylist } from 'expo-audio';
import { useSafeAreaInsets } from '../utils/safeArea';
import {
  ChevronDown,
  ChevronLeft,
  Copy,
  Heart,
  Image as ImageIcon,
  Link2,
  MinusCircle,
  Music,
  Pause,
  Pencil,
  Play,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  User,
  X,
} from 'lucide-react-native';
import type { AppSettings, Track } from '../types/music';
import { FrostedMirrorBg } from './FrostedMirrorBg';
import { LiquidWaveBar, formatTime } from './LiquidWaveBar';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');
// Exact pixel-centered continuous 5-card carousel geometry
const COVER_SIZE = Math.min(Math.round(SCREEN_W * 0.85), 372);
const SLOT_STEP = Math.round(COVER_SIZE * 0.885);
const CENTER_LEFT = Math.round((SCREEN_W - COVER_SIZE) / 2);
const CENTER_TOP = 10;
const EASE_ONEUI = Easing.bezier(0.22, 1, 0.36, 1);

const QUEUE_SHEET_H = Math.round(SCREEN_H * 0.78);
const QUEUE_DEFAULT_OPEN_Y = 0;
const QUEUE_ROW_H = 58;

interface CarouselCardProps {
  slotVIdx: number;
  track: Track;
  scrollX: Animated.Value;
  isCenter: boolean;
  isPrev: boolean;
  isNext: boolean;
  isPlaying: boolean;
  onPressCenter: () => void;
  onPressPrev: () => void;
  onPressNext: () => void;
}

/**
 * Stable-keyed virtualized carousel card:
 * - Positioned at left = CENTER_LEFT + slotVIdx * SLOT_STEP.
 * - scrollX NEVER resets on next/prev -> zero Image reload, zero blink!
 * - Permanent dual-layer sharp + pre-blurred overlay fades smoothly 1:1 on GPU as card enters center (zero blurRadius prop flip!).
 * - Smooth center-only pause shrink (0.93x when paused, 1.0x when playing) without affecting side peek covers.
 */
const CarouselCard: React.FC<CarouselCardProps> = React.memo(
  ({
    slotVIdx,
    track,
    scrollX,
    isCenter,
    isPrev,
    isNext,
    isPlaying,
    onPressCenter,
    onPressPrev,
    onPressNext,
  }) => {
    const cardPauseScale = useRef(
      new Animated.Value(isCenter && !isPlaying ? 0.93 : 1)
    ).current;

    useEffect(() => {
      Animated.spring(cardPauseScale, {
        toValue: isCenter && !isPlaying ? 0.93 : 1,
        stiffness: 220,
        damping: 22,
        mass: 0.9,
        useNativeDriver: true,
      }).start();
    }, [isCenter, isPlaying, cardPauseScale]);

    const { scale, opacity, blurOverlayOpacity, frostOpacity } = useMemo(() => {
      const cx = -slotVIdx * SLOT_STEP;
      return {
        scale: scrollX.interpolate({
          inputRange: [cx - SLOT_STEP * 2, cx - SLOT_STEP, cx, cx + SLOT_STEP, cx + SLOT_STEP * 2],
          outputRange: [0.64, 0.72, 1, 0.72, 0.64],
          extrapolate: 'clamp',
        }),
        opacity: scrollX.interpolate({
          inputRange: [cx - SLOT_STEP * 2, cx - SLOT_STEP, cx, cx + SLOT_STEP, cx + SLOT_STEP * 2],
          outputRange: [0.36, 0.82, 1, 0.82, 0.36],
          extrapolate: 'clamp',
        }),
        blurOverlayOpacity: scrollX.interpolate({
          inputRange: [
            cx - SLOT_STEP,
            cx - SLOT_STEP * 0.22,
            cx,
            cx + SLOT_STEP * 0.22,
            cx + SLOT_STEP,
          ],
          outputRange: [0.92, 0.14, 0, 0.14, 0.92],
          extrapolate: 'clamp',
        }),
        frostOpacity: scrollX.interpolate({
          inputRange: [
            cx - SLOT_STEP,
            cx - SLOT_STEP * 0.25,
            cx,
            cx + SLOT_STEP * 0.25,
            cx + SLOT_STEP,
          ],
          outputRange: [0.34, 0.06, 0, 0.06, 0.34],
          extrapolate: 'clamp',
        }),
      };
    }, [slotVIdx, scrollX]);

    const handlePress = isCenter
      ? onPressCenter
      : isPrev
      ? onPressPrev
      : isNext
      ? onPressNext
      : undefined;

    return (
      <Animated.View
        style={[
          styles.carouselCardOuter,
          {
            position: 'absolute',
            top: CENTER_TOP,
            left: CENTER_LEFT + slotVIdx * SLOT_STEP,
            width: COVER_SIZE,
            height: COVER_SIZE,
            opacity,
            transform: [{ scale }],
            zIndex: isCenter ? 5 : isPrev || isNext ? 2 : 1,
          },
        ]}
      >
        <Animated.View
          style={[styles.carouselCard, { transform: [{ scale: cardPauseScale }] }]}
        >
          <TouchableOpacity
            activeOpacity={isCenter ? 0.95 : 0.9}
            disabled={!handlePress}
            onPress={handlePress}
            style={styles.cardTouch}
          >
            {track.coverUri ? (
              <>
                <Image source={{ uri: track.coverUri }} fadeDuration={0} style={styles.coverImg} />
                <Animated.Image
                  source={{ uri: track.coverUri }}
                  blurRadius={7}
                  fadeDuration={0}
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, { opacity: blurOverlayOpacity }]}
                />
              </>
            ) : (
              <View style={[styles.coverImg, styles.coverPlaceholder]}>
                <Music size={isCenter ? 64 : 46} color="rgba(255,255,255,0.28)" />
              </View>
            )}
            <Animated.View
              pointerEvents="none"
              style={[styles.sideFrostVeil, { opacity: frostOpacity }]}
            />
          </TouchableOpacity>
        </Animated.View>
      </Animated.View>
    );
  }
);

interface QueueRowProps {
  item: Track;
  index: number;
  active: boolean;
  accentRgb: [number, number, number];
  accentColor: string;
  textPrimary: string;
  textSecondary: string;
  onSelect: (index: number) => void;
}

const QueueRow: React.FC<QueueRowProps> = React.memo(
  ({ item, index, active, accentRgb, accentColor, textPrimary, textSecondary, onSelect }) => (
    <TouchableOpacity
      activeOpacity={0.78}
      onPress={() => onSelect(index)}
      style={[
        styles.queueItem,
        active && { backgroundColor: `rgba(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]},0.16)` },
      ]}
    >
      {item.coverUri ? (
        <Image source={{ uri: item.coverUri }} fadeDuration={0} style={styles.queueThumb} />
      ) : (
        <View style={[styles.queueThumb, styles.coverPlaceholder]}>
          <Music size={15} color="#8f95a6" />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={[styles.queueTitle, { color: active ? accentColor : textPrimary }]}
        >
          {item.title}
        </Text>
        <Text numberOfLines={1} style={[styles.queueArtist, { color: textSecondary }]}>
          {item.artist}
          {item.durationSec > 0 ? ` • ${formatTime(item.durationSec)}` : ''}
        </Text>
      </View>
    </TouchableOpacity>
  )
);

interface NowPlayingModalProps {
  open: boolean;
  sheetY: Animated.Value;
  screenHeight: number;
  playlist: AudioPlaylist;
  track: Track | null;
  prev2Track: Track | null;
  prevTrack: Track | null;
  nextTrack: Track | null;
  next2Track: Track | null;
  albumTitle: string;
  headerContextLabel?: string;
  queue: Track[];
  queueIndex: number;
  isPlaying: boolean;
  deviceVolume: number;
  accentRgb: [number, number, number];
  mirrorRgb: [number, number, number];
  settings: AppSettings;
  onClose: () => void;
  onDismissDragEnd: (dy: number, vy: number) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
  onToggleRepeat: () => void;
  onToggleShuffle: () => void;
  onSelectQueueIndex: (index: number) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onEditTrackMeta: (trackId: string, patch: { title?: string; artist?: string }) => void;
  onPickCover: () => void;
  isLiked?: boolean;
  isIgnored?: boolean;
  onToggleLike?: (track: Track) => void;
  onToggleIgnore?: (track: Track) => void;
  onPressArtist?: (track: Track) => void;
  onShareFile?: (track: Track) => void;
  onShareLink?: (track: Track) => void;
  onCopyLink?: (track: Track) => void;
}

export const NowPlayingModal: React.FC<NowPlayingModalProps> = React.memo(
  ({
    open,
    sheetY,
    screenHeight,
    playlist,
    track,
    prevTrack,
    nextTrack,
    albumTitle,
    headerContextLabel = '',
    queue,
    queueIndex,
    isPlaying,
    deviceVolume,
    accentRgb,
    mirrorRgb,
    settings,
    onClose,
    onDismissDragEnd,
    onTogglePlay,
    onPrev,
    onNext,
    onSeek,
    onToggleRepeat,
    onToggleShuffle,
    onSelectQueueIndex,
    onUpdateSettings,
    onEditTrackMeta,
    onPickCover,
    isLiked = false,
    isIgnored = false,
    onToggleLike,
    onToggleIgnore,
    onPressArtist,
    onShareFile,
    onShareLink,
    onCopyLink,
  }) => {
    const insets = useSafeAreaInsets();
    const [popupMounted, setPopupMounted] = useState(false);
    const [popupOpen, setPopupOpen] = useState(false);
    const [queueOpen, setQueueOpen] = useState(false);
    const [editField, setEditField] = useState<'title' | 'artist' | null>(null);
    const [editValue, setEditValue] = useState('');

    // Continuous virtual carousel index (stays 100% in sync with queueIndex on the exact same render frame!)
    const initialIdx = queueIndex >= 0 ? queueIndex : 0;
    const vIdxRef = useRef(initialIdx);
    const lastQueueIdxRef = useRef(queueIndex);
    const lastQueueLenRef = useRef(queue.length);
    const lastQueueFirstIdRef = useRef(queue[0]?.id);
    const needsSnapRef = useRef(false);
    const animatedToVIdxRef = useRef<number | null>(null);

    if (
      queue[0]?.id !== lastQueueFirstIdRef.current ||
      queueIndex >= queue.length
    ) {
      vIdxRef.current = Math.max(0, queueIndex);
      needsSnapRef.current = true;
      animatedToVIdxRef.current = null;
    } else if (queueIndex !== lastQueueIdxRef.current) {
      const prevQ = lastQueueIdxRef.current;
      const len = queue.length;
      if (queueIndex === prevQ + 1 || (prevQ === len - 1 && queueIndex === 0 && len > 1)) {
        vIdxRef.current += 1;
      } else if (queueIndex === prevQ - 1 || (prevQ === 0 && queueIndex === len - 1 && len > 1)) {
        vIdxRef.current -= 1;
      } else {
        vIdxRef.current = Math.max(0, queueIndex);
        needsSnapRef.current = true;
      }
    }
    lastQueueIdxRef.current = queueIndex;
    lastQueueLenRef.current = queue.length;
    lastQueueFirstIdRef.current = queue[0]?.id;
    const vIdx = vIdxRef.current;

    // 1. Continuous physical scroll position — NEVER resets to 0 on Next/Prev!
    const scrollX = useRef(new Animated.Value(-initialIdx * SLOT_STEP)).current;
    const isTransitioningRef = useRef(false);
    const transitionWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const swipeAxisRef = useRef<'x' | 'y' | null>(null);

    const clearTransitionWatchdog = useCallback(() => {
      if (transitionWatchdogRef.current) {
        clearTimeout(transitionWatchdogRef.current);
        transitionWatchdogRef.current = null;
      }
    }, []);

    // Sync scrollX whenever queueIndex changes (instant on far jump, smooth glide on auto-advance, NO-OP if swipe/tap already glided there!)
    useEffect(() => {
      const targetX = -vIdx * SLOT_STEP;
      clearTransitionWatchdog();
      isTransitioningRef.current = false;
      if (needsSnapRef.current) {
        needsSnapRef.current = false;
        animatedToVIdxRef.current = null;
        scrollX.stopAnimation();
        scrollX.setValue(targetX);
        return;
      }
      if (animatedToVIdxRef.current === vIdx) {
        animatedToVIdxRef.current = null;
        // Already sitting at targetX from swipe/button animation — zero reset, zero flash!
        return;
      }
      // External advance (crossfade auto-next, lock screen button, Bluetooth): glide smoothly!
      Animated.timing(scrollX, {
        toValue: targetX,
        duration: 280,
        easing: EASE_ONEUI,
        useNativeDriver: true,
      }).start();
    }, [vIdx, queueIndex, queue, scrollX, clearTransitionWatchdog]);

    useEffect(() => {
      return () => clearTransitionWatchdog();
    }, [clearTransitionWatchdog]);

    const onNextRef = useRef(onNext);
    const onPrevRef = useRef(onPrev);
    const onDismissEndRef = useRef(onDismissDragEnd);
    const hasNextRef = useRef(!!nextTrack);
    const hasPrevRef = useRef(!!prevTrack);
    const isOnlineTrackRef = useRef(!!track?.isOnline);
    onNextRef.current = onNext;
    onPrevRef.current = onPrev;
    onDismissEndRef.current = onDismissDragEnd;
    hasNextRef.current = !!nextTrack;
    hasPrevRef.current = !!prevTrack;
    isOnlineTrackRef.current = !!track?.isOnline;

    // Drag DOWN anywhere on header, title, or empty space -> drives sheetY directly
    const dismissPan = useMemo(
      () =>
        PanResponder.create({
          onMoveShouldSetPanResponder: (_, g) =>
            g.dy > 20 && g.dy > Math.abs(g.dx) * 1.4,
          onPanResponderGrant: () => {
            sheetY.stopAnimation();
          },
          onPanResponderMove: (_, g) => {
            const nextY = g.dy < 0 ? 0 : g.dy > screenHeight ? screenHeight : g.dy;
            sheetY.setValue(nextY);
          },
          onPanResponderRelease: (_, g) => {
            onDismissEndRef.current(g.dy, g.vy);
          },
          onPanResponderTerminate: (_, g) => {
            onDismissEndRef.current(g.dy, g.vy);
          },
        }),
      [sheetY, screenHeight]
    );

    // 3. Tactile Play/Pause button spring press
    const playBtnScale = useRef(new Animated.Value(1)).current;

    // 4. Smooth popup menu animation
    const popupAnim = useRef(new Animated.Value(0)).current;

    // 5. Native-driver 2-layer Play-button color melt (ZERO JS-thread colorAnim frames!)
    const targetAccentStr = `rgb(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]})`;
    const [playColorA, setPlayColorA] = useState(targetAccentStr);
    const [playColorB, setPlayColorB] = useState(targetAccentStr);
    const playSlotRef = useRef<'A' | 'B'>('A');
    const playBlend = useRef(new Animated.Value(0)).current;
    const lastPlayAccentRef = useRef(targetAccentStr);

    useEffect(() => {
      if (targetAccentStr === lastPlayAccentRef.current) return;
      lastPlayAccentRef.current = targetAccentStr;
      if (playSlotRef.current === 'A') {
        setPlayColorB(targetAccentStr);
        playSlotRef.current = 'B';
        Animated.timing(playBlend, {
          toValue: 1,
          duration: 1250,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }).start();
      } else {
        setPlayColorA(targetAccentStr);
        playSlotRef.current = 'A';
        Animated.timing(playBlend, {
          toValue: 0,
          duration: 1250,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }).start();
      }
    }, [targetAccentStr, playBlend]);

    // 6. Pre-mounted Free-Height Queue Bottom Sheet (ZERO addListener & ZERO mount hitch!)
    const queueY = useRef(new Animated.Value(QUEUE_SHEET_H)).current;
    const queueCurrentYRef = useRef(QUEUE_SHEET_H);
    const queueStartYRef = useRef(QUEUE_SHEET_H);

    const animateQueueTo = useCallback(
      (targetY: number) => {
        const clamped = Math.max(0, Math.min(QUEUE_SHEET_H, targetY));
        queueCurrentYRef.current = clamped;
        if (clamped < QUEUE_SHEET_H - 2) {
          setQueueOpen(true);
        }
        Animated.spring(queueY, {
          toValue: clamped,
          stiffness: 280,
          damping: 30,
          mass: 0.85,
          useNativeDriver: true,
        }).start(({ finished }) => {
          if (finished && clamped >= QUEUE_SHEET_H - 2) {
            setQueueOpen(false);
          }
        });
      },
      [queueY]
    );

    const openQueueSheet = useCallback(() => {
      animateQueueTo(QUEUE_DEFAULT_OPEN_Y);
    }, [animateQueueTo]);

    const closeQueueSheet = useCallback(() => {
      animateQueueTo(QUEUE_SHEET_H);
    }, [animateQueueTo]);

    useEffect(() => {
      if (!open && queueCurrentYRef.current < QUEUE_SHEET_H) {
        queueCurrentYRef.current = QUEUE_SHEET_H;
        queueY.setValue(QUEUE_SHEET_H);
        setQueueOpen(false);
      }
    }, [open, queueY]);

    const queueHeaderPan = useMemo(
      () =>
        PanResponder.create({
          onStartShouldSetPanResponder: () => true,
          onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 3,
          onPanResponderGrant: () => {
            queueY.stopAnimation();
            queueStartYRef.current = queueCurrentYRef.current;
          },
          onPanResponderMove: (_, g) => {
            const raw = queueStartYRef.current + g.dy;
            const nextY = raw < 0 ? 0 : raw > QUEUE_SHEET_H ? QUEUE_SHEET_H : raw;
            queueCurrentYRef.current = nextY;
            queueY.setValue(nextY);
          },
          onPanResponderRelease: (_, g) => {
            const raw = queueStartYRef.current + g.dy;
            const curY = raw < 0 ? 0 : raw > QUEUE_SHEET_H ? QUEUE_SHEET_H : raw;
            queueCurrentYRef.current = curY;
            if (g.vy > 0.75 || curY > QUEUE_SHEET_H * 0.76) {
              animateQueueTo(QUEUE_SHEET_H);
            } else if (g.vy < -0.75) {
              animateQueueTo(0);
            } else {
              queueY.setValue(curY);
            }
          },
          onPanResponderTerminate: () => {
            if (queueCurrentYRef.current > QUEUE_SHEET_H * 0.76) {
              animateQueueTo(QUEUE_SHEET_H);
            }
          },
        }),
      [animateQueueTo, queueY]
    );

    const bottomHandlePan = useMemo(
      () =>
        PanResponder.create({
          onMoveShouldSetPanResponder: (_, g) =>
            g.dy < -18 && Math.abs(g.dy) > Math.abs(g.dx) * 1.25,
          onPanResponderGrant: () => {
            queueY.stopAnimation();
            queueStartYRef.current = QUEUE_SHEET_H;
            queueCurrentYRef.current = QUEUE_SHEET_H;
          },
          onPanResponderMove: (_, g) => {
            const raw = QUEUE_SHEET_H + g.dy;
            const nextY = raw < 0 ? 0 : raw > QUEUE_SHEET_H ? QUEUE_SHEET_H : raw;
            queueCurrentYRef.current = nextY;
            queueY.setValue(nextY);
          },
          onPanResponderRelease: (_, g) => {
            const raw = QUEUE_SHEET_H + g.dy;
            const curY = raw < 0 ? 0 : raw > QUEUE_SHEET_H ? QUEUE_SHEET_H : raw;
            queueCurrentYRef.current = curY;
            if (g.vy < -0.65) {
              animateQueueTo(QUEUE_DEFAULT_OPEN_Y);
            } else if (curY > QUEUE_SHEET_H * 0.84) {
              animateQueueTo(QUEUE_SHEET_H);
            } else {
              setQueueOpen(true);
              queueY.setValue(curY);
            }
          },
          onPanResponderTerminate: () => {
            animateQueueTo(QUEUE_SHEET_H);
          },
        }),
      [animateQueueTo, queueY]
    );

    const togglePopup = useCallback(
      (forceState?: boolean) => {
        const next = forceState !== undefined ? forceState : !popupOpen;
        setPopupOpen(next);
        if (next) {
          setPopupMounted(true);
          popupAnim.setValue(0);
          Animated.spring(popupAnim, {
            toValue: 1,
            stiffness: 320,
            damping: 26,
            mass: 0.85,
            useNativeDriver: true,
          }).start();
        } else {
          Animated.timing(popupAnim, {
            toValue: 0,
            duration: 160,
            easing: Easing.in(Easing.cubic),
            useNativeDriver: true,
          }).start(({ finished }) => {
            if (finished) setPopupMounted(false);
          });
        }
      },
      [popupAnim, popupOpen]
    );

    const armTransitionWatchdog = useCallback(() => {
      clearTransitionWatchdog();
      // Safety net: NEVER allow carousel/buttons to stay locked even if a track switch is rejected or interrupted
      transitionWatchdogRef.current = setTimeout(() => {
        isTransitioningRef.current = false;
        animatedToVIdxRef.current = null;
        Animated.spring(scrollX, {
          toValue: -vIdxRef.current * SLOT_STEP,
          stiffness: 280,
          damping: 26,
          useNativeDriver: true,
        }).start();
      }, 420);
    }, [clearTransitionWatchdog, scrollX]);

    const animateToNext = useCallback(() => {
      const curV = vIdxRef.current;
      if (!hasNextRef.current) {
        clearTransitionWatchdog();
        isTransitioningRef.current = false;
        if (isOnlineTrackRef.current) {
          onNextRef.current();
          return;
        }
        Animated.spring(scrollX, {
          toValue: -curV * SLOT_STEP,
          stiffness: 280,
          damping: 24,
          useNativeDriver: true,
        }).start();
        return;
      }
      // Always advance immediately (0ms lag, never dropped by animation cancellation or queue chunk append!)
      if (isTransitioningRef.current) {
        clearTransitionWatchdog();
        isTransitioningRef.current = false;
        animatedToVIdxRef.current = null;
        scrollX.stopAnimation();
        onNextRef.current();
        return;
      }
      isTransitioningRef.current = true;
      const nextV = curV + 1;
      animatedToVIdxRef.current = nextV;
      armTransitionWatchdog();
      Animated.timing(scrollX, {
        toValue: -nextV * SLOT_STEP,
        duration: 220,
        easing: EASE_ONEUI,
        useNativeDriver: true,
      }).start(() => {
        clearTransitionWatchdog();
        isTransitioningRef.current = false;
      });
      onNextRef.current();
    }, [armTransitionWatchdog, clearTransitionWatchdog, scrollX]);

    const animateToPrev = useCallback(() => {
      const curV = vIdxRef.current;
      if (!hasPrevRef.current) {
        clearTransitionWatchdog();
        isTransitioningRef.current = false;
        // Still notify parent so track 0 restarts from 0:00 (or goes to previous online track)
        onPrevRef.current();
        Animated.spring(scrollX, {
          toValue: -curV * SLOT_STEP,
          stiffness: 280,
          damping: 24,
          useNativeDriver: true,
        }).start();
        return;
      }
      // Always navigate immediately (0ms lag, never dropped by animation cancellation!)
      if (isTransitioningRef.current) {
        clearTransitionWatchdog();
        isTransitioningRef.current = false;
        animatedToVIdxRef.current = null;
        scrollX.stopAnimation();
        onPrevRef.current();
        return;
      }
      isTransitioningRef.current = true;
      const prevV = curV - 1;
      animatedToVIdxRef.current = prevV;
      armTransitionWatchdog();
      Animated.timing(scrollX, {
        toValue: -prevV * SLOT_STEP,
        duration: 220,
        easing: EASE_ONEUI,
        useNativeDriver: true,
      }).start(() => {
        clearTransitionWatchdog();
        isTransitioningRef.current = false;
      });
      onPrevRef.current();
    }, [armTransitionWatchdog, clearTransitionWatchdog, scrollX]);

    const swipeResponder = useMemo(
      () =>
        PanResponder.create({
          onMoveShouldSetPanResponder: (_, g) => {
            if (isTransitioningRef.current) return false;
            const isHoriz = Math.abs(g.dx) > 16 && Math.abs(g.dx) > Math.abs(g.dy) * 1.15;
            const isVertDown = g.dy > 18 && g.dy > Math.abs(g.dx) * 1.3;
            return isHoriz || isVertDown;
          },
          onPanResponderGrant: () => {
            swipeAxisRef.current = null;
          },
          onPanResponderMove: (_, g) => {
            if (isTransitioningRef.current) return;
            if (!swipeAxisRef.current) {
              if (g.dy > 7 && g.dy > Math.abs(g.dx) * 1.15) {
                swipeAxisRef.current = 'y';
                sheetY.stopAnimation();
              } else if (Math.abs(g.dx) > 7) {
                swipeAxisRef.current = 'x';
                scrollX.stopAnimation();
              } else {
                return;
              }
            }
            if (swipeAxisRef.current === 'y') {
              const nextY = g.dy < 0 ? 0 : g.dy > screenHeight ? screenHeight : g.dy;
              sheetY.setValue(nextY);
              return;
            }
            let dx = g.dx;
            if (dx < 0 && !hasNextRef.current) dx *= 0.25;
            if (dx > 0 && !hasPrevRef.current) dx *= 0.25;
            const clamped = Math.max(-SLOT_STEP * 1.04, Math.min(SLOT_STEP * 1.04, dx));
            scrollX.setValue(-vIdxRef.current * SLOT_STEP + clamped);
          },
          onPanResponderRelease: (_, g) => {
            const axis = swipeAxisRef.current;
            swipeAxisRef.current = null;
            if (axis === 'y') {
              onDismissEndRef.current(g.dy, g.vy);
              return;
            }
            if (isTransitioningRef.current) return;
            const commitDist = SLOT_STEP * 0.22;
            if ((g.dx < -commitDist || g.vx < -0.42) && hasNextRef.current) {
              animateToNext();
            } else if ((g.dx > commitDist || g.vx > 0.42) && hasPrevRef.current) {
              animateToPrev();
            } else {
              Animated.spring(scrollX, {
                toValue: -vIdxRef.current * SLOT_STEP,
                stiffness: 300,
                damping: 26,
                mass: 0.85,
                useNativeDriver: true,
              }).start();
            }
          },
          onPanResponderTerminate: (_, g) => {
            const axis = swipeAxisRef.current;
            swipeAxisRef.current = null;
            if (axis === 'y') {
              onDismissEndRef.current(g.dy, g.vy);
              return;
            }
            Animated.spring(scrollX, {
              toValue: -vIdxRef.current * SLOT_STEP,
              stiffness: 300,
              damping: 26,
              useNativeDriver: true,
            }).start();
          },
        }),
      [animateToNext, animateToPrev, scrollX, sheetY, screenHeight]
    );

    const queueBackdropOpacity = useMemo(
      () =>
        queueY.interpolate({
          inputRange: [0, QUEUE_SHEET_H],
          outputRange: [0.62, 0],
          extrapolate: 'clamp',
        }),
      [queueY]
    );

    // Build stable 5-card virtual window [vIdx - 2 .. vIdx + 2]
    const visibleSlots = useMemo(() => {
      if (queue.length === 0 || queueIndex < 0) return [];
      const len = queue.length;
      const wrap = settings.repeatMode === 'all' && len > 1;
      const result: { slotVIdx: number; delta: number; track: Track }[] = [];
      for (const delta of [-2, -1, 0, 1, 2]) {
        const rawIdx = queueIndex + delta;
        let resolved: Track | null = null;
        if (rawIdx >= 0 && rawIdx < len) {
          resolved = queue[rawIdx];
        } else if (wrap && (Math.abs(delta) === 1 || len > 2)) {
          resolved = queue[((rawIdx % len) + len) % len];
        }
        if (resolved) {
          result.push({ slotVIdx: vIdx + delta, delta, track: resolved });
        }
      }
      return result;
    }, [queue, queueIndex, vIdx, settings.repeatMode]);

    const handleSelectQueueItem = useCallback(
      (idx: number) => {
        onSelectQueueIndex(idx);
        closeQueueSheet();
      },
      [onSelectQueueIndex, closeQueueSheet]
    );

    const getQueueItemLayout = useCallback(
      (_: ArrayLike<Track> | null | undefined, index: number) => ({
        length: QUEUE_ROW_H,
        offset: QUEUE_ROW_H * index,
        index,
      }),
      []
    );

    const [ar, ag, ab] = accentRgb;
    const accentColor = `rgb(${ar},${ag},${ab})`;
    const textPrimary = settings.lightTheme ? '#141318' : '#f5f6f8';
    const textSecondary = settings.lightTheme ? '#6e6c78' : 'rgba(245,246,248,0.62)';
    const btnBg = settings.lightTheme ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.10)';
    const btnBorder = settings.lightTheme ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.10)';

    const renderQueueItem = useCallback(
      ({ item, index }: { item: Track; index: number }) => (
        <QueueRow
          item={item}
          index={index}
          active={index === queueIndex}
          accentRgb={accentRgb}
          accentColor={accentColor}
          textPrimary={textPrimary}
          textSecondary={textSecondary}
          onSelect={handleSelectQueueItem}
        />
      ),
      [queueIndex, accentRgb, accentColor, textPrimary, textSecondary, handleSelectQueueItem]
    );

    if (!track) return null;

    const openMetaEditor = (field: 'title' | 'artist') => {
      togglePopup(false);
      setEditField(field);
      setEditValue(field === 'title' ? track.title : track.artist);
    };

    const saveMetaEdit = () => {
      if (!editField) return;
      const trimmed = editValue.trim();
      if (trimmed) {
        onEditTrackMeta(
          track.id,
          editField === 'title' ? { title: trimmed } : { artist: trimmed }
        );
      }
      setEditField(null);
    };

    const handlePlayPressIn = () => {
      Animated.spring(playBtnScale, {
        toValue: 0.90,
        stiffness: 420,
        damping: 22,
        useNativeDriver: true,
      }).start();
    };

    const handlePlayPressOut = () => {
      Animated.spring(playBtnScale, {
        toValue: 1,
        stiffness: 340,
        damping: 20,
        useNativeDriver: true,
      }).start();
    };

    return (
      <Animated.View
        pointerEvents={open ? 'auto' : 'none'}
        renderToHardwareTextureAndroid
        style={[
          styles.sheetOverlayRoot,
          {
            transform: [{ translateY: sheetY }],
          },
        ]}
      >
        <View
          style={[
            styles.root,
            { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, 12) },
          ]}
        >
          <FrostedMirrorBg
            coverUri={track.coverUri}
            accentRgb={accentRgb}
            mirrorRgb={mirrorRgb}
            intensity={settings.lightIntensity}
            blurPx={settings.lightBlur}
            lightTheme={settings.lightTheme}
          />

          {/* Header: < [Playlist name / Cantor / empty]   ...   v */}
          <View style={styles.header} {...dismissPan.panHandlers}>
            <View style={[styles.headerLeft, { flex: 1, marginRight: 10 }]}>
              <TouchableOpacity
                activeOpacity={0.75}
                delayPressIn={0}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                pressRetentionOffset={{ top: 36, bottom: 36, left: 36, right: 36 }}
                onPress={onClose}
                style={[styles.iconBtn, { backgroundColor: btnBg, borderColor: btnBorder }]}
              >
                <ChevronLeft size={22} color={textPrimary} />
              </TouchableOpacity>
              {!!headerContextLabel && (
                <Text numberOfLines={1} style={[styles.heading, { color: textPrimary, flex: 1 }]}>
                  {headerContextLabel}
                </Text>
              )}
            </View>

            <TouchableOpacity
              activeOpacity={0.75}
              delayPressIn={0}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              pressRetentionOffset={{ top: 36, bottom: 36, left: 36, right: 36 }}
              onPress={() => togglePopup()}
              style={[styles.iconBtn, { backgroundColor: btnBg, borderColor: btnBorder }]}
            >
              <Animated.View
                style={{
                  transform: [
                    {
                      rotate: popupAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: ['0deg', '180deg'],
                      }),
                    },
                  ],
                }}
              >
                <ChevronDown size={20} color={textPrimary} />
              </Animated.View>
            </TouchableOpacity>
          </View>

          {/* Expanded Unified Gesture Zone: artwork + title/artist + open space above seek bar (swipe left/right to skip, drag down to close) */}
          <View style={{ flex: 1 }} {...swipeResponder.panHandlers}>
            {/* True Continuous Zero-Blink 5-Card Carousel (full size when paused + blurred side covers!) */}
            <View style={styles.carouselViewport}>
              <Animated.View
                style={[
                  styles.carouselTrack,
                  {
                    transform: [{ translateX: scrollX }],
                  },
                ]}
              >
                {visibleSlots.map(({ slotVIdx, delta, track: slotTrack }) => (
                  <CarouselCard
                    key={slotVIdx}
                    slotVIdx={slotVIdx}
                    track={slotTrack}
                    scrollX={scrollX}
                    isCenter={delta === 0}
                    isPrev={delta === -1}
                    isNext={delta === 1}
                    isPlaying={isPlaying}
                    onPressCenter={onPickCover}
                    onPressPrev={animateToPrev}
                    onPressNext={animateToNext}
                  />
                ))}
              </Animated.View>
            </View>

            {/* Track Title + Clickable Artist (jumps to Tela do Cantor) */}
            <View style={styles.infoBlock}>
              <Text numberOfLines={2} style={[styles.trackTitle, { color: textPrimary }]}>
                {track.title}
              </Text>
              <TouchableOpacity
                activeOpacity={0.7}
                delayPressIn={0}
                disabled={!onPressArtist}
                hitSlop={{ top: 8, bottom: 10, left: 18, right: 18 }}
                pressRetentionOffset={{ top: 28, bottom: 28, left: 32, right: 32 }}
                onPress={() => onPressArtist?.(track)}
              >
                <Text numberOfLines={1} style={[styles.trackArtist, { color: textSecondary }]}>
                  {track.artist}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={{ flex: 1 }} />
          </View>

          {/* Like (above start timestamp) & Samsung DND Ignore (above end timestamp) — offline tracks only */}
          {!track.isOnline ? (
            <View style={styles.waveMetaActionsRow}>
              <TouchableOpacity
                activeOpacity={0.72}
                delayPressIn={0}
                hitSlop={{ top: 14, bottom: 10, left: 16, right: 16 }}
                pressRetentionOffset={{ top: 36, bottom: 36, left: 36, right: 36 }}
                onPress={() => onToggleLike?.(track)}
                style={styles.waveMetaBtn}
              >
                <Heart
                  size={23}
                  color={isLiked ? accentColor : textSecondary}
                  fill={isLiked ? accentColor : 'none'}
                />
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.72}
                delayPressIn={0}
                hitSlop={{ top: 14, bottom: 10, left: 16, right: 16 }}
                pressRetentionOffset={{ top: 36, bottom: 36, left: 36, right: 36 }}
                onPress={() => onToggleIgnore?.(track)}
                style={styles.waveMetaBtn}
              >
                <MinusCircle
                  size={23}
                  color={isIgnored ? '#ff6b6b' : textSecondary}
                />
              </TouchableOpacity>
            </View>
          ) : (
            <View style={[styles.waveMetaActionsRow, { height: 28 }]} />
          )}

          {/* Isolated 120fps Native Android Canvas Wave Progress Bar */}
          <LiquidWaveBar
            playlist={playlist}
            fallbackDuration={track.durationSec}
            isPlaying={isPlaying}
            playbackSpeed={settings.playbackSpeed}
            deviceVolume={deviceVolume}
            accentRgb={accentRgb}
            lightTheme={settings.lightTheme}
            onSeek={onSeek}
          />

          {/* Transport Controls */}
          <View style={styles.controlsRow}>
            <TouchableOpacity
              activeOpacity={0.7}
              delayPressIn={0}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              pressRetentionOffset={{ top: 36, bottom: 36, left: 36, right: 36 }}
              onPress={onToggleRepeat}
              style={styles.auxBtn}
            >
              {settings.repeatMode === 'one' ? (
                <Repeat1 size={21} color={accentColor} />
              ) : (
                <Repeat
                  size={21}
                  color={settings.repeatMode === 'all' ? accentColor : textSecondary}
                />
              )}
            </TouchableOpacity>

            <View style={styles.centerTransport}>
              <TouchableOpacity
                activeOpacity={0.72}
                delayPressIn={0}
                hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                pressRetentionOffset={{ top: 40, bottom: 40, left: 40, right: 40 }}
                onPress={animateToPrev}
                style={[styles.sideCircle, { backgroundColor: btnBg }]}
              >
                <SkipBack size={21} color={textPrimary} fill={textPrimary} />
              </TouchableOpacity>

              <Animated.View style={{ transform: [{ scale: playBtnScale }] }}>
                <TouchableOpacity
                  activeOpacity={0.95}
                  delayPressIn={0}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  pressRetentionOffset={{ top: 40, bottom: 40, left: 40, right: 40 }}
                  onPressIn={handlePlayPressIn}
                  onPressOut={handlePlayPressOut}
                  onPress={onTogglePlay}
                >
                  <View style={styles.playBigCircle}>
                    <View
                      pointerEvents="none"
                      style={[StyleSheet.absoluteFill, { backgroundColor: playColorA }]}
                    />
                    <Animated.View
                      pointerEvents="none"
                      style={[
                        StyleSheet.absoluteFill,
                        { backgroundColor: playColorB, opacity: playBlend },
                      ]}
                    />
                    {isPlaying ? (
                      <Pause size={30} color="#ffffff" fill="#ffffff" />
                    ) : (
                      <Play
                        size={30}
                        color="#ffffff"
                        fill="#ffffff"
                        style={{ transform: [{ translateX: 2 }] }}
                      />
                    )}
                  </View>
                </TouchableOpacity>
              </Animated.View>

              <TouchableOpacity
                activeOpacity={0.72}
                delayPressIn={0}
                hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                pressRetentionOffset={{ top: 40, bottom: 40, left: 40, right: 40 }}
                onPress={animateToNext}
                style={[styles.sideCircle, { backgroundColor: btnBg }]}
              >
                <SkipForward size={21} color={textPrimary} fill={textPrimary} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              activeOpacity={0.7}
              delayPressIn={0}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              pressRetentionOffset={{ top: 36, bottom: 36, left: 36, right: 36 }}
              onPress={onToggleShuffle}
              style={styles.auxBtn}
            >
              <Shuffle size={20} color={settings.shuffle ? accentColor : textSecondary} />
            </TouchableOpacity>
          </View>

          {/* Bottom Pull Handle */}
          <View {...bottomHandlePan.panHandlers}>
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={openQueueSheet}
              style={styles.bottomPull}
            >
              <View
                style={[
                  styles.pullDash,
                  {
                    backgroundColor: settings.lightTheme
                      ? 'rgba(20,19,24,0.32)'
                      : 'rgba(255,255,255,0.36)',
                  },
                ]}
              />
              <Text numberOfLines={1} style={[styles.pullLabel, { color: textSecondary }]}>
                Fila
              </Text>
            </TouchableOpacity>
          </View>

          {/* Smooth Animated Top-Right Settings Popup */}
          {popupMounted && (
            <>
              <TouchableOpacity
                activeOpacity={1}
                onPress={() => togglePopup(false)}
                style={StyleSheet.absoluteFill}
              />
              <Animated.View
                style={[
                  styles.popupMenu,
                  {
                    top: insets.top + 62,
                    backgroundColor: settings.lightTheme
                      ? 'rgba(255,255,255,0.96)'
                      : 'rgba(24,25,32,0.97)',
                    borderColor: btnBorder,
                    opacity: popupAnim,
                    transform: [
                      {
                        scale: popupAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.92, 1],
                        }),
                      },
                      {
                        translateY: popupAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [-10, 0],
                        }),
                      },
                    ],
                  },
                ]}
              >
                <Text style={[styles.popupHeader, { color: textSecondary }]}>
                  Configurações da música
                </Text>

                <View style={styles.popupRow}>
                  <Text style={[styles.popupLabel, { color: textPrimary }]}>Velocidade</Text>
                  <View style={styles.stepperRow}>
                    <TouchableOpacity
                      style={[styles.stepBtn, { backgroundColor: btnBg }]}
                      onPress={() =>
                        onUpdateSettings({
                          playbackSpeed: Math.max(
                            0.5,
                            Math.round((settings.playbackSpeed - 0.1) * 10) / 10
                          ),
                        })
                      }
                    >
                      <Text style={[styles.stepText, { color: textPrimary }]}>-</Text>
                    </TouchableOpacity>
                    <Text style={[styles.stepVal, { color: accentColor }]}>
                      {settings.playbackSpeed.toFixed(1).replace('.', ',')}x
                    </Text>
                    <TouchableOpacity
                      style={[styles.stepBtn, { backgroundColor: btnBg }]}
                      onPress={() =>
                        onUpdateSettings({
                          playbackSpeed: Math.min(
                            2.0,
                            Math.round((settings.playbackSpeed + 0.1) * 10) / 10
                          ),
                        })
                      }
                    >
                      <Text style={[styles.stepText, { color: textPrimary }]}>+</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={styles.popupRow}>
                  <Text style={[styles.popupLabel, { color: textPrimary }]}>Fade entre faixas</Text>
                  <View style={styles.stepperRow}>
                    <TouchableOpacity
                      style={[styles.stepBtn, { backgroundColor: btnBg }]}
                      onPress={() =>
                        onUpdateSettings({
                          crossfadeSec: Math.max(0, settings.crossfadeSec - 1),
                        })
                      }
                    >
                      <Text style={[styles.stepText, { color: textPrimary }]}>-</Text>
                    </TouchableOpacity>
                    <Text style={[styles.stepVal, { color: accentColor }]}>
                      {settings.crossfadeSec === 0 ? 'Off' : `${settings.crossfadeSec}s`}
                    </Text>
                    <TouchableOpacity
                      style={[styles.stepBtn, { backgroundColor: btnBg }]}
                      onPress={() =>
                        onUpdateSettings({
                          crossfadeSec: Math.min(12, settings.crossfadeSec + 1),
                        })
                      }
                    >
                      <Text style={[styles.stepText, { color: textPrimary }]}>+</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={[styles.popupDivider, { backgroundColor: btnBorder }]} />

                <TouchableOpacity style={styles.popupAction} onPress={() => openMetaEditor('title')}>
                  <Pencil size={16} color={textPrimary} />
                  <Text style={[styles.popupActionText, { color: textPrimary }]}>
                    Editar nome da música
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.popupAction}
                  onPress={() => openMetaEditor('artist')}
                >
                  <User size={16} color={textPrimary} />
                  <Text style={[styles.popupActionText, { color: textPrimary }]}>
                    Editar nome do artista
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.popupAction}
                  onPress={() => {
                    togglePopup(false);
                    onPickCover();
                  }}
                >
                  <ImageIcon size={16} color={textPrimary} />
                  <Text style={[styles.popupActionText, { color: textPrimary }]}>
                    Trocar capa da música
                  </Text>
                </TouchableOpacity>

                {(onShareFile || onShareLink || onCopyLink) && (
                  <>
                    <View style={[styles.popupDivider, { backgroundColor: btnBorder }]} />

                    {onShareFile && (
                      <TouchableOpacity
                        style={styles.popupAction}
                        onPress={() => {
                          togglePopup(false);
                          onShareFile(track);
                        }}
                      >
                        <Share2 size={16} color={textPrimary} />
                        <Text style={[styles.popupActionText, { color: textPrimary }]}>
                          Compartilhar arquivo
                        </Text>
                      </TouchableOpacity>
                    )}

                    {onShareLink && (
                      <TouchableOpacity
                        style={styles.popupAction}
                        onPress={() => {
                          togglePopup(false);
                          onShareLink(track);
                        }}
                      >
                        <Link2 size={16} color={textPrimary} />
                        <Text style={[styles.popupActionText, { color: textPrimary }]}>
                          Compartilhar link
                        </Text>
                      </TouchableOpacity>
                    )}

                    {onCopyLink && (
                      <TouchableOpacity
                        style={styles.popupAction}
                        onPress={() => {
                          togglePopup(false);
                          onCopyLink(track);
                        }}
                      >
                        <Copy size={16} color={textPrimary} />
                        <Text style={[styles.popupActionText, { color: textPrimary }]}>
                          Copiar link
                        </Text>
                      </TouchableOpacity>
                    )}
                  </>
                )}
              </Animated.View>
            </>
          )}

          {/* Permanently Pre-Mounted Draggable Queue Sheet */}
          <View
            style={styles.queueOverlayContainer}
            pointerEvents={queueOpen ? 'box-none' : 'none'}
          >
            <Animated.View
              pointerEvents={queueOpen ? 'auto' : 'none'}
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: '#000000', opacity: queueBackdropOpacity },
              ]}
            >
              <TouchableOpacity
                style={StyleSheet.absoluteFill}
                activeOpacity={1}
                onPress={closeQueueSheet}
              />
            </Animated.View>

            <Animated.View
              renderToHardwareTextureAndroid
              pointerEvents={queueOpen ? 'auto' : 'none'}
              style={[
                styles.drawerSheet,
                {
                  height: QUEUE_SHEET_H,
                  paddingBottom: Math.max(insets.bottom, 16),
                  backgroundColor: settings.lightTheme ? '#f5f6fa' : '#14151c',
                  borderColor: btnBorder,
                  transform: [{ translateY: queueY }],
                },
              ]}
            >
              <View style={styles.drawerHeader} {...queueHeaderPan.panHandlers}>
                <View style={styles.pullDash} />
                <View style={styles.drawerTitleRow}>
                  <View>
                    <Text style={[styles.drawerTitle, { color: textPrimary }]}>
                      Fila de reprodução
                    </Text>
                    <Text style={[styles.drawerSub, { color: textSecondary }]}>
                      Tocando de {albumTitle || 'Biblioteca'} • {queue.length} faixa(s)
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={closeQueueSheet}
                    style={[
                      styles.iconBtn,
                      { width: 32, height: 32, backgroundColor: btnBg, borderColor: btnBorder },
                    ]}
                  >
                    <X size={16} color={textPrimary} />
                  </TouchableOpacity>
                </View>
              </View>

              <FlatList
                data={queue}
                keyExtractor={(item, idx) => `${item.id}_${idx}`}
                renderItem={renderQueueItem}
                getItemLayout={getQueueItemLayout}
                initialNumToRender={10}
                maxToRenderPerBatch={8}
                windowSize={5}
                removeClippedSubviews
                contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: Math.max(insets.bottom, 24) + 28 }}
              />
            </Animated.View>
          </View>

          {/* Inline Edit Title/Artist Dialog */}
          <Modal
            visible={editField !== null}
            transparent
            animationType="fade"
            onRequestClose={() => setEditField(null)}
          >
            <View style={styles.dialogBackdrop}>
              <View
                style={[
                  styles.dialogBox,
                  { backgroundColor: settings.lightTheme ? '#ffffff' : '#1b1d26' },
                ]}
              >
                <Text style={[styles.dialogTitle, { color: textPrimary }]}>
                  {editField === 'title' ? 'Editar nome da música' : 'Editar nome do artista'}
                </Text>
                <TextInput
                  value={editValue}
                  onChangeText={setEditValue}
                  autoFocus
                  placeholder="Digite aqui..."
                  placeholderTextColor={textSecondary}
                  style={[styles.dialogInput, { color: textPrimary, borderColor: btnBorder }]}
                />
                <View style={styles.dialogBtns}>
                  <TouchableOpacity
                    onPress={() => setEditField(null)}
                    style={[styles.dialogBtn, { backgroundColor: btnBg }]}
                  >
                    <Text style={{ color: textPrimary, fontWeight: '700' }}>Cancelar</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={saveMetaEdit}
                    style={[styles.dialogBtn, { backgroundColor: accentColor }]}
                  >
                    <Text style={{ color: '#ffffff', fontWeight: '700' }}>Salvar</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Modal>
        </View>
      </Animated.View>
    );
  }
);

const styles = StyleSheet.create({
  sheetOverlayRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 50,
    overflow: 'hidden',
  },
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingVertical: 12,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heading: { fontSize: 26, fontWeight: '800', letterSpacing: -0.6 },
  carouselViewport: {
    width: SCREEN_W,
    height: COVER_SIZE + 20,
    position: 'relative',
    overflow: 'hidden',
    marginTop: 4,
    marginBottom: 10,
  },
  carouselTrack: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: SCREEN_W,
    height: COVER_SIZE + 20,
  },
  carouselCardOuter: {
    overflow: 'visible',
  },
  carouselCard: {
    width: '100%',
    height: '100%',
    borderRadius: 26,
    overflow: 'hidden',
    backgroundColor: '#1e2028',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  cardTouch: {
    width: '100%',
    height: '100%',
  },
  coverImg: { width: '100%', height: '100%' },
  coverPlaceholder: {
    backgroundColor: '#1e2028',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sideFrostVeil: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(14,15,20,0.68)',
  },
  infoBlock: {
    alignItems: 'center',
    paddingHorizontal: 24,
    marginTop: 4,
  },
  trackTitle: {
    fontSize: 25,
    lineHeight: 30,
    fontWeight: '800',
    textAlign: 'center',
    letterSpacing: -0.5,
  },
  trackArtist: {
    fontSize: 15,
    fontWeight: '600',
    marginTop: 6,
    textAlign: 'center',
  },
  waveMetaActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 30,
    marginBottom: -4,
  },
  waveMetaBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 28,
    marginTop: 18,
    marginBottom: 16,
  },
  auxBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerTransport: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
  },
  sideCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBigCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomPull: {
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 28,
    gap: 6,
  },
  pullDash: {
    width: 36,
    height: 4,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.35)',
  },
  pullLabel: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  popupMenu: {
    position: 'absolute',
    right: 20,
    width: 256,
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    elevation: 14,
    zIndex: 30,
  },
  popupHeader: { fontSize: 11.5, fontWeight: '800', textTransform: 'uppercase', marginBottom: 10 },
  popupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  popupLabel: { fontSize: 13.5, fontWeight: '600' },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepBtn: { width: 28, height: 28, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 16, fontWeight: '800' },
  stepVal: { fontSize: 13, fontWeight: '800', minWidth: 40, textAlign: 'center' },
  popupDivider: { height: 1, marginVertical: 8 },
  popupAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
  },
  popupActionText: { fontSize: 13.5, fontWeight: '600' },
  queueOverlayContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
    zIndex: 40,
  },
  drawerSheet: {
    width: '100%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderBottomWidth: 0,
  },
  drawerHeader: {
    alignItems: 'center',
    paddingTop: 12,
    paddingHorizontal: 18,
    paddingBottom: 14,
  },
  drawerTitleRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  drawerTitle: { fontSize: 16, fontWeight: '800' },
  drawerSub: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  queueItem: {
    height: QUEUE_ROW_H,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 8,
    borderRadius: 14,
  },
  queueThumb: { width: 42, height: 42, borderRadius: 10, backgroundColor: '#1e2028' },
  queueTitle: { fontSize: 14, fontWeight: '700' },
  queueArtist: { fontSize: 12, fontWeight: '500', marginTop: 2 },
  dialogBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  dialogBox: {
    width: '100%',
    borderRadius: 22,
    padding: 18,
  },
  dialogTitle: { fontSize: 16, fontWeight: '800', marginBottom: 12 },
  dialogInput: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14.5,
    marginBottom: 14,
  },
  dialogBtns: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
  dialogBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12 },
});
