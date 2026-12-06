import { describe, it, expect } from 'vitest';
import type { Invoice, Project, SOB } from '@shared/types.ts';
import { setProjects, setSOBs, setInvoices } from '@hq/core/state.ts';
import { projectStageChanges } from './projectProgress.ts';

const project = (over: Partial<Project>) => ({ id: 1, name: 'Site', status: 'Statement of Billing', ...over } as Project);
const sob = (over: Partial<SOB>) => ({
  id: 1, sob_num: 'SOB-1', project_id: 1, status: 'Sent', currency: 'PHP', issue_date: '2026-12-01',
  due_date: '2027-01-01', total_amount: 20000, archived_at: null, linked_invoice_id: null, ...over,
} as unknown as SOB);
const paid = (id: number, amount: number) => ({
  id, or_num: `OR-${id}`, amount, status: 'Paid', sob_id: 1, project_id: 1, archived_at: null, date: '2026-12-05', payment_date: '2026-12-05',
} as unknown as Invoice);

describe('projectStageChanges — payments move projects forward', () => {
  it('moves a fully paid project to Official Receipt and a part-paid one to Payment', () => {
    setProjects([project({ id: 1 }), project({ id: 2, name: 'App' })]);
    setSOBs([sob({ id: 1, project_id: 1 }), sob({ id: 2, project_id: 2 })]);
    setInvoices([paid(10, 8000), paid(11, 12000), { ...paid(12, 5000), sob_id: 2, project_id: 2 } as Invoice]);
    expect(projectStageChanges()).toEqual([
      { id: 1, name: 'Site', status: 'Official Receipt' },
      { id: 2, name: 'App', status: 'Payment' },
    ]);
  });

  it('leaves a Completed project alone, and one with nothing paid', () => {
    setProjects([project({ id: 1, status: 'Completed' }), project({ id: 2, name: 'App' })]);
    setSOBs([sob({ id: 1, project_id: 1 }), sob({ id: 2, project_id: 2 })]);
    setInvoices([paid(10, 20000)]);
    expect(projectStageChanges()).toEqual([]);
  });
});
