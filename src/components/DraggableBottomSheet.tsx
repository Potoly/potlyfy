import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Keyboard,
  Modal,
  PanResponder,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from '../utils/safeArea';

const { height: SCREEN_H } = Dimensions.get('window');

interface DraggableBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  lightTheme: boolean;
  /** Total height of the sheet as a fraction of screen height (default 0.86) */
  maxHeightRatio?: number;
  /** Initial resting open height as a fraction of sheet height (0..1, default 0.78 -> opens ~78% of sheet height, draggable up to 100%) */
  defaultOpenFraction?: number;
  /** Optional custom zIndex (default 80, sits above NowPlayingModal's 50) */
  zIndex?: number;
  /** Header content rendered inside the draggable grip zone */
  header: React.ReactNode;
  /** Main body rendered below the draggable header */
  children: React.ReactNode;
  /** Optional callback when hardware back is pressed; return true if handled internally */
  onBackIntercept?: () => boolean;
}

/**
 * Shared 120fps One UI Free-Height Draggable Bottom Sheet:
 * - Zero <Modal animationType="slide"> rising black bar
 * - Fullscreen smooth-fading backdrop tied directly to sheet translateY
 * - Continuous free-height drag on pill + header (stop at ANY height, flick up to expand, flick/drag down to dismiss)
 * - Hardware-texture cached (renderToHardwareTextureAndroid) for locked 120fps motion
 */
export const DraggableBottomSheet: React.FC<DraggableBottomSheetProps> = React.memo(
  ({
    visible,
    onClose,
    lightTheme,
    maxHeightRatio = 0.86,
    defaultOpenFraction = 0.82,
    zIndex = 80,
    header,
    children,
    onBackIntercept,
  }) => {
    const insets = useSafeAreaInsets();
    const sheetH = Math.round(SCREEN_H * maxHeightRatio);
    const defaultOpenY = Math.round(sheetH * (1 - Math.max(0.25, Math.min(1, defaultOpenFraction))));

    const [mounted, setMounted] = useState(visible);
    const sheetY = useRef(new Animated.Value(sheetH)).current;
    const currentYRef = useRef(sheetH);
    const startYRef = useRef(sheetH);
    const closingRef = useRef(false);

    const onCloseRef = useRef(onClose);
    const onBackInterceptRef = useRef(onBackIntercept);
    onCloseRef.current = onClose;
    onBackInterceptRef.current = onBackIntercept;

    const springTo = useCallback(
      (targetY: number, isClosing = false) => {
        const clamped = Math.max(0, Math.min(sheetH, targetY));
        currentYRef.current = clamped;
        closingRef.current = isClosing;
        Animated.spring(sheetY, {
          toValue: clamped,
          stiffness: 280,
          damping: 30,
          mass: 0.85,
          useNativeDriver: true,
        }).start(({ finished }) => {
          if (finished && isClosing) {
            closingRef.current = false;
            setMounted(false);
            onCloseRef.current();
          }
        });
      },
      [sheetH, sheetY]
    );

    const requestDismiss = useCallback(() => {
      Keyboard.dismiss();
      springTo(sheetH, true);
    }, [sheetH, springTo]);

    useEffect(() => {
      if (visible) {
        closingRef.current = false;
        setMounted(true);
        sheetY.setValue(sheetH);
        currentYRef.current = defaultOpenY;
        Animated.spring(sheetY, {
          toValue: defaultOpenY,
          stiffness: 280,
          damping: 30,
          mass: 0.85,
          useNativeDriver: true,
        }).start();
      } else if (mounted && !closingRef.current) {
        Keyboard.dismiss();
        Animated.spring(sheetY, {
          toValue: sheetH,
          stiffness: 300,
          damping: 32,
          mass: 0.8,
          useNativeDriver: true,
        }).start(({ finished }) => {
          if (finished) setMounted(false);
        });
      }
    }, [visible, mounted, sheetH, defaultOpenY, sheetY]);

    // Android hardware back glides sheet down cleanly via Modal's onRequestClose
    const handleHardwareBack = useCallback(() => {
      if (onBackInterceptRef.current?.()) {
        return;
      }
      requestDismiss();
    }, [requestDismiss]);

    const headerPan = useMemo(
      () =>
        PanResponder.create({
          onStartShouldSetPanResponder: () => false,
          onMoveShouldSetPanResponder: (_, g) =>
            Math.abs(g.dy) > 7 && Math.abs(g.dy) > Math.abs(g.dx) * 1.1,
          onPanResponderGrant: () => {
            Keyboard.dismiss();
            sheetY.stopAnimation();
            startYRef.current = currentYRef.current;
          },
          onPanResponderMove: (_, g) => {
            const raw = startYRef.current + g.dy;
            const nextY = raw < 0 ? 0 : raw > sheetH ? sheetH : raw;
            currentYRef.current = nextY;
            sheetY.setValue(nextY);
          },
          onPanResponderRelease: (_, g) => {
            const raw = startYRef.current + g.dy;
            const curY = raw < 0 ? 0 : raw > sheetH ? sheetH : raw;
            currentYRef.current = curY;
            const draggedDown = curY - startYRef.current;
            if (g.vy > 0.35 || (draggedDown > 80 && g.dy > 0) || curY > Math.max(defaultOpenY + 100, sheetH * 0.45)) {
              requestDismiss();
            } else if (g.vy < -0.45 || curY < defaultOpenY * 0.45) {
              springTo(0, false);
            } else {
              springTo(defaultOpenY, false);
            }
          },
          onPanResponderTerminate: () => {
            if (currentYRef.current > Math.max(defaultOpenY + 100, sheetH * 0.45)) {
              requestDismiss();
            } else {
              springTo(defaultOpenY, false);
            }
          },
        }),
      [sheetH, defaultOpenY, sheetY, requestDismiss, springTo]
    );

    // Direct grip pan responder right on the top pill handle so grabbing the pill works instantly on touch!
    const pillPan = useMemo(
      () =>
        PanResponder.create({
          onStartShouldSetPanResponder: () => true,
          onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 3,
          onPanResponderGrant: () => {
            Keyboard.dismiss();
            sheetY.stopAnimation();
            startYRef.current = currentYRef.current;
          },
          onPanResponderMove: (_, g) => {
            const raw = startYRef.current + g.dy;
            const nextY = raw < 0 ? 0 : raw > sheetH ? sheetH : raw;
            currentYRef.current = nextY;
            sheetY.setValue(nextY);
          },
          onPanResponderRelease: (_, g) => {
            const raw = startYRef.current + g.dy;
            const curY = raw < 0 ? 0 : raw > sheetH ? sheetH : raw;
            currentYRef.current = curY;
            const draggedDown = curY - startYRef.current;
            if (g.vy > 0.32 || (draggedDown > 72 && g.dy > 0) || curY > Math.max(defaultOpenY + 95, sheetH * 0.42)) {
              requestDismiss();
            } else if (g.vy < -0.4 || curY < defaultOpenY * 0.45) {
              springTo(0, false);
            } else {
              springTo(defaultOpenY, false);
            }
          },
          onPanResponderTerminate: () => {
            if (currentYRef.current > Math.max(defaultOpenY + 95, sheetH * 0.42)) {
              requestDismiss();
            } else {
              springTo(defaultOpenY, false);
            }
          },
        }),
      [sheetH, defaultOpenY, sheetY, requestDismiss, springTo]
    );

    const backdropOpacity = useMemo(
      () =>
        sheetY.interpolate({
          inputRange: [0, sheetH],
          outputRange: [0.62, 0],
          extrapolate: 'clamp',
        }),
      [sheetY, sheetH]
    );

    if (!mounted) return null;

    const bg = lightTheme ? '#f5f6fa' : '#14151c';
    const borderCol = lightTheme ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.10)';
    const dashCol = lightTheme ? 'rgba(20,19,24,0.28)' : 'rgba(255,255,255,0.34)';

    return (
      <Modal
        visible={mounted}
        transparent
        statusBarTranslucent
        animationType="none"
        onRequestClose={handleHardwareBack}
      >
        <View style={[styles.overlay, { zIndex }]} pointerEvents={visible ? 'box-none' : 'none'}>
          {/* Fullscreen smooth-fading backdrop (glides smoothly IN FRONT OF MiniPlayer without pausing playback!) */}
          <Animated.View
            style={[StyleSheet.absoluteFill, { backgroundColor: '#000000', opacity: backdropOpacity }]}
          >
            <TouchableOpacity
              style={StyleSheet.absoluteFill}
              activeOpacity={1}
              onPress={requestDismiss}
            />
          </Animated.View>

          {/* Hardware-cached draggable bottom sheet */}
          <Animated.View
            renderToHardwareTextureAndroid
            style={[
              styles.sheet,
              {
                height: sheetH,
                paddingBottom: Math.max(insets.bottom, 16),
                backgroundColor: bg,
                borderColor: borderCol,
                transform: [{ translateY: sheetY }],
              },
            ]}
          >
            {/* Grip pill + header region */}
            <View style={styles.dragHeaderWrap} {...headerPan.panHandlers}>
              <View style={styles.pillHitZone} {...pillPan.panHandlers}>
                <View style={[styles.pullDash, { backgroundColor: dashCol }]} />
              </View>
              {header}
            </View>

            <View style={styles.body}>{children}</View>
          </Animated.View>
        </View>
      </Modal>
    );
  }
);

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
  },
  sheet: {
    width: '100%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
  },
  dragHeaderWrap: {
    paddingTop: 2,
    paddingHorizontal: 18,
    paddingBottom: 10,
  },
  pillHitZone: {
    width: '100%',
    paddingTop: 10,
    paddingBottom: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pullDash: {
    alignSelf: 'center',
    width: 40,
    height: 4.5,
    borderRadius: 99,
  },
  body: {
    flex: 1,
    paddingHorizontal: 18,
  },
});

DraggableBottomSheet.displayName = 'DraggableBottomSheet';
