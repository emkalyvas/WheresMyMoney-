import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeftRight,
  BarChart3,
  BriefcaseBusiness,
  Check,
  LayoutDashboard,
  PiggyBank,
  TrendingUp,
} from 'lucide-react';
import { REPORT_PAGES, type ReportPage } from '@wmm/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const PAGE_ICON: Record<ReportPage, ComponentType<{ className?: string }>> = {
  overview: LayoutDashboard,
  cashflow: ArrowLeftRight,
  networth: PiggyBank,
  statistics: BarChart3,
  tax: BriefcaseBusiness,
  planning: TrendingUp,
};

export function ReportPagePicker({
  value,
  onChange,
  taxEnabled = true,
}: {
  value: ReportPage[];
  onChange: (next: ReportPage[]) => void;
  taxEnabled?: boolean;
}) {
  const { t } = useTranslation();
  const selected = new Set(value);
  const allSelected = REPORT_PAGES.every((p) => selected.has(p));

  const toggle = (page: ReportPage) => {
    const next = new Set(selected);
    if (next.has(page)) next.delete(page);
    else next.add(page);
    onChange(REPORT_PAGES.filter((p) => next.has(p)));
  };

  return (
    <div className="grid gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {t('reports.pagesSelected', { count: value.length, total: REPORT_PAGES.length })}
        </span>
        {!allSelected && (
          <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onChange([...REPORT_PAGES])}>
            {t('reports.selectAll')}
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {REPORT_PAGES.map((page) => {
          const Icon = PAGE_ICON[page];
          const checked = selected.has(page);
          const disabledTax = page === 'tax' && !taxEnabled;
          return (
            <button
              key={page}
              type="button"
              role="checkbox"
              aria-checked={checked}
              onClick={() => toggle(page)}
              className={cn(
                'flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors',
                checked
                  ? 'border-primary/50 bg-accent/60 text-foreground'
                  : 'border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground',
              )}
            >
              <Icon className={cn('size-4 shrink-0', checked ? 'text-primary' : 'text-muted-foreground')} />
              <span className="min-w-0 flex-1 truncate font-medium">
                {t(`nav.${page}`)}
                {disabledTax && <span className="block text-[11px] font-normal text-muted-foreground">{t('reports.taxOff')}</span>}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  'grid size-4 shrink-0 place-items-center rounded border transition-colors',
                  checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background',
                )}
              >
                {checked && <Check className="size-3" />}
              </span>
            </button>
          );
        })}
      </div>

      {value.length === 0 && (
        <p className="text-xs text-negative" role="alert">
          {t('reports.pagesRequired')}
        </p>
      )}
    </div>
  );
}
