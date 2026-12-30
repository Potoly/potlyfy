import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FS from 'expo-file-system/legacy';
import { diagnostic } from '../utils/diagnostics';

// Keep legacy JSON readable. Large collections must not occupy a single Android SQLite cursor row.
// Alternate private files so a failed write never replaces the currently committed snapshot.
type Slot = 'file-a' | 'file-b';
const slots = new Map<string, Slot>();
const pending = new Map<string, Promise<void>>();
const path = (key: string, slot: Slot) => FS.documentDirectory + key + '-' + slot + '.json';

export async function readLargeValue(key: string) {
  await pending.get(key);
  const raw = await AsyncStorage.getItem(key);
  if (raw !== 'file-a' && raw !== 'file-b') return raw;
  slots.set(key, raw);
  return FS.readAsStringAsync(path(key, raw));
}

export function saveLargeValue(key: string, value: unknown) {
  const save = async () => {
    const json = JSON.stringify(value);
    const old = slots.get(key);
    if (json.length < 450000 || !FS.documentDirectory) {
      await AsyncStorage.setItem(key, json);
      slots.delete(key);
    } else {
      const next = old === 'file-a' ? 'file-b' : 'file-a';
      await FS.writeAsStringAsync(path(key, next), json);
      await AsyncStorage.setItem(key, next);
      slots.set(key, next);
    }
    if (old) await FS.deleteAsync(path(key, old), { idempotent: true });
  };
  const job = (pending.get(key) || Promise.resolve()).then(save).catch((e) => diagnostic('storage', e));
  pending.set(key, job);
  return job;
}
