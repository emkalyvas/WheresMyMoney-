import { describe, expect, it } from 'vitest';
import { calculate } from '../src/calc';
import { journalAmountEur, transactionCurrencies } from '../src/calc/util';
import type { FireflyJournal, FireflyTransactionGroup } from '../src/sources/firefly';
import { syntheticSettings } from './helpers';

function group(id: string, tx: Partial<FireflyJournal>): FireflyTransactionGroup {
  return {
    id,
    attributes: {
      transactions: [
        {
          date: '2026-11-15T12:00:00+02:00',
          type: 'withdrawal',
          amount: '100',
          currency_code: 'EUR',
          category_name: 'Food',
          tags: [],
          description: 'Test',
          source_name: 'Main Account',
          destination_name: 'Shop',
          ...tx,
        },
      ],
    },
  };
}

describe('journalAmountEur', () => {
  const rates = new Map([
    ['CZK', 0.04],
    ['USD', 0.92],
  ]);

  it('keeps EUR transactions untouched even when a foreign currency is attached', () => {
    expect(
      journalAmountEur(
        {
          date: '2026-11-15',
          type: 'withdrawal',
          amount: '20.50',
          currency_code: 'EUR',
          foreign_currency_code: 'CZK',
          foreign_amount: '500.00',
        },
        rates,
      ),
    ).toBe(20.5);
  });

  it('converts non-EUR transactions via eurRates', () => {
    expect(
      journalAmountEur(
        {
          date: '2026-11-15',
          type: 'withdrawal',
          amount: '3397',
          currency_code: 'CZK',
        },
        rates,
      ),
    ).toBeCloseTo(135.88, 6);
  });

  it('prefers exact EUR foreign_amount over spot FX when present on a non-EUR split', () => {
    expect(
      journalAmountEur(
        {
          date: '2026-11-15',
          type: 'withdrawal',
          amount: '500',
          currency_code: 'CZK',
          foreign_currency_code: 'EUR',
          foreign_amount: '20.75',
        },
        rates,
      ),
    ).toBe(20.75);
  });

  it('ignores non-EUR foreign_amount and converts via native currency rate', () => {
    expect(
      journalAmountEur(
        {
          date: '2026-11-15',
          type: 'withdrawal',
          amount: '500',
          currency_code: 'CZK',
          foreign_currency_code: 'USD',
          foreign_amount: '22',
        },
        rates,
      ),
    ).toBeCloseTo(20, 6);
  });

  it('falls back to raw amount when no rate is available', () => {
    expect(
      journalAmountEur(
        {
          date: '2026-11-15',
          type: 'withdrawal',
          amount: '100',
          currency_code: 'PLN',
        },
        rates,
      ),
    ).toBe(100);
  });
});

describe('transactionCurrencies', () => {
  it('collects non-EUR currencies from active non-transfer transactions that lack EUR foreign_amount', () => {
    const groups = [
      group('1', { currency_code: 'EUR', amount: '50' }),
      group('2', { currency_code: 'CZK', amount: '500', source_name: 'Revolut CZK' }),
      group('3', { currency_code: 'GBP', amount: '40', foreign_currency_code: 'EUR', foreign_amount: '47' }),
      group('4', { type: 'transfer', currency_code: 'CHF', amount: '100', source_name: 'Revolut EUR', destination_name: 'Revolut CHF' }),
      group('5', { currency_code: 'HUF', amount: '5000', source_name: 'Ignored Wallet' }),
      group('6', { type: 'deposit', currency_code: 'usd', amount: '200', destination_name: 'USD Account' }),
    ];
    const ignored = new Set(['ignored wallet']);
    expect(transactionCurrencies(groups, ignored)).toEqual(['CZK', 'USD']);
  });
});

describe('calculate with foreign-currency transactions', () => {
  it('converts foreign-currency expenses, income, and tax amounts to EUR and ignores conversions', () => {
    const settings = syntheticSettings({ startDate: '2026-10-01' });
    const eurRates = new Map([
      ['CZK', 0.04],
      ['USD', 0.9],
    ]);
    const transactions: FireflyTransactionGroup[] = [
      // EUR -> CZK conversion recorded as a transfer (must be excluded)
      group('1', {
        date: '2026-11-10T10:00:00+02:00',
        type: 'transfer',
        amount: '200',
        currency_code: 'EUR',
        foreign_amount: '5000',
        foreign_currency_code: 'CZK',
        source_name: 'Revolut EUR',
        destination_name: 'Revolut CZK',
      }),
      // CZK withdrawal (converted via eurRates: 2500 * 0.04 = 100 EUR)
      group('2', {
        date: '2026-11-11T12:00:00+02:00',
        type: 'withdrawal',
        amount: '2500',
        currency_code: 'CZK',
        category_name: 'Museums',
        source_name: 'Revolut CZK',
      }),
      // CZK withdrawal with explicit EUR foreign_amount (uses exact 42.50 EUR)
      group('3', {
        date: '2026-11-12T12:00:00+02:00',
        type: 'withdrawal',
        amount: '1000',
        currency_code: 'CZK',
        foreign_currency_code: 'EUR',
        foreign_amount: '42.50',
        category_name: 'Food',
        source_name: 'Revolut CZK',
      }),
      // EUR withdrawal paid in CZK (keeps exact 30 EUR)
      group('4', {
        date: '2026-11-13T12:00:00+02:00',
        type: 'withdrawal',
        amount: '30',
        currency_code: 'EUR',
        foreign_currency_code: 'CZK',
        foreign_amount: '750',
        category_name: 'Food',
        source_name: 'Revolut EUR',
      }),
      // USD company deposit (1000 * 0.9 = 900 EUR, No VAT)
      group('5', {
        date: '2026-11-14T12:00:00+02:00',
        type: 'deposit',
        amount: '1000',
        currency_code: 'USD',
        category_name: 'Consulting',
        tags: ['Acme', 'No VAT'],
        source_name: 'US Client',
        destination_name: 'USD Account',
      }),
    ];

    const { payload } = calculate({
      transactions,
      assetAccounts: [
        { id: '1', attributes: { name: 'Revolut EUR', type: 'asset', currency_code: 'EUR', current_balance: '1000', include_net_worth: true } },
        { id: '2', attributes: { name: 'Revolut CZK', type: 'asset', currency_code: 'CZK', current_balance: '0', include_net_worth: true } },
        { id: '3', attributes: { name: 'USD Account', type: 'asset', currency_code: 'USD', current_balance: '1000', include_net_worth: true } },
      ],
      liabilityAccounts: [],
      eurRates,
      now: new Date(2026, 11, 1, 12), // 2026-12-01
      settings,
    });

    const nov = payload.monthlyData.find((m) => m.month === '2026-11')!;
    expect(nov.expenses).toBeCloseTo(172.5, 6); // 100 + 42.5 + 30
    expect(nov.income).toBeCloseTo(900, 6);
    expect(payload.monthOverMonth.expensesPreviousMonth).toBeCloseTo(172.5, 6);
    expect(payload.categories.expenses.find((c) => c.name === 'Museums')!.total).toBeCloseTo(100, 6);
    expect(payload.categories.expenses.find((c) => c.name === 'Food')!.total).toBeCloseTo(72.5, 6);
    expect(payload.tax.revenue!.gross).toBeCloseTo(900, 6);
  });
});
