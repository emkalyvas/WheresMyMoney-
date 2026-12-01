import { type ChangeEvent, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Download, RefreshCw, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import type { SettingsResponse } from '@wmm/shared';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/controls';
import { Dialog } from '@/components/ui/overlay';
import { api, download } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { keys, useDeleteSnapshots, useSnapshotsSummary, useStartSync, useSyncStatus } from '@/lib/queries';
import { cn, isoDate } from '@/lib/utils';
import { SettingsCard } from './common';

function defaultLastMonth(): { from: string; to: string } {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const to = new Date(now.getFullYear(), now.getMonth(), 0);
  return { from: isoDate(from), to: isoDate(to) };
}

export default function DataSettings() {
  const { t } = useTranslation();
  const f = useFormat();
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);

  const initial = defaultLastMonth();
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const today = isoDate(new Date());
  const validRange = !!from && !!to && from <= to;
  const summary = useSnapshotsSummary(validRange ? from : undefined, validRange ? to : undefined);
  const sync = useSyncStatus();
  const startSync = useStartSync();
  const delSnapshots = useDeleteSnapshots();

  const running = sync.data?.current;
  const isRecalculating = running?.kind === 'recalculate-range';

  const applyPreset = (preset: 'lastMonth' | '30d' | '90d' | 'ytd') => {
    const now = new Date();
    if (preset === 'lastMonth') {
      const r = defaultLastMonth();
      setFrom(r.from);
      setTo(r.to);
    } else if (preset === 'ytd') {
      setFrom(`${now.getFullYear()}-01-01`);
      setTo(isoDate(now));
    } else {
      const d = new Date(now);
      d.setDate(d.getDate() - (preset === '30d' ? 30 : 90));
      setFrom(isoDate(d));
      setTo(isoDate(now));
    }
  };

  const onRecalculate = () => {
    if (!validRange) return;
    startSync.mutate(
      { kind: 'recalculate-range', from, to },
      {
        onSuccess: () => toast(t('sync.recalculateStarted')),
        onError: (e) => toast.error(e.message),
      },
    );
  };

  const onDelete = () => {
    if (!validRange) return;
    delSnapshots.mutate(
      { from, to },
      {
        onSuccess: ({ deleted }) => {
          setConfirmDelete(false);
          toast.success(t('settings.data.historyDeleted', { count: deleted }));
        },
        onError: (e) => toast.error(e.message),
      },
    );
  };

  const onImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (!picked) return;
    try {
      const json = JSON.parse(await picked.text());
      if (json?.app !== 'WheresMyMoney!' || !json.settings) throw new Error('invalid');
      const res = await api.post<SettingsResponse>('/api/settings/import', { settings: json.settings });
      qc.setQueryData(keys.settings, res);
      toast.success(t('settings.data.imported'));
    } catch {
      toast.error(t('settings.data.invalidFile'));
    }
  };

  const inRange = summary.data?.inRange ?? 0;

  return (
    <div className="grid gap-4">
      <SettingsCard title={t('settings.data.historyTitle')} description={t('settings.data.historyHint')}>
        {summary.data && (
          <p className="text-xs text-muted-foreground">
            {summary.data.total > 0 && summary.data.earliest && summary.data.latest
              ? t('settings.data.historyStoredRange', {
                  count: summary.data.total,
                  from: f.date(summary.data.earliest),
                  to: f.date(summary.data.latest),
                })
              : t('settings.data.historyEmpty')}
          </p>
        )}

        <div className="flex flex-wrap gap-1.5">
          {(['lastMonth', '30d', '90d', 'ytd'] as const).map((p) => (
            <Button key={p} variant="secondary" size="sm" onClick={() => applyPreset(p)}>
              {t(`settings.data.presets.${p}`)}
            </Button>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('settings.data.from')}>
            {(id) => <Input id={id} type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} />}
          </Field>
          <Field label={t('settings.data.to')} error={from && to && from > to ? t('settings.data.invalidRange') : undefined}>
            {(id) => <Input id={id} type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} />}
          </Field>
        </div>

        {validRange && summary.data && (
          <p className="text-xs text-muted-foreground">
            {t('settings.data.historyMatching', { count: inRange })}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            disabled={!validRange || !!running || !sync.data?.configured || startSync.isPending}
            onClick={onRecalculate}
          >
            <RefreshCw className={cn(isRecalculating && 'animate-spin')} />
            {isRecalculating
              ? t('sync.recalculating', { percent: Math.round((running?.progress ?? 0) * 100) })
              : t('settings.data.recalculatePeriod')}
          </Button>
          <Button
            variant="destructive"
            disabled={!validRange || inRange === 0 || !!running || delSnapshots.isPending}
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 /> {t('settings.data.deletePeriod')}
          </Button>
        </div>
      </SettingsCard>

      <SettingsCard title={t('settings.data.sync')} description={t('health.rebuildHint')}>
        <div>
          <Button asChild variant="outline">
            <Link to="/health">{t('nav.health')}</Link>
          </Button>
        </div>
      </SettingsCard>
      <SettingsCard title={t('settings.data.exportSettings')} description={t('settings.data.exportHint')}>
        <div>
          <Button variant="outline" onClick={() => void download('/api/settings/export', 'wheresmymoney-settings.json')}>
            <Download /> {t('settings.data.exportSettings')}
          </Button>
        </div>
      </SettingsCard>
      <SettingsCard title={t('settings.data.importSettings')} description={t('settings.data.importHint')}>
        <div>
          <input ref={file} type="file" accept="application/json,.json" className="hidden" onChange={onImport} />
          <Button variant="outline" onClick={() => file.current?.click()}>
            <Upload /> {t('settings.data.importSettings')}
          </Button>
        </div>
      </SettingsCard>

      <Dialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('settings.data.deleteConfirmTitle')}
        description={t('settings.data.deleteConfirmBody', {
          count: inRange,
          from: validRange ? f.date(from) : from,
          to: validRange ? f.date(to) : to,
        })}
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmDelete(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="destructive" disabled={delSnapshots.isPending} onClick={onDelete}>
            <Trash2 /> {t('settings.data.deletePeriod')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
