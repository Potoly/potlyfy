import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

export interface SmoothSliderProps {
  label?: string;
  subtitle?: string;
  valueLabel?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  accentColor: string;
  textPrimary: string;
  textSecondary?: string;
  borderCol: string;
  compact?: boolean;
  onChange: (next: number) => void;
}

/**
 * Vertical-scroll-safe horizontal slider with damped visual glide ("efeito amortecedor") on tap:
 * - Vertical drags NEVER hijack parent ScrollView or alter slider value.
 * - Horizontal drags claim the responder cleanly and track 1:1 with the finger.
 * - Single taps smoothly spring-glide the fill & thumb to the target position instead of teleporting.
 */
export const SmoothSlider: React.FC<SmoothSliderProps> = React.memo(
  ({
    label,
    subtitle,
    valueLabel,
    value,
    min,
    max,
    step = 1,
    accentColor,
    textPrimary,
    textSecondary,
    borderCol,
    compact = false,
    onChange,
  }) => {
    const [trackWidth, setTrackWidth] = useState(260);
    const trackWidthRef = useRef(260);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    const isDraggingRef = useRef(false);
    const dragStartXRef = useRef(0);
    const valueRef = useRef(value);
    valueRef.current = value;

    const normalizeFraction = useCallback(
      (v: number) => Math.max(0, Math.min(1, (v - min) / Math.max(0.0001, max - min))),
      [min, max]
    );

    const animFrac = useRef(new Animated.Value(normalizeFraction(value))).current;

    // Smoothly animate fill/thumb whenever value changes from tap, preset, or external state
    useEffect(() => {
      const target = normalizeFraction(value);
      if (isDraggingRef.current) {
        animFrac.setValue(target);
      } else {
        Animated.spring(animFrac, {
          toValue: target,
          stiffness: 195,
          damping: 22,
          mass: 0.9,
          useNativeDriver: false,
        }).start();
      }
    }, [value, normalizeFraction, animFrac]);

    const computeValFromX = useCallback(
      (x: number) => {
        const w = Math.max(40, trackWidthRef.current);
        const pct = Math.max(0, Math.min(1, x / w));
        const raw = min + pct * (max - min);
        const snapped = Math.round(raw / step) * step;
        return Math.max(min, Math.min(max, Number(snapped.toFixed(3))));
      },
      [min, max, step]
    );

    const pan = useMemo(
      () =>
        PanResponder.create({
          // Never claim on initial touch so vertical ScrollView gestures work 100% natively!
          onStartShouldSetPanResponder: () => false,
          onStartShouldSetPanResponderCapture: () => false,
          onMoveShouldSetPanResponder: (_, g) =>
            Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy) * 1.35,
          onMoveShouldSetPanResponderCapture: (_, g) =>
            Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.45,
          onPanResponderTerminationRequest: () => false,
          onPanResponderGrant: (e) => {
            isDraggingRef.current = true;
            animFrac.stopAnimation();
            dragStartXRef.current = e.nativeEvent.locationX;
            const next = computeValFromX(e.nativeEvent.locationX);
            animFrac.setValue(normalizeFraction(next));
            if (next !== valueRef.current) {
              onChangeRef.current(next);
            }
          },
          onPanResponderMove: (_, g) => {
            const x = dragStartXRef.current + g.dx;
            const next = computeValFromX(x);
            animFrac.setValue(normalizeFraction(next));
            if (next !== valueRef.current) {
              onChangeRef.current(next);
            }
          },
          onPanResponderRelease: () => {
            isDraggingRef.current = false;
          },
          onPanResponderTerminate: () => {
            isDraggingRef.current = false;
          },
        }),
      [animFrac, computeValFromX, normalizeFraction]
    );

    const handleTapPress = useCallback(
      (e: { nativeEvent: { locationX: number } }) => {
        if (isDraggingRef.current) return;
        const next = computeValFromX(e.nativeEvent.locationX);
        if (next !== valueRef.current) {
          onChangeRef.current(next);
        }
      },
      [computeValFromX]
    );

    const fillWidth = animFrac.interpolate({
      inputRange: [0, 1],
      outputRange: [0, trackWidth],
      extrapolate: 'clamp',
    });

    const thumbLeft = animFrac.interpolate({
      inputRange: [0, 1],
      outputRange: [0, Math.max(0, trackWidth - 20)],
      extrapolate: 'clamp',
    });

    return (
      <View style={[styles.row, compact && styles.rowCompact]}>
        {(label || valueLabel) && (
          <View style={styles.header}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              {!!label && (
                <Text style={[styles.label, { color: textPrimary }]}>{label}</Text>
              )}
              {!!subtitle && (
                <Text style={[styles.subtitle, { color: textSecondary || 'rgba(245,246,248,0.58)' }]}>
                  {subtitle}
                </Text>
              )}
            </View>
            {!!valueLabel && (
              <Text style={[styles.valueLabel, { color: accentColor }]}>{valueLabel}</Text>
            )}
          </View>
        )}

        <View
          {...pan.panHandlers}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width || 260;
            trackWidthRef.current = w;
            setTrackWidth(w);
          }}
          style={styles.touchWrap}
        >
          <Pressable
            onPress={handleTapPress}
            style={styles.pressableArea}
          >
            <View style={[styles.track, { backgroundColor: borderCol }]}>
              <Animated.View
                style={[
                  styles.fill,
                  { width: fillWidth, backgroundColor: accentColor },
                ]}
              />
            </View>
            <Animated.View
              pointerEvents="none"
              style={[
                styles.thumb,
                {
                  transform: [{ translateX: thumbLeft }],
                  backgroundColor: accentColor,
                  borderColor: '#ffffff',
                },
              ]}
            />
          </Pressable>
        </View>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 8,
  },
  rowCompact: {
    paddingHorizontal: 0,
    paddingTop: 6,
    paddingBottom: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  valueLabel: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  touchWrap: {
    height: 36,
    justifyContent: 'center',
  },
  pressableArea: {
    flex: 1,
    justifyContent: 'center',
  },
  track: {
    height: 5,
    borderRadius: 99,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 99,
  },
  thumb: {
    position: 'absolute',
    left: 0,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2.5,
  },
});

SmoothSlider.displayName = 'SmoothSlider';
