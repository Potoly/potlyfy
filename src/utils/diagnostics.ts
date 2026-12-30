import { NativeModules, Share } from 'react-native';

function formatDiagValue(value: unknown): string {
  if (value instanceof Error) {
    const stack = value.stack ? ` | stack: ${value.stack.split('\n').slice(0, 4).join(' <- ')}` : '';
    return `${value.name}: ${value.message}${stack}`;
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || value == null) {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function diagnostic(area: string, value: unknown) {
  try {
    NativeModules.YtmDownloader?.diagnostic?.(area, formatDiagValue(value));
  } catch {
    // never crash app while logging
  }
}

export async function shareDiagnostics() {
  const message = await NativeModules.YtmDownloader.diagnostics();
  await Share.share({ message, title: 'Potlyfy Diagnostic Log' });
}
