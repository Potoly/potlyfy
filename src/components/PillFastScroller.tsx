import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import {
  Animated,
  PanResponder,
  StyleSheet,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import {
  DEFAULT_MINI_PLAYER_STYLE,
  type MiniPlayerStyleConfig,
} from '../types/music';

export interface PillFastScrollerHandle {
  /** Wakes the pill from idle edge-retraction without touching Y position (Y is 100% native-driven!) */
  wake: () => void;
}

interface PillFastScrollerProps {
  /** Native-driven Animated.Value bound directly to Animated.FlatList's contentOffset.y (useNativeDriver: true) */
  scrollYAnim: Animated.Value;
  /** Exact deterministic total scrollable content height in px */
  contentHeight: number;
  /** Visible viewport height in px */
  viewportHeight: number;
  /** Bottom inset padding to stay clear of the Mini-Player */
  bottomOffset?: number;
  /** Top inset padding inside the list container */
  topOffset?: number;
  /** Active Mini-Player style (inherited by the pill!) */
  miniStyle?: Partial<MiniPlayerStyleConfig>;
  accentRgb: [number, number, number];
  mirrorRgb?: [number, number, number];
  lightTheme: boolean;
  /** Imperatively scrolls the host list to ratio 0..1 */
  onScrollToRatio: (ratio: number) => void;
}

const PILL_W = 20;
const PILL_H = 54;
const IDLE_RETRACT_X = 11;

/**
 * True 120Hz Native-Driven Interactive Pill Fast-Scroller:
 * - During normal scrolling: Y translation runs 100% on the Android UI thread via Animated.event + interpolate
 *   (zero JS frames, zero pixel jumps, zero lag!).
 * - Paired with exact FlatList getItemLayout so contentHeight never mutates/jumps while scrolling.
 * - During finger drag: drives host list imperatively in 1:1 lockstep with rAF coalescing.
 * - Retracts smoothly into the right edge when idle and glides out on scroll or touch.
 */
export const PillFastScroller = React.memo(
  forwardRef<PillFastScrollerHandle, PillFastScrollerProps>(
    (
      {
        scrollYAnim,
        contentHeight,
        viewportHeight,
        bottomOffset = 94,
        topOffset = 10,
        miniStyle,
        accentRgb,
        mirrorRgb,
        lightTheme,
        onScrollToRatio,
      },
      ref
    ) => {
      const st: MiniPlayerStyleConfig = useMemo(
        () => ({ ...DEFAULT_MINI_PLAYER_STYLE, ...(miniStyle || {}) }),
        [miniStyle]
      );

      const maxScroll = Math.max(0, contentHeight - viewportHeight);
      const trackH = Math.max(1, viewportHeight - topOffset - bottomOffset - PILL_H);
      const isScrollable = maxScroll > Math.max(120, viewportHeight * 0.25);

      const trackHRef = useRef(trackH);
      trackHRef.current = trackH;

      const draggingRef = useRef(false);
      const isAwakeRef = useRef(false);
      const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
      const trackTopYRef = useRef(0);
      const pendingRatioRef = useRef<number | null>(null);
      const rafIdRef = useRef<number | null>(null);

      const onScrollToRatioRef = useRef(onScrollToRatio);
      onScrollToRatioRef.current = onScrollToRatio;

      const retractX = useRef(new Animated.Value(IDLE_RETRACT_X)).current;
      const pillOpacity = useRef(new Animated.Value(0.62)).current;
      const pillScaleX = useRef(new Animated.Value(1)).current;

      // 100% Native UI-thread Y interpolation directly from Animated.FlatList scroll offset!
      const nativeThumbY = useMemo(
        () =>
          scrollYAnim.interpolate({
            inputRange: [0, Math.max(1, maxScroll)],
            outputRange: [0, trackH],
            extrapolate: 'clamp',
          }),
        [scrollYAnim, maxScroll, trackH]
      );

      const scheduleIdleRetract = useCallback(() => {
        if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
        idleTimerRef.current = setTimeout(() => {
          if (draggingRef.current) return;
          isAwakeRef.current = false;
          Animated.parallel([
            Animated.spring(retractX, {
              toValue: IDLE_RETRACT_X,
              stiffness: 200,
              damping: 24,
              useNativeDriver: true,
            }),
            Animated.timing(pillOpacity, {
              toValue: 0.62,
              duration: 260,
              useNativeDriver: true,
            }),
          ]).start();
        }, 1250);
      }, [retractX, pillOpacity]);

      const wake = useCallback(() => {
        if (!isAwakeRef.current) {
          isAwakeRef.current = true;
          Animated.parallel([
            Animated.spring(retractX, {
              toValue: 0,
              stiffness: 320,
              damping: 26,
              useNativeDriver: true,
            }),
            Animated.timing(pillOpacity, {
              toValue: 1,
              duration: 120,
              useNativeDriver: true,
            }),
          ]).start();
        }
        scheduleIdleRetract();
      }, [retractX, pillOpacity, scheduleIdleRetract]);

      useImperativeHandle(ref, () => ({ wake }), [wake]);

      useEffect(() => {
        return () => {
          if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
          if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
        };
      }, []);

      const flushScrollRatio = useCallback(() => {
        rafIdRef.current = null;
        const r = pendingRatioRef.current;
        if (r !== null) {
          pendingRatioRef.current = null;
          onScrollToRatioRef.current(r);
        }
      }, []);

      const applyTouchY = useCallback(
        (localY: number) => {
          const usable = Math.max(1, trackHRef.current);
          const clamped = Math.max(0, Math.min(usable, localY - PILL_H / 2));
          const ratio = clamped / usable;
          pendingRatioRef.current = ratio;
          if (rafIdRef.current === null) {
            rafIdRef.current = requestAnimationFrame(flushScrollRatio);
          }
        },
        [flushScrollRatio]
      );

      const pan = useMemo(
        () =>
          PanResponder.create({
            onStartShouldSetPanResponder: () => true,
            onMoveShouldSetPanResponder: () => true,
            onPanResponderTerminationRequest: () => false,
            onPanResponderGrant: (e) => {
              draggingRef.current = true;
              isAwakeRef.current = true;
              if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
              Animated.parallel([
                Animated.spring(retractX, {
                  toValue: -2,
                  stiffness: 340,
                  damping: 26,
                  useNativeDriver: true,
                }),
                Animated.timing(pillOpacity, {
                  toValue: 1,
                  duration: 90,
                  useNativeDriver: true,
                }),
                Animated.spring(pillScaleX, {
                  toValue: 1.15,
                  stiffness: 340,
                  damping: 24,
                  useNativeDriver: true,
                }),
              ]).start();
              trackTopYRef.current = e.nativeEvent.pageY - e.nativeEvent.locationY;
              applyTouchY(e.nativeEvent.locationY);
            },
            onPanResponderMove: (e) => {
              const localY = e.nativeEvent.pageY - trackTopYRef.current;
              applyTouchY(localY);
            },
            onPanResponderRelease: () => {
              draggingRef.current = false;
              Animated.spring(pillScaleX, {
                toValue: 1,
                stiffness: 320,
                damping: 24,
                useNativeDriver: true,
              }).start();
              scheduleIdleRetract();
            },
            onPanResponderTerminate: () => {
              draggingRef.current = false;
              Animated.spring(pillScaleX, {
                toValue: 1,
                stiffness: 320,
                damping: 24,
                useNativeDriver: true,
              }).start();
              scheduleIdleRetract();
            },
          }),
        [applyTouchY, pillOpacity, pillScaleX, retractX, scheduleIdleRetract]
      );

      if (!isScrollable) return null;

      const [ar, ag, ab] = accentRgb;
      const [mr, mg, mb] = mirrorRgb || accentRgb;
      const g1 = Math.max(0.14, Math.min(0.65, (st.gradientOpacity + 12) / 100));
      const g2 = g1 * 0.6;
      const d = Math.max(0.28, Math.min(0.88, st.darkOpacity / 100));
      const borderAlpha = Math.max(0.16, Math.min(0.65, (st.borderOpacity + 10) / 100));
      const sheenAlpha = Math.max(0.06, Math.min(0.35, (st.sheenOpacity + 4) / 100));

      const gradColors: [string, string, string] = lightTheme
        ? [
            `rgba(${mr},${mg},${mb},${g1.toFixed(3)})`,
            `rgba(${ar},${ag},${ab},${g2.toFixed(3)})`,
            `rgba(255,255,255,${Math.min(0.88, d * 0.9).toFixed(3)})`,
          ]
        : [
            `rgba(${mr},${mg},${mb},${g1.toFixed(3)})`,
            `rgba(${ar},${ag},${ab},${g2.toFixed(3)})`,
            `rgba(12,14,20,${d.toFixed(3)})`,
          ];

      const borderColor = lightTheme
        ? `rgba(0,0,0,${(borderAlpha * 0.55).toFixed(2)})`
        : `rgba(255,255,255,${borderAlpha.toFixed(2)})`;

      const dotColor = lightTheme
        ? 'rgba(20,19,24,0.42)'
        : 'rgba(255,255,255,0.55)';

      return (
        <View
          pointerEvents="box-none"
          style={[
            styles.trackContainer,
            { top: topOffset, bottom: bottomOffset },
          ]}
        >
          <View style={styles.touchRail} {...pan.panHandlers}>
            <Animated.View
              pointerEvents="none"
              renderToHardwareTextureAndroid
              style={[
                styles.pillWrap,
                {
                  opacity: pillOpacity,
                  transform: [
                    { translateY: nativeThumbY },
                    { translateX: retractX },
                    { scaleX: pillScaleX },
                  ],
                },
              ]}
            >
              <View style={[styles.pill, { borderColor }]}>
                <LinearGradient
                  colors={gradColors}
                  locations={[0, 0.5, 1]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <LinearGradient
                  colors={[
                    `rgba(255,255,255,${sheenAlpha.toFixed(3)})`,
                    'rgba(255,255,255,0)',
                    `rgba(255,255,255,${(sheenAlpha * 0.35).toFixed(3)})`,
                  ]}
                  locations={[0, 0.5, 1]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <View style={[styles.gripDot, { backgroundColor: dotColor }]} />
                <View style={[styles.gripDot, { backgroundColor: dotColor }]} />
                <View style={[styles.gripDot, { backgroundColor: dotColor }]} />
              </View>
            </Animated.View>
          </View>
        </View>
      );
    }
  )
);

const styles = StyleSheet.create({
  trackContainer: {
    position: 'absolute',
    right: 0,
    width: 34,
    zIndex: 15,
    alignItems: 'flex-end',
  },
  touchRail: {
    flex: 1,
    width: 34,
    alignItems: 'flex-end',
    paddingRight: 4,
  },
  pillWrap: {
    width: PILL_W,
    height: PILL_H,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pill: {
    width: PILL_W,
    height: PILL_H,
    borderRadius: 999,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3.5,
  },
  gripDot: {
    width: 3.5,
    height: 3.5,
    borderRadius: 2,
  },
});
