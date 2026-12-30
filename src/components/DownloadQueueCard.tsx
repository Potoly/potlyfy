import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Download, ListOrdered, Pause, Play, X } from 'lucide-react-native';
import type { DownloadProgressEvent, DownloadQueueState } from '../types/music';
import {
  cancelActiveDownloads,
  cancelQueuedDownload,
  getDownloadQueueState,
  subscribeDownloadFinished,
  subscribeDownloadProgress,
  subscribeDownloadQueue,
  togglePauseDownloads,
} from '../native/YtmDownloader';
import { useI18n } from '../i18n/translations';

interface DownloadQueueCardProps {
  accentRgb: [number, number, number];
  lightTheme: boolean;
  compact?: boolean;
  onOpenDownloaderTab?: () => void;
}

/**
 * Fully isolated Download Progress + Multi-Item Queue card.
 * Subscribes directly to native progress/queue events so 5Hz progress ticks
 * NEVER re-render the main App component tree!
 */
export const DownloadQueueCard: React.FC<DownloadQueueCardProps> = React.memo(
  ({ accentRgb, compact = false, onOpenDownloaderTab }) => {
    const { t } = useI18n();
    const [progress, setProgress] = useState<DownloadProgressEvent | null>(null);
    const [queueState, setQueueState] = useState<DownloadQueueState>({ active: null, pending: [] });
    const [isRunning, setIsRunning] = useState(false);

    useEffect(() => {
      let mounted = true;
      getDownloadQueueState()
        .then((st) => {
          if (!mounted) return;
          setQueueState({ active: st.active, pending: st.pending });
          setIsRunning(st.isRunning || !!st.active || st.pending.length > 0);
          if (st.isRunning) {
            setProgress({
              progress: st.progress,
              etaSeconds: -1,
              line: st.line,
              status: (st.status as DownloadProgressEvent['status']) || 'downloading',
            });
          }
        })
        .catch(() => {});

      const unsubProg = subscribeDownloadProgress((ev) => {
        setProgress(ev);
        if (ev.status === 'starting' || ev.status === 'downloading' || ev.status === 'processing' || ev.status === 'paused') {
          setIsRunning(true);
        } else if (ev.status === 'done' || ev.status === 'error') {
          setQueueState((cur) => {
            if (cur.pending.length === 0) setIsRunning(false);
            return cur;
          });
        }
      });

      const unsubQueue = subscribeDownloadQueue((q) => {
        setQueueState(q);
        setIsRunning(!!q.active || q.pending.length > 0);
      });

      const unsubDone = subscribeDownloadFinished(() => {
        getDownloadQueueState()
          .then((st) => {
            if (!mounted) return;
            setQueueState({ active: st.active, pending: st.pending });
            setIsRunning(st.isRunning || !!st.active || st.pending.length > 0);
          })
          .catch(() => {});
      });

      return () => {
        mounted = false;
        unsubProg();
        unsubQueue();
        unsubDone();
      };
    }, []);

    const hasAnything = isRunning || !!queueState.active || queueState.pending.length > 0;
    if (!hasAnything) return null;

    const [ar, ag, ab] = accentRgb;
    const accentColor = `rgb(${ar},${ag},${ab})`;
    const textPrimary = '#f5f6f8';
    const textSecondary = 'rgba(245,246,248,0.62)';
    const cardBg = 'rgba(255,255,255,0.07)';
    const borderCol = 'rgba(255,255,255,0.11)';

    const pct = Math.max(2, Math.min(100, Math.round(progress?.progress || 0)));
    const isPaused = progress?.status === 'paused';
    const activeTitle = queueState.active?.title || t('dlQueueDownloading');
    const line = progress?.line || t('dlQueuePreparing', { title: activeTitle });

    if (compact) {
      return (
        <TouchableOpacity
          activeOpacity={0.86}
          onPress={onOpenDownloaderTab}
          style={[styles.compactWrap, { backgroundColor: cardBg, borderColor: borderCol }]}
        >
          <View style={styles.compactTop}>
            <Download size={14} color={accentColor} />
            <Text numberOfLines={1} style={[styles.compactTitle, { color: textPrimary }]}>
              {activeTitle}
            </Text>
            {queueState.pending.length > 0 && (
              <View style={[styles.queueBadge, { backgroundColor: `rgba(${ar},${ag},${ab},0.18)` }]}>
                <Text style={{ color: accentColor, fontSize: 11, fontWeight: '800' }}>
                  {t('dlQueueMoreBadge', { count: queueState.pending.length })}
                </Text>
              </View>
            )}
            <Text style={{ color: accentColor, fontSize: 12, fontWeight: '800' }}>{pct}%</Text>
          </View>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${pct}%`, backgroundColor: accentColor }]} />
          </View>
        </TouchableOpacity>
      );
    }

    return (
      <View style={[styles.card, { backgroundColor: cardBg, borderColor: borderCol }]}>
        <View style={styles.headRow}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={[styles.activeTitle, { color: textPrimary }]}>
              {activeTitle}
            </Text>
            <Text numberOfLines={1} style={[styles.lineTxt, { color: textSecondary }]}>
              {line}
            </Text>
          </View>
          <Text style={{ color: accentColor, fontWeight: '800', fontSize: 13 }}>{pct}%</Text>
        </View>

        <View style={styles.track}>
          <View style={[styles.fill, { width: `${pct}%`, backgroundColor: accentColor }]} />
        </View>

        <View style={styles.btnRow}>
          <TouchableOpacity
            onPress={() => togglePauseDownloads()}
            style={[styles.ctrlBtn, { backgroundColor: cardBg, borderColor: borderCol }]}
          >
            {isPaused ? <Play size={13} color={textPrimary} /> : <Pause size={13} color={textPrimary} />}
            <Text style={{ color: textPrimary, fontSize: 12, fontWeight: '800' }}>
              {isPaused ? t('dlQueueResume') : t('dlQueuePause')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => {
              cancelActiveDownloads();
              setIsRunning(false);
              setQueueState({ active: null, pending: [] });
            }}
            style={[styles.ctrlBtn, { backgroundColor: 'rgba(255,107,107,0.16)', borderColor: 'transparent' }]}
          >
            <X size={13} color="#ff6b6b" />
            <Text style={{ color: '#ff6b6b', fontSize: 12, fontWeight: '800' }}>
              {queueState.pending.length > 0 ? t('dlQueueCancelAll') : t('cancel')}
            </Text>
          </TouchableOpacity>
        </View>

        {queueState.pending.length > 0 && (
          <View style={[styles.pendingWrap, { borderTopColor: borderCol }]}>
            <View style={styles.pendingHeader}>
              <ListOrdered size={14} color={textSecondary} />
              <Text style={[styles.pendingTitle, { color: textSecondary }]}>
                {t('dlQueueQueuedCount', { count: queueState.pending.length })}
              </Text>
            </View>
            {queueState.pending.map((job, idx) => (
              <View key={job.jobId} style={styles.pendingRow}>
                <Text style={[styles.pendingIdx, { color: textSecondary }]}>{idx + 1}.</Text>
                <Text numberOfLines={1} style={[styles.pendingName, { color: textPrimary }]}>
                  {job.title}
                </Text>
                <Text style={[styles.pendingFmt, { color: textSecondary }]}>{job.format}</Text>
                <TouchableOpacity
                  onPress={() => cancelQueuedDownload(job.jobId)}
                  style={styles.removeBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <X size={15} color={textSecondary} />
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}
      </View>
    );
  }
);

const styles = StyleSheet.create({
  compactWrap: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 6,
    marginBottom: 10,
  },
  compactTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  compactTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
  },
  queueBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    gap: 8,
    marginTop: 10,
  },
  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  activeTitle: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  lineTxt: {
    fontSize: 11.5,
    marginTop: 1,
  },
  track: {
    height: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(150,155,170,0.22)',
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 999,
  },
  btnRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 2,
  },
  ctrlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  pendingWrap: {
    borderTopWidth: 1,
    paddingTop: 8,
    marginTop: 2,
    gap: 6,
  },
  pendingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pendingTitle: {
    fontSize: 12,
    fontWeight: '800',
  },
  pendingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 3,
  },
  pendingIdx: {
    fontSize: 12,
    fontWeight: '700',
    width: 18,
  },
  pendingName: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  pendingFmt: {
    fontSize: 11,
    fontWeight: '700',
  },
  removeBtn: {
    padding: 4,
  },
});

DownloadQueueCard.displayName = 'DownloadQueueCard';
