import { randomId } from '../../lib/randomId';
import { addDays } from './planner';

/**
 * Personal finance store behind the Money section: accounts and balance
 * snapshots, an imported transaction ledger with categorization rules, monthly
 * budgets, subscriptions and contracts, investment holdings, savings goals and
 * tax-relevant items.
 *
 * Bank data arrives as statement files (CSV or CAMT.053); no banking
 * credentials are ever stored. Everything derived — balances, net worth,
 * budget status, detected subscriptions, cancellation deadlines, portfolio
 * drift, goal forecasts — is computed from the records, never stored.
 */

export const FINANCE_NAMESPACE = 'finance';
export const FINANCE_SCHEMA = 'modulo.workspace.finance';

// ── Types ──────────────────────────────────────────────────────────────────

export const ACCOUNT_KINDS = ['Checking', 'Savings', 'Credit card', 'Cash', 'Brokerage', 'Loan', 'Mortgage', 'Property', 'Vehicle', 'Other asset', 'Other liability'] as const;
export type AccountKind = typeof ACCOUNT_KINDS[number];
export type AccountGroup = 'Cash' | 'Investments' | 'Other assets' | 'Debts';
export const ACCOUNT_GROUPS: readonly AccountGroup[] = ['Cash', 'Investments', 'Other assets', 'Debts'];

export interface Account {
  id: string;
  name: string;
  kind: AccountKind;
  institution?: string;
  /** IBAN tail or another non-secret reference. */
  reference?: string;
  currency: string;
  /** Balance before the first imported transaction, used when no snapshot exists. */
  openingBalance: number;
  /** Set while the opening balance is a guess or not known; a recorded balance overrides it. */
  balanceStatus?: 'estimated' | 'unknown';
  archived: boolean;
  /** Live connection to the bank (Enable Banking), when linked. */
  bankLink?: BankLink;
}

/** Which bank account (Enable Banking account uid) feeds this account, and until when access was approved. */
export interface BankLink {
  sessionId: string;
  accountUid: string;
  aspspName: string;
  aspspCountry: string;
  iban?: string;
  validUntil?: string;
  linkedAt: string;
  lastSyncedAt?: string;
}

export interface BalanceSnapshot { id: string; accountId: string; date: string; amount: number; source: 'manual' | 'import'; }

export const CATEGORY_KINDS = ['Expense', 'Income', 'Transfer'] as const;
export type CategoryKind = typeof CATEGORY_KINDS[number];
export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
  /** Monthly limit for expense categories. */
  monthlyBudget?: number;
  /** Carry unspent (or overspent) budget into the next month. */
  rollover: boolean;
}

export const TAX_CATEGORIES = [
  'Handwerkerleistungen (§35a)',
  'Haushaltsnahe Dienstleistungen (§35a)',
  'Spenden',
  'Vorsorgeaufwendungen',
  'Krankheitskosten',
  'Werbungskosten',
  'Kinderbetreuung',
  'Other',
] as const;
export type TaxCategory = typeof TAX_CATEGORIES[number];

export interface Transaction {
  id: string;
  accountId: string;
  date: string;
  /** Signed, in the account currency: negative is money out. */
  amount: number;
  counterparty: string;
  purpose: string;
  categoryId?: string;
  /** `manual` categories are never overwritten by rules. */
  categorySource?: 'rule' | 'manual';
  /** Deduplication key from the statement line. */
  hash: string;
  batchId?: string;
  business: boolean;
  taxCategory?: TaxCategory;
  /** Paperless document ids of receipts. */
  receiptIds: number[];
  /** Notes with a photographed receipt, filed from the inbox. */
  receiptNoteIds?: number[];
  note?: string;
  /** Set once the transaction was booked into the EÜR expense ledger. */
  euerExpenseId?: string;
}

const positiveIds = (value: unknown): number[] => Array.isArray(value) ? [...new Set(value.filter((id): id is number => Number.isInteger(id) && id > 0))] : [];
export const receiptCount = (tx: Transaction): number => tx.receiptIds.length + (tx.receiptNoteIds?.length ?? 0);

export const RULE_FIELDS = ['any', 'counterparty', 'purpose'] as const;
export type RuleField = typeof RULE_FIELDS[number];
export interface CategoryRule {
  id: string;
  /** Case-insensitive text the field must contain. */
  pattern: string;
  field: RuleField;
  categoryId?: string;
  business?: boolean;
  taxCategory?: TaxCategory;
}

export interface ImportBatch { id: string; accountId: string; fileName: string; format: 'CSV' | 'CAMT.053' | 'Bank sync'; importedAt: string; added: number; skipped: number; }

export const RECURRING_KINDS = ['Subscription', 'Contract', 'Insurance', 'Utility', 'Membership', 'Other'] as const;
export type RecurringKind = typeof RECURRING_KINDS[number];
export const INTERVALS = ['Weekly', 'Every 4 weeks', 'Monthly', 'Quarterly', 'Half-yearly', 'Yearly'] as const;
export type Interval = typeof INTERVALS[number];
export const NOTICE_UNITS = ['days', 'weeks', 'months'] as const;
export type NoticeUnit = typeof NOTICE_UNITS[number];

export interface RecurringItem {
  id: string;
  name: string;
  kind: RecurringKind;
  provider?: string;
  /** Cost per interval, positive. */
  amount: number;
  interval: Interval;
  /** Text in a transaction's counterparty or purpose that identifies its payments. */
  match?: string;
  categoryId?: string;
  startDate?: string;
  /** End of the current (or first) contract term. */
  termEnd?: string;
  /** Months the contract renews by when not cancelled; 0 = ends at term end. */
  renewalMonths: number;
  noticeValue?: number;
  noticeUnit: NoticeUnit;
  cancelledOn?: string;
  policyNumber?: string;
  notes?: string;
}

/** Money that should arrive regularly: salary, benefits, maintenance. */
export interface IncomeSource {
  id: string;
  name: string;
  amount: number;
  interval: Interval;
  /** Text in a transaction's counterparty or purpose that identifies its payments. */
  match?: string;
  /** First expected payment, used until one is found in the ledger. */
  startDate?: string;
  /** Last day the approval or contract covers; nothing is expected after it. */
  approvedUntil?: string;
  /** Days before `approvedUntil` to remind about renewing. */
  remindDays: number;
  endedOn?: string;
  notes?: string;
}

/** A bill entered by hand. Returned debits are found in the ledger instead. */
export interface OpenPayment { id: string; name: string; amount: number; dueDate?: string; paidOn?: string; notes?: string; }

export const ASSET_CLASSES = ['Equity', 'Bonds', 'Cash', 'Real estate', 'Commodities', 'Crypto', 'Other'] as const;
export type AssetClass = typeof ASSET_CLASSES[number];
export interface PricePoint { date: string; price: number; }
export interface Holding {
  id: string;
  name: string;
  symbol?: string;
  isin?: string;
  assetClass: AssetClass;
  accountId?: string;
  quantity: number;
  /** Total amount paid for the current quantity. */
  costBasis: number;
  prices: PricePoint[];
  /** Target share of the portfolio, in percent. */
  targetPercent?: number;
}

/** Freistellungsauftrag: the part of the Sparerpauschbetrag given to one institution. */
export interface TaxAllowance { id: string; year: number; institution: string; amount: number; }

export interface SavingsGoal {
  id: string;
  name: string;
  target: number;
  /** Saved so far, when no account is linked. */
  saved: number;
  /** Use this account's balance as the saved amount. */
  accountId?: string;
  monthlyContribution: number;
  deadline?: string;
  /** Wishlist & Purchases record this goal saves for. */
  wishlistId?: string;
  done: boolean;
}

export interface FinanceSettings {
  currency: string;
  /** Blur amounts on screen. */
  hideAmounts: boolean;
  /** Sparerpauschbetrag: 1000 single, 2000 joint. */
  allowanceLimit: number;
}

export interface FinanceData {
  version: 1;
  accounts: Account[];
  balances: BalanceSnapshot[];
  transactions: Transaction[];
  categories: Category[];
  rules: CategoryRule[];
  imports: ImportBatch[];
  recurring: RecurringItem[];
  /** Detected-subscription keys the user dismissed. */
  dismissedRecurring: string[];
  incomes: IncomeSource[];
  openPayments: OpenPayment[];
  /** Keys of returned debits that were paid another way. */
  settledReturns: string[];
  dismissedAlerts: string[];
  holdings: Holding[];
  allowances: TaxAllowance[];
  goals: SavingsGoal[];
  settings: FinanceSettings;
}

export type FinanceIdPrefix = 'acct' | 'bal' | 'tx' | 'cat' | 'rule' | 'batch' | 'rec' | 'hold' | 'allow' | 'goal' | 'exp' | 'inc' | 'open';
export const newFinanceId = (prefix: FinanceIdPrefix): string => `${prefix}-${randomId()}`;

const DEFAULT_CATEGORY_NAMES: Array<[string, CategoryKind]> = [
  ['Housing', 'Expense'], ['Utilities', 'Expense'], ['Groceries', 'Expense'], ['Eating out', 'Expense'], ['Transport', 'Expense'],
  ['Insurance', 'Expense'], ['Health', 'Expense'], ['Subscriptions', 'Expense'], ['Shopping', 'Expense'], ['Leisure', 'Expense'],
  ['Travel', 'Expense'], ['Education', 'Expense'], ['Gifts & donations', 'Expense'], ['Fees & taxes', 'Expense'], ['Other expenses', 'Expense'],
  ['Salary', 'Income'], ['Freelance income', 'Income'], ['Other income', 'Income'],
  ['Transfers & savings', 'Transfer'],
];

export const defaultCategories = (): Category[] => DEFAULT_CATEGORY_NAMES.map(([name, kind]) => ({
  id: `cat-${name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, '')}`, name, kind, rollover: false,
}));

export const defaultFinanceSettings = (): FinanceSettings => ({ currency: 'EUR', hideAmounts: false, allowanceLimit: 1000 });

export const emptyFinance = (): FinanceData => ({
  version: 1, accounts: [], balances: [], transactions: [], categories: defaultCategories(), rules: [], imports: [],
  recurring: [], dismissedRecurring: [], incomes: [], openPayments: [], settledReturns: [], dismissedAlerts: [], holdings: [], allowances: [], goals: [], settings: defaultFinanceSettings(),
});

// ── Parsing ────────────────────────────────────────────────────────────────

const object = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.map(object) : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const optionalText = (value: unknown): string | undefined => text(value).trim() || undefined;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const date = (value: unknown): string => DATE.test(text(value)) ? text(value) : '';
const optionalDate = (value: unknown): string | undefined => date(value) || undefined;
const finite = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};
const oneOf = <T extends string>(options: readonly T[], value: unknown, fallback: T): T => options.includes(value as T) ? value as T : fallback;
const optionalOneOf = <T extends string>(options: readonly T[], value: unknown): T | undefined => options.includes(value as T) ? value as T : undefined;
const keys = (value: unknown): string[] => Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string' && key.length > 0) : [];
export const round2 = (value: number): number => Math.round(value * 100) / 100;

function parseBankLink(value: unknown): BankLink | undefined {
  const raw = object(value);
  if (!text(raw.sessionId) || !text(raw.accountUid) || !text(raw.aspspName)) return undefined;
  return {
    sessionId: text(raw.sessionId), accountUid: text(raw.accountUid), aspspName: text(raw.aspspName), aspspCountry: text(raw.aspspCountry) || 'DE',
    iban: optionalText(raw.iban), validUntil: optionalText(raw.validUntil), linkedAt: text(raw.linkedAt), lastSyncedAt: optionalText(raw.lastSyncedAt),
  };
}

export function parseFinance(value: unknown): FinanceData {
  const raw = object(value);
  if (!Object.keys(raw).length) return emptyFinance();
  const accounts: Account[] = list(raw.accounts).filter((item) => text(item.id) && text(item.name).trim()).map((item) => ({
    id: text(item.id), name: text(item.name).trim(), kind: oneOf(ACCOUNT_KINDS, item.kind, 'Checking'),
    institution: optionalText(item.institution), reference: optionalText(item.reference),
    currency: (optionalText(item.currency) ?? 'EUR').toUpperCase(), openingBalance: finite(item.openingBalance) ?? 0, archived: item.archived === true,
    balanceStatus: optionalOneOf(['estimated', 'unknown'] as const, item.balanceStatus),
    bankLink: parseBankLink(item.bankLink),
  }));
  const accountIds = new Set(accounts.map((account) => account.id));
  const categories: Category[] = Array.isArray(raw.categories)
    ? list(raw.categories).filter((item) => text(item.id) && text(item.name).trim()).map((item) => {
      const budget = finite(item.monthlyBudget);
      return { id: text(item.id), name: text(item.name).trim(), kind: oneOf(CATEGORY_KINDS, item.kind, 'Expense'), monthlyBudget: budget === undefined ? undefined : Math.max(0, budget), rollover: item.rollover === true };
    })
    : defaultCategories();
  const categoryIds = new Set(categories.map((category) => category.id));
  const categoryRef = (value: unknown) => categoryIds.has(text(value)) ? text(value) : undefined;
  const settings = object(raw.settings);
  return {
    version: 1,
    accounts,
    categories,
    balances: list(raw.balances).filter((item) => text(item.id) && accountIds.has(text(item.accountId)) && date(item.date) && finite(item.amount) !== undefined).map((item) => ({
      id: text(item.id), accountId: text(item.accountId), date: date(item.date), amount: finite(item.amount)!, source: item.source === 'import' ? 'import' : 'manual',
    })),
    transactions: list(raw.transactions).filter((item) => text(item.id) && accountIds.has(text(item.accountId)) && date(item.date) && finite(item.amount) !== undefined).map((item) => {
      const categoryId = categoryRef(item.categoryId);
      return {
        id: text(item.id), accountId: text(item.accountId), date: date(item.date), amount: finite(item.amount)!,
        counterparty: text(item.counterparty).trim(), purpose: text(item.purpose).trim(),
        categoryId, categorySource: categoryId ? (item.categorySource === 'manual' ? 'manual' : 'rule') : undefined,
        hash: text(item.hash), batchId: optionalText(item.batchId), business: item.business === true,
        taxCategory: optionalOneOf(TAX_CATEGORIES, item.taxCategory),
        receiptIds: positiveIds(item.receiptIds),
        ...(positiveIds(item.receiptNoteIds).length ? { receiptNoteIds: positiveIds(item.receiptNoteIds) } : {}),
        note: optionalText(item.note), euerExpenseId: optionalText(item.euerExpenseId),
      };
    }),
    rules: list(raw.rules).filter((item) => text(item.id) && text(item.pattern).trim()).map((item) => ({
      id: text(item.id), pattern: text(item.pattern).trim(), field: oneOf(RULE_FIELDS, item.field, 'any'),
      categoryId: categoryRef(item.categoryId), business: typeof item.business === 'boolean' ? item.business : undefined, taxCategory: optionalOneOf(TAX_CATEGORIES, item.taxCategory),
    })),
    imports: list(raw.imports).filter((item) => text(item.id) && accountIds.has(text(item.accountId))).map((item) => ({
      id: text(item.id), accountId: text(item.accountId), fileName: text(item.fileName), format: item.format === 'CAMT.053' || item.format === 'Bank sync' ? item.format : 'CSV',
      importedAt: text(item.importedAt), added: Math.max(0, finite(item.added) ?? 0), skipped: Math.max(0, finite(item.skipped) ?? 0),
    })),
    recurring: list(raw.recurring).filter((item) => text(item.id) && text(item.name).trim()).map((item) => ({
      id: text(item.id), name: text(item.name).trim(), kind: oneOf(RECURRING_KINDS, item.kind, 'Subscription'), provider: optionalText(item.provider),
      amount: Math.abs(finite(item.amount) ?? 0), interval: oneOf(INTERVALS, item.interval, 'Monthly'), match: optionalText(item.match),
      categoryId: categoryRef(item.categoryId), startDate: optionalDate(item.startDate), termEnd: optionalDate(item.termEnd),
      renewalMonths: Math.max(0, Math.round(finite(item.renewalMonths) ?? 0)),
      noticeValue: finite(item.noticeValue) === undefined ? undefined : Math.max(0, Math.round(finite(item.noticeValue)!)), noticeUnit: oneOf(NOTICE_UNITS, item.noticeUnit, 'months'),
      cancelledOn: optionalDate(item.cancelledOn), policyNumber: optionalText(item.policyNumber), notes: optionalText(item.notes),
    })),
    dismissedRecurring: keys(raw.dismissedRecurring),
    incomes: list(raw.incomes).filter((item) => text(item.id) && text(item.name).trim()).map((item) => ({
      id: text(item.id), name: text(item.name).trim(), amount: Math.abs(finite(item.amount) ?? 0), interval: oneOf(INTERVALS, item.interval, 'Monthly'), match: optionalText(item.match),
      startDate: optionalDate(item.startDate), approvedUntil: optionalDate(item.approvedUntil), remindDays: Math.max(0, Math.round(finite(item.remindDays) ?? 60)), endedOn: optionalDate(item.endedOn), notes: optionalText(item.notes),
    })),
    openPayments: list(raw.openPayments).filter((item) => text(item.id) && text(item.name).trim()).map((item) => ({
      id: text(item.id), name: text(item.name).trim(), amount: Math.abs(finite(item.amount) ?? 0), dueDate: optionalDate(item.dueDate), paidOn: optionalDate(item.paidOn), notes: optionalText(item.notes),
    })),
    settledReturns: keys(raw.settledReturns),
    dismissedAlerts: keys(raw.dismissedAlerts),
    holdings: list(raw.holdings).filter((item) => text(item.id) && text(item.name).trim()).map((item) => {
      const target = finite(item.targetPercent);
      return {
        id: text(item.id), name: text(item.name).trim(), symbol: optionalText(item.symbol), isin: optionalText(item.isin)?.toUpperCase(),
        assetClass: oneOf(ASSET_CLASSES, item.assetClass, 'Equity'), accountId: accountIds.has(text(item.accountId)) ? text(item.accountId) : undefined,
        quantity: Math.max(0, finite(item.quantity) ?? 0), costBasis: Math.max(0, finite(item.costBasis) ?? 0),
        prices: list(item.prices).filter((point) => date(point.date) && (finite(point.price) ?? -1) >= 0).map((point) => ({ date: date(point.date), price: finite(point.price)! })).sort((a, b) => a.date.localeCompare(b.date)),
        targetPercent: target === undefined ? undefined : Math.max(0, Math.min(100, target)),
      };
    }),
    allowances: list(raw.allowances).filter((item) => text(item.id) && text(item.institution).trim() && Number.isInteger(finite(item.year))).map((item) => ({
      id: text(item.id), year: finite(item.year)!, institution: text(item.institution).trim(), amount: Math.max(0, finite(item.amount) ?? 0),
    })),
    goals: list(raw.goals).filter((item) => text(item.id) && text(item.name).trim()).map((item) => ({
      id: text(item.id), name: text(item.name).trim(), target: Math.max(0, finite(item.target) ?? 0), saved: Math.max(0, finite(item.saved) ?? 0),
      accountId: accountIds.has(text(item.accountId)) ? text(item.accountId) : undefined, monthlyContribution: Math.max(0, finite(item.monthlyContribution) ?? 0),
      deadline: optionalDate(item.deadline), wishlistId: optionalText(item.wishlistId), done: item.done === true,
    })),
    settings: {
      currency: (optionalText(settings.currency) ?? 'EUR').toUpperCase(),
      hideAmounts: settings.hideAmounts === true,
      allowanceLimit: Math.max(0, finite(settings.allowanceLimit) ?? 1000),
    },
  };
}

// ── Dates ──────────────────────────────────────────────────────────────────

export const monthOf = (day: string): string => day.slice(0, 7);
export const monthStart = (month: string): string => `${month}-01`;
export function addMonths(day: string, months: number): string {
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = index % 12;
  const last = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(Math.min(dayOfMonth, last)).padStart(2, '0')}`;
}
export const monthEnd = (month: string): string => addDays(monthStart(addMonths(monthStart(month), 1).slice(0, 7)), -1);
export const shiftMonth = (month: string, delta: number): string => addMonths(monthStart(month), delta).slice(0, 7);
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

// ── Statement import ───────────────────────────────────────────────────────

export interface StatementRow { date: string; amount: number; counterparty: string; purpose: string; balance?: number; }
export interface StatementParse { rows: StatementRow[]; closingBalance?: { date: string; amount: number }; errors: string[]; }

/** "1.234,56", "-12,30", "12.30", "1,234.56", "12,30-", "€ 5" → number. */
export function parseAmount(raw: string): number | undefined {
  let value = raw.replace(/\u00a0/g, ' ').replace(/[€$£]|EUR|USD|CHF|GBP/gi, '').replace(/\s/g, '');
  if (!value) return undefined;
  let negative = false;
  if (/^\(.*\)$/.test(value)) { negative = true; value = value.slice(1, -1); }
  if (value.endsWith('-')) { negative = true; value = value.slice(0, -1); }
  if (value.startsWith('+')) value = value.slice(1);
  if (value.startsWith('-')) { negative = !negative; value = value.slice(1); }
  const comma = value.lastIndexOf(',');
  const dot = value.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) value = comma > dot ? value.replace(/\./g, '').replace(',', '.') : value.replace(/,/g, '');
  else if (comma >= 0) value = /^\d{1,3}(,\d{3})+$/.test(value) && !/,\d{1,2}$/.test(value) ? value.replace(/,/g, '') : value.replace(',', '.');
  else if (dot >= 0 && /^\d{1,3}(\.\d{3})+$/.test(value)) value = value.replace(/\./g, '');
  if (!/^\d+(\.\d+)?$/.test(value)) return undefined;
  const number = Number(value);
  return negative ? -number : number;
}

/** "31.12.2026", "31.12.26", "2026-12-31", "31/12/2026" → "2026-12-31". */
export function parseStatementDate(raw: string): string | undefined {
  const value = raw.trim();
  let match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  match = /^(\d{1,2})[./](\d{1,2})[./](\d{2}|\d{4})$/.exec(value);
  if (!match) return undefined;
  const year = match[3].length === 2 ? `20${match[3]}` : match[3];
  const month = match[2].padStart(2, '0');
  const day = match[1].padStart(2, '0');
  if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > 31) return undefined;
  return `${year}-${month}-${day}`;
}

/** RFC-4180-style CSV with the delimiter detected from the text (`;`, `,` or tab). */
export function parseCsv(textValue: string, delimiter?: string): string[][] {
  const source = textValue.replace(/^\uFEFF/, '');
  const sample = source.split(/\r?\n/).slice(0, 20).join('\n');
  const separator = delimiter ?? [';', '\t', ','].map((candidate) => ({ candidate, count: sample.split(candidate).length })).sort((a, b) => b.count - a.count)[0].candidate;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (char === separator) { row.push(cell.trim()); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      row.push(cell.trim()); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((item) => item.some((value) => value !== ''));
}

export interface CsvMapping {
  date: number;
  amount?: number;
  debit?: number;
  credit?: number;
  /** One column naming the other party. */
  counterparty?: number;
  /** Separate payer/payee columns: money out names the payee, money in the payer. */
  payer?: number;
  payee?: number;
  purpose?: number;
  balance?: number;
}

const norm = (value: string): string => value.toLowerCase()
  .replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u')
  .replace(/[^a-z]/g, '');
type MappingKey = Exclude<keyof CsvMapping, never>;
const SYNONYMS: Record<MappingKey, string[]> = {
  date: ['buchungstag', 'buchungsdatum', 'datum', 'bookingdate', 'date', 'transactiondate', 'buchung'],
  amount: ['betrag', 'betrageur', 'betragineur', 'umsatz', 'umsatzineur', 'amount', 'amounteur'],
  debit: ['soll', 'belastung', 'debit', 'ausgang'],
  credit: ['haben', 'gutschrift', 'credit', 'eingang'],
  counterparty: ['auftraggeberbeguenstigter', 'beguenstigterzahlungspflichtiger', 'beguenstigterauftraggeber', 'empfaengerauftraggeber', 'name', 'payee', 'counterparty', 'partnername', 'gegenkonto', 'zahlungsbeteiligter'],
  payee: ['zahlungsempfaengerin', 'zahlungsempfaenger', 'empfaenger', 'beguenstigter', 'glaeubiger', 'glaeubigerid'],
  payer: ['zahlungspflichtigerin', 'zahlungspflichtiger', 'zahlungspflichtige', 'auftraggeber'],
  purpose: ['verwendungszweck', 'purpose', 'reference', 'beschreibung', 'description', 'memo', 'buchungsdetails', 'paymentreference'],
  balance: ['saldo', 'kontostand', 'balance', 'saldonachbuchung'],
};

/** Guess column roles from a header row (German and English bank exports). Exact names win over prefixes. */
export function detectCsvMapping(header: string[]): CsvMapping | undefined {
  const used = new Set<number>();
  const find = (key: MappingKey): number => {
    const names = SYNONYMS[key].map(norm);
    const cells = header.map(norm);
    let index = cells.findIndex((cell, position) => !used.has(position) && names.includes(cell));
    if (index < 0) index = cells.findIndex((cell, position) => !used.has(position) && cell.length > 0 && names.some((name) => name.length > 5 && cell.startsWith(name)));
    if (index >= 0) used.add(index);
    return index;
  };
  const dateIndex = find('date');
  if (dateIndex < 0) return undefined;
  const amount = find('amount');
  const debit = amount < 0 ? find('debit') : -1;
  const credit = amount < 0 ? find('credit') : -1;
  if (amount < 0 && (debit < 0 || credit < 0)) return undefined;
  const counterparty = find('counterparty');
  const payee = counterparty < 0 ? find('payee') : -1;
  const payer = counterparty < 0 ? find('payer') : -1;
  const purpose = find('purpose');
  const balance = find('balance');
  const optional = (index: number) => index >= 0 ? index : undefined;
  return {
    date: dateIndex, amount: optional(amount), debit: optional(debit), credit: optional(credit), counterparty: optional(counterparty),
    payee: optional(payee), payer: optional(payer), purpose: optional(purpose), balance: optional(balance),
  };
}

export interface CsvPreview { headerRow: number; header: string[]; mapping?: CsvMapping; rows: string[][]; }

/** Find the header row below any bank preamble (account number, period, opening balance…). */
export function previewCsv(textValue: string): CsvPreview {
  const rows = parseCsv(textValue);
  const headerRow = rows.findIndex((row) => row.length >= 3 && detectCsvMapping(row) !== undefined);
  if (headerRow < 0) return { headerRow: -1, header: rows[0] ?? [], rows };
  return { headerRow, header: rows[headerRow], mapping: detectCsvMapping(rows[headerRow]), rows };
}

export function statementFromCsv(textValue: string, mappingOverride?: CsvMapping): StatementParse {
  const preview = previewCsv(textValue);
  const mapping = mappingOverride ?? preview.mapping;
  if (!mapping) return { rows: [], errors: ['No header row with a date and an amount column was found. Map the columns by hand.'] };
  const start = preview.headerRow >= 0 ? preview.headerRow + 1 : 1;
  const rows: StatementRow[] = [];
  const errors: string[] = [];
  for (const [offset, cells] of preview.rows.slice(start).entries()) {
    const cell = (index?: number) => index === undefined ? '' : cells[index] ?? '';
    const day = parseStatementDate(cell(mapping.date));
    let amount = mapping.amount !== undefined ? parseAmount(cell(mapping.amount)) : undefined;
    if (mapping.amount === undefined) {
      const debit = parseAmount(cell(mapping.debit));
      const credit = parseAmount(cell(mapping.credit));
      if (debit !== undefined || credit !== undefined) amount = round2((credit ?? 0) - Math.abs(debit ?? 0));
    }
    if (!day || amount === undefined) {
      // Footer lines (totals, closing balance) are expected; only report lines that look like data.
      if (cells.filter(Boolean).length >= 3 && cells.some((value) => parseStatementDate(value))) errors.push(`Line ${start + offset + 1} could not be read.`);
      continue;
    }
    const counterparty = mapping.counterparty !== undefined ? cell(mapping.counterparty) : cell(amount < 0 ? mapping.payee : mapping.payer) || cell(amount < 0 ? mapping.payer : mapping.payee);
    rows.push({ date: day, amount: round2(amount), counterparty, purpose: cell(mapping.purpose), balance: mapping.balance !== undefined ? parseAmount(cell(mapping.balance)) : undefined });
  }
  return { rows, errors };
}

/** ISO 20022 bank-to-customer statement (camt.053, any 001.xx version). */
export function statementFromCamt(xml: string): StatementParse {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) return { rows: [], errors: ['The file is not valid XML.'] };
  const all = (node: Element | Document, name: string): Element[] => Array.from(node.getElementsByTagNameNS('*', name));
  const first = (node: Element, path: string[]): Element | undefined => {
    let current: Element | undefined = node;
    for (const name of path) {
      current = current ? Array.from(current.children).find((child) => child.localName === name) : undefined;
    }
    return current;
  };
  const value = (node: Element, path: string[]): string => first(node, path)?.textContent?.trim() ?? '';
  const signed = (node: Element, amountText: string) => {
    const amount = Number(amountText);
    return value(node, ['CdtDbtInd']) === 'DBIT' ? -amount : amount;
  };
  const rows: StatementRow[] = [];
  const errors: string[] = [];
  for (const entry of all(doc, 'Ntry')) {
    const day = (value(entry, ['BookgDt', 'Dt']) || value(entry, ['BookgDt', 'DtTm']) || value(entry, ['ValDt', 'Dt'])).slice(0, 10);
    const amountText = value(entry, ['Amt']);
    if (!DATE.test(day) || !amountText || !Number.isFinite(Number(amountText))) { errors.push('An entry without a booking date or amount was skipped.'); continue; }
    const debit = value(entry, ['CdtDbtInd']) === 'DBIT';
    const details = all(entry, 'TxDtls')[0];
    const party = details ? (first(details, ['RltdPties', debit ? 'Cdtr' : 'Dbtr']) ?? undefined) : undefined;
    const counterparty = party ? (value(party, ['Nm']) || value(party, ['Pty', 'Nm'])) : '';
    const purpose = all(entry, 'Ustrd').map((node) => node.textContent?.trim() ?? '').filter(Boolean).join(' ') || value(entry, ['AddtlNtryInf']);
    rows.push({ date: day, amount: round2(signed(entry, amountText)), counterparty, purpose });
  }
  let closingBalance: StatementParse['closingBalance'];
  for (const balance of all(doc, 'Bal')) {
    if (value(balance, ['Tp', 'CdOrPrtry', 'Cd']) !== 'CLBD') continue;
    const day = (value(balance, ['Dt', 'Dt']) || value(balance, ['Dt', 'DtTm'])).slice(0, 10);
    const amountText = value(balance, ['Amt']);
    if (DATE.test(day) && Number.isFinite(Number(amountText)) && (!closingBalance || day >= closingBalance.date)) closingBalance = { date: day, amount: round2(signed(balance, amountText)) };
  }
  return { rows, closingBalance, errors };
}

const normalizeText = (value: string): string => value.toLowerCase().replace(/\s+/g, ' ').trim();
export const transactionHash = (accountId: string, row: Pick<StatementRow, 'date' | 'amount' | 'counterparty' | 'purpose'>): string =>
  [accountId, row.date, row.amount.toFixed(2), normalizeText(row.counterparty), normalizeText(row.purpose)].join('|');

/** `likely` counts the skipped lines that matched by date, amount and similar text rather than exactly. */
export interface ImportResult { data: FinanceData; added: number; skipped: number; likely: number; batch: ImportBatch; }

const words = (value: string): Set<string> => new Set(value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2));
/** The same payment described by two formats (PDF, CSV, bank sync): half of the shorter text's words agree. */
function similarText(a: Pick<StatementRow, 'counterparty' | 'purpose'>, b: Pick<StatementRow, 'counterparty' | 'purpose'>): boolean {
  const left = words(`${a.counterparty} ${a.purpose}`);
  const right = words(`${b.counterparty} ${b.purpose}`);
  const shared = [...left].filter((word) => right.has(word)).length;
  return shared > 0 && shared >= Math.min(left.size, right.size) / 2;
}

/**
 * Add statement rows to an account. Overlapping statements are safe: a line
 * already in the ledger is skipped, while genuinely repeated lines (two
 * identical coffees on one day) are kept as often as the statement lists them.
 * Lines the exact check leaves over are compared with ledger entries nothing in
 * this file matched, so the same payment from another format is not doubled.
 */
export function importStatement(data: FinanceData, accountId: string, parsed: StatementParse, meta: { fileName: string; format: ImportBatch['format']; keepSimilar?: boolean }, now = new Date()): ImportResult {
  const unclaimed = new Map<string, Transaction[]>();
  for (const tx of data.transactions.filter((item) => item.accountId === accountId)) unclaimed.set(tx.hash, [...(unclaimed.get(tx.hash) ?? []), tx]);
  const batch: ImportBatch = { id: newFinanceId('batch'), accountId, fileName: meta.fileName, format: meta.format, importedAt: now.toISOString(), added: 0, skipped: 0 };
  const added: Transaction[] = [];
  const fresh = parsed.rows.filter((row) => !unclaimed.get(transactionHash(accountId, row))?.shift());
  const leftover = [...unclaimed.values()].flat();
  let likely = 0;
  for (const row of fresh) {
    const twin = meta.keepSimilar ? -1 : leftover.findIndex((tx) => tx.date === row.date && tx.amount === row.amount && similarText(tx, row));
    if (twin >= 0) { leftover.splice(twin, 1); likely += 1; continue; }
    const hash = transactionHash(accountId, row);
    added.push(applyRules(data, { id: newFinanceId('tx'), accountId, date: row.date, amount: row.amount, counterparty: row.counterparty, purpose: row.purpose, hash, batchId: batch.id, business: false, receiptIds: [] }));
  }
  batch.added = added.length;
  batch.skipped = parsed.rows.length - added.length;
  let balances = data.balances;
  const closing = parsed.closingBalance ?? csvClosingBalance(parsed.rows);
  if (closing && !balances.some((item) => item.accountId === accountId && item.date === closing.date && item.amount === closing.amount)) {
    balances = [...balances.filter((item) => !(item.accountId === accountId && item.date === closing.date && item.source === 'import')), { id: newFinanceId('bal'), accountId, date: closing.date, amount: closing.amount, source: 'import' }];
  }
  return { data: { ...data, transactions: [...data.transactions, ...added], balances, imports: [...data.imports, batch] }, added: batch.added, skipped: batch.skipped, likely, batch };
}

/** Balance after the newest line, from a CSV running-balance column, whichever way the file is sorted. */
function csvClosingBalance(rows: StatementRow[]): { date: string; amount: number } | undefined {
  const withBalance = rows.filter((row) => row.balance !== undefined);
  if (!withBalance.length) return undefined;
  const newestFirst = withBalance[0].date > withBalance[withBalance.length - 1].date;
  const newest = newestFirst ? withBalance[0] : withBalance[withBalance.length - 1];
  return { date: newest.date, amount: round2(newest.balance!) };
}

/** Remove an import and the transactions it added. */
export function undoImport(data: FinanceData, batchId: string): FinanceData {
  return { ...data, imports: data.imports.filter((item) => item.id !== batchId), transactions: data.transactions.filter((item) => item.batchId !== batchId) };
}

/** Delete an account with its balances, transactions and imports; holdings and goals are unlinked. */
export function removeAccount(data: FinanceData, accountId: string): FinanceData {
  return {
    ...data,
    accounts: data.accounts.filter((item) => item.id !== accountId),
    balances: data.balances.filter((item) => item.accountId !== accountId),
    transactions: data.transactions.filter((item) => item.accountId !== accountId),
    imports: data.imports.filter((item) => item.accountId !== accountId),
    holdings: data.holdings.map((item) => item.accountId === accountId ? { ...item, accountId: undefined } : item),
    goals: data.goals.map((item) => item.accountId === accountId ? { ...item, accountId: undefined } : item),
  };
}

/** Delete a category; its transactions become uncategorized and its rules lose the category. */
export function removeCategory(data: FinanceData, categoryId: string): FinanceData {
  return {
    ...data,
    categories: data.categories.filter((item) => item.id !== categoryId),
    transactions: data.transactions.map((item) => item.categoryId === categoryId ? { ...item, categoryId: undefined, categorySource: undefined } : item),
    rules: data.rules.map((item) => item.categoryId === categoryId ? { ...item, categoryId: undefined } : item),
    recurring: data.recurring.map((item) => item.categoryId === categoryId ? { ...item, categoryId: undefined } : item),
  };
}

// ── Rules ──────────────────────────────────────────────────────────────────

export function ruleMatches(rule: CategoryRule, tx: Pick<Transaction, 'counterparty' | 'purpose'>): boolean {
  const needle = rule.pattern.toLowerCase();
  const haystack = rule.field === 'counterparty' ? tx.counterparty : rule.field === 'purpose' ? tx.purpose : `${tx.counterparty} ${tx.purpose}`;
  return haystack.toLowerCase().includes(needle);
}

/** First matching rule sets each attribute; a manually chosen category is never replaced. */
export function applyRules(data: Pick<FinanceData, 'rules'>, tx: Transaction): Transaction {
  let next = { ...tx };
  let category = false;
  let business = false;
  let tax = false;
  for (const rule of data.rules) {
    if (!ruleMatches(rule, tx)) continue;
    if (!category && rule.categoryId && next.categorySource !== 'manual') { next = { ...next, categoryId: rule.categoryId, categorySource: 'rule' }; category = true; }
    if (!business && rule.business !== undefined) { next = { ...next, business: rule.business }; business = true; }
    if (!tax && rule.taxCategory) { next = { ...next, taxCategory: rule.taxCategory }; tax = true; }
  }
  return next;
}

export function reapplyRules(data: FinanceData): { data: FinanceData; changed: number } {
  let changed = 0;
  const transactions = data.transactions.map((tx) => {
    const next = applyRules(data, tx);
    if (next.categoryId !== tx.categoryId || next.business !== tx.business || next.taxCategory !== tx.taxCategory) changed += 1;
    return next;
  });
  return { data: { ...data, transactions }, changed };
}

/** Suggest a rule pattern from a transaction: its counterparty without numbers and legal suffixes. */
export function suggestRulePattern(tx: Pick<Transaction, 'counterparty' | 'purpose'>): string {
  const base = tx.counterparty || tx.purpose.split(/\s+/).slice(0, 3).join(' ');
  return base.replace(/\b(gmbh|ag|se|kg|e\.?v\.?|ltd|inc|co)\b\.?/gi, '').replace(/[0-9/*#]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}

// ── Balances & net worth ───────────────────────────────────────────────────

export function accountGroup(kind: AccountKind): AccountGroup {
  if (kind === 'Brokerage') return 'Investments';
  if (kind === 'Credit card' || kind === 'Loan' || kind === 'Mortgage' || kind === 'Other liability') return 'Debts';
  if (kind === 'Property' || kind === 'Vehicle' || kind === 'Other asset') return 'Other assets';
  return 'Cash';
}

/** Latest snapshot on or before `asOf`, plus the transactions booked after it. */
export function accountBalance(data: FinanceData, accountId: string, asOf: string): number {
  const account = data.accounts.find((item) => item.id === accountId);
  if (!account) return 0;
  const snapshot = data.balances.filter((item) => item.accountId === accountId && item.date <= asOf).sort((a, b) => a.date.localeCompare(b.date) || (a.source === 'manual' ? 1 : -1)).at(-1);
  const after = snapshot?.date ?? '';
  const movement = data.transactions.filter((tx) => tx.accountId === accountId && tx.date > after && tx.date <= asOf).reduce((sum, tx) => sum + tx.amount, 0);
  return round2((snapshot ? snapshot.amount : account.openingBalance) + movement);
}

/** Whether an account's balance rests on a recorded figure, a guess, or nothing. */
export function balanceState(data: FinanceData, accountId: string, asOf: string): 'known' | 'estimated' | 'unknown' {
  if (data.balances.some((item) => item.accountId === accountId && item.date <= asOf)) return 'known';
  return data.accounts.find((item) => item.id === accountId)?.balanceStatus ?? 'known';
}

export function holdingPrice(holding: Holding, asOf: string): PricePoint | undefined {
  return holding.prices.filter((point) => point.date <= asOf).at(-1);
}

/** Market value; cost basis when no price is known yet. */
export function holdingValue(holding: Holding, asOf: string): { value: number; priced: boolean } {
  const price = holdingPrice(holding, asOf);
  return price ? { value: round2(holding.quantity * price.price), priced: true } : { value: holding.costBasis, priced: false };
}

export interface NetWorth { date: string; groups: Record<AccountGroup, number>; assets: number; debts: number; net: number; excluded: Account[]; /** No balance known, so not in the totals. */ unknown: Account[]; }

/** Totals in the main currency; accounts in other currencies or without a known balance are listed, never mixed in. */
export function netWorthAt(data: FinanceData, asOf: string): NetWorth {
  const groups: Record<AccountGroup, number> = { Cash: 0, Investments: 0, 'Other assets': 0, Debts: 0 };
  const excluded: Account[] = [];
  const unknown: Account[] = [];
  for (const account of data.accounts) {
    if (account.currency !== data.settings.currency) { excluded.push(account); continue; }
    if (balanceState(data, account.id, asOf) === 'unknown') { unknown.push(account); continue; }
    groups[accountGroup(account.kind)] += accountBalance(data, account.id, asOf);
  }
  for (const holding of data.holdings) {
    const account = data.accounts.find((item) => item.id === holding.accountId);
    if (account && account.currency !== data.settings.currency) continue;
    groups.Investments += holdingValue(holding, asOf).value;
  }
  for (const group of ACCOUNT_GROUPS) groups[group] = round2(groups[group]);
  const assets = round2(groups.Cash + groups.Investments + groups['Other assets']);
  return { date: asOf, groups, assets, debts: groups.Debts, net: round2(assets + groups.Debts), excluded, unknown };
}

export function netWorthSeries(data: FinanceData, endMonth: string, months: number): NetWorth[] {
  return Array.from({ length: months }, (_, index) => netWorthAt(data, monthEnd(shiftMonth(endMonth, index - months + 1))));
}

/** Month of the oldest dated record, for series that should not start before the data does. */
export function firstFinanceMonth(data: FinanceData): string | undefined {
  const dates = [...data.transactions.map((tx) => tx.date), ...data.balances.map((item) => item.date), ...data.holdings.flatMap((item) => item.prices.map((point) => point.date))].sort();
  return dates[0] ? monthOf(dates[0]) : undefined;
}

// ── Budget ─────────────────────────────────────────────────────────────────

const categoryKind = (data: FinanceData, id?: string): CategoryKind | undefined => data.categories.find((item) => item.id === id)?.kind;

/** Net outflow per expense category in a month (refunds reduce it). Uncategorized outflow is keyed ''. */
export function spendingByCategory(data: FinanceData, month: string): Map<string, number> {
  const totals = new Map<string, number>();
  for (const tx of data.transactions) {
    if (monthOf(tx.date) !== month) continue;
    const kind = categoryKind(data, tx.categoryId);
    if (kind === 'Income' || kind === 'Transfer') continue;
    if (!tx.categoryId && tx.amount >= 0) continue;
    const key = tx.categoryId ?? '';
    totals.set(key, round2((totals.get(key) ?? 0) - tx.amount));
  }
  return totals;
}

export interface MonthSummary { month: string; income: number; expenses: number; net: number; savingsRate: number | null; uncategorized: number; }

export function monthSummary(data: FinanceData, month: string): MonthSummary {
  let income = 0;
  let expenses = 0;
  let uncategorized = 0;
  for (const tx of data.transactions) {
    if (monthOf(tx.date) !== month) continue;
    const kind = categoryKind(data, tx.categoryId);
    if (kind === 'Transfer') continue;
    if (!tx.categoryId) uncategorized += 1;
    if (kind === 'Income' || (!kind && tx.amount > 0)) income += tx.amount;
    else expenses -= tx.amount;
  }
  income = round2(income);
  expenses = round2(expenses);
  return { month, income, expenses, net: round2(income - expenses), savingsRate: income > 0 ? Math.round(((income - expenses) / income) * 100) : null, uncategorized };
}

export interface BudgetLine {
  category: Category;
  budget: number;
  /** Carried in from earlier months when rollover is on (negative after overspending). */
  carried: number;
  available: number;
  spent: number;
  remaining: number;
  /** spent / available, null without a budget. */
  used: number | null;
  status: 'ok' | 'ahead' | 'over';
}

/**
 * Budget vs. actual for every expense category with a budget. "Ahead" means
 * spending runs faster than the month: more than 10 points over the share of
 * the month that has passed.
 */
export function budgetLines(data: FinanceData, month: string, today: string): BudgetLine[] {
  const first = firstFinanceMonth(data) ?? month;
  const earliest = first < shiftMonth(month, -24) ? shiftMonth(month, -24) : first;
  const passed = month < monthOf(today) ? 1 : month > monthOf(today) ? 0 : Number(today.slice(8, 10)) / Number(monthEnd(month).slice(8, 10));
  const spendingCache = new Map<string, Map<string, number>>();
  const spending = (m: string) => { if (!spendingCache.has(m)) spendingCache.set(m, spendingByCategory(data, m)); return spendingCache.get(m)!; };
  return data.categories.filter((category) => category.kind === 'Expense' && category.monthlyBudget !== undefined).map((category) => {
    const budget = category.monthlyBudget!;
    let carried = 0;
    if (category.rollover) {
      for (let m = earliest; m < month; m = shiftMonth(m, 1)) carried = round2(carried + budget - (spending(m).get(category.id) ?? 0));
    }
    const available = round2(budget + carried);
    const spent = spending(month).get(category.id) ?? 0;
    const used = available > 0 ? spent / available : null;
    const status: BudgetLine['status'] = spent > available ? 'over' : used !== null && used > passed + 0.1 ? 'ahead' : 'ok';
    return { category, budget, carried, available, spent, remaining: round2(available - spent), used, status };
  });
}

// ── Subscriptions & contracts ──────────────────────────────────────────────

const INTERVAL_MONTHS: Record<Interval, number> = { Weekly: 12 / 52, 'Every 4 weeks': 12 / 13, Monthly: 1, Quarterly: 3, 'Half-yearly': 6, Yearly: 12 };
export const monthlyCost = (item: Pick<RecurringItem, 'amount' | 'interval'>): number => round2(item.amount / INTERVAL_MONTHS[item.interval]);
export const nextInterval = (day: string, interval: Interval): string => interval === 'Weekly' ? addDays(day, 7) : interval === 'Every 4 weeks' ? addDays(day, 28) : addMonths(day, INTERVAL_MONTHS[interval]);

export function linkedTransactions(data: FinanceData, item: RecurringItem): Transaction[] {
  if (!item.match) return [];
  const needle = item.match.toLowerCase();
  return data.transactions.filter((tx) => tx.amount < 0 && `${tx.counterparty} ${tx.purpose}`.toLowerCase().includes(needle)).sort((a, b) => a.date.localeCompare(b.date));
}

export interface RecurringStatus {
  monthly: number;
  yearly: number;
  lastPaid?: string;
  nextPayment?: string;
  /** Latest charged amount differs from the one before it. */
  priceChange?: { from: number; to: number; date: string };
  termEnd?: string;
  cancelBy?: string;
  state: 'active' | 'cancel-soon' | 'notice-missed' | 'cancelled' | 'ended';
}

export function noticeStart(termEnd: string, value: number, unit: NoticeUnit): string {
  if (unit === 'days') return addDays(termEnd, -value);
  if (unit === 'weeks') return addDays(termEnd, -7 * value);
  return addMonths(termEnd, -value);
}

/**
 * Where a contract stands today: the current term end after automatic
 * renewals, the last day to give notice, and whether that window is near
 * (30 days) or already missed for this term.
 */
export function recurringStatus(data: FinanceData, item: RecurringItem, today: string): RecurringStatus {
  const linked = linkedTransactions(data, item);
  const last = linked.at(-1);
  const previous = linked.at(-2);
  let nextPayment: string | undefined;
  const anchor = last?.date ?? item.startDate;
  if (anchor && !item.cancelledOn) {
    // A contract that has not started yet is first paid on its start date.
    nextPayment = !last && anchor >= today ? anchor : nextInterval(anchor, item.interval);
    for (let guard = 0; nextPayment < today && guard < 600; guard += 1) nextPayment = nextInterval(nextPayment, item.interval);
  }
  let termEnd = item.termEnd;
  if (termEnd && item.renewalMonths > 0) for (let guard = 0; termEnd < today && guard < 600; guard += 1) termEnd = addMonths(termEnd, item.renewalMonths);
  const cancelBy = termEnd && item.noticeValue !== undefined ? noticeStart(termEnd, item.noticeValue, item.noticeUnit) : undefined;
  let state: RecurringStatus['state'] = 'active';
  if (item.cancelledOn) state = 'cancelled';
  else if (termEnd && termEnd < today) state = 'ended';
  else if (cancelBy && cancelBy < today) state = 'notice-missed';
  else if (cancelBy && cancelBy <= addDays(today, 30)) state = 'cancel-soon';
  const changed = last && previous && Math.abs(Math.abs(last.amount) - Math.abs(previous.amount)) > Math.abs(previous.amount) * 0.005;
  return {
    monthly: monthlyCost(item), yearly: round2(monthlyCost(item) * 12), lastPaid: last?.date, nextPayment: state === 'cancelled' || state === 'ended' ? undefined : nextPayment,
    priceChange: changed ? { from: Math.abs(previous!.amount), to: Math.abs(last!.amount), date: last!.date } : undefined,
    termEnd, cancelBy, state,
  };
}

export interface RecurringCandidate { key: string; name: string; match: string; interval: Interval; amount: number; count: number; lastDate: string; nextExpected: string; categoryId?: string; }

const groupKey = (tx: Transaction): string => {
  const source = tx.counterparty || tx.purpose.split(/\s+/).slice(0, 3).join(' ');
  return source.toLowerCase().replace(/[0-9]+/g, ' ').replace(/[^a-zäöüß ]+/g, ' ').replace(/\s+/g, ' ').trim();
};
const INTERVAL_DAYS: Array<[Interval, number, number]> = [['Weekly', 6, 8], ['Monthly', 26, 35], ['Quarterly', 84, 98], ['Half-yearly', 172, 194], ['Yearly', 350, 380]];

/**
 * Recurring payments in the ledger that are not tracked yet: the same payee,
 * a steady interval, and a stable amount (price changes up to 30% allowed).
 */
export function detectRecurring(data: FinanceData, today: string): RecurringCandidate[] {
  const groups = new Map<string, Transaction[]>();
  for (const tx of data.transactions) {
    if (tx.amount >= 0 || categoryKind(data, tx.categoryId) === 'Transfer') continue;
    const key = groupKey(tx);
    if (key.length < 3) continue;
    groups.set(key, [...(groups.get(key) ?? []), tx]);
  }
  const tracked = data.recurring.filter((item) => item.match).map((item) => item.match!.toLowerCase());
  const candidates: RecurringCandidate[] = [];
  for (const [key, entries] of groups) {
    if (data.dismissedRecurring.includes(key)) continue;
    const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
    const gaps = sorted.slice(1).map((tx, index) => daysBetween(sorted[index].date, tx.date)).filter((gap) => gap > 0);
    if (!gaps.length) continue;
    const gap = median(gaps);
    // Three payments exactly 28 days apart cannot be monthly.
    const interval = gaps.length > 1 && gaps.every((value) => value === 28) ? 'Every 4 weeks' : INTERVAL_DAYS.find(([, low, high]) => gap >= low && gap <= high)?.[0];
    if (!interval) continue;
    const minCount = interval === 'Yearly' || interval === 'Half-yearly' ? 2 : 3;
    if (sorted.length < minCount) continue;
    const steady = gaps.filter((value) => Math.abs(value - gap) <= gap * 0.25).length / gaps.length;
    if (steady < 0.7) continue;
    const amounts = sorted.map((tx) => Math.abs(tx.amount));
    const typical = median(amounts);
    if (amounts.some((amount) => Math.abs(amount - typical) > typical * 0.3)) continue;
    const last = sorted.at(-1)!;
    const name = last.counterparty || last.purpose.split(/\s+/).slice(0, 3).join(' ');
    if (tracked.some((match) => `${last.counterparty} ${last.purpose}`.toLowerCase().includes(match))) continue;
    let nextExpected = nextInterval(last.date, interval);
    for (let guard = 0; nextExpected < today && guard < 600; guard += 1) nextExpected = nextInterval(nextExpected, interval);
    // Stopped payments: nothing for two intervals means it is not recurring any more.
    if (daysBetween(last.date, today) > gap * 2 + 7) continue;
    candidates.push({ key, name, match: suggestRulePattern(last) || name, interval, amount: Math.abs(last.amount), count: sorted.length, lastDate: last.date, nextExpected, categoryId: last.categoryId });
  }
  return candidates.sort((a, b) => monthlyCost(b) - monthlyCost(a) || a.name.localeCompare(b.name));
}

export function recurringFromCandidate(candidate: RecurringCandidate): RecurringItem {
  return {
    id: newFinanceId('rec'), name: candidate.name, kind: 'Subscription', amount: candidate.amount, interval: candidate.interval, match: candidate.match,
    categoryId: candidate.categoryId, renewalMonths: 0, noticeUnit: 'months',
  };
}

// ── Investments ────────────────────────────────────────────────────────────

export interface PortfolioRow { holding: Holding; price?: PricePoint; value: number; priced: boolean; gain: number; gainPercent: number | null; weight: number; drift?: number; rebalance?: number; }
export interface Portfolio { rows: PortfolioRow[]; total: number; cost: number; gain: number; byClass: Array<{ assetClass: AssetClass; value: number; weight: number }>; targetTotal: number; }

/** Value, gain, weight and drift from target per holding; `rebalance` is the buy (+) or sell (−) that restores the target. */
export function portfolio(data: FinanceData, asOf: string): Portfolio {
  const valued = data.holdings.map((holding) => ({ holding, price: holdingPrice(holding, asOf), ...holdingValue(holding, asOf) }));
  const total = round2(valued.reduce((sum, row) => sum + row.value, 0));
  const cost = round2(data.holdings.reduce((sum, holding) => sum + holding.costBasis, 0));
  const rows = valued.map((row) => {
    const weight = total > 0 ? (row.value / total) * 100 : 0;
    const gain = round2(row.value - row.holding.costBasis);
    return {
      ...row, gain, gainPercent: row.holding.costBasis > 0 ? Math.round((gain / row.holding.costBasis) * 1000) / 10 : null, weight: Math.round(weight * 10) / 10,
      drift: row.holding.targetPercent === undefined ? undefined : Math.round((weight - row.holding.targetPercent) * 10) / 10,
      rebalance: row.holding.targetPercent === undefined ? undefined : round2((row.holding.targetPercent / 100) * total - row.value),
    };
  });
  const byClass = ASSET_CLASSES.map((assetClass) => {
    const value = round2(rows.filter((row) => row.holding.assetClass === assetClass).reduce((sum, row) => sum + row.value, 0));
    return { assetClass, value, weight: total > 0 ? Math.round((value / total) * 1000) / 10 : 0 };
  }).filter((row) => row.value > 0);
  return { rows, total, cost, gain: round2(total - cost), byClass, targetTotal: data.holdings.reduce((sum, holding) => sum + (holding.targetPercent ?? 0), 0) };
}

export function allowanceSummary(data: FinanceData, year: number): { limit: number; assigned: number; remaining: number; over: boolean; items: TaxAllowance[] } {
  const items = data.allowances.filter((item) => item.year === year);
  const assigned = round2(items.reduce((sum, item) => sum + item.amount, 0));
  return { limit: data.settings.allowanceLimit, assigned, remaining: round2(data.settings.allowanceLimit - assigned), over: assigned > data.settings.allowanceLimit, items };
}

// ── Goals ──────────────────────────────────────────────────────────────────

export interface GoalProgress { saved: number; remaining: number; percent: number; monthsNeeded: number | null; eta?: string; requiredMonthly?: number; onTrack: boolean | null; }

/** Saved amount (from the linked account when set), forecast date, and the monthly saving a deadline needs. */
export function goalProgress(data: FinanceData, goal: SavingsGoal, today: string): GoalProgress {
  const saved = goal.accountId ? Math.max(0, accountBalance(data, goal.accountId, today)) : goal.saved;
  const remaining = round2(Math.max(0, goal.target - saved));
  const percent = goal.target > 0 ? Math.min(100, Math.round((saved / goal.target) * 100)) : 100;
  const monthsNeeded = remaining === 0 ? 0 : goal.monthlyContribution > 0 ? Math.ceil(remaining / goal.monthlyContribution) : null;
  const eta = monthsNeeded === null ? undefined : addMonths(today, monthsNeeded);
  let requiredMonthly: number | undefined;
  if (goal.deadline && remaining > 0) {
    const months = Math.max(1, (Number(goal.deadline.slice(0, 4)) - Number(today.slice(0, 4))) * 12 + Number(goal.deadline.slice(5, 7)) - Number(today.slice(5, 7)));
    requiredMonthly = round2(remaining / months);
  }
  const onTrack = !goal.deadline ? null : remaining === 0 ? true : eta ? eta <= goal.deadline : false;
  return { saved: round2(saved), remaining, percent, monthsNeeded, eta, requiredMonthly, onTrack };
}

// ── Tax & business ─────────────────────────────────────────────────────────

export interface TaxLine { category: TaxCategory; total: number; count: number; missingReceipts: number; transactions: Transaction[]; }

export function taxSummary(data: FinanceData, year: number): TaxLine[] {
  const inYear = data.transactions.filter((tx) => tx.taxCategory && tx.date.startsWith(`${year}-`));
  return TAX_CATEGORIES.map((category) => {
    const transactions = inYear.filter((tx) => tx.taxCategory === category).sort((a, b) => a.date.localeCompare(b.date));
    return { category, total: round2(transactions.reduce((sum, tx) => sum - tx.amount, 0)), count: transactions.length, missingReceipts: transactions.filter((tx) => !receiptCount(tx)).length, transactions };
  }).filter((line) => line.count > 0);
}

const csvCell = (value: string): string => /[;"\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
const germanNumber = (value: number): string => value.toFixed(2).replace('.', ',');

/** Semicolon CSV with German decimals, for the tax return or a tax advisor. */
export function taxCsv(data: FinanceData, year: number): string {
  const lines = ['Kategorie;Datum;Empfänger;Verwendungszweck;Betrag;Belege'];
  for (const line of taxSummary(data, year)) {
    for (const tx of line.transactions) lines.push([line.category, tx.date, tx.counterparty, tx.purpose, germanNumber(-tx.amount), [...tx.receiptIds.map((id) => `#${id}`), ...(tx.receiptNoteIds ?? []).map((id) => `note ${id}`)].join(' ')].map(csvCell).join(';'));
    lines.push([line.category, '', 'Summe', '', germanNumber(line.total), ''].map(csvCell).join(';'));
  }
  return `${lines.join('\n')}\n`;
}

export interface EuerExpenseDraft { id: string; date: string; vendor: string; description: string; netEur: number; vatRate: number; category: string; }

/** The EÜR expense for a business payment: gross outflow split into net and input VAT. */
export function euerExpenseFor(tx: Transaction, vatRate: number, category: string): EuerExpenseDraft {
  const gross = Math.abs(tx.amount);
  return { id: newFinanceId('exp'), date: tx.date, vendor: tx.counterparty || 'Unknown', description: tx.purpose || tx.counterparty, netEur: round2(gross / (1 + vatRate / 100)), vatRate, category };
}
