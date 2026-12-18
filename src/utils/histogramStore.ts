import { useSyncExternalStore } from 'react';
import type { HistogramData } from '../engine/adjustments';

let currentHistogram: HistogramData | null = null;
const listeners = new Set<() => void>();

export function publishHistogramData(next: HistogramData | null): void {
  currentHistogram = next;
  for (const listener of listeners) {
    listener();
  }
}

export function getHistogramSnapshot(): HistogramData | null {
  return currentHistogram;
}

export function useHistogramData(): HistogramData | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getHistogramSnapshot,
    getHistogramSnapshot
  );
}
