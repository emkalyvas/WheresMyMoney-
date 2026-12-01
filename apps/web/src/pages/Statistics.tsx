import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  METRICS,
  type MetricId,
  type MonthlyDatum,
  type PeriodKey,
  type StatisticsPayload,
  categoryMetricId,
} from '@wmm/shared';
import { PageHeader } from '@/components/layout/AppShell';
import { DataGate } from '@/components/DataGate';
import { tooltipStyle } from '@/components/charts/CashflowChart';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Segmented, Select } from '@/components/ui/controls';
import { Badge, Skeleton } from '@/components/ui/misc';
import { Delta, Money } from '@/components/metric/Money';
import { useMetricFormatter, useOpenHistory } from '@/components/metric/History';
import { pctChange, useFormat } from '@/lib/format';
import { useHistory } from '@/lib/queries';
import { isoDate } from '@/lib/utils';

type MonthWindow = '12m' | '24m' | 'all';
type SeasonMetric = 'expenses' | 'income' | 'surplus';
type CumulativeMode = 'surplus' | 'flow';
type HistoryRange = '3m' | '1y' | 'ytd' | 'all';

const CHART_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
  'var(--primary)',
  'var(--muted-foreground)',
];

export default function Statistics() {
  const { t } = useTranslation();
  const [window, setWindow] = useState<MonthWindow>('24m');
  return (
    <>
      <PageHeader
        title={t('statistics.title')}
        description={t('statistics.intro')}
        actions={
          <Segmented<MonthWindow>
            label={t('statistics.range')}
            value={window}
            onChange={setWindow}
            options={[
              { value: '12m', label: t('statistics.ranges.12m') },
              { value: '24m', label: t('statistics.ranges.24m') },
              { value: 'all', label: t('statistics.ranges.all') },
            ]}
          />
        }
      />
      <DataGate>{(data) => <StatisticsContent data={data} window={window} />}</DataGate>
    </>
  );
}

function completeMonthsOf(data: StatisticsPayload): MonthlyDatum[] {
  const cur = data.monthOverMonth.currentMonthName;
  if (data.meta.excludeCurrentMonthFromAverages && data.monthlyData.length > 1) {
    return data.monthlyData.filter((m) => m.month !== cur);
  }
  return data.monthlyData;
}

function sliceWindow(months: MonthlyDatum[], window: MonthWindow): MonthlyDatum[] {
  if (window === '12m') return months.slice(-12);
  if (window === '24m') return months.slice(-24);
  return months;
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function StatisticsContent({ data, window }: { data: StatisticsPayload; window: MonthWindow }) {
  const complete = useMemo(() => completeMonthsOf(data), [data]);
  const months = useMemo(() => sliceWindow(complete, window), [complete, window]);

  return (
    <div className="grid gap-4">
      <HighlightsStrip data={data} months={months} />

      <div className="grid gap-4 lg:grid-cols-2">
        <SavingsRateCard months={months} />
        <CumulativeCashflowCard months={months} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SeasonalityCard months={complete} />
        <AnnualComparisonCard data={data} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ExpenseConcentrationCard data={data} />
        <CategoryMoversCard data={data} />
      </div>

      <MetricExplorerCard taxEnabled={data.tax.enabled} customRange={data.meta.range} />
    </div>
  );
}

function HighlightsStrip({ data, months }: { data: StatisticsPayload; months: MonthlyDatum[] }) {
  const { t } = useTranslation();
  const f = useFormat();
  const openHistory = useOpenHistory();

  const stats = useMemo(() => {
    const positive = months.filter((m) => m.surplus >= 0).length;
    const totalIncome = months.reduce((s, m) => s + m.income, 0);
    const totalExpenses = months.reduce((s, m) => s + m.expenses, 0);
    const totalSurplus = totalIncome - totalExpenses;
    const avgRate = totalIncome > 0 ? (totalSurplus / totalIncome) * 100 : null;
    const best = months.reduce<MonthlyDatum | null>((a, b) => (!a || b.surplus > a.surplus ? b : a), null);
    const expenses = months.map((m) => m.expenses);
    const minExp = expenses.length ? Math.min(...expenses) : 0;
    const maxExp = expenses.length ? Math.max(...expenses) : 0;
    const sd = stdDev(expenses);
    return { positive, total: months.length, totalIncome, totalExpenses, totalSurplus, avgRate, best, minExp, maxExp, sd };
  }, [months]);

  const expMomentum = pctChange(data.summary.rolling90DayExpenses, data.summary.rolling180DayExpenses);
  const incMomentum = pctChange(data.summary.rolling90DayIncome, data.summary.rolling180DayIncome);

  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      <div className="rounded-xl border bg-card p-4 shadow-xs">
        <div className="text-xs font-medium text-muted-foreground">{t('statistics.kpi.positiveMonths')}</div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="tabular text-xl font-semibold tracking-tight sm:text-2xl">
            {stats.positive}/{stats.total}
          </span>
          {stats.total > 0 && (
            <span className="text-xs tabular text-muted-foreground">{f.percent((stats.positive / stats.total) * 100, 0)}</span>
          )}
        </div>
        {stats.best && (
          <div className="mt-1 truncate text-xs text-muted-foreground">
            {t('statistics.kpi.bestMonth', { month: f.month(stats.best.month) })}: <Money value={stats.best.surplus} tone="auto" />
          </div>
        )}
      </div>

      <div className="rounded-xl border bg-card p-4 shadow-xs">
        <div className="text-xs font-medium text-muted-foreground">{t('statistics.kpi.cumulativeSurplus')}</div>
        <div className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">
          <Money value={stats.totalSurplus} tone="auto" />
        </div>
        <div className="mt-1 text-xs text-muted-foreground">
          {stats.avgRate !== null ? t('statistics.kpi.avgSavingsRate', { rate: f.percent(stats.avgRate) }) : '—'}
        </div>
      </div>

      <div className="rounded-xl border bg-card p-4 shadow-xs">
        <div className="text-xs font-medium text-muted-foreground">{t('statistics.kpi.spendingSpread')}</div>
        <div className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">
          ±<Money value={stats.sd} />
        </div>
        <div className="mt-1 truncate text-xs text-muted-foreground">
          <Money value={stats.minExp} compact /> – <Money value={stats.maxExp} compact />
        </div>
      </div>

      <button
        type="button"
        onClick={() =>
          openHistory({
            metric: 'rolling90DayExpenses',
            label: t('metric.rolling90DayExpenses'),
            format: 'currency',
            invert: true,
          })
        }
        className="cursor-pointer rounded-xl border bg-card p-4 text-left shadow-xs transition-colors hover:border-primary/40"
      >
        <div className="text-xs font-medium text-muted-foreground">{t('statistics.kpi.momentum')}</div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">{t('overview.spending')}</span>
          <Delta value={expMomentum} invert />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">{t('overview.income')}</span>
          <Delta value={incMomentum} />
        </div>
      </button>
    </div>
  );
}

function SavingsRateCard({ months }: { months: MonthlyDatum[] }) {
  const { t } = useTranslation();
  const f = useFormat();

  const { rows, avgRate } = useMemo(() => {
    const raw = months.map((m) => ({
      ...m,
      rate: m.income > 0 ? ((m.income - m.expenses) / m.income) * 100 : null,
    }));
    const withMa = raw.map((r, i) => {
      const slice = raw
        .slice(Math.max(0, i - 2), i + 1)
        .map((x) => x.rate)
        .filter((v): v is number => v !== null);
      const ma3 = slice.length > 0 ? slice.reduce((a, b) => a + b, 0) / slice.length : null;
      return { ...r, ma3 };
    });
    const totInc = months.reduce((s, m) => s + m.income, 0);
    const totSur = months.reduce((s, m) => s + m.surplus, 0);
    return { rows: withMa, avgRate: totInc > 0 ? (totSur / totInc) * 100 : null };
  }, [months]);

  return (
    <Card>
      <CardHeader
        title={t('statistics.savingsRate.title')}
        description={
          avgRate !== null
            ? t('statistics.savingsRate.subtitle', { rate: f.percent(avgRate) })
            : t('statistics.savingsRate.subtitleEmpty')
        }
      />
      <CardContent className="pt-3">
        {rows.length < 2 ? (
          <p className="grid h-64 place-items-center text-sm text-muted-foreground">{t('common.noData')}</p>
        ) : (
          <div className="private-axis h-64">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                <XAxis
                  dataKey="month"
                  tickFormatter={(m: string) => f.monthShort(m)}
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={16}
                />
                <YAxis
                  width={48}
                  tickFormatter={(v: number) => `${Math.round(v)}%`}
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                />
                <ReferenceLine y={0} stroke="var(--border)" />
                {avgRate !== null && (
                  <ReferenceLine y={avgRate} stroke="var(--muted-foreground)" strokeDasharray="4 4" />
                )}
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelFormatter={(m) => f.month(String(m), 'long')}
                  formatter={(v, name) => [f.percent(Number(v)), name]}
                />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
                <Bar dataKey="rate" name={t('statistics.savingsRate.monthly')} radius={[4, 4, 0, 0]} maxBarSize={18}>
                  {rows.map((r) => (
                    <Cell
                      key={r.month}
                      fill={(r.rate ?? 0) >= 0 ? 'var(--chart-income)' : 'var(--chart-expense)'}
                      fillOpacity={0.55}
                    />
                  ))}
                </Bar>
                <Line
                  dataKey="ma3"
                  name={t('statistics.savingsRate.movingAvg')}
                  stroke="var(--primary)"
                  strokeWidth={2}
                  dot={false}
                  type="monotone"
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CumulativeCashflowCard({ months }: { months: MonthlyDatum[] }) {
  const { t } = useTranslation();
  const f = useFormat();
  const [mode, setMode] = useState<CumulativeMode>('surplus');

  const rows = useMemo(() => {
    let inc = 0;
    let exp = 0;
    return months.map((m) => {
      inc += m.income;
      exp += m.expenses;
      return { month: m.month, income: inc, expenses: exp, surplus: inc - exp };
    });
  }, [months]);

  return (
    <Card>
      <CardHeader
        title={t('statistics.cumulative.title')}
        description={t('statistics.cumulative.subtitle')}
        action={
          <Segmented<CumulativeMode>
            label={t('statistics.cumulative.title')}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'surplus', label: t('overview.surplus') },
              { value: 'flow', label: t('statistics.cumulative.flow') },
            ]}
          />
        }
      />
      <CardContent className="pt-3">
        {rows.length < 2 ? (
          <p className="grid h-64 place-items-center text-sm text-muted-foreground">{t('common.noData')}</p>
        ) : (
          <div className="private-axis h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id="cum-surplus-fill" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor="var(--chart-income)" stopOpacity={0.3} />
                    <stop offset="100%" stopColor="var(--chart-income)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                <XAxis
                  dataKey="month"
                  tickFormatter={(m: string) => f.monthShort(m)}
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={16}
                />
                <YAxis
                  width={64}
                  tickFormatter={(v: number) => f.money(v, { compact: true })}
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelFormatter={(m) => f.month(String(m), 'long')}
                  formatter={(v, name) => [f.money(Number(v)), name]}
                />
                {mode === 'surplus' ? (
                  <>
                    <ReferenceLine y={0} stroke="var(--border)" />
                    <Area
                      type="monotone"
                      dataKey="surplus"
                      name={t('statistics.cumulative.netSurplus')}
                      stroke="var(--chart-income)"
                      strokeWidth={2}
                      fill="url(#cum-surplus-fill)"
                    />
                  </>
                ) : (
                  <>
                    <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
                    <Area
                      type="monotone"
                      dataKey="income"
                      name={t('overview.income')}
                      stroke="var(--chart-income)"
                      strokeWidth={2}
                      fill="var(--chart-income)"
                      fillOpacity={0.12}
                    />
                    <Area
                      type="monotone"
                      dataKey="expenses"
                      name={t('overview.spending')}
                      stroke="var(--chart-expense)"
                      strokeWidth={2}
                      fill="var(--chart-expense)"
                      fillOpacity={0.12}
                    />
                  </>
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SeasonalityCard({ months }: { months: MonthlyDatum[] }) {
  const { t } = useTranslation();
  const f = useFormat();
  const [metric, setMetric] = useState<SeasonMetric>('expenses');

  const rows = useMemo(() => {
    const buckets = Array.from({ length: 12 }, (_, i) => ({
      idx: i,
      label: new Date(2024, i, 1).toLocaleDateString(f.locale, { month: 'short' }),
      fullLabel: new Date(2024, i, 1).toLocaleDateString(f.locale, { month: 'long' }),
      income: 0,
      expenses: 0,
      surplus: 0,
      count: 0,
    }));
    for (const m of months) {
      const idx = Number(m.month.split('-')[1]) - 1;
      if (idx < 0 || idx > 11) continue;
      buckets[idx].income += m.income;
      buckets[idx].expenses += m.expenses;
      buckets[idx].surplus += m.surplus;
      buckets[idx].count += 1;
    }
    return buckets.map((b) => ({
      label: b.label,
      fullLabel: b.fullLabel,
      count: b.count,
      value: b.count > 0 ? b[metric] / b.count : 0,
    }));
  }, [months, metric, f.locale]);

  const fill =
    metric === 'expenses'
      ? 'var(--chart-expense)'
      : metric === 'income'
        ? 'var(--chart-income)'
        : 'var(--primary)';

  return (
    <Card>
      <CardHeader
        title={t('statistics.seasonality.title')}
        description={t('statistics.seasonality.subtitle')}
        action={
          <Segmented<SeasonMetric>
            label={t('statistics.seasonality.title')}
            value={metric}
            onChange={setMetric}
            options={[
              { value: 'expenses', label: t('overview.spending') },
              { value: 'income', label: t('overview.income') },
              { value: 'surplus', label: t('overview.surplus') },
            ]}
          />
        }
      />
      <CardContent className="pt-3">
        {months.length === 0 ? (
          <p className="grid h-64 place-items-center text-sm text-muted-foreground">{t('common.noData')}</p>
        ) : (
          <div className="private-axis h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  width={60}
                  tickFormatter={(v: number) => f.money(v, { compact: true })}
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                />
                {metric === 'surplus' && <ReferenceLine y={0} stroke="var(--border)" />}
                <Tooltip
                  cursor={{ fill: 'var(--muted)', opacity: 0.6 }}
                  contentStyle={tooltipStyle}
                  labelFormatter={(_, payload) => {
                    const p = payload?.[0]?.payload as { fullLabel?: string; count?: number } | undefined;
                    return p?.fullLabel ? `${p.fullLabel} (${t('statistics.seasonality.years', { count: p.count ?? 0 })})` : '';
                  }}
                  formatter={(v) => [f.money(Number(v)), t(`overview.${metric === 'expenses' ? 'spending' : metric}`)]}
                />
                <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={28}>
                  {rows.map((r) => (
                    <Cell
                      key={r.label}
                      fill={metric === 'surplus' ? (r.value >= 0 ? 'var(--chart-income)' : 'var(--chart-expense)') : fill}
                      fillOpacity={r.count > 0 ? 0.85 : 0.15}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function AnnualComparisonCard({ data }: { data: StatisticsPayload }) {
  const { t } = useTranslation();
  const f = useFormat();

  const years = useMemo(() => {
    const map = new Map<number, { year: number; income: number; expenses: number; surplus: number; months: number }>();
    for (const m of data.monthlyData) {
      const y = Number(m.month.slice(0, 4));
      const cur = map.get(y) ?? { year: y, income: 0, expenses: 0, surplus: 0, months: 0 };
      cur.income += m.income;
      cur.expenses += m.expenses;
      cur.surplus += m.surplus;
      cur.months += 1;
      map.set(y, cur);
    }
    return [...map.values()]
      .sort((a, b) => a.year - b.year)
      .map((r) => ({
        ...r,
        label: String(r.year),
        isCurrent: r.year === data.meta.currentYear,
        savingsRate: r.income > 0 ? (r.surplus / r.income) * 100 : null,
      }));
  }, [data]);

  return (
    <Card>
      <CardHeader title={t('statistics.annual.title')} description={t('statistics.annual.subtitle')} />
      <CardContent className="grid gap-4 pt-3">
        {years.length === 0 ? (
          <p className="grid h-48 place-items-center text-sm text-muted-foreground">{t('common.noData')}</p>
        ) : (
          <>
            <div className="private-axis h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={years} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={4}>
                  <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} />
                  <YAxis
                    width={64}
                    tickFormatter={(v: number) => f.money(v, { compact: true })}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'var(--muted)', opacity: 0.6 }}
                    contentStyle={tooltipStyle}
                    formatter={(v, name) => [f.money(Number(v)), name]}
                  />
                  <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, paddingTop: 4 }} />
                  <Bar dataKey="income" name={t('overview.income')} fill="var(--chart-income)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="expenses" name={t('overview.spending')} fill="var(--chart-expense)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="surplus" name={t('overview.surplus')} fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="-mx-5 overflow-x-auto px-5">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="py-1.5 font-medium">{t('statistics.annual.year')}</th>
                    <th className="py-1.5 text-right font-medium">{t('overview.income')}</th>
                    <th className="py-1.5 text-right font-medium">{t('overview.spending')}</th>
                    <th className="py-1.5 text-right font-medium">{t('overview.surplus')}</th>
                    <th className="py-1.5 text-right font-medium">{t('cashflow.savingsRate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {years.map((y) => (
                    <tr key={y.year} className="border-t">
                      <th scope="row" className="py-2 text-left font-medium">
                        <span className="inline-flex items-center gap-1.5">
                          {y.year}
                          {y.isCurrent && <Badge tone="info">{t('statistics.annual.ytd')}</Badge>}
                        </span>
                      </th>
                      <td className="py-2 text-right">
                        <Money value={y.income} />
                      </td>
                      <td className="py-2 text-right">
                        <Money value={y.expenses} />
                      </td>
                      <td className="py-2 text-right font-medium">
                        <Money value={y.surplus} tone="auto" />
                      </td>
                      <td className="py-2 text-right tabular text-muted-foreground">{f.percent(y.savingsRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

type CategoryPeriod = Extract<PeriodKey, '90d' | '12m' | 'ytd' | 'all'>;

function ExpenseConcentrationCard({ data }: { data: StatisticsPayload }) {
  const { t } = useTranslation();
  const f = useFormat();
  const openHistory = useOpenHistory();
  const [period, setPeriod] = useState<CategoryPeriod>('12m');

  const { items, top3Share } = useMemo(() => {
    const raw = data.periods?.[period]?.categories.expenses.map((c) => ({ name: c.name, total: c.total, share: c.share }))
      ?? data.categories.expenses.map((c) => {
        const sum = data.categories.expenses.reduce((s, x) => s + x.total, 0) || 1;
        return { name: c.name, total: c.total, share: c.total / sum };
      });
    const sorted = [...raw].filter((c) => c.total > 0).sort((a, b) => b.total - a.total);
    const top = sorted.slice(0, 7);
    const rest = sorted.slice(7);
    const restTotal = rest.reduce((s, c) => s + c.total, 0);
    const restShare = rest.reduce((s, c) => s + c.share, 0);
    const merged = restTotal > 0 ? [...top, { name: t('statistics.breakdown.other'), total: restTotal, share: restShare, isOther: true }] : top;
    const t3 = sorted.slice(0, 3).reduce((s, c) => s + c.share, 0) * 100;
    return { items: merged, top3Share: t3 };
  }, [data, period, t]);

  return (
    <Card>
      <CardHeader
        title={t('statistics.breakdown.title')}
        description={items.length >= 3 ? t('statistics.breakdown.top3', { percent: f.percent(top3Share, 0) }) : undefined}
        action={
          data.periods && (
            <Segmented<CategoryPeriod>
              label={t('period.label')}
              value={period}
              onChange={setPeriod}
              size="xs"
              options={[
                { value: '90d', label: '90D' },
                { value: 'ytd', label: 'YTD' },
                { value: '12m', label: '12M' },
                { value: 'all', label: t('metric.ranges.all') },
              ]}
            />
          )
        }
      />
      <CardContent className="pt-3">
        {items.length === 0 ? (
          <p className="grid h-56 place-items-center text-sm text-muted-foreground">{t('common.noData')}</p>
        ) : (
          <ul className="grid gap-2.5 text-sm">
            {items.map((c, idx) => {
              const color = CHART_COLORS[idx % CHART_COLORS.length];
              const clickable = !('isOther' in c && c.isOther);
              return (
                <li key={c.name} className="grid gap-1">
                  <div className="flex items-center justify-between gap-2">
                    {clickable ? (
                      <button
                        type="button"
                        onClick={() =>
                          openHistory({
                            metric: categoryMetricId('expenses', c.name),
                            label: c.name,
                            format: 'currency',
                            invert: true,
                          })
                        }
                        className="cursor-pointer truncate text-left font-medium hover:text-primary hover:underline"
                      >
                        {c.name}
                      </button>
                    ) : (
                      <span className="truncate font-medium text-muted-foreground">{c.name}</span>
                    )}
                    <span className="flex shrink-0 items-center gap-2.5">
                      <span className="text-xs tabular text-muted-foreground">{f.percent(c.share * 100, 1)}</span>
                      <Money value={c.total} className="font-semibold" />
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted">
                    <div className="h-full rounded-full" style={{ width: `${Math.min(100, c.share * 100)}%`, background: color }} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function CategoryMoversCard({ data }: { data: StatisticsPayload }) {
  const { t } = useTranslation();
  const f = useFormat();
  const openHistory = useOpenHistory();
  const [which, setWhich] = useState<'prev' | 'curr'>('prev');

  const rows = useMemo(() => {
    return data.categories.expenses
      .map((c) => {
        const actual = which === 'prev' ? c.previousMonthAmount : c.currentMonthAmount;
        const baseline = c.monthlyMedian > 0 ? c.monthlyMedian : c.monthlyMean;
        const diff = actual - baseline;
        const pct = baseline > 0 ? (diff / baseline) * 100 : null;
        return { name: c.name, actual, baseline, diff, pct };
      })
      .filter((r) => r.actual > 0 || r.baseline > 20)
      .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
      .slice(0, 8);
  }, [data, which]);

  const monthName = which === 'prev' ? data.monthOverMonth.previousMonthName : data.monthOverMonth.currentMonthName;

  return (
    <Card>
      <CardHeader
        title={t('statistics.movers.title')}
        description={t('statistics.movers.subtitle', { month: f.month(monthName, 'long') })}
        action={
          <Segmented<'prev' | 'curr'>
            label={t('statistics.movers.title')}
            value={which}
            onChange={setWhich}
            size="xs"
            options={[
              { value: 'prev', label: t('statistics.movers.lastMonth') },
              { value: 'curr', label: t('statistics.movers.thisMonth') },
            ]}
          />
        }
      />
      <CardContent className="pt-3">
        {rows.length === 0 ? (
          <p className="grid h-56 place-items-center text-sm text-muted-foreground">{t('common.noData')}</p>
        ) : (
          <ul className="divide-y text-sm">
            {rows.map((r) => (
              <li key={r.name} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() =>
                      openHistory({
                        metric: categoryMetricId('expenses', r.name),
                        label: r.name,
                        format: 'currency',
                        invert: true,
                      })
                    }
                    className="cursor-pointer truncate text-left font-medium hover:text-primary hover:underline"
                  >
                    {r.name}
                  </button>
                  <div className="text-xs text-muted-foreground">
                    {t('overview.typical')} <Money value={r.baseline} />
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Money value={r.actual} className="font-semibold" />
                  <Delta value={r.pct} invert />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

const EXPLORER_METRICS: MetricId[] = [
  'netWorth',
  'totalAssets',
  'totalInvested',
  'cash',
  'totalLiabilities',
  'rolling90DayExpenses',
  'rolling90DayIncome',
  'rolling90DaySurplus',
  'meanMonthlyExpenses',
  'meanMonthlyIncome',
  'medianMonthlyExpenses',
  'medianMonthlyIncome',
  'savingsRate',
  'runwayMonths',
  'liquidRunwayMonths',
  'projectedIncome',
  'projectedExpenses',
  'projectedSurplus',
];

const TAX_EXPLORER_METRICS: MetricId[] = ['netMonthlyIncome', 'taxRevenueNet', 'taxExpensesNet', 'taxableProfit', 'expectedTax', 'vatRemaining'];

function historyFrom(range: HistoryRange): string {
  const d = new Date();
  if (range === '3m') d.setMonth(d.getMonth() - 3);
  else if (range === '1y') d.setFullYear(d.getFullYear() - 1);
  else if (range === 'ytd') return `${d.getFullYear()}-01-01`;
  else return '2000-01-01';
  return isoDate(d);
}

function MetricExplorerCard({ taxEnabled, customRange }: { taxEnabled: boolean; customRange?: { from: string; to: string } }) {
  const { t } = useTranslation();
  const f = useFormat();
  const [metric, setMetric] = useState<MetricId>('rolling90DayExpenses');
  const [range, setRange] = useState<HistoryRange>('1y');

  const options = taxEnabled ? [...EXPLORER_METRICS, ...TAX_EXPLORER_METRICS] : EXPLORER_METRICS;
  const def = METRICS[metric];
  const invert = 'invert' in def ? def.invert : false;
  const fmt = useMetricFormatter(def.format);

  const from = useMemo(() => customRange?.from ?? historyFrom(range), [range, customRange]);
  const to = customRange?.to ?? isoDate(new Date());
  const q = useHistory(metric, from, to);

  const points = useMemo(
    () => (q.data?.points ?? []).filter((p) => p.value != null).map((p) => ({ date: p.date, value: p.value as number })),
    [q.data],
  );

  const stats = useMemo(() => {
    if (points.length === 0) return null;
    const vals = points.map((p) => p.value);
    const first = vals[0];
    const last = vals[vals.length - 1];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    const change = first !== 0 ? ((last - first) / Math.abs(first)) * 100 : null;
    return { first, last, min, max, avg, change };
  }, [points]);

  return (
    <Card>
      <CardHeader
        title={t('statistics.explorer.title')}
        description={t('statistics.explorer.subtitle')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label={t('statistics.explorer.metric')}
              value={metric}
              onChange={(e) => setMetric(e.target.value as MetricId)}
              className="h-8 w-56 text-xs"
            >
              {options.map((id) => (
                <option key={id} value={id}>
                  {t(`metric.${id}`)}
                </option>
              ))}
            </Select>
            {!customRange && (
              <Segmented<HistoryRange>
                label={t('metric.history')}
                value={range}
                onChange={setRange}
                options={(['3m', '1y', 'ytd', 'all'] as const).map((r) => ({ value: r, label: t(`metric.ranges.${r}`) }))}
              />
            )}
          </div>
        }
      />
      <CardContent className="grid gap-4 pt-3">
        {stats && points.length >= 2 && (
          <div className="grid grid-cols-2 gap-3 rounded-lg bg-muted/50 px-4 py-3 text-xs sm:grid-cols-4">
            <div>
              <div className="text-muted-foreground">{t('statistics.explorer.change')}</div>
              <div className="mt-0.5 flex items-center gap-1.5 font-semibold">
                <span className="private tabular">{fmt(stats.last)}</span>
                <Delta value={stats.change} invert={invert} />
              </div>
            </div>
            <div>
              <div className="text-muted-foreground">{t('statistics.explorer.average')}</div>
              <div className="private mt-0.5 tabular font-semibold">{fmt(stats.avg)}</div>
            </div>
            <div>
              <div className="text-muted-foreground">{t('statistics.explorer.min')}</div>
              <div className="private mt-0.5 tabular font-semibold">{fmt(stats.min)}</div>
            </div>
            <div>
              <div className="text-muted-foreground">{t('statistics.explorer.max')}</div>
              <div className="private mt-0.5 tabular font-semibold">{fmt(stats.max)}</div>
            </div>
          </div>
        )}

        {q.isLoading ? (
          <Skeleton className="h-64 w-full" />
        ) : points.length < 2 ? (
          <p className="grid h-64 place-items-center text-sm text-muted-foreground">{t('metric.historyEmpty')}</p>
        ) : (
          <div className="private-axis h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id="explorer-fill" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={(d: string) => f.date(d)}
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={40}
                />
                <YAxis
                  width={72}
                  tickFormatter={(v: number) => (def.format === 'currency' ? f.money(v, { compact: true }) : f.number(v, 1))}
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                  domain={['auto', 'auto']}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelFormatter={(d) => f.date(String(d))}
                  formatter={(v) => [fmt(Number(v)), t(`metric.${metric}`)]}
                />
                <Area type="monotone" dataKey="value" stroke="var(--primary)" strokeWidth={2} fill="url(#explorer-fill)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
