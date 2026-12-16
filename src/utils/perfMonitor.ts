export type PerfCategory =
  | 'online'
  | 'transition'
  | 'colors'
  | 'boot'
  | 'scan'
  | 'shuffle'
  | 'artists';

export interface PerfLogEntry {
  id: number;
  ts: number;
  category: PerfCategory;
  label: string;
  ms: number;
  detail?: string;
}

export interface PerfCategorySummary {
  count: number;
  lastMs: number;
  avgMs: number;
  maxMs: number;
}

export interface PerfSnapshot {
  enabled: boolean;
  bootReadyMs: number | null;
  lastScanSummary: string;
  summaries: Record<PerfCategory, PerfCategorySummary>;
  recent: PerfLogEntry[];
}

const APP_MODULE_START_TS = Date.now();
const MAX_RECENT = 40;

let diagnosticsEnabled = false;
let bootReadyMs: number | null = null;
let lastScanSummary = 'Ainda não executado';
let nextEntryId = 1;
const recentEntries: PerfLogEntry[] = [];

const emptySummary = (): PerfCategorySummary => ({
  count: 0,
  lastMs: 0,
  avgMs: 0,
  maxMs: 0,
});

const categoryTotals: Record<PerfCategory, { sum: number; count: number; lastMs: number; maxMs: number }> = {
  online: { sum: 0, count: 0, lastMs: 0, maxMs: 0 },
  transition: { sum: 0, count: 0, lastMs: 0, maxMs: 0 },
  colors: { sum: 0, count: 0, lastMs: 0, maxMs: 0 },
  boot: { sum: 0, count: 0, lastMs: 0, maxMs: 0 },
  scan: { sum: 0, count: 0, lastMs: 0, maxMs: 0 },
  shuffle: { sum: 0, count: 0, lastMs: 0, maxMs: 0 },
  artists: { sum: 0, count: 0, lastMs: 0, maxMs: 0 },
};

export function setDiagnosticsEnabled(enabled: boolean): void {
  diagnosticsEnabled = enabled;
}

export function isDiagnosticsEnabled(): boolean {
  return diagnosticsEnabled;
}

export function recordBootReady(): number {
  if (bootReadyMs !== null) return bootReadyMs;
  bootReadyMs = Math.max(1, Date.now() - APP_MODULE_START_TS);
  pushInternal('boot', 'Abertura dos álbuns', bootReadyMs, 'cache local');
  return bootReadyMs;
}

export function recordScanSummary(
  ms: number,
  totalFiles: number,
  cacheHits: number,
  newlyParsed: number
): void {
  lastScanSummary = `${Math.round(ms)} ms • ${cacheHits}/${totalFiles} do índice (${newlyParsed} relido${newlyParsed === 1 ? '' : 's'})`;
  pushInternal('scan', 'Scan incremental', Math.round(ms), `${newlyParsed} novo(s) / ${cacheHits} cache`);
}

function pushInternal(category: PerfCategory, label: string, ms: number, detail?: string): void {
  const cleanMs = Math.max(0, Math.round(ms));
  const stat = categoryTotals[category];
  stat.count += 1;
  stat.sum += cleanMs;
  stat.lastMs = cleanMs;
  if (cleanMs > stat.maxMs) stat.maxMs = cleanMs;

  recentEntries.unshift({
    id: nextEntryId++,
    ts: Date.now(),
    category,
    label,
    ms: cleanMs,
    detail,
  });
  if (recentEntries.length > MAX_RECENT) {
    recentEntries.length = MAX_RECENT;
  }
}

/**
 * Records a performance event ONLY when diagnostics mode is toggled ON (0ms overhead when OFF!).
 */
export function recordPerfEvent(
  category: PerfCategory,
  label: string,
  ms: number,
  detail?: string
): void {
  if (!diagnosticsEnabled) return;
  pushInternal(category, label, ms, detail);
}

export function clearPerfLog(): void {
  recentEntries.length = 0;
  (Object.keys(categoryTotals) as PerfCategory[]).forEach((k) => {
    categoryTotals[k] = { sum: 0, count: 0, lastMs: 0, maxMs: 0 };
  });
}

export function getPerfSnapshot(): PerfSnapshot {
  const summaries = {} as Record<PerfCategory, PerfCategorySummary>;
  (Object.keys(categoryTotals) as PerfCategory[]).forEach((k) => {
    const s = categoryTotals[k];
    summaries[k] = s.count > 0
      ? {
          count: s.count,
          lastMs: s.lastMs,
          avgMs: Math.round(s.sum / s.count),
          maxMs: s.maxMs,
        }
      : emptySummary();
  });

  return {
    enabled: diagnosticsEnabled,
    bootReadyMs,
    lastScanSummary,
    summaries,
    recent: [...recentEntries],
  };
}

/**
 * Measures real UI frame rate over a short 900ms window using requestAnimationFrame.
 * Called ONLY while viewing the Diagnostics Panel (zero continuous overhead).
 */
export function measureFpsSample(durationMs = 900): Promise<number> {
  return new Promise((resolve) => {
    let frames = 0;
    const start = Date.now();
    const step = () => {
      frames += 1;
      const elapsed = Date.now() - start;
      if (elapsed >= durationMs) {
        resolve(Math.min(120, Math.round((frames * 1000) / Math.max(1, elapsed))));
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  });
}
