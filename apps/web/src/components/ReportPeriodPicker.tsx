import { useTranslation } from 'react-i18next';
import {
  REPORT_PERIOD_KINDS,
  type ReportPeriod,
  type ReportPeriodKind,
  resolveReportPeriod,
} from '@wmm/shared';
import { Field, Input } from '@/components/ui/controls';
import { useFormat } from '@/lib/format';
import { cn, isoDate } from '@/lib/utils';

export function ReportPeriodPicker({
  value,
  onChange,
  allowCustom = true,
}: {
  value: ReportPeriod;
  onChange: (next: ReportPeriod) => void;
  allowCustom?: boolean;
}) {
  const { t } = useTranslation();
  const f = useFormat();
  const today = isoDate(new Date());
  const kinds = allowCustom ? REPORT_PERIOD_KINDS : REPORT_PERIOD_KINDS.filter((k) => k !== 'custom');

  const selectKind = (kind: ReportPeriodKind) => {
    if (kind === 'custom') {
      const fallback = resolveReportPeriod({ kind: 'last_month', months: 1 })!;
      onChange({
        kind: 'custom',
        months: value.months ?? 3,
        from: value.from ?? fallback.from,
        to: value.to ?? fallback.to,
      });
    } else {
      onChange({
        kind,
        months: value.months ?? 3,
      });
    }
  };

  const resolved = resolveReportPeriod(value);
  const invalidCustom = value.kind === 'custom' && (!value.from || !value.to || value.from > value.to);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-1.5">
        {kinds.map((kind) => {
          const active = value.kind === kind;
          return (
            <button
              key={kind}
              type="button"
              onClick={() => selectKind(kind)}
              className={cn(
                'cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                active
                  ? 'border-primary/50 bg-accent text-accent-foreground'
                  : 'border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground',
              )}
            >
              {t(`reports.periods.${kind}`)}
            </button>
          );
        })}
      </div>

      {value.kind === 'past_months' && (
        <div className="max-w-xs">
          <Field label={t('reports.pastMonthsLabel')}>
            {(id) => (
              <div className="flex items-center gap-2">
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={120}
                  value={value.months ?? 3}
                  onChange={(e) => {
                    const n = Number.parseInt(e.target.value, 10);
                    onChange({
                      ...value,
                      months: Number.isFinite(n) ? Math.max(1, Math.min(120, n)) : 1,
                    });
                  }}
                  className="w-24"
                />
                <span className="text-sm text-muted-foreground">{t('common.months', { count: value.months ?? 3 }).replace(/^\d+\s*/, '')}</span>
              </div>
            )}
          </Field>
        </div>
      )}

      {value.kind === 'custom' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('settings.data.from')}>
            {(id) => (
              <Input
                id={id}
                type="date"
                value={value.from ?? ''}
                max={today}
                onChange={(e) => onChange({ ...value, from: e.target.value })}
              />
            )}
          </Field>
          <Field label={t('settings.data.to')} error={invalidCustom ? t('settings.data.invalidRange') : undefined}>
            {(id) => (
              <Input
                id={id}
                type="date"
                value={value.to ?? ''}
                max={today}
                onChange={(e) => onChange({ ...value, to: e.target.value })}
              />
            )}
          </Field>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        {value.kind === 'all'
          ? t('reports.periodCoversAll')
          : resolved
            ? t('reports.periodCovers', { from: f.date(resolved.from), to: f.date(resolved.to) })
            : null}
      </p>
    </div>
  );
}
