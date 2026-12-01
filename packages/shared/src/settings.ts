import { z } from 'zod';

/**
 * Application settings. Everything that used to live in `.env` lives here,
 * except secrets (tokens, API keys, passwords) which are stored encrypted in a
 * separate table and never returned by the API — see SECRET_KEYS below.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM');
const rate = z.number().min(0).max(1);

export const ACCOUNT_KINDS = ['cash', 'investment', 'crypto'] as const;
export const accountKindSchema = z.enum(ACCOUNT_KINDS);
export type AccountKind = z.infer<typeof accountKindSchema>;

export const generalSettingsSchema = z.object({
  startDate: isoDate.default('2024-01-01'),
  timezone: z.string().min(1).default('UTC'),
  locale: z.string().min(2).default('en-GB'),
  syncIntervalMinutes: z.number().int().min(5).max(1440).default(15),
  /** Exclude the current (incomplete) month from monthly means and medians. */
  excludeCurrentMonthFromAverages: z.boolean().default(true),
});

export const fireflySettingsSchema = z.object({
  url: z
    .string()
    .trim()
    .refine((v) => v === '' || /^https?:\/\/[^\s]+$/i.test(v), 'Must start with http:// or https://')
    .transform((v) => v.replace(/\/+$/, ''))
    .default(''),
});

export const trading212AccountSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{6,32}$/),
  name: z.string().trim().max(60).default(''),
  env: z.enum(['live', 'demo']).default('live'),
});
export type Trading212Account = z.infer<typeof trading212AccountSchema>;

export const trading212SettingsSchema = z.object({
  accounts: z.array(trading212AccountSchema).max(10).default([]),
});

export const etoroAccountSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{6,32}$/),
  name: z.string().trim().max(60).default(''),
  env: z.enum(['real', 'demo']).default('real'),
});
export type EtoroAccount = z.infer<typeof etoroAccountSchema>;

export const etoroSettingsSchema = z.object({
  accounts: z.array(etoroAccountSchema).max(10).default([]),
});

export const ibkrAccountSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{6,32}$/),
  name: z.string().trim().max(60).default(''),
  /** Numeric ID of the Activity Flex Query (shown next to the query in the Client Portal). */
  queryId: z.string().trim().regex(/^\d{1,12}$/, 'The Flex Query ID is a number').or(z.literal('')).default(''),
  /** Flex statements are end-of-day and slow to generate, so they are fetched at most this often. */
  refreshHours: z.number().int().min(1).max(24).default(6),
});
export type IbkrAccount = z.infer<typeof ibkrAccountSchema>;

export const ibkrSettingsSchema = z.object({
  accounts: z.array(ibkrAccountSchema).max(10).default([]),
});

/** Brokers that contribute holdings and cash next to Firefly III. */
export const BROKERS = ['trading212', 'etoro', 'ibkr'] as const;
export type Broker = (typeof BROKERS)[number];

export const accountRuleSchema = z.object({
  include: z.boolean().default(true),
  kind: accountKindSchema.optional(),
});
export type AccountRule = z.infer<typeof accountRuleSchema>;

export const accountsSettingsSchema = z.object({
  /** Keyed by account name (Firefly transactions reference accounts by name). */
  rules: z.record(z.string(), accountRuleSchema).default({}),
});

export const fxSettingsSchema = z.object({
  fiatProvider: z.enum(['open-er-api', 'none']).default('open-er-api'),
  cryptoProvider: z.enum(['binance', 'none']).default('binance'),
});

export const grOeSettingsSchema = z.object({
  companyTag: z.string().trim().default(''),
  vatTagPrefix: z.string().trim().default('ΦΠΑ'),
  noVatTag: z.string().trim().default('No VAT'),
  defaultVat: z.number().min(0).max(100).default(24),
  vatPaidTags: z.array(z.string().trim().min(1)).default([]),
  incomeTaxRate: rate.default(0.22),
  businessTax: z.number().min(0).default(800),
  advanceTaxRate: rate.default(0.4),
  /** Name of the liability account holding the previous year's advance tax; `{year}` is replaced. */
  advanceTaxAccountPattern: z.string().trim().default('Φόρος Εισοδήματος {year}'),
  /** Keyword in that account's notes, followed by `: <amount>`. */
  advanceTaxNotesKeyword: z.string().trim().default('Προκαταβολή'),
});
export type GrOeSettings = z.infer<typeof grOeSettingsSchema>;

export const TAX_MODULES = ['none', 'gr_oe'] as const;
/**
 * VAT amounts in the cash flow, using the VAT rules of the tax settings
 * (no-VAT tag → 0 %, "<prefix> <rate>" tag → that rate, otherwise the default rate).
 */
export const CASHFLOW_VAT_SCOPES = ['off', 'company', 'all'] as const;
export const cashflowVatSettingsSchema = z.object({
  scope: z.enum(CASHFLOW_VAT_SCOPES).default('off'),
  /** Categories that never contain VAT (e.g. rent, salary, taxes); counted at 0 %. */
  excludedCategories: z.array(z.string().trim().min(1).max(120)).max(200).default([]),
});

export const taxSettingsSchema = z.object({
  module: z.enum(TAX_MODULES).default('none'),
  grOe: grOeSettingsSchema.prefault({}),
  cashflowVat: cashflowVatSettingsSchema.prefault({}),
});

export const planningSettingsSchema = z.object({
  targetAssetGoal: z.number().min(0).default(1_000_000),
  investmentGrowthRate: z.number().min(-0.5).max(1).default(0.07),
  safeWithdrawalRate: z.number().min(0.001).max(0.2).default(0.04),
  monthlyInvestmentAmount: z.number().min(0).default(500),
  horizonYears: z.number().int().min(1).max(80).default(30),
});

export const REPORT_PAGES = ['overview', 'cashflow', 'networth', 'statistics', 'tax', 'planning'] as const;
export const reportPageSchema = z.enum(REPORT_PAGES);
export type ReportPage = z.infer<typeof reportPageSchema>;

export const REPORT_PERIOD_KINDS = [
  'all',
  'last_month',
  'month_to_date',
  'last_year',
  'year_to_date',
  'past_months',
  'custom',
] as const;
export const reportPeriodKindSchema = z.enum(REPORT_PERIOD_KINDS);
export type ReportPeriodKind = z.infer<typeof reportPeriodKindSchema>;

export const reportPeriodSchema = z
  .object({
    kind: reportPeriodKindSchema.default('all'),
    /** Number of months when kind === 'past_months' (1..120). */
    months: z.number().int().min(1).max(120).default(3),
    /** Inclusive YYYY-MM-DD bounds when kind === 'custom'. */
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .refine((p) => p.kind !== 'custom' || (!!p.from && !!p.to && p.from <= p.to), 'Invalid custom date range');
export type ReportPeriod = z.infer<typeof reportPeriodSchema>;

function formatLocalIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Resolves a report period preset into an inclusive `[from, to]` YYYY-MM-DD date range,
 * or `null` when `kind === 'all'` (full dataset).
 */
export function resolveReportPeriod(
  period: Pick<ReportPeriod, 'kind' | 'months' | 'from' | 'to'>,
  now = new Date(),
): { from: string; to: string } | null {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();

  switch (period.kind) {
    case 'all':
      return null;
    case 'last_month':
      return {
        from: formatLocalIso(new Date(y, m - 1, 1)),
        to: formatLocalIso(new Date(y, m, 0)),
      };
    case 'month_to_date':
      return {
        from: formatLocalIso(new Date(y, m, 1)),
        to: formatLocalIso(now),
      };
    case 'last_year':
      return {
        from: `${y - 1}-01-01`,
        to: `${y - 1}-12-31`,
      };
    case 'year_to_date':
      return {
        from: `${y}-01-01`,
        to: formatLocalIso(now),
      };
    case 'past_months': {
      const n = Math.max(1, Math.min(120, Math.round(period.months ?? 3)));
      const targetYear = new Date(y, m - n, 1).getFullYear();
      const targetMonth = new Date(y, m - n, 1).getMonth();
      const maxDay = new Date(targetYear, targetMonth + 1, 0).getDate();
      const fromDate = new Date(targetYear, targetMonth, Math.min(d, maxDay));
      return {
        from: formatLocalIso(fromDate),
        to: formatLocalIso(now),
      };
    }
    case 'custom':
      if (!period.from || !period.to || period.from > period.to) return null;
      return { from: period.from, to: period.to };
  }
}

export const reportsSettingsSchema = z.object({
  scheduleEnabled: z.boolean().default(false),
  dayOfMonth: z.number().int().min(1).max(28).default(1),
  time: hhmm.default('08:00'),
  recipients: z.array(z.email()).max(20).default([]),
  redactAccountNames: z.boolean().default(false),
  pages: z.array(reportPageSchema).min(1).max(REPORT_PAGES.length).default([...REPORT_PAGES]),
  defaultPeriod: reportPeriodSchema.prefault({}),
  smtp: z
    .object({
      host: z.string().trim().default(''),
      port: z.number().int().min(1).max(65535).default(587),
      secure: z.boolean().default(false),
      user: z.string().trim().default(''),
      from: z.string().trim().default(''),
    })
    .prefault({}),
});

export const securitySettingsSchema = z.object({
  sessionDays: z.number().int().min(1).max(365).default(30),
  privacyModeDefault: z.boolean().default(false),
});

export const appearanceSettingsSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  language: z.enum(['en']).default('en'),
});

export const settingsSchema = z.object({
  general: generalSettingsSchema.prefault({}),
  firefly: fireflySettingsSchema.prefault({}),
  trading212: trading212SettingsSchema.prefault({}),
  etoro: etoroSettingsSchema.prefault({}),
  ibkr: ibkrSettingsSchema.prefault({}),
  accounts: accountsSettingsSchema.prefault({}),
  fx: fxSettingsSchema.prefault({}),
  tax: taxSettingsSchema.prefault({}),
  planning: planningSettingsSchema.prefault({}),
  reports: reportsSettingsSchema.prefault({}),
  security: securitySettingsSchema.prefault({}),
  appearance: appearanceSettingsSchema.prefault({}),
});

export type Settings = z.infer<typeof settingsSchema>;
export type SettingsSection = keyof Settings;
export const SETTINGS_SECTIONS = Object.keys(settingsSchema.shape) as SettingsSection[];

export const sectionSchemas: { [K in SettingsSection]: z.ZodType<Settings[K]> } = settingsSchema.shape as never;

export function defaultSettings(): Settings {
  return settingsSchema.parse({});
}

// ---------------------------------------------------------------------------
// Secrets
// ---------------------------------------------------------------------------

/** Secret keys are flat strings. Broker secrets are per account id. */
export const secretKeySchema = z
  .string()
  .regex(
    /^(firefly\.token|smtp\.pass|trading212\.[a-z0-9]{6,32}\.(apiKey|apiSecret)|etoro\.[a-z0-9]{6,32}\.(apiKey|userKey)|ibkr\.[a-z0-9]{6,32}\.token)$/,
  );
export type SecretKey = z.infer<typeof secretKeySchema>;

export interface SecretStatus {
  set: boolean;
  /** Last 4 characters, only for values long enough not to give the secret away. */
  hint?: string;
  updatedAt?: string;
}

export interface SettingsResponse {
  settings: Settings;
  secrets: Record<string, SecretStatus>;
  importedFromEnv: boolean;
}

export const settingsPatchSchema = z.object({
  section: z.enum(SETTINGS_SECTIONS as [SettingsSection, ...SettingsSection[]]).optional(),
  value: z.unknown().optional(),
  /** New secret values; `null` clears a secret; omitted keys are left untouched. */
  secrets: z.record(secretKeySchema, z.string().max(4096).nullable()).optional(),
});
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

export const passwordSchema = z.string().min(10, 'Use at least 10 characters').max(256);
