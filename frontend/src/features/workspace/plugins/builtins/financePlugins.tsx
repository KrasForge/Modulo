import { ArrowLeftRight, Goal, Landmark, ListChecks, NotebookText, PiggyBank, Receipt, TrendingUp } from 'lucide-react';
import { BudgetView, InvestmentsView, NetWorthView, SavingsGoalsView, TaxView, TransactionsView } from '../../FinanceViews';
import { FinanceReviewView } from '../../FinanceReview';
import { LedgerView } from '../../ledger/LedgerView';
import type { PluginModule } from '../types';

/**
 * The Money section's personal-finance tabs. They reuse the installed wealth
 * plugins' ids (and so their routes), each now registering the structured
 * finance views that replaced the old generic collections.
 */
const add = (views: Array<[string, string, typeof Landmark, number, Parameters<Parameters<PluginModule['activate']>[0]['addView']>[0]['component']]>): PluginModule => ({
  activate(ctx) {
    for (const [id, label, icon, order, component] of views) ctx.addView({ id, label, icon, order, mode: 'wealth', component });
  },
});

export const netWorthPlugin = add([['wealth-balance-sheet', 'Net worth', Landmark, 20, NetWorthView]]);
export const cashflowPlugin = add([
  ['finance-review', 'Review', ListChecks, 19, FinanceReviewView],
  ['wealth-cashflow', 'Transactions', ArrowLeftRight, 30, TransactionsView],
  ['finance-ledger', 'Bank ledger', NotebookText, 33, LedgerView],
  ['finance-budget', 'Budget', PiggyBank, 31, BudgetView],
  ['finance-tax', 'Tax & business', Receipt, 60, TaxView],
]);
export const investmentsPlugin = add([
  ['wealth-investments-goals', 'Investments', TrendingUp, 40, InvestmentsView],
  ['finance-goals', 'Savings goals', Goal, 41, SavingsGoalsView],
]);
