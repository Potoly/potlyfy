import React from 'react';
import { Platform, requireNativeComponent, StyleSheet, UIManager, View, type ViewProps } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

interface NativeAmbientBgProps extends ViewProps {
  mirrorColor: string;
  accentColor: string;
  intensity: number;
  lightTheme: boolean;
}

const hasNativeAmbient =
  Platform.OS === 'android' && !!UIManager.getViewManagerConfig?.('OneUiAmbientBg');

const NativeOneUiAmbientBg = hasNativeAmbient
  ? requireNativeComponent<NativeAmbientBgProps>('OneUiAmbientBg')
  : null;

interface FrostedMirrorBgProps {
  coverUri?: string;
  accentRgb: [number, number, number];
  mirrorRgb: [number, number, number];
  intensity: number; // 0 .. 0.85
  blurPx: number; // kept for API compatibility
  lightTheme: boolean;
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const hex = (n: number) => clamp(n).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/**
 * 120fps Native Android GPU Ambient Background:
 * Eliminates heavy Fresco full-screen blurRadius bitmap passes & JS double-buffer snaps.
 * Smoothly melts colors in floating-point RGB directly on Android's UI Choreographer.
 */
export const FrostedMirrorBg: React.FC<FrostedMirrorBgProps> = React.memo(
  ({ accentRgb, mirrorRgb, intensity, lightTheme }) => {
    const clamped = Math.max(0, Math.min(0.85, intensity));

    if (NativeOneUiAmbientBg) {
      return (
        <NativeOneUiAmbientBg
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          mirrorColor={rgbToHex(mirrorRgb)}
          accentColor={rgbToHex(accentRgb)}
          intensity={clamped}
          lightTheme={lightTheme}
        />
      );
    }

    // Fallback for non-Android / dev preview
    const baseBg = lightTheme ? '#f3f4f7' : '#0b0b0e';
    const [ar, ag, ab] = accentRgb;
    const [mr, mg, mb] = mirrorRgb;
    const bloomRgb = lightTheme ? `${ar},${ag},${ab}` : `${mr},${mg},${mb}`;
    const topBloom = lightTheme ? clamped * 0.36 : clamped * 0.58;

    return (
      <View style={[StyleSheet.absoluteFill, { backgroundColor: baseBg }]} pointerEvents="none">
        <LinearGradient
          colors={[
            `rgba(${bloomRgb}, ${(topBloom * 1.0).toFixed(3)})`,
            `rgba(${bloomRgb}, ${(topBloom * 0.62).toFixed(3)})`,
            `rgba(${bloomRgb}, ${(topBloom * 0.28).toFixed(3)})`,
            `rgba(${bloomRgb}, ${(topBloom * 0.08).toFixed(3)})`,
            `rgba(${bloomRgb}, 0)`,
          ]}
          locations={[0, 0.22, 0.48, 0.75, 1]}
          style={StyleSheet.absoluteFill}
        />
      </View>
    );
  }
);
