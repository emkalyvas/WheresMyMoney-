import fs from 'node:fs';
import path from 'node:path';
import type { StatisticsPayload } from '@wmm/shared';
import { describe, expect, it } from 'vitest';
import { calculate } from '../src/calc';
import { buildSyntheticFirefly, expectSuperset, syntheticSettings } from './helpers';

/**
 * The golden files were produced by the v1 calculator (see fixtures/make-golden.cjs).
 * v2 must reproduce every v1 field, because external clients read them.
 *
 * Intentional divergence from v1: annual projections pro-rate by elapsed fractional
 * months `(month - 1) + day / daysInMonth` instead of whole `month` (so December
 * projects through month-end instead of dividing by 12/12). On month-end dates the
 * two formulas are identical.
 */
const CASES = ['mid-year', 'early-january', 'month-end-backfill'];

type GoldenFile = {
  now: string;
  until: string;
  output: Pick<StatisticsPayload, 'surplus' | 'yearOverYear'> & Record<string, unknown>;
};

function withProratedProjections(golden: GoldenFile) {
  const now = new Date(golden.now);
  const month = now.getMonth() + 1;
  const daysInMonth = new Date(now.getFullYear(), month, 0).getDate();
  const elapsedMonths = month - 1 + now.getDate() / daysInMonth;
  const yoy = golden.output.yearOverYear;
  const sur = golden.output.surplus;
  const projectedIncome = (yoy.incomeThisYear / elapsedMonths) * 12;
  const projectedExpenses = (yoy.expensesThisYear / elapsedMonths) * 12;
  const projectedSurplus = projectedIncome - projectedExpenses;
  const difference = projectedSurplus - sur.previousYear;
  return {
    ...golden.output,
    surplus: {
      ...sur,
      projectedThisYear: projectedSurplus,
      difference,
      growthPercent: sur.previousYear !== 0 ? (difference / Math.abs(sur.previousYear)) * 100 : null,
    },
    yearOverYear: {
      ...yoy,
      projectedIncomeThisYear: projectedIncome,
      incomeGrowthPercent: yoy.incomePreviousYear > 0 ? ((projectedIncome - yoy.incomePreviousYear) / yoy.incomePreviousYear) * 100 : null,
      projectedExpensesThisYear: projectedExpenses,
      expensesGrowthPercent: yoy.expensesPreviousYear > 0 ? ((projectedExpenses - yoy.expensesPreviousYear) / yoy.expensesPreviousYear) * 100 : null,
    },
  };
}

describe('calculator matches v1 output', () => {
  for (const name of CASES) {
    it(name, () => {
      const golden = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, `fixtures/golden-${name}.json`), 'utf8'));
      const data = buildSyntheticFirefly({ until: golden.until });
      const { payload } = calculate({
        transactions: data.transactions,
        assetAccounts: [...data.assets, ...data.externalAssets],
        liabilityAccounts: data.liabilities,
        eurRates: new Map(Object.entries(data.eurRates)),
        now: new Date(golden.now),
        settings: syntheticSettings(),
      });
      expect(expectSuperset(payload, withProratedProjections(golden))).toEqual([]);
    });
  }
});

describe('annual year-over-year projections', () => {
  it('projects remaining days of December and converges to actual on Dec 31', () => {
    const data = buildSyntheticFirefly({ until: '2026-12' });
    const runAt = (day: number) =>
      calculate({
        transactions: data.transactions,
        assetAccounts: [...data.assets, ...data.externalAssets],
        liabilityAccounts: data.liabilities,
        eurRates: new Map(Object.entries(data.eurRates)),
        now: new Date(2026, 11, day, 15, 0),
        settings: syntheticSettings(),
      }).payload;

    const dec1 = runAt(1);
    const factorDec1 = 12 / (11 + 1 / 31);
    expect(dec1.yearOverYear.projectedIncomeThisYear).toBeCloseTo(dec1.yearOverYear.incomeThisYear * factorDec1, 6);
    expect(dec1.yearOverYear.projectedExpensesThisYear).toBeCloseTo(dec1.yearOverYear.expensesThisYear * factorDec1, 6);
    expect(dec1.yearOverYear.projectedIncomeThisYear).toBeGreaterThan(dec1.yearOverYear.incomeThisYear);
    expect(dec1.yearOverYear.projectedExpensesThisYear).toBeGreaterThan(dec1.yearOverYear.expensesThisYear);

    const dec15 = runAt(15);
    const factorDec15 = 12 / (11 + 15 / 31);
    expect(dec15.yearOverYear.projectedIncomeThisYear).toBeCloseTo(dec15.yearOverYear.incomeThisYear * factorDec15, 6);

    const dec31 = runAt(31);
    expect(dec31.yearOverYear.projectedIncomeThisYear).toBeCloseTo(dec31.yearOverYear.incomeThisYear, 6);
    expect(dec31.yearOverYear.projectedExpensesThisYear).toBeCloseTo(dec31.yearOverYear.expensesThisYear, 6);
    expect(dec31.surplus.projectedThisYear).toBeCloseTo(dec31.surplus.thisYear, 6);
  });
});

describe('excluding the current month from averages', () => {
  it('averages only complete months', () => {
    const data = buildSyntheticFirefly({ until: '2026-09' });
    const input = {
      transactions: data.transactions,
      assetAccounts: [...data.assets, ...data.externalAssets],
      liabilityAccounts: data.liabilities,
      eurRates: new Map(Object.entries(data.eurRates)),
      now: new Date(2026, 8, 15, 10),
    };
    const v1 = calculate({ ...input, settings: syntheticSettings() }).payload;
    const v2 = calculate({ ...input, settings: syntheticSettings({ excludeCurrentMonthFromAverages: true }) }).payload;

    expect(v2.summary.totalMonths).toBe(v1.summary.totalMonths - 1);
    const complete = v1.monthlyData.slice(0, -1);
    const expectedMean = complete.reduce((s, m) => s + m.expenses, 0) / complete.length;
    expect(v2.summary.meanMonthlyExpenses).toBeCloseTo(expectedMean, 6);
    // Values that external clients read are unaffected by this option
    expect(v2.tax).toEqual(v1.tax);
    expect(v2.yearOverYear).toEqual(v1.yearOverYear);
  });
});
