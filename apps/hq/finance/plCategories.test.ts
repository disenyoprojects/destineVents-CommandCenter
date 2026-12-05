import { describe, it, expect } from 'vitest';
import {
  plSection, EXPENSE_CATEGORY_OPTIONS, INCOME_CATEGORY_OPTIONS, EXCLUDED_CATEGORIES, missingProjectProblem,
} from './plCategories.ts';

describe('plSection — where a ledger line lands in the P&L', () => {
  it('client money in is revenue', () => {
    expect(plSection('Client Payment', 'in')).toBe('revenue');
    expect(plSection('Sales', 'in')).toBe('revenue');
  });

  it('grants and donations are other income, never revenue', () => {
    expect(plSection('Grant', 'in')).toBe('other_income');
    expect(plSection('Donation', 'in')).toBe('other_income');
  });

  it('founder money, transfers and adjustments are kept out of the P&L', () => {
    for (const c of ['Investment', 'Founder Capital', 'Founder Withdrawal', 'Transfer', 'Adjustment']) {
      expect(plSection(c, 'in')).toBe('excluded');
      expect(plSection(c, 'out')).toBe('excluded');
    }
  });

  it('delivery costs are direct project costs', () => {
    expect(plSection('Freelancers', 'out')).toBe('direct');
    expect(plSection('Team Fee', 'out')).toBe('direct');
    expect(plSection('Suppliers', 'out')).toBe('direct');
  });

  it('running costs are operating expenses', () => {
    expect(plSection('Software', 'out')).toBe('operating');
    expect(plSection('Payroll', 'out')).toBe('operating');
    expect(plSection('Office', 'out')).toBe('operating');
  });

  it('any cost tagged to a project is a direct cost of that project', () => {
    expect(plSection('Software', 'out', 12)).toBe('direct');
    expect(plSection('Travel', 'out', 12)).toBe('direct');
  });

  it('a project tag never turns owner money into a cost', () => {
    expect(plSection('Founder Withdrawal', 'out', 12)).toBe('excluded');
  });

  it('Team Fee is revenue when it comes in and a direct cost when it goes out', () => {
    expect(plSection('Team Fee', 'in')).toBe('revenue');
    expect(plSection('Team Fee', 'out')).toBe('direct');
  });

  it('bank charges are other expenses', () => {
    expect(plSection('Bank Charges', 'out')).toBe('other_expense');
  });

  it('an unknown category falls somewhere sensible instead of vanishing', () => {
    expect(plSection('Mystery', 'out')).toBe('operating');
    expect(plSection('Mystery', 'out', 3)).toBe('direct');
    expect(plSection('Mystery', 'in')).toBe('other_income');
    expect(plSection(null, 'out')).toBe('operating');
  });
});

describe('category lists', () => {
  it('offers every expense category exactly once, including the old Payables ones', () => {
    expect(new Set(EXPENSE_CATEGORY_OPTIONS).size).toBe(EXPENSE_CATEGORY_OPTIONS.length);
    for (const c of ['Freelancers', 'Suppliers', 'Events', 'Software', 'Payroll', 'Miscellaneous']) {
      expect(EXPENSE_CATEGORY_OPTIONS).toContain(c);
    }
  });

  it('keeps founder money out of the income and expense lists', () => {
    for (const c of EXCLUDED_CATEGORIES) {
      expect(EXPENSE_CATEGORY_OPTIONS).not.toContain(c);
      expect(INCOME_CATEGORY_OPTIONS).not.toContain(c);
    }
  });
});

describe('missingProjectProblem — direct costs need a project', () => {
  it('refuses a direct cost with no project', () => {
    expect(missingProjectProblem('Freelancers', 'out', null)).toContain('choose the project');
  });
  it('allows it with a project, and never asks for running costs or money in', () => {
    expect(missingProjectProblem('Freelancers', 'out', 4)).toBeNull();
    expect(missingProjectProblem('Software', 'out', null)).toBeNull();
    expect(missingProjectProblem('Team Fee', 'in', null)).toBeNull();
  });
});
