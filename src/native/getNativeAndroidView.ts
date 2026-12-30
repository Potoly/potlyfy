import { Platform, requireNativeComponent, UIManager, type HostComponent, type ViewProps } from 'react-native';

// React Native's view registry survives Fast Refresh. Cache each registered
// component for the lifetime of the JS runtime, even when this module reloads.
const nativeRuntime = globalThis as typeof globalThis & {
  __potlyfyNativeViews?: Map<string, unknown>;
};
const nativeViews = (nativeRuntime.__potlyfyNativeViews ??= new Map());

export function getNativeAndroidView<Props extends ViewProps>(
  name: string,
): HostComponent<Props> | null {
  if (Platform.OS !== 'android' || !UIManager.getViewManagerConfig?.(name)) {
    return null;
  }

  const existing = nativeViews.get(name);
  if (existing) {
    return existing as HostComponent<Props>;
  }

  const component = requireNativeComponent<Props>(name);
  nativeViews.set(name, component);
  return component;
}
