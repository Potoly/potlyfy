import { Platform, StatusBar } from 'react-native';

export function useSafeAreaInsets() {
  return {
    top: Platform.OS === 'android' ? Math.max(StatusBar.currentHeight || 0, 28) : 44,
    bottom: 16,
    left: 0,
    right: 0,
  };
}
