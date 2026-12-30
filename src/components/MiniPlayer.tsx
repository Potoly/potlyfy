import React, { useEffect, useMemo, useRef, useState, type ComponentRef, type RefObject } from 'react';
import {
  Animated,
  Easing,
  Image,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type ViewProps,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { ChevronLeft, ChevronRight, Music, Pause, Play } from 'lucide-react-native';
import { useSafeAreaInsets } from '../utils/safeArea';
import { getNativeAndroidView } from '../native/getNativeAndroidView';
import {
  DEFAULT_MINI_PLAYER_STYLE,
  type MiniPlayerStyleConfig,
  type Track,
} from '../types/music';

interface NativeGlassDistortionProps extends ViewProps {
  distortionActive: boolean;
  cornerRadius: number;
  strength: number;
  blurAmount: number;
}

const NativeOneUiGlassDistortion =
  Platform.OS === 'android' && Number(Platform.Version) >= 33
    ? getNativeAndroidView<NativeGlassDistortionProps>('OneUiGlassDistortion')
    : null;

interface MiniPlayerProps {
  track: Track | null;
  albumTitle?: string;
  isPlaying: boolean;
  accentRgb: [number, number, number];
  mirrorRgb?: [number, number, number];
  lightTheme: boolean;
  showSkipButtons?: boolean;
  miniStyle?: Partial<MiniPlayerStyleConfig>;
  blurEnabled?: boolean;
  hiddenBySelection?: boolean;
  selectionAnim?: Animated.Value;
  playerSheetY: Animated.Value;
  screenHeight: number;
  blurTarget?: RefObject<ComponentRef<typeof View> | null>;
  onPress: () => void;
  onDragEnd: (dy: number, vy: number) => void;
  onTogglePlay: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}

type GradientStopTriple = [string, string, string];

function buildMiniGradient(
  accentRgb: [number, number, number],
  mirrorRgb: [number, number, number],
  lightTheme: boolean,
  gradPct: number,
  darkPct: number
): GradientStopTriple {
  const [ar, ag, ab] = accentRgb;
  const [mr, mg, mb] = mirrorRgb;
  const g1 = Math.max(0, Math.min(0.6, gradPct / 100));
  const g2 = g1 * 0.55;
  const d = Math.max(0, Math.min(0.92, darkPct / 100));
  if (lightTheme) {
    return [
      `rgba(${mr},${mg},${mb},${g1.toFixed(3)})`,
      `rgba(${ar},${ag},${ab},${g2.toFixed(3)})`,
      `rgba(255,255,255,${Math.min(0.82, d * 0.85).toFixed(3)})`,
    ];
  }
  return [
    `rgba(${mr},${mg},${mb},${g1.toFixed(3)})`,
    `rgba(${ar},${ag},${ab},${g2.toFixed(3)})`,
    `rgba(8,10,15,${d.toFixed(3)})`,
  ];
}

export const MiniPlayer: React.FC<MiniPlayerProps> = React.memo(
  ({
    track,
    albumTitle,
    isPlaying,
    accentRgb,
    mirrorRgb,
    lightTheme,
    showSkipButtons = false,
    miniStyle,
    blurEnabled = true,
    hiddenBySelection = false,
    selectionAnim,
    playerSheetY,
    screenHeight,
    blurTarget,
    onPress,
    onDragEnd,
    onTogglePlay,
    onPrev,
    onNext,
  }) => {
    const insets = useSafeAreaInsets();
    const st: MiniPlayerStyleConfig = useMemo(
      () => ({ ...DEFAULT_MINI_PLAYER_STYLE, ...(miniStyle || {}) }),
      [miniStyle]
    );

    const onDragEndRef = useRef(onDragEnd);
    const onPrevRef = useRef(onPrev);
    const onNextRef = useRef(onNext);
    onDragEndRef.current = onDragEnd;
    onPrevRef.current = onPrev;
    onNextRef.current = onNext;

    const swipeX = useRef(new Animated.Value(0)).current;
    const gestureAxisRef = useRef<'x' | 'y' | null>(null);

    const dragResponder = useMemo(
      () =>
        PanResponder.create({
          onMoveShouldSetPanResponder: (_, g) => {
            const isUp = g.dy < -18 && Math.abs(g.dy) > Math.abs(g.dx) * 1.35;
            const isHoriz = Math.abs(g.dx) > 18 && Math.abs(g.dx) > Math.abs(g.dy) * 1.35;
            return isUp || isHoriz;
          },
          onPanResponderGrant: () => {
            gestureAxisRef.current = null;
          },
          onPanResponderMove: (_, g) => {
            if (!gestureAxisRef.current) {
              if (g.dy < -8 && Math.abs(g.dy) > Math.abs(g.dx) * 1.2) {
                gestureAxisRef.current = 'y';
                playerSheetY.stopAnimation();
              } else if (Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.2) {
                gestureAxisRef.current = 'x';
                swipeX.stopAnimation();
              } else {
                return;
              }
            }
            if (gestureAxisRef.current === 'y') {
              const raw = screenHeight + g.dy;
              const nextY = raw < 0 ? 0 : raw > screenHeight ? screenHeight : raw;
              playerSheetY.setValue(nextY);
            } else if (gestureAxisRef.current === 'x') {
              const damped = Math.max(-48, Math.min(48, g.dx * 0.42));
              swipeX.setValue(damped);
            }
          },
          onPanResponderRelease: (_, g) => {
            const axis = gestureAxisRef.current;
            gestureAxisRef.current = null;
            if (axis === 'y') {
              onDragEndRef.current(g.dy, g.vy);
              return;
            }
            if (axis === 'x') {
              if (g.dx < -36 || g.vx < -0.45) {
                onNextRef.current?.();
              } else if (g.dx > 36 || g.vx > 0.45) {
                onPrevRef.current?.();
              }
              Animated.spring(swipeX, {
                toValue: 0,
                stiffness: 340,
                damping: 26,
                useNativeDriver: true,
              }).start();
            }
          },
          onPanResponderTerminate: (_, g) => {
            const axis = gestureAxisRef.current;
            gestureAxisRef.current = null;
            if (axis === 'y') {
              onDragEndRef.current(g.dy, g.vy);
            } else {
              Animated.spring(swipeX, {
                toValue: 0,
                stiffness: 340,
                damping: 26,
                useNativeDriver: true,
              }).start();
            }
          },
        }),
      [playerSheetY, screenHeight, swipeX]
    );

    const { miniOpacity, miniScale } = useMemo(
      () => ({
        miniOpacity: playerSheetY.interpolate({
          inputRange: [screenHeight * 0.55, screenHeight],
          outputRange: [0, 1],
          extrapolate: 'clamp',
        }),
        miniScale: playerSheetY.interpolate({
          inputRange: [screenHeight * 0.55, screenHeight],
          outputRange: [0.95, 1],
          extrapolate: 'clamp',
        }),
      }),
      [playerSheetY, screenHeight]
    );

    // 120fps native-driver 2-layer gradient & Play-button color melt (matches NowPlayingModal!)
    const resolvedMirror = mirrorRgb || accentRgb;
    const targetAccentStr = `rgb(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]})`;
    const targetGradKey = `${accentRgb.join(',')}|${resolvedMirror.join(',')}|${lightTheme ? 1 : 0}|${st.gradientOpacity}|${st.darkOpacity}`;
    const initialGrad = buildMiniGradient(
      accentRgb,
      resolvedMirror,
      lightTheme,
      st.gradientOpacity,
      st.darkOpacity
    );

    const [gradA, setGradA] = useState<GradientStopTriple>(initialGrad);
    const [gradB, setGradB] = useState<GradientStopTriple>(initialGrad);
    const [playColorA, setPlayColorA] = useState(targetAccentStr);
    const [playColorB, setPlayColorB] = useState(targetAccentStr);
    const slotRef = useRef<'A' | 'B'>('A');
    const colorBlend = useRef(new Animated.Value(0)).current;
    const lastColorKeyRef = useRef(targetGradKey);

    useEffect(() => {
      if (!blurEnabled) {colorBlend.stopAnimation();return;}
      if (targetGradKey === lastColorKeyRef.current) return;
      lastColorKeyRef.current = targetGradKey;
      const nextGrad = buildMiniGradient(
        accentRgb,
        resolvedMirror,
        lightTheme,
        st.gradientOpacity,
        st.darkOpacity
      );
      if (slotRef.current === 'A') {
        setGradB(nextGrad);
        setPlayColorB(targetAccentStr);
        slotRef.current = 'B';
        Animated.timing(colorBlend, {
          toValue: 1,
          duration: 1150,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }).start();
      } else {
        setGradA(nextGrad);
        setPlayColorA(targetAccentStr);
        slotRef.current = 'A';
        Animated.timing(colorBlend, {
          toValue: 0,
          duration: 1150,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }).start();
      }
    }, [
      blurEnabled,
      targetGradKey,
      targetAccentStr,
      accentRgb,
      resolvedMirror,
      lightTheme,
      st.gradientOpacity,
      st.darkOpacity,
      colorBlend,
    ]);

    if (!track) return null;
    const iconColor = lightTheme ? '#141318' : '#f5f6f8';

    const thumbSize = Math.round(Math.max(38, Math.min(58, st.height - 21)));
    const thumbRadius = Math.round(thumbSize * 0.28);
    const playSize = Math.round(Math.max(36, Math.min(50, st.height - 23)));
    const borderAlpha = Math.max(0, Math.min(0.6, st.borderOpacity / 100));
    const sheenAlpha = Math.max(0, Math.min(0.35, st.sheenOpacity / 100));
    const useDistortion = Boolean(blurEnabled && st.glassDistortion);

    const selOpacity = selectionAnim
      ? selectionAnim.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 0],
          extrapolate: 'clamp',
        })
      : 1;
    const selTranslateY = selectionAnim
      ? selectionAnim.interpolate({
          inputRange: [0, 1],
          outputRange: [0, 24],
          extrapolate: 'clamp',
        })
      : 0;

    const useNativeGlass = Boolean(NativeOneUiGlassDistortion && useDistortion);

    const blurBackdrop = (
      <BlurView
        blurTarget={blurTarget}
        blurMethod={
          blurEnabled && !useNativeGlass && st.blur > 0 ? 'dimezisBlurViewSdk31Plus' : 'none'
        }
        intensity={Math.max(1, st.blur)}
        blurReductionFactor={3}
        tint={lightTheme ? 'light' : 'dark'}
        style={[StyleSheet.absoluteFill, useNativeGlass && { opacity: 0 }]}
        pointerEvents="none"
      />
    );

    const tintLayers = (
      <>
        <LinearGradient
          pointerEvents="none"
          colors={gradA}
          locations={[0, 0.48, 1]}
          start={{ x: 0, y: 0.15 }}
          end={{ x: 1, y: 0.85 }}
          style={StyleSheet.absoluteFill}
        />
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { opacity: colorBlend }]}
        >
          <LinearGradient
            colors={gradB}
            locations={[0, 0.48, 1]}
            start={{ x: 0, y: 0.15 }}
            end={{ x: 1, y: 0.85 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      </>
    );

    return (
      <Animated.View
        pointerEvents={hiddenBySelection ? 'none' : 'auto'}
        {...dragResponder.panHandlers}
        style={[
          styles.outer,
          {
            left: st.marginX,
            right: st.marginX,
            bottom: Math.max(insets.bottom, 10) + 6,
            opacity: selectionAnim ? Animated.multiply(miniOpacity, selOpacity) : miniOpacity,
            transform: [
              { scale: miniScale },
              { translateX: swipeX },
              { translateY: selTranslateY },
            ],
          },
        ]}
      >
        <TouchableOpacity
          activeOpacity={0.92}
          delayPressIn={0}
          pressRetentionOffset={{ top: 28, bottom: 28, left: 28, right: 28 }}
          onPress={onPress}
          style={[
            styles.wrap,
            {
              height: st.height,
              borderRadius: st.radius,
              borderWidth: borderAlpha > 0.004 ? 1 : 0,
              borderColor: lightTheme
                ? `rgba(0,0,0,${(borderAlpha * 0.7).toFixed(2)})`
                : `rgba(255,255,255,${borderAlpha.toFixed(2)})`,
            },
          ]}
        >
          {/* Permanently mounted single BlurView (active when Liquid Glass distortion is OFF) */}
          {blurBackdrop}

          {/* 120Hz 1:1 Hardware RenderNode + AGSL iOS Liquid Glass Refraction (active when distortion is ON — zero white rim!) */}
          {NativeOneUiGlassDistortion && (
            <NativeOneUiGlassDistortion
              pointerEvents="none"
              distortionActive={useNativeGlass}
              cornerRadius={st.radius}
              strength={st.distortionStrength ?? 1.0}
              blurAmount={st.blur}
              style={StyleSheet.absoluteFill}
            />
          )}

          {/* Color & dark tint sit ABOVE optical refraction so distortion works cleanly on every preset */}
          {tintLayers}

          {/* Smooth specular glass sheen */}
          {sheenAlpha > 0.002 && (
            <LinearGradient
              pointerEvents="none"
              colors={
                lightTheme
                  ? [
                      `rgba(255,255,255,${Math.min(0.45, sheenAlpha * 2).toFixed(3)})`,
                      'rgba(255,255,255,0)',
                      `rgba(255,255,255,${(sheenAlpha * 0.5).toFixed(3)})`,
                    ]
                  : [
                      `rgba(255,255,255,${sheenAlpha.toFixed(3)})`,
                      'rgba(255,255,255,0)',
                      `rgba(255,255,255,${(sheenAlpha * 0.25).toFixed(3)})`,
                    ]
              }
              locations={[0, 0.46, 1]}
              start={{ x: 0, y: 0 }}
              end={{ x: 0.18, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
          )}

          {track.coverUri ? (
            <Image
              source={{ uri: track.coverUri }}
              fadeDuration={0}
              style={[
                styles.thumb,
                { width: thumbSize, height: thumbSize, borderRadius: thumbRadius },
              ]}
            />
          ) : (
            <View
              style={[
                styles.thumb,
                styles.thumbFallback,
                { width: thumbSize, height: thumbSize, borderRadius: thumbRadius },
              ]}
            >
              <Music size={18} color="#9ba0b2" />
            </View>
          )}

          <View style={styles.textCol}>
            <Text
              numberOfLines={1}
              style={[
                styles.title,
                {
                  color: lightTheme ? '#141318' : '#f5f6f8',
                  fontSize: st.height >= 70 ? 15 : 14,
                },
              ]}
            >
              {track.title}
            </Text>
            <Text
              numberOfLines={1}
              style={[
                styles.sub,
                {
                  color: lightTheme ? '#6e6c78' : 'rgba(245,246,248,0.68)',
                  fontSize: st.height >= 70 ? 12.5 : 11.8,
                },
              ]}
            >
              {albumTitle || track.artist}
            </Text>
          </View>

          <View style={styles.controlsGroup}>
            {showSkipButtons && (
              <TouchableOpacity
                activeOpacity={0.75}
                delayPressIn={0}
                hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
                pressRetentionOffset={{ top: 32, bottom: 32, left: 28, right: 28 }}
                onPress={(e) => {
                  e.stopPropagation();
                  onPrev?.();
                }}
                style={styles.skipBtn}
              >
                <ChevronLeft size={21} color={iconColor} />
              </TouchableOpacity>
            )}

            <TouchableOpacity
              activeOpacity={0.82}
              delayPressIn={0}
              hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
              pressRetentionOffset={{ top: 36, bottom: 36, left: 36, right: 36 }}
              onPress={(e) => {
                e.stopPropagation();
                onTogglePlay();
              }}
              style={[
                styles.playCircle,
                { width: playSize, height: playSize, borderRadius: Math.round(playSize / 2) },
              ]}
            >
              <View
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { backgroundColor: playColorA }]}
              />
              <Animated.View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  { backgroundColor: playColorB, opacity: colorBlend },
                ]}
              />
              {isPlaying ? (
                <Pause size={17} color="#ffffff" fill="#ffffff" />
              ) : (
                <Play
                  size={17}
                  color="#ffffff"
                  fill="#ffffff"
                  style={{ transform: [{ translateX: 1 }] }}
                />
              )}
            </TouchableOpacity>

            {showSkipButtons && (
              <TouchableOpacity
                activeOpacity={0.75}
                delayPressIn={0}
                hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
                pressRetentionOffset={{ top: 32, bottom: 32, left: 28, right: 28 }}
                onPress={(e) => {
                  e.stopPropagation();
                  onNext?.();
                }}
                style={styles.skipBtn}
              >
                <ChevronRight size={21} color={iconColor} />
              </TouchableOpacity>
            )}
          </View>
        </TouchableOpacity>
      </Animated.View>
    );
  }
);

const styles = StyleSheet.create({
  outer: {
    position: 'absolute',
    left: 5,
    right: 5,
    bottom: 14,
    zIndex: 20,
  },
  wrap: {
    height: 61,
    borderRadius: 40,
    borderWidth: 1,
    paddingHorizontal: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    overflow: 'hidden',
  },
  thumb: {
    width: 40,
    height: 40,
    borderRadius: 11,
    backgroundColor: '#1e2028',
  },
  thumbFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
  },
  sub: {
    fontSize: 11.8,
    fontWeight: '500',
    marginTop: 1.5,
  },
  controlsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  skipBtn: {
    width: 32,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

MiniPlayer.displayName = 'MiniPlayer';
