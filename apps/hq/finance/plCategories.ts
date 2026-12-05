// The one list of money categories, and where each lands in the P&L.
// Pure and DOM-free; unit-tested in plCategories.test.ts.
//
// Before this, Payables, the Cash Ledger and the reports each kept their own
// category list, so an expense filed as "Freelancers" in Payables could never
// be budgeted and always landed under operating expenses, and founder
// investment was counted as revenue. Every screen now reads these lists.
//
// The P&L the founder asked for (Audit 1, Report 3):
//   Revenue − Direct project costs = Gross profit
//   − Operating expenses = Net operating profit
//   ± Other income / expenses = Net profit
// Founder capital, withdrawals, transfers and adjustments are never in it.

export type PLSection = 'revenue' | 'direct' | 'operating' | 'other_income' | 'other_expense' | 'excluded';

// ── Money in ─────────────────────────────────────────────────────────────────
export const REVENUE_CATEGORIES: readonly string[] = ['Client Payment', 'Sales', 'Affiliate Sales', 'Team Fee'];
export const OTHER_INCOME_CATEGORIES: readonly string[] = ['Grant', 'Donation', 'Interest Income', 'Other Income'];

// ── Money out ────────────────────────────────────────────────────────────────
// Costs of delivering client work. 'Team Fee' is both: a fee earned (in) and a
// fee paid to the team (out).
export const DIRECT_COST_CATEGORIES: readonly string[] = [
  'Team Fee', 'Freelancers', 'Team Expenses', 'Affiliate Fee', 'Suppliers', 'Events', 'Operations',
];
// Costs of running the business whatever the projects.
export const OPERATING_EXPENSE_CATEGORIES: readonly string[] = [
  'Payroll', 'Software', 'Marketing', 'Office', 'Utilities', 'Travel', 'Equipment',
  'Taxes', 'Founder Expenses', 'Miscellaneous',
];
export const OTHER_EXPENSE_CATEGORIES: readonly string[] = ['Bank Charges', 'Interest Expense'];

// ── Neither: owner money and movements between our own accounts ──────────────
export const EXCLUDED_CATEGORIES: readonly string[] = [
  'Investment', 'Founder Capital', 'Founder Withdrawal', 'Transfer', 'Adjustment',
];

// What the expense and income pickers offer, in this order.
export const EXPENSE_CATEGORY_OPTIONS: readonly string[] = [
  ...DIRECT_COST_CATEGORIES, ...OPERATING_EXPENSE_CATEGORIES, ...OTHER_EXPENSE_CATEGORIES,
];
export const INCOME_CATEGORY_OPTIONS: readonly string[] = [...REVENUE_CATEGORIES, ...OTHER_INCOME_CATEGORIES];

// Where one ledger line belongs. A cost tagged to a project is a direct cost of
// that project whatever its category — that tag is what makes profit per
// project possible — but a tag never turns owner money into a cost. A category
// HQ doesn't know still lands somewhere (operating, or other income) rather
// than silently dropping out of the totals.
export function plSection(
  category: string | null | undefined,
  direction: 'in' | 'out',
  projectId: number | null = null,
): PLSection {
  const c = category ?? '';
  if (EXCLUDED_CATEGORIES.includes(c)) return 'excluded';
  if (direction === 'in') {
    if (REVENUE_CATEGORIES.includes(c)) return 'revenue';
    return 'other_income';
  }
  if (OTHER_EXPENSE_CATEGORIES.includes(c)) return 'other_expense';
  if (projectId != null || DIRECT_COST_CATEGORIES.includes(c)) return 'direct';
  return 'operating';
}

// A cost of delivering client work has to say which project it was for, or
// profit per project can't be worked out (Audit 2, Phase 2: "a direct-cost
// expense can't be saved without a project"). Returns the problem, or null.
export function missingProjectProblem(
  category: string | null | undefined,
  direction: 'in' | 'out',
  projectId: number | null,
): string | null {
  if (direction !== 'out' || projectId != null || !DIRECT_COST_CATEGORIES.includes(category ?? '')) return null;
  return `"${category}" is a direct project cost — choose the project it was for`;
}
