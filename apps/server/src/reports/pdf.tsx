import { createRequire } from 'node:module';
import {
  Document,
  Font,
  Line,
  Page,
  Rect,
  StyleSheet,
  Svg,
  Text,
  View,
  renderToBuffer,
} from '@react-pdf/renderer';
import { type AccountKind, type AccountStat, REPORT_PAGES, type ReportPage, type StatisticsPayload } from '@wmm/shared';
import { type Strings, fmt, strings } from './strings';

const require = createRequire(import.meta.url);
const font = (w: string) => require.resolve(`@expo-google-fonts/inter/${w}/Inter_${w}.ttf`);

// Inter covers Latin and Greek, so account/category names in Greek render correctly.
Font.register({
  family: 'Inter',
  fonts: [
    { src: font('400Regular'), fontWeight: 400 },
    { src: font('600SemiBold'), fontWeight: 600 },
    { src: font('700Bold'), fontWeight: 700 },
  ],
});
Font.registerHyphenationCallback((word) => [word]);

const C = {
  ink: '#0f172a',
  muted: '#64748b',
  line: '#e2e8f0',
  soft: '#f8fafc',
  accent: '#4f46e5',
  income: '#0d9488',
  expense: '#e11d48',
  positive: '#047857',
  negative: '#be123c',
  crypto: '#d97706',
};

const s = StyleSheet.create({
  page: { fontFamily: 'Inter', fontSize: 9, color: C.ink, padding: 40, paddingBottom: 56 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 18 },
  brand: { fontSize: 9, color: C.accent, fontWeight: 700, letterSpacing: 0.5 },
  title: { fontSize: 20, fontWeight: 700, marginTop: 2 },
  pageHeading: { fontSize: 16, fontWeight: 700, marginTop: 2 },
  meta: { fontSize: 8, color: C.muted, textAlign: 'right' },
  h2: { fontSize: 11, fontWeight: 700, marginTop: 16, marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  tile: { width: '25%', padding: 4 },
  tileInner: { backgroundColor: C.soft, borderRadius: 4, padding: 8, minHeight: 46 },
  tileLabel: { fontSize: 7, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.4 },
  tileValue: { fontSize: 12, fontWeight: 700, marginTop: 4 },
  tileSub: { fontSize: 7, color: C.muted, marginTop: 2 },
  hero: { backgroundColor: C.ink, color: 'white', borderRadius: 6, padding: 14, marginBottom: 8 },
  heroLabel: { fontSize: 8, color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: 0.6 },
  heroValue: { fontSize: 24, fontWeight: 700, marginTop: 4 },
  heroSub: { fontSize: 8, color: '#cbd5e1', marginTop: 4 },
  row: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: C.line, paddingVertical: 4 },
  th: { fontSize: 7, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.4, fontWeight: 600 },
  cellName: { flex: 3 },
  cellNum: { flex: 1.4, textAlign: 'right' },
  bold: { fontWeight: 700 },
  note: { fontSize: 7, color: C.muted, marginTop: 8 },
  emptyBox: { backgroundColor: C.soft, borderRadius: 4, padding: 14, color: C.muted, fontSize: 9 },
  footer: { position: 'absolute', bottom: 24, left: 40, right: 40, flexDirection: 'row', justifyContent: 'space-between', fontSize: 7, color: C.muted },
  legend: { flexDirection: 'row', marginTop: 4, flexWrap: 'wrap' },
  legendItem: { flexDirection: 'row', alignItems: 'center', marginRight: 12, fontSize: 7, color: C.muted },
  swatch: { width: 7, height: 7, borderRadius: 1, marginRight: 4 },
});

export interface ReportOptions {
  locale: string;
  language?: string;
  redactAccountNames: boolean;
  pages?: ReportPage[];
  generatedAt?: Date;
}

interface Ctx {
  data: StatisticsPayload;
  opts: ReportOptions;
  t: Strings;
  eur: Intl.NumberFormat;
  eur2: Intl.NumberFormat;
  pct: (v: number | null | undefined) => string;
  date: (d: Date) => string;
  monthTitle: string;
  nameOf: (a: AccountStat, i: number) => string;
}

export async function renderReportPdf(data: StatisticsPayload, opts: ReportOptions): Promise<Buffer> {
  return renderToBuffer(<ReportDocument data={data} opts={opts} />);
}

function resolvePages(requested: ReportPage[] | undefined, taxEnabled: boolean): ReportPage[] {
  const set = new Set<ReportPage>(requested?.length ? requested : REPORT_PAGES);
  const ordered = REPORT_PAGES.filter((p) => set.has(p));
  // Omit the tax page when tax is disabled, unless the user explicitly requested only tax.
  const filtered = ordered.length > 1 && !taxEnabled ? ordered.filter((p) => p !== 'tax') : ordered;
  return filtered.length > 0 ? filtered : ['overview'];
}

function ReportDocument({ data, opts }: { data: StatisticsPayload; opts: ReportOptions }) {
  const t = strings(opts.language);
  const eur = new Intl.NumberFormat(opts.locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const eur2 = new Intl.NumberFormat(opts.locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 });
  const pct = (v: number | null | undefined) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`);
  const date = (d: Date) => d.toLocaleDateString(opts.locale, { year: 'numeric', month: 'long', day: 'numeric' });
  const dateIso = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(opts.locale, { year: 'numeric', month: 'short', day: 'numeric' });
  };
  const asOf = new Date(data.meta.lastUpdated);
  const monthTitle = data.meta.range
    ? `${dateIso(data.meta.range.from)} – ${dateIso(data.meta.range.to)}`
    : asOf.toLocaleDateString(opts.locale, { year: 'numeric', month: 'long' });
  const nameOf = (a: AccountStat, i: number) => (opts.redactAccountNames ? fmt(t.redactedAccount, { n: i + 1 }) : a.name);

  const ctx: Ctx = { data, opts, t, eur, eur2, pct, date, monthTitle, nameOf };
  const pages = resolvePages(opts.pages, data.tax.enabled);

  return (
    <Document title={`${t.appName} — ${t.reportTitle} — ${monthTitle}`} author={t.appName} creator={t.appName} producer={t.appName}>
      {pages.map((page, index) => {
        const isFirst = index === 0;
        switch (page) {
          case 'overview':
            return <OverviewPage key={page} ctx={ctx} isFirst={isFirst} />;
          case 'cashflow':
            return <CashflowPage key={page} ctx={ctx} isFirst={isFirst} />;
          case 'networth':
            return <NetWorthPage key={page} ctx={ctx} isFirst={isFirst} />;
          case 'statistics':
            return <StatisticsPage key={page} ctx={ctx} isFirst={isFirst} />;
          case 'tax':
            return <TaxPage key={page} ctx={ctx} isFirst={isFirst} />;
          case 'planning':
            return <PlanningPage key={page} ctx={ctx} isFirst={isFirst} />;
        }
      })}
    </Document>
  );
}

function PageHeader({ ctx, sectionTitle, isFirst }: { ctx: Ctx; sectionTitle: string; isFirst: boolean }) {
  const { t, opts, data, date, monthTitle } = ctx;
  return (
    <View style={s.header}>
      <View>
        <Text style={s.brand}>{isFirst ? t.appName.toUpperCase() : `${t.appName.toUpperCase()} · ${monthTitle.toUpperCase()}`}</Text>
        <Text style={isFirst ? s.title : s.pageHeading}>
          {isFirst ? `${t.reportTitle} — ${monthTitle}` : sectionTitle}
        </Text>
      </View>
      <View>
        <Text style={s.meta}>{fmt(t.generatedOn, { date: date(opts.generatedAt ?? new Date()) })}</Text>
        <Text style={s.meta}>
          {data.meta.range
            ? fmt(t.periodRange, { from: monthTitle.split(' – ')[0] ?? data.meta.range.from, to: monthTitle.split(' – ')[1] ?? data.meta.range.to })
            : fmt(t.dataSince, { date: date(new Date(data.meta.dataStartDate)) })}
        </Text>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 1. Overview
// ---------------------------------------------------------------------------

function OverviewPage({ ctx, isFirst }: { ctx: Ctx; isFirst: boolean }) {
  const { data, t, eur, pct } = ctx;
  const { summary, assets, runway, yearOverYear, surplus, monthOverMonth } = data;
  return (
    <Page size="A4" style={s.page}>
      <PageHeader ctx={ctx} sectionTitle={t.sections.overview} isFirst={isFirst} />

      <View style={s.hero}>
        <Text style={s.heroLabel}>{t.kpi.netWorth}</Text>
        <Text style={s.heroValue}>{eur.format(assets.netWorthEur)}</Text>
        <Text style={s.heroSub}>
          {t.kpi.assets} {eur.format(assets.totalEur)} · {t.kpi.liabilities} {eur.format(assets.totalLiabilitiesEur)}
        </Text>
      </View>

      <View style={s.grid}>
        <Tile label={t.kpi.cash} value={eur.format(runway.totalCashEur)} />
        <Tile label={t.kpi.invested} value={eur.format(assets.totalInvestedEur)} />
        <Tile label={t.kpi.savingsRate} value={`${summary.savingsRate.toFixed(1)}%`} />
        <Tile
          label={t.kpi.runway}
          value={runway.months == null ? '—' : fmt(t.kpi.runwayValue, { months: runway.months.toFixed(1) })}
        />
        <Tile label={t.kpi.income} value={eur.format(summary.meanMonthlyIncome)} color={C.positive} />
        <Tile label={t.kpi.expenses} value={eur.format(summary.meanMonthlyExpenses)} color={C.negative} />
        <Tile
          label={t.kpi.surplus}
          value={eur.format(summary.meanMonthlySurplus)}
          color={summary.meanMonthlySurplus >= 0 ? C.positive : C.negative}
        />
        <Tile label={t.kpi.surplus90} value={eur.format(summary.rolling90DaySurplus)} />
      </View>

      <View wrap={false}>
        <Text style={s.h2}>{t.sections.yoy}</Text>
        <View style={s.row}>
          <Text style={[s.th, s.cellName]}>{t.table.metric}</Text>
          <Text style={[s.th, s.cellNum]}>{fmt(t.table.previousYear, { year: yearOverYear.previousYear })}</Text>
          <Text style={[s.th, s.cellNum]}>{fmt(t.table.projected, { year: yearOverYear.currentYear })}</Text>
          <Text style={[s.th, s.cellNum]}>{t.table.change}</Text>
        </View>
        {(
          [
            [t.yoy.income, yearOverYear.incomePreviousYear, yearOverYear.projectedIncomeThisYear, yearOverYear.incomeGrowthPercent],
            [t.yoy.expenses, yearOverYear.expensesPreviousYear, yearOverYear.projectedExpensesThisYear, yearOverYear.expensesGrowthPercent],
            [t.yoy.surplus, surplus.previousYear, surplus.projectedThisYear, surplus.growthPercent],
          ] as const
        ).map(([label, prev, cur, change]) => (
          <View key={label} style={s.row}>
            <Text style={s.cellName}>{label}</Text>
            <Text style={s.cellNum}>{eur.format(prev)}</Text>
            <Text style={s.cellNum}>{eur.format(cur)}</Text>
            <Text style={s.cellNum}>{pct(change)}</Text>
          </View>
        ))}
      </View>

      <View wrap={false}>
        <Text style={s.h2}>{t.sections.monthOverMonth}</Text>
        <Rows
          rows={[
            [fmt(t.table.thisMonth, { month: monthOverMonth.currentMonthName }) + ` — ${t.yoy.income}`, eur.format(monthOverMonth.incomeCurrentMonth)],
            [fmt(t.table.thisMonth, { month: monthOverMonth.currentMonthName }) + ` — ${t.yoy.expenses}`, eur.format(monthOverMonth.expensesCurrentMonth)],
            [fmt(t.table.lastMonth, { month: monthOverMonth.previousMonthName }) + ` — ${t.yoy.expenses}`, eur.format(monthOverMonth.expensesPreviousMonth)],
          ]}
        />
      </View>

      {data.meta.approximations?.length ? <Text style={s.note}>{t.approximate}</Text> : null}
      <Footer t={t} />
    </Page>
  );
}

// ---------------------------------------------------------------------------
// 2. Cash flow
// ---------------------------------------------------------------------------

function CashflowPage({ ctx, isFirst }: { ctx: Ctx; isFirst: boolean }) {
  const { data, opts, t, eur } = ctx;
  const { summary } = data;
  const months = data.monthlyData.slice(-12);

  return (
    <Page size="A4" style={s.page}>
      <PageHeader ctx={ctx} sectionTitle={t.sections.cashflow} isFirst={isFirst} />

      <View style={s.grid}>
        <Tile label={t.kpi.income} value={eur.format(summary.meanMonthlyIncome)} color={C.positive} />
        <Tile label={t.kpi.expenses} value={eur.format(summary.meanMonthlyExpenses)} color={C.negative} />
        <Tile label={t.kpi.income90} value={eur.format(summary.rolling90DayIncome)} color={C.positive} />
        <Tile label={t.kpi.expenses90} value={eur.format(summary.rolling90DayExpenses)} color={C.negative} />
      </View>

      <Text style={s.h2}>{t.sections.monthly}</Text>
      <MonthlyBars months={months} locale={opts.locale} />
      <View style={s.legend}>
        <View style={s.legendItem}>
          <View style={[s.swatch, { backgroundColor: C.income }]} />
          <Text>{t.yoy.income}</Text>
        </View>
        <View style={s.legendItem}>
          <View style={[s.swatch, { backgroundColor: C.expense }]} />
          <Text>{t.yoy.expenses}</Text>
        </View>
      </View>

      <Text style={s.h2}>{t.sections.categories}</Text>
      <View style={s.row}>
        <Text style={[s.th, s.cellName]}>{t.table.category}</Text>
        <Text style={[s.th, s.cellNum]}>{t.table.monthly}</Text>
        <Text style={[s.th, s.cellNum]}>{t.table.last90}</Text>
        <Text style={[s.th, s.cellNum]}>{t.table.total}</Text>
      </View>
      {data.categories.expenses.slice(0, 14).map((c) => {
        const r90 = data.categories.expenses90d.find((x) => x.name === c.name);
        return (
          <View key={c.name} style={s.row} wrap={false}>
            <Text style={s.cellName}>{c.name}</Text>
            <Text style={s.cellNum}>{eur.format(c.monthlyMean)}</Text>
            <Text style={s.cellNum}>{r90 ? eur.format(r90.monthlyMean) : '—'}</Text>
            <Text style={s.cellNum}>{eur.format(c.total)}</Text>
          </View>
        );
      })}

      {data.categories.income.length > 0 && (
        <View wrap={false}>
          <Text style={s.h2}>{t.sections.incomeCategories}</Text>
          <View style={s.row}>
            <Text style={[s.th, s.cellName]}>{t.table.category}</Text>
            <Text style={[s.th, s.cellNum]}>{t.table.monthly}</Text>
            <Text style={[s.th, s.cellNum]}>{t.table.total}</Text>
          </View>
          {data.categories.income.slice(0, 5).map((c) => (
            <View key={c.name} style={s.row}>
              <Text style={s.cellName}>{c.name}</Text>
              <Text style={s.cellNum}>{eur.format(c.monthlyMean)}</Text>
              <Text style={s.cellNum}>{eur.format(c.total)}</Text>
            </View>
          ))}
        </View>
      )}
      <Footer t={t} />
    </Page>
  );
}

// ---------------------------------------------------------------------------
// 3. Net worth
// ---------------------------------------------------------------------------

function NetWorthPage({ ctx, isFirst }: { ctx: Ctx; isFirst: boolean }) {
  const { data, t, eur, eur2, nameOf } = ctx;
  const { assets } = data;
  const accounts = [...assets.accounts].sort((a, b) => b.balanceEur - a.balanceEur);
  const holdings = [...(assets.investedStocks ?? []), ...(assets.cryptoHoldings ?? [])].sort((a, b) => b.balanceEur - a.balanceEur);
  const byKind: Record<AccountKind, number> = assets.byKind ?? {
    cash: assets.totalEur - assets.totalInvestedEur,
    investment: assets.totalInvestedEur,
    crypto: 0,
  };

  return (
    <Page size="A4" style={s.page}>
      <PageHeader ctx={ctx} sectionTitle={t.sections.networth} isFirst={isFirst} />

      <View style={s.grid}>
        <Tile label={t.kpi.netWorth} value={eur.format(assets.netWorthEur)} />
        <Tile label={t.kpi.cash} value={eur.format(byKind.cash)} />
        <Tile label={t.kpi.invested} value={eur.format(byKind.investment)} />
        <Tile label={t.kpi.crypto} value={eur.format(byKind.crypto)} />
      </View>

      <View wrap={false}>
        <Text style={s.h2}>{t.sections.allocation}</Text>
        <AllocationBar byKind={byKind} total={assets.totalEur} t={t} />
      </View>

      <Text style={s.h2}>{t.sections.accounts}</Text>
      <View style={s.row}>
        <Text style={[s.th, s.cellName]}>{t.table.account}</Text>
        <Text style={[s.th, s.cellNum]}>{t.table.kind}</Text>
        <Text style={[s.th, s.cellNum]}>{t.table.share}</Text>
        <Text style={[s.th, s.cellNum]}>{t.table.balance}</Text>
      </View>
      {accounts.map((a, i) => (
        <View key={a.id} style={s.row} wrap={false}>
          <Text style={s.cellName}>{nameOf(a, i)}</Text>
          <Text style={s.cellNum}>{a.kind ? t.kinds[a.kind] : ''}</Text>
          <Text style={s.cellNum}>{(a.allocationPct ?? 0).toFixed(1)}%</Text>
          <Text style={s.cellNum}>{eur2.format(a.balanceEur)}</Text>
        </View>
      ))}

      {holdings.length > 0 && (
        <View wrap={false}>
          <Text style={s.h2}>{t.sections.holdings}</Text>
          <View style={s.row}>
            <Text style={[s.th, s.cellName]}>{t.table.holding}</Text>
            <Text style={[s.th, s.cellNum]}>{t.table.units}</Text>
            <Text style={[s.th, s.cellNum]}>{t.table.balance}</Text>
          </View>
          {holdings.slice(0, 12).map((h) => (
            <View key={h.ticker} style={s.row}>
              <Text style={s.cellName}>{h.name}</Text>
              <Text style={s.cellNum}>{h.balance.toLocaleString(ctx.opts.locale, { maximumFractionDigits: 4 })}</Text>
              <Text style={s.cellNum}>{eur2.format(h.balanceEur)}</Text>
            </View>
          ))}
        </View>
      )}

      {assets.liabilities.length > 0 && (
        <View wrap={false}>
          <Text style={s.h2}>{t.sections.liabilities}</Text>
          {assets.liabilities.map((a, i) => (
            <View key={a.id} style={s.row}>
              <Text style={s.cellName}>{nameOf(a, accounts.length + i)}</Text>
              <Text style={s.cellNum}>{eur2.format(-Math.abs(a.balanceEur))}</Text>
            </View>
          ))}
        </View>
      )}

      {data.meta.approximations?.length ? <Text style={s.note}>{t.approximate}</Text> : null}
      <Footer t={t} />
    </Page>
  );
}

// ---------------------------------------------------------------------------
// 4. Statistics
// ---------------------------------------------------------------------------

function StatisticsPage({ ctx, isFirst }: { ctx: Ctx; isFirst: boolean }) {
  const { data, opts, t, eur, pct } = ctx;
  const curMonth = data.monthOverMonth.currentMonthName;
  const complete =
    data.meta.excludeCurrentMonthFromAverages && data.monthlyData.length > 1
      ? data.monthlyData.filter((m) => m.month !== curMonth)
      : data.monthlyData;

  const positive = complete.filter((m) => m.surplus >= 0).length;
  const cumSurplus = complete.reduce((acc, m) => acc + m.surplus, 0);
  const expValues = complete.map((m) => m.expenses);
  const expMean = expValues.length ? expValues.reduce((a, b) => a + b, 0) / expValues.length : 0;
  const expSd =
    expValues.length > 1
      ? Math.sqrt(expValues.reduce((acc, v) => acc + (v - expMean) ** 2, 0) / expValues.length)
      : 0;
  const momentum =
    data.summary.rolling180DayExpenses > 0
      ? ((data.summary.rolling90DayExpenses - data.summary.rolling180DayExpenses) / data.summary.rolling180DayExpenses) * 100
      : null;

  const last12 = complete.slice(-12);

  // Calendar-month seasonality (Jan..Dec)
  const seasonBuckets = Array.from({ length: 12 }, (_, i) => ({
    label: new Date(2024, i, 1).toLocaleDateString(opts.locale, { month: 'short' }),
    sum: 0,
    count: 0,
  }));
  for (const m of complete) {
    const idx = Number(m.month.split('-')[1]) - 1;
    if (idx >= 0 && idx < 12) {
      seasonBuckets[idx].sum += m.expenses;
      seasonBuckets[idx].count += 1;
    }
  }
  const seasonality = seasonBuckets.map((b) => ({ label: b.label, value: b.count > 0 ? b.sum / b.count : 0 }));

  // Annual summary
  const byYear = new Map<number, { year: number; income: number; expenses: number; surplus: number }>();
  for (const m of data.monthlyData) {
    const y = Number(m.month.slice(0, 4));
    const cur = byYear.get(y) ?? { year: y, income: 0, expenses: 0, surplus: 0 };
    cur.income += m.income;
    cur.expenses += m.expenses;
    cur.surplus += m.surplus;
    byYear.set(y, cur);
  }
  const years = [...byYear.values()].sort((a, b) => a.year - b.year);

  return (
    <Page size="A4" style={s.page}>
      <PageHeader ctx={ctx} sectionTitle={t.sections.statistics} isFirst={isFirst} />

      <View style={s.grid}>
        <Tile
          label={t.kpi.positiveMonths}
          value={`${positive}/${complete.length}`}
          sub={complete.length > 0 ? `${Math.round((positive / complete.length) * 100)}%` : undefined}
        />
        <Tile label={t.kpi.cumulativeSurplus} value={eur.format(cumSurplus)} color={cumSurplus >= 0 ? C.positive : C.negative} />
        <Tile label={t.kpi.spendingVariability} value={`±${eur.format(expSd)}`} />
        <Tile
          label={t.kpi.momentum90vs180}
          value={pct(momentum)}
          color={momentum == null ? undefined : momentum <= 0 ? C.positive : C.negative}
        />
      </View>

      <View wrap={false}>
        <Text style={s.h2}>{t.sections.savingsRateHistory}</Text>
        <SavingsRateBars months={last12} locale={opts.locale} />
      </View>

      <View wrap={false}>
        <Text style={s.h2}>{t.sections.seasonality}</Text>
        <SimpleBars items={seasonality} color={C.expense} />
      </View>

      <View wrap={false}>
        <Text style={s.h2}>{t.sections.annual}</Text>
        <View style={s.row}>
          <Text style={[s.th, { flex: 1 }]}>{t.table.year}</Text>
          <Text style={[s.th, s.cellNum]}>{t.table.income}</Text>
          <Text style={[s.th, s.cellNum]}>{t.table.expenses}</Text>
          <Text style={[s.th, s.cellNum]}>{t.table.surplus}</Text>
          <Text style={[s.th, s.cellNum]}>{t.table.savingsRate}</Text>
        </View>
        {years.map((y) => (
          <View key={y.year} style={s.row}>
            <Text style={{ flex: 1 }}>{y.year}</Text>
            <Text style={s.cellNum}>{eur.format(y.income)}</Text>
            <Text style={s.cellNum}>{eur.format(y.expenses)}</Text>
            <Text style={s.cellNum}>{eur.format(y.surplus)}</Text>
            <Text style={s.cellNum}>{y.income > 0 ? `${((y.surplus / y.income) * 100).toFixed(1)}%` : '—'}</Text>
          </View>
        ))}
      </View>

      <Footer t={t} />
    </Page>
  );
}

// ---------------------------------------------------------------------------
// 5. Business & tax
// ---------------------------------------------------------------------------

function TaxPage({ ctx, isFirst }: { ctx: Ctx; isFirst: boolean }) {
  const { data, t, eur, eur2 } = ctx;
  const { tax, netMonthlyIncome } = data;
  const year = tax.year ?? data.meta.currentYear;

  return (
    <Page size="A4" style={s.page}>
      <PageHeader ctx={ctx} sectionTitle={fmt(t.sections.tax, { year })} isFirst={isFirst} />

      {!tax.enabled ? (
        <View style={s.emptyBox}>
          <Text>{t.sections.taxDisabled}</Text>
        </View>
      ) : (
        <>
          <View style={s.grid}>
            <Tile label={t.tax.profit} value={eur.format(tax.netTaxableProfit)} />
            <Tile label={t.tax.expected} value={eur.format(tax.expectedTaxTotal)} color={C.negative} />
            <Tile label={t.tax.effectiveRate} value={`${tax.effectiveTaxRate.toFixed(1)}%`} />
            <Tile label={t.kpi.netMonthlyAfterTax} value={eur.format(netMonthlyIncome.monthly)} color={C.positive} />
          </View>

          <View wrap={false}>
            <Text style={s.h2}>{fmt(t.sections.tax, { year })}</Text>
            <Rows
              rows={[
                [t.tax.revenueNet, eur2.format(tax.revenue?.net ?? tax.grossRevenue)],
                [t.tax.expensesNet, eur2.format(-(tax.expenses?.net ?? tax.companyExpenses))],
                [t.tax.profit, eur2.format(tax.netTaxableProfit), true],
                ...(tax.breakdown ?? []).map(
                  (b) => [t.tax[(b.key ?? '') as keyof Strings['tax']] ?? b.label, eur2.format(b.value)] as [string, string],
                ),
                [t.tax.expected, eur2.format(tax.expectedTaxTotal), true],
                [t.tax.effectiveRate, `${tax.effectiveTaxRate.toFixed(1)}%`],
              ]}
            />
          </View>

          {tax.vatLiability && (
            <View wrap={false}>
              <Text style={s.h2}>{t.sections.vat}</Text>
              <Rows
                rows={[
                  [t.tax.vatCollected, eur2.format(tax.vatLiability.collected)],
                  [t.tax.vatDeductible, eur2.format(-tax.vatLiability.paid)],
                  [t.tax.vatLiability, eur2.format(tax.vatLiability.total), true],
                  [t.tax.vatPaid, eur2.format(-tax.vatLiability.paidToGovt)],
                  [t.tax.vatRemaining, eur2.format(tax.vatLiability.remaining), true],
                ]}
              />
            </View>
          )}
        </>
      )}

      <Footer t={t} />
    </Page>
  );
}

// ---------------------------------------------------------------------------
// 6. Planning
// ---------------------------------------------------------------------------

function PlanningPage({ ctx, isFirst }: { ctx: Ctx; isFirst: boolean }) {
  const { data, t, eur } = ctx;
  const { projections } = data;

  return (
    <Page size="A4" style={s.page}>
      <PageHeader ctx={ctx} sectionTitle={t.sections.planning} isFirst={isFirst} />

      <View style={s.grid}>
        <Tile label={t.planning.goal} value={eur.format(projections.targetGoal)} />
        <Tile
          label={t.planning.fireTarget}
          value={projections.retirementTarget == null ? '—' : eur.format(projections.retirementTarget)}
        />
        <Tile label={t.planning.safeWithdrawal} value={eur.format(projections.safeMonthlyWithdrawal)} color={C.positive} />
        <Tile label={t.kpi.expectedGrowth} value={`${(projections.investmentGrowthRate * 100).toFixed(1)}%`} />
      </View>

      <View wrap={false}>
        <Text style={s.h2}>{t.sections.planningTrajectory}</Text>
        <ProjectionChart points={projections.data} target={projections.targetGoal} />
        <View style={s.legend}>
          <View style={s.legendItem}>
            <View style={[s.swatch, { backgroundColor: C.accent }]} />
            <Text>{t.planning.fullSurplusLine}</Text>
          </View>
          <View style={s.legendItem}>
            <View style={[s.swatch, { backgroundColor: C.income }]} />
            <Text>{t.planning.fixedAmountLine}</Text>
          </View>
          <View style={s.legendItem}>
            <View style={[s.swatch, { backgroundColor: C.muted }]} />
            <Text>{t.planning.targetLine}</Text>
          </View>
        </View>
      </View>

      <View wrap={false}>
        <Text style={s.h2}>{t.sections.planning}</Text>
        <Rows
          rows={[
            [t.planning.goal, eur.format(projections.targetGoal)],
            [t.planning.monthlyInvestment, eur.format(projections.monthlyInvestmentAmount)],
            [t.planning.goalYear, String(projections.milestones.targetYearConfiguredAmount ?? t.planning.never)],
            [t.planning.goalYearSurplus, String(projections.milestones.targetYearFullSurplus ?? t.planning.never)],
            [t.planning.fireTarget, projections.retirementTarget == null ? '—' : eur.format(projections.retirementTarget)],
            [t.planning.fireYearFixed, String(projections.milestones.retirementYearConfiguredAmount ?? t.planning.never)],
            [t.planning.fireYearSurplus, String(projections.milestones.retirementYearFullSurplus ?? t.planning.never)],
            [t.planning.safeWithdrawal, eur.format(projections.safeMonthlyWithdrawal), true],
          ]}
        />
      </View>

      <Footer t={t} />
    </Page>
  );
}

// ---------------------------------------------------------------------------
// Shared building blocks & SVG charts
// ---------------------------------------------------------------------------

function Tile({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <View style={s.tile}>
      <View style={s.tileInner}>
        <Text style={s.tileLabel}>{label}</Text>
        <Text style={[s.tileValue, color ? { color } : {}]}>{value}</Text>
        {sub ? <Text style={s.tileSub}>{sub}</Text> : null}
      </View>
    </View>
  );
}

function Rows({ rows }: { rows: (readonly [string, string] | readonly [string, string, boolean])[] }) {
  return (
    <View>
      {rows.map(([label, value, bold]) => (
        <View key={label} style={s.row}>
          <Text style={[s.cellName, bold ? s.bold : {}]}>{label}</Text>
          <Text style={[s.cellNum, bold ? s.bold : {}]}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

function Footer({ t }: { t: Strings }) {
  return (
    <View style={s.footer} fixed>
      <Text>{t.appName}</Text>
      <Text render={({ pageNumber, totalPages }) => fmt(t.page, { page: pageNumber, total: totalPages })} />
    </View>
  );
}

function MonthlyBars({ months, locale }: { months: StatisticsPayload['monthlyData']; locale: string }) {
  const W = 515;
  const H = 120;
  const pad = 14;
  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.expenses]));
  const slot = (W - 8) / Math.max(1, months.length);
  const bar = Math.min(14, slot / 3);
  const y = (v: number) => H - pad - (v / max) * (H - pad * 2);
  return (
    <View>
      <Svg width={W} height={H}>
        <Line x1={0} y1={H - pad} x2={W} y2={H - pad} stroke={C.line} strokeWidth={0.8} />
        {months.map((m, i) => {
          const x = 4 + i * slot + slot / 2;
          return (
            <Rect key={`i${m.month}`} x={x - bar - 1} y={y(m.income)} width={bar} height={H - pad - y(m.income)} fill={C.income} />
          );
        })}
        {months.map((m, i) => {
          const x = 4 + i * slot + slot / 2;
          return (
            <Rect key={`e${m.month}`} x={x + 1} y={y(m.expenses)} width={bar} height={H - pad - y(m.expenses)} fill={C.expense} />
          );
        })}
      </Svg>
      <View style={{ flexDirection: 'row', marginTop: 2 }}>
        {months.map((m) => {
          const [yy, mm] = m.month.split('-').map(Number);
          return (
            <Text key={m.month} style={{ width: slot, textAlign: 'center', fontSize: 6.5, color: C.muted }}>
              {new Date(yy, mm - 1, 1).toLocaleDateString(locale, { month: 'short' })}
            </Text>
          );
        })}
      </View>
    </View>
  );
}

function AllocationBar({ byKind, total, t }: { byKind: Record<AccountKind, number>; total: number; t: Strings }) {
  const W = 515;
  const H = 16;
  const safeTotal = Math.max(1, total);
  const rawSegments: { kind: AccountKind; value: number; color: string }[] = [
    { kind: 'cash', value: Math.max(0, byKind.cash), color: C.income },
    { kind: 'investment', value: Math.max(0, byKind.investment), color: C.accent },
    { kind: 'crypto', value: Math.max(0, byKind.crypto), color: C.crypto },
  ];
  const segments = rawSegments.filter((seg) => seg.value > 0);

  let cursor = 0;
  return (
    <View>
      <Svg width={W} height={H}>
        <Rect x={0} y={0} width={W} height={H} fill={C.soft} rx={3} />
        {segments.map((seg) => {
          const w = (seg.value / safeTotal) * W;
          const x = cursor;
          cursor += w;
          return <Rect key={seg.kind} x={x} y={0} width={w} height={H} fill={seg.color} />;
        })}
      </Svg>
      <View style={s.legend}>
        {segments.map((seg) => (
          <View key={seg.kind} style={s.legendItem}>
            <View style={[s.swatch, { backgroundColor: seg.color }]} />
            <Text>
              {t.kinds[seg.kind]} ({((seg.value / safeTotal) * 100).toFixed(1)}%)
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function SavingsRateBars({ months, locale }: { months: StatisticsPayload['monthlyData']; locale: string }) {
  const W = 515;
  const H = 105;
  const pad = 12;
  const rates = months.map((m) => ({
    month: m.month,
    rate: m.income > 0 ? ((m.income - m.expenses) / m.income) * 100 : 0,
  }));
  const minVal = Math.min(0, ...rates.map((r) => r.rate));
  const maxVal = Math.max(10, ...rates.map((r) => r.rate));
  const span = Math.max(1, maxVal - minVal);
  const yOf = (v: number) => pad + ((maxVal - v) / span) * (H - pad * 2);
  const y0 = yOf(0);
  const slot = (W - 8) / Math.max(1, rates.length);
  const barW = Math.min(20, slot * 0.55);

  return (
    <View>
      <Svg width={W} height={H}>
        <Line x1={0} y1={y0} x2={W} y2={y0} stroke={C.line} strokeWidth={0.8} />
        {rates.map((r, i) => {
          const x = 4 + i * slot + (slot - barW) / 2;
          const yVal = yOf(r.rate);
          const top = Math.min(y0, yVal);
          const h = Math.max(1, Math.abs(yVal - y0));
          return <Rect key={r.month} x={x} y={top} width={barW} height={h} fill={r.rate >= 0 ? C.income : C.expense} />;
        })}
      </Svg>
      <View style={{ flexDirection: 'row', marginTop: 2 }}>
        {rates.map((r) => {
          const [yy, mm] = r.month.split('-').map(Number);
          return (
            <Text key={r.month} style={{ width: slot, textAlign: 'center', fontSize: 6.5, color: C.muted }}>
              {new Date(yy, mm - 1, 1).toLocaleDateString(locale, { month: 'short' })}
            </Text>
          );
        })}
      </View>
    </View>
  );
}

function SimpleBars({ items, color }: { items: { label: string; value: number }[]; color: string }) {
  const W = 515;
  const H = 95;
  const pad = 10;
  const max = Math.max(1, ...items.map((it) => it.value));
  const slot = (W - 8) / Math.max(1, items.length);
  const barW = Math.min(20, slot * 0.55);
  const y = (v: number) => H - pad - (v / max) * (H - pad * 2);

  return (
    <View>
      <Svg width={W} height={H}>
        <Line x1={0} y1={H - pad} x2={W} y2={H - pad} stroke={C.line} strokeWidth={0.8} />
        {items.map((it, i) => {
          const x = 4 + i * slot + (slot - barW) / 2;
          return <Rect key={it.label} x={x} y={y(it.value)} width={barW} height={H - pad - y(it.value)} fill={color} />;
        })}
      </Svg>
      <View style={{ flexDirection: 'row', marginTop: 2 }}>
        {items.map((it) => (
          <Text key={it.label} style={{ width: slot, textAlign: 'center', fontSize: 6.5, color: C.muted }}>
            {it.label}
          </Text>
        ))}
      </View>
    </View>
  );
}

function ProjectionChart({
  points,
  target,
}: {
  points: StatisticsPayload['projections']['data'];
  target: number;
}) {
  const W = 515;
  const H = 135;
  const pad = 14;
  if (points.length < 2) return null;

  const max = Math.max(1, target, ...points.flatMap((p) => [p.fullSurplusAssets, p.configuredAmountAssets]));
  const xOf = (i: number) => pad + (i / (points.length - 1)) * (W - pad * 2);
  const yOf = (v: number) => H - pad - (Math.max(0, v) / max) * (H - pad * 2);
  const targetY = yOf(target);

  const labelStep = Math.max(1, Math.ceil(points.length / 8));
  const labelIndices = points.map((_, i) => i).filter((i) => i === 0 || i === points.length - 1 || i % labelStep === 0);

  return (
    <View>
      <Svg width={W} height={H}>
        <Line x1={pad} y1={H - pad} x2={W - pad} y2={H - pad} stroke={C.line} strokeWidth={0.8} />
        {target > 0 && (
          <Line x1={pad} y1={targetY} x2={W - pad} y2={targetY} stroke={C.muted} strokeWidth={0.8} strokeDasharray="4 3" />
        )}
        {points.slice(1).map((p, i) => (
          <Line
            key={`f${p.year}`}
            x1={xOf(i)}
            y1={yOf(points[i].fullSurplusAssets)}
            x2={xOf(i + 1)}
            y2={yOf(p.fullSurplusAssets)}
            stroke={C.accent}
            strokeWidth={1.6}
          />
        ))}
        {points.slice(1).map((p, i) => (
          <Line
            key={`c${p.year}`}
            x1={xOf(i)}
            y1={yOf(points[i].configuredAmountAssets)}
            x2={xOf(i + 1)}
            y2={yOf(p.configuredAmountAssets)}
            stroke={C.income}
            strokeWidth={1.6}
          />
        ))}
      </Svg>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: pad, marginTop: 2 }}>
        {labelIndices.map((i) => (
          <Text key={points[i].year} style={{ fontSize: 6.5, color: C.muted }}>
            {points[i].year}
          </Text>
        ))}
      </View>
    </View>
  );
}
