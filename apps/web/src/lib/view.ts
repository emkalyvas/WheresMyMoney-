import { useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { PERIOD_KEYS, type PeriodKey } from '@wmm/shared';

export type Method = 'mean' | 'median';

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * View state shared across pages, kept in the URL so views can be bookmarked:
 * ?period=12m&method=median&at=2025-12-31&from=2026-10-12&to=2026-11-25
 */
export function useView() {
  const [params, setParams] = useSearchParams();
  const p = params.get('period');
  const period: PeriodKey = (PERIOD_KEYS as readonly string[]).includes(p ?? '') ? (p as PeriodKey) : 'all';
  const method: Method = params.get('method') === 'median' ? 'median' : 'mean';
  const atRaw = params.get('at');
  const at = atRaw && ISO_RE.test(atRaw) ? atRaw : undefined;

  const fromRaw = params.get('from');
  const toRaw = params.get('to');
  const validCustom = !!fromRaw && !!toRaw && ISO_RE.test(fromRaw) && ISO_RE.test(toRaw) && fromRaw <= toRaw;
  const from = validCustom ? fromRaw : undefined;
  const to = validCustom ? toRaw : undefined;
  const customRange = from && to ? { from, to } : undefined;

  const set = useCallback(
    (updates: Record<string, string | undefined>, defaults: Record<string, string> = {}) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(updates)) {
            if (!value || value === defaults[key]) next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  return {
    period,
    method,
    at: customRange ? undefined : at,
    from,
    to,
    customRange,
    setPeriod: (v: PeriodKey) => set({ period: v, from: undefined, to: undefined }, { period: 'all' }),
    setMethod: (v: Method) => set({ method: v }, { method: 'mean' }),
    setAt: (v: string | undefined) => set({ at: v, from: undefined, to: undefined }),
    setCustomRange: (range: { from: string; to: string } | undefined) =>
      set(
        range
          ? { from: range.from, to: range.to, at: undefined, period: undefined }
          : { from: undefined, to: undefined },
      ),
  };
}
