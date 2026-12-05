import { describe, it, expect } from 'vitest';
import { teamDelivery, type TeamTask, type TeamTimesheet } from './teamCalc.ts';

const DEC = { from: '2026-12-01', to: '2026-12-31' };
const TODAY = '2026-12-10';
const users = [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Ben' }];

const task = (over: Partial<TeamTask>): TeamTask => ({ assigned_to: 'a', status: 'completed', due_date: null, completed_at: null, ...over });
const sheet = (over: Partial<TeamTimesheet>): TeamTimesheet => ({ intern_id: 'a', date: '2026-12-02', hours: 4, status: 'approved', ...over });

describe('teamDelivery', () => {
  const tasks = [
    task({ due_date: '2026-12-05', completed_at: '2026-12-04T03:00:00Z' }),                // on time
    task({ due_date: '2026-12-05', completed_at: '2026-12-08T03:00:00Z', status: 'reviewed' }), // late
    task({ completed_at: '2026-12-03T03:00:00Z', assigned_to: 'b', completed_at_estimated: true }), // no due date
    task({ completed_at: '2026-11-20T03:00:00Z' }),                                        // last month
    task({ status: 'in_progress', due_date: '2026-12-01', assigned_to: 'b' }),             // overdue
    task({ status: 'on_hold', due_date: '2026-12-01' }),                                   // on hold: not overdue
  ];
  const sheets = [sheet({}), sheet({ hours: 3, status: 'pending' }), sheet({ intern_id: 'b', hours: 6 }), sheet({ date: '2026-11-30' })];
  const t = teamDelivery(tasks, sheets, users, DEC, TODAY);

  it('counts tasks finished in the period and the share done by their due date', () => {
    expect(t.tasksDone).toBe(3);
    expect(t.onTimePct).toBe(50);
    expect(t.estimatedCount).toBe(1);
  });

  it('uses the Intern Center overdue rule: past due, still open, not on hold', () => {
    expect(t.overdueNow).toBe(1);
  });

  it('counts approved hours in the period only', () => {
    expect(t.hours).toBe(10);
  });

  it('per-person figures add up to the team totals', () => {
    expect(t.people.reduce((s, p) => s + p.hours, 0)).toBe(t.hours);
    expect(t.people.reduce((s, p) => s + p.tasksDone, 0)).toBe(t.tasksDone);
    expect(t.people.reduce((s, p) => s + p.overdue, 0)).toBe(t.overdueNow);
    expect(t.people[0]).toEqual({ userId: 'b', name: 'Ben', hours: 6, tasksDone: 1, overdue: 1 });
  });

  it('has no on-time figure before completion dates exist', () => {
    expect(teamDelivery([task({ due_date: '2026-12-05' })], [], users, DEC, TODAY).onTimePct).toBeNull();
  });
});
