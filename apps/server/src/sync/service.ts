import crypto from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { HealthReport, KnownAccount, Settings, StatisticsPayload, SyncJob, SyncKind, SyncStatus } from '@wmm/shared';
import { type DB, kvGet, kvSet } from '../db';
import { calculate, parseStartDate } from '../calc';
import { type InputAccount, buildIgnoredSet, defaultKind } from '../calc/accounts';
import { localDateKey, normalizeTransactions, transactionCurrencies } from '../calc/util';
import type { SettingsStore } from '../settings/store';
import { FireflyClient, type FireflyAccount, type FireflyTransactionGroup } from '../sources/firefly';
import { UpstreamError } from '../sources/http';
import { resolveEurRates } from '../sources/fx';
import { type BrokerHolding, type BrokerResult, toAccountStats } from '../sources/brokers';
import { type EtoroCredentials, fetchEtoro } from '../sources/etoro';
import { type IbkrCacheEntry, type IbkrCredentials, fetchIbkr } from '../sources/ibkr';
import { type Trading212Credentials, fetchTrading212 } from '../sources/trading212';
import { runHealthChecks } from './health';
import type { SnapshotStore } from './snapshots';

const KV_KNOWN_ACCOUNTS = 'known_accounts';
const KV_HEALTH = 'health_report';
const KV_FX = 'fx_last_known';
const KV_LAST_SUCCESS = 'sync_last_success';
const KV_IBKR_CACHE = 'ibkr_cache:';
const KV_DATASET = 'sync_dataset';

interface CachedDataset {
  fetchedSince: string;
  transactions: FireflyTransactionGroup[];
  assets: FireflyAccount[];
  liabilities: FireflyAccount[];
  external: BrokerHolding[];
  eurRates: Record<string, number>;
}

interface FetchedData {
  transactions: FireflyTransactionGroup[];
  assets: FireflyAccount[];
  liabilities: FireflyAccount[];
  /** Holdings from brokers (Trading 212, eToro, IBKR) in their own currencies. */
  external: BrokerHolding[];
  brokerErrors: BrokerResult['errors'];
}

export class SyncNotConfiguredError extends Error {
  constructor() {
    super('Firefly III is not configured');
  }
}

export class SyncService {
  private current: SyncJob | null = null;
  private currentPromise: Promise<SyncJob> | null = null;
  private pending: { kind: SyncKind; overwrite: boolean; from?: string; to?: string } | null = null;
  private timer: NodeJS.Timeout | null = null;
  private nextRunAt: Date | null = null;
  private debounce: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: DB,
    private readonly settings: SettingsStore,
    private readonly snapshots: SnapshotStore,
    private readonly log: FastifyBaseLogger,
  ) {}

  // -------------------------------------------------------------------------
  // Configuration helpers
  // -------------------------------------------------------------------------

  isConfigured(): boolean {
    return !!this.settings.get().firefly.url && !!this.settings.getSecret('firefly.token');
  }

  firefly(): FireflyClient {
    const url = this.settings.get().firefly.url;
    const token = this.settings.getSecret('firefly.token');
    if (!url || !token) throw new SyncNotConfiguredError();
    return new FireflyClient(url, token);
  }

  etoroCredentials(): EtoroCredentials[] {
    return this.settings.get().etoro.accounts.map((a) => ({
      ...a,
      apiKey: this.settings.getSecret(`etoro.${a.id}.apiKey`) ?? '',
      userKey: this.settings.getSecret(`etoro.${a.id}.userKey`) ?? '',
    }));
  }

  ibkrCredentials(): IbkrCredentials[] {
    return this.settings.get().ibkr.accounts.map((a) => ({
      ...a,
      token: this.settings.getSecret(`ibkr.${a.id}.token`) ?? '',
    }));
  }

  trading212Credentials(): Trading212Credentials[] {
    return this.settings.get().trading212.accounts.map((a) => ({
      ...a,
      apiKey: this.settings.getSecret(`trading212.${a.id}.apiKey`) ?? '',
      apiSecret: this.settings.getSecret(`trading212.${a.id}.apiSecret`) ?? '',
    }));
  }

  knownAccounts(): KnownAccount[] {
    return kvGet<KnownAccount[]>(this.db, KV_KNOWN_ACCOUNTS) ?? [];
  }

  health(): HealthReport {
    return kvGet<HealthReport>(this.db, KV_HEALTH) ?? { generatedAt: null, checks: [] };
  }

  // -------------------------------------------------------------------------
  // Jobs
  // -------------------------------------------------------------------------

  status(): SyncStatus {
    const last = this.db
      .prepare(`SELECT * FROM sync_runs WHERE state != 'running' ORDER BY started_at DESC LIMIT 1`)
      .get() as { id: string; kind: SyncKind; state: SyncJob['state']; started_at: string; finished_at: string; error: string | null } | undefined;
    return {
      current: this.current,
      last: last
        ? {
            id: last.id,
            kind: last.kind,
            state: last.state,
            startedAt: last.started_at,
            finishedAt: last.finished_at,
            error: last.error ?? undefined,
          }
        : null,
      nextRunAt: this.nextRunAt?.toISOString() ?? null,
      lastSuccessAt: kvGet<string>(this.db, KV_LAST_SUCCESS) ?? null,
      configured: this.isConfigured(),
    };
  }

  /**
   * Starts a job, or returns the one already running. A request arriving while a
   * job runs is queued (at most one) so the newest settings are always applied.
   */
  start(kind: SyncKind, opts: { overwrite?: boolean; from?: string; to?: string } = {}): { job: SyncJob; done: Promise<SyncJob> } {
    if (this.current && this.currentPromise) {
      if (this.current.kind !== kind || kind === 'refresh' || kind === 'recalculate-range') {
        this.pending = { kind, overwrite: !!opts.overwrite, from: opts.from, to: opts.to };
      }
      return { job: this.current, done: this.currentPromise.then(() => this.waitIdle()) };
    }
    const job: SyncJob = {
      id: crypto.randomUUID(),
      kind,
      state: 'running',
      startedAt: new Date().toISOString(),
      progress: kind === 'rebuild-history' || kind === 'recalculate-range' ? 0 : undefined,
    };
    this.current = job;
    this.db
      .prepare('INSERT INTO sync_runs (id, kind, state, started_at) VALUES (?, ?, ?, ?)')
      .run(job.id, kind, 'running', job.startedAt);

    const run =
      kind === 'refresh'
        ? this.refresh()
        : kind === 'recalculate-range'
          ? this.recalculateRange(job, opts.from ?? '', opts.to ?? '')
          : this.rebuildHistory(job, !!opts.overwrite);
    this.currentPromise = run
      .then(() => {
        job.state = 'succeeded';
        kvSet(this.db, KV_LAST_SUCCESS, new Date().toISOString());
      })
      .catch((err: unknown) => {
        job.state = 'failed';
        job.error = publicError(err);
        this.log.warn({ kind, error: job.error }, 'sync job failed');
        if (kind === 'refresh') this.recordFailureHealth(job.error);
      })
      .then(() => {
        job.finishedAt = new Date().toISOString();
        this.db
          .prepare('UPDATE sync_runs SET state = ?, finished_at = ?, error = ? WHERE id = ?')
          .run(job.state, job.finishedAt, job.error ?? null, job.id);
        this.db.prepare(`DELETE FROM sync_runs WHERE started_at < ?`).run(new Date(Date.now() - 30 * 86_400_000).toISOString());
        this.current = null;
        this.currentPromise = null;
        const next = this.pending;
        this.pending = null;
        if (next) this.start(next.kind, { overwrite: next.overwrite, from: next.from, to: next.to });
        return { ...job };
      });
    return { job, done: this.currentPromise };
  }

  /** Resolves once no job is running or queued. */
  async waitIdle(): Promise<SyncJob> {
    let last: SyncJob | null = null;
    while (this.currentPromise) last = await this.currentPromise;
    return last ?? (this.status().last as SyncJob);
  }

  /** Debounced refresh after settings changes. */
  requestRefresh(delayMs = 1500) {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      if (this.isConfigured()) this.start('refresh');
    }, delayMs);
    this.debounce.unref?.();
  }

  /** (Re)arms the periodic refresh from settings.general.syncIntervalMinutes. */
  schedule() {
    if (this.timer) clearInterval(this.timer);
    const minutes = this.settings.get().general.syncIntervalMinutes;
    const ms = minutes * 60_000;
    this.nextRunAt = new Date(Date.now() + ms);
    this.timer = setInterval(() => {
      this.nextRunAt = new Date(Date.now() + ms);
      if (this.isConfigured()) this.start('refresh');
    }, ms);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.debounce) clearTimeout(this.debounce);
    this.timer = null;
  }

  // -------------------------------------------------------------------------
  // Work
  // -------------------------------------------------------------------------

  private async fetchAll(date?: string, reuse?: FetchedData): Promise<FetchedData> {
    const settings = this.settings.get();
    const ff = this.firefly();
    const [transactions, assets, liabilities, brokers] = await Promise.all([
      reuse ? reuse.transactions : ff.fetchTransactions(settings.general.startDate),
      ff.fetchAssetAccounts(date),
      ff.fetchLiabilityAccounts(date),
      reuse ? { holdings: reuse.external, errors: [] } : this.fetchBrokers(),
    ]);
    return { transactions, assets, liabilities, external: brokers.holdings, brokerErrors: brokers.errors };
  }

  /** Current holdings from every configured broker. A failing broker never fails the sync. */
  private async fetchBrokers(): Promise<BrokerResult> {
    const cache = {
      get: (id: string) => kvGet<IbkrCacheEntry>(this.db, `${KV_IBKR_CACHE}${id}`),
      set: (id: string, entry: IbkrCacheEntry) => kvSet(this.db, `${KV_IBKR_CACHE}${id}`, entry),
    };
    const results = await Promise.all([
      fetchTrading212(this.trading212Credentials()),
      fetchEtoro(this.etoroCredentials()),
      fetchIbkr(this.ibkrCredentials(), cache),
    ]);
    return { holdings: results.flatMap((r) => r.holdings), errors: results.flatMap((r) => r.errors) };
  }

  private async rates(data: FetchedData, settings: Settings) {
    const ignored = buildIgnoredSet(settings.accounts.rules, [...data.assets, ...data.liabilities]);
    const currencies = [
      ...[...data.assets, ...data.liabilities].map((a) => a.attributes?.currency_code),
      ...data.external.map((h) => h.currency),
      ...transactionCurrencies(data.transactions, ignored),
    ].filter((c): c is string => !!c);
    const lastKnown = kvGet<Record<string, number>>(this.db, KV_FX) ?? {};
    const fx = await resolveEurRates(currencies, settings.fx, lastKnown);
    kvSet(this.db, KV_FX, { ...lastKnown, ...Object.fromEntries(fx.rates) });
    return fx;
  }

  private async refresh() {
    const settings = this.settings.get();
    const now = new Date();
    const data = await this.fetchAll();
    const fx = await this.rates(data, settings);

    const { payload, journals } = calculate({
      transactions: data.transactions,
      assetAccounts: [...data.assets, ...toAccountStats(data.external, fx.rates)],
      liabilityAccounts: data.liabilities,
      eurRates: fx.rates,
      now,
      settings,
    });

    const needsBackfill = !this.hasHistoryBefore(localDateKey(now));
    this.snapshots.saveCurrent(payload);
    this.snapshots.saveDaily(localDateKey(now), payload);
    this.saveDataset(settings.general.startDate, data, fx.rates);

    const known: KnownAccount[] = [
      ...data.assets.map((a) => this.knownFromFirefly(a, 'asset', fx.rates)),
      ...data.liabilities.map((a) => this.knownFromFirefly(a, 'liability', fx.rates)),
      ...toAccountStats(data.external, fx.rates).map<KnownAccount>((a, i) => ({
        name: a.name,
        source: data.external[i].source,
        type: 'asset',
        currency: data.external[i].currency,
        balance: data.external[i].value,
        balanceEur: a.balanceEur,
        excludedInFirefly: false,
        suggestedKind: defaultKind(a),
      })),
    ];
    kvSet(this.db, KV_KNOWN_ACCOUNTS, known);

    const ff = this.firefly();
    kvSet(
      this.db,
      KV_HEALTH,
      runHealthChecks({
        settings,
        journals: journals.filter((j) => j.date >= parseStartDate(settings.general.startDate)),
        allJournalsIncludingFuture: normalizeTransactions(data.transactions, fx.rates),
        liabilities: data.liabilities,
        knownAccounts: known,
        now,
        brokerErrors: data.brokerErrors,
        fx: { missing: fx.missing, stale: fx.stale },
        transactionUrl: (id) => ff.transactionUrl(id),
      }),
    );

    if (needsBackfill) this.pending ??= { kind: 'rebuild-history', overwrite: false };
  }

  /**
   * Computes a full `StatisticsPayload` for an arbitrary `[from, to]` date range
   * using the cached synced dataset (fetching from Firefly only if not cached yet
   * or if `from` predates the cached start date).
   */
  async calculateForRange(from: string, to: string): Promise<StatisticsPayload | null> {
    const settings = this.settings.get();
    let dataset = kvGet<CachedDataset>(this.db, KV_DATASET);
    if (!dataset) {
      if (!this.isConfigured()) return null;
      const fetched = await this.fetchAll();
      const fx = await this.rates(fetched, settings);
      dataset = this.saveDataset(settings.general.startDate, fetched, fx.rates);
    }

    let transactions = dataset.transactions;
    if (from < dataset.fetchedSince && this.isConfigured()) {
      try {
        transactions = stripTransactions(await this.firefly().fetchTransactions(from));
      } catch {
        /* keep cached transactions if Firefly is temporarily unreachable */
      }
    }

    const eurRates = new Map(Object.entries(dataset.eurRates));
    const now = new Date();
    const todayKey = localDateKey(now);
    const snapAtEnd = to < todayKey ? this.snapshots.getAt(to) : null;
    const assetAccounts: InputAccount[] =
      snapAtEnd?.assets?.accounts?.length
        ? snapAtEnd.assets.accounts
        : [...dataset.assets, ...toAccountStats(dataset.external, eurRates)];

    const { payload } = calculate({
      transactions,
      assetAccounts,
      liabilityAccounts: dataset.liabilities,
      eurRates,
      now,
      settings,
      range: { from, to },
    });
    return payload;
  }

  private saveDataset(fetchedSince: string, data: FetchedData, rates: Map<string, number>): CachedDataset {
    const dataset: CachedDataset = {
      fetchedSince,
      transactions: stripTransactions(data.transactions),
      assets: stripAccounts(data.assets),
      liabilities: stripAccounts(data.liabilities),
      external: data.external,
      eurRates: Object.fromEntries(rates),
    };
    kvSet(this.db, KV_DATASET, dataset);
    return dataset;
  }

  /**
   * Computes a snapshot for the last day of every complete month since the
   * start date. Transactions, Trading 212 and FX are fetched ONCE; only account
   * balances are fetched per month (Firefly supports balances "as of" a date).
   * Trading 212 and FX have no history API, so current values are used and the
   * snapshot is marked as approximate.
   */
  private async rebuildHistory(job: SyncJob, overwrite: boolean) {
    const settings = this.settings.get();
    const base = await this.fetchAll();
    const fx = await this.rates(base, settings);

    const start = parseStartDate(settings.general.startDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const monthEnds: Date[] = [];
    for (let d = new Date(start.getFullYear(), start.getMonth() + 1, 0); d < today; d = new Date(d.getFullYear(), d.getMonth() + 2, 0)) {
      monthEnds.push(d);
    }

    const approximations = ['fxAtCurrentRates', ...(base.external.length ? ['externalAssetsAtCurrentValue'] : [])];
    let done = 0;
    for (const monthEnd of monthEnds) {
      const date = localDateKey(monthEnd);
      if (!overwrite && this.snapshots.hasDaily(date)) {
        job.progress = ++done / monthEnds.length;
        continue;
      }
      const data = await this.fetchAll(date, base);
      const { payload } = calculate({
        transactions: data.transactions,
        assetAccounts: [...data.assets, ...toAccountStats(data.external, fx.rates)],
        liabilityAccounts: data.liabilities,
        eurRates: fx.rates,
        now: monthEnd,
        settings,
        approximations,
      });
      this.snapshots.saveDaily(date, payload, { overwrite });
      job.progress = ++done / monthEnds.length;
    }
  }

  /**
   * Recalculates stored snapshots in `[from, to]` (capped at today). Existing
   * snapshot dates in the range are refreshed in place; if no snapshots exist
   * in the range yet, daily snapshots are created for spans up to 45 days and
   * month-end snapshots for longer spans.
   */
  private async recalculateRange(job: SyncJob, from: string, to: string) {
    const now = new Date();
    const todayKey = localDateKey(now);
    const clampedTo = to > todayKey ? todayKey : to;
    if (!from || !clampedTo || from > clampedTo) {
      job.progress = 1;
      return;
    }

    const existing = this.snapshots.listDates(from, clampedTo);
    const dates = existing.length > 0 ? existing : generateRangeDates(from, clampedTo);
    if (dates.length === 0) {
      job.progress = 1;
      return;
    }

    const settings = this.settings.get();
    const base = await this.fetchAll();
    const fx = await this.rates(base, settings);
    const approximations = ['fxAtCurrentRates', ...(base.external.length ? ['externalAssetsAtCurrentValue'] : [])];

    let done = 0;
    for (const date of dates) {
      const isToday = date === todayKey;
      const [y, m, d] = date.split('-').map(Number);
      const asOf = isToday ? now : new Date(y, m - 1, d, 23, 59, 59, 999);
      const data = isToday ? base : await this.fetchAll(date, base);
      const { payload } = calculate({
        transactions: data.transactions,
        assetAccounts: [...data.assets, ...toAccountStats(data.external, fx.rates)],
        liabilityAccounts: data.liabilities,
        eurRates: fx.rates,
        now: asOf,
        settings,
        approximations: isToday ? [] : approximations,
      });
      this.snapshots.saveDaily(date, payload, { overwrite: true });
      if (isToday) this.snapshots.saveCurrent(payload);
      job.progress = ++done / dates.length;
    }
  }

  private hasHistoryBefore(date: string) {
    return !!this.db.prepare('SELECT 1 FROM daily_statistics WHERE date < ? LIMIT 1').get(date);
  }

  private knownFromFirefly(a: FireflyAccount, type: 'asset' | 'liability', rates: Map<string, number>): KnownAccount {
    const currency = a.attributes.currency_code ?? 'EUR';
    const balance = Number.parseFloat(a.attributes.current_balance ?? '0');
    const rate = currency.toUpperCase() === 'EUR' ? 1 : (rates.get(currency.toUpperCase()) ?? rates.get(currency) ?? 1);
    return {
      name: a.attributes.name,
      source: 'firefly',
      type,
      currency,
      balance,
      balanceEur: balance * rate,
      excludedInFirefly: a.attributes.include_net_worth === false,
      suggestedKind: defaultKind({ id: a.id, currency }),
    };
  }

  private recordFailureHealth(error: string) {
    const previous = this.health();
    kvSet(this.db, KV_HEALTH, {
      generatedAt: new Date().toISOString(),
      checks: [
        { id: 'firefly_sync', severity: 'error', params: { error } },
        ...previous.checks.filter((c) => c.id !== 'firefly_sync'),
      ],
    } satisfies HealthReport);
  }
}

/** Error text that is safe to show in the UI (no URLs, hosts or tokens). */
export function publicError(err: unknown): string {
  if (err instanceof UpstreamError) return err.message;
  if (err instanceof SyncNotConfiguredError) return 'firefly: not_configured';
  return 'internal_error';
}

function stripTransactions(groups: FireflyTransactionGroup[]): FireflyTransactionGroup[] {
  return groups.map((g) => ({
    id: g.id,
    attributes: {
      transactions: (g.attributes?.transactions ?? []).map((j) => ({
        date: j.date,
        type: j.type,
        amount: j.amount,
        currency_code: j.currency_code,
        foreign_amount: j.foreign_amount,
        foreign_currency_code: j.foreign_currency_code,
        category_name: j.category_name,
        tags: j.tags,
        description: j.description,
        source_name: j.source_name,
        destination_name: j.destination_name,
      })),
    },
  }));
}

function stripAccounts(accounts: FireflyAccount[]): FireflyAccount[] {
  return accounts.map((a) => ({
    id: a.id,
    attributes: {
      name: a.attributes.name,
      type: a.attributes.type,
      currency_code: a.attributes.currency_code,
      current_balance: a.attributes.current_balance,
      include_net_worth: a.attributes.include_net_worth,
      notes: a.attributes.notes,
    },
  }));
}

function generateRangeDates(from: string, to: string): string[] {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const days = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000) + 1;
  if (days <= 0) return [];
  if (days <= 45) {
    const out: string[] = [];
    for (let i = 0; i < days; i++) {
      out.push(localDateKey(new Date(fy, fm - 1, fd + i)));
    }
    return out;
  }
  const out: string[] = [];
  for (let d = new Date(fy, fm, 0); localDateKey(d) <= to; d = new Date(d.getFullYear(), d.getMonth() + 2, 0)) {
    const k = localDateKey(d);
    if (k >= from) out.push(k);
  }
  if (out[out.length - 1] !== to) out.push(to);
  return out;
}
