// The founder view page (Audit 2, Phase 5): admin only, read-only. It reuses
// the data Finance already loads, adds the two counts the action centre needs
// (sign-ups and timesheets waiting), and links every figure to its screen.
import { sb } from '@shared/core/supabase';
import { logger } from '@shared/utils/logger.ts';
import { localISODate } from '@shared/utils/dateUtils.ts';
import { fetchPendingUsers, fetchAllUsers } from '@shared/core/userService.ts';
import {
  _userRole, _sobs, _invoices, _bills, _payroll, _contracts, _ledger, _accounts, _projects, _proposals, _budgets, _clients,
} from '@hq/core/state.ts';
import { APP_SETTINGS } from '@config/settings.ts';
import { loadFinance } from '@hq/finance/finance.ts';
import { founderView, founderPeriodRange, type FounderPeriod } from './founderCalc.ts';
import { teamDelivery, type TeamDelivery, type TeamTask, type TeamTimesheet } from './teamCalc.ts';
import { founderPageHTML, SOURCES } from './founder.templates.ts';
import { showBudgetFor } from '@hq/finance/budget.ts';

let _period: FounderPeriod = 'this_month';
let _pendingSignups = 0;
let _pendingTimesheets = 0;
let _team: TeamDelivery | null = null;

// Tasks and timesheets from the Intern Center for box ⑧. Read with '*' so it
// still works before migration 028 adds completed_at.
async function loadTeam(period: FounderPeriod): Promise<TeamDelivery | null> {
  const today = localISODate();
  const range = founderPeriodRange(period, today);
  const [tasks, sheets, users] = await Promise.all([
    sb.from('intern_tasks').select('*'),
    sb.from('intern_timesheets').select('intern_id, date, hours, status').gte('date', range.from).lte('date', range.to),
    fetchAllUsers(),
  ]);
  if (tasks.error || sheets.error) {
    logger.warn('founder: team data', tasks.error?.message ?? sheets.error?.message ?? '');
    return null;
  }
  return teamDelivery(tasks.data as TeamTask[], sheets.data as TeamTimesheet[], users, range, today);
}

async function countPendingTimesheets(): Promise<number> {
  const { count, error } = await sb.from('intern_timesheets').select('id', { count: 'exact', head: true }).eq('status', 'pending');
  if (error) { logger.warn('founder: pending timesheets', error.message); return 0; }
  return count ?? 0;
}

function render(): void {
  const el = document.getElementById('founder-body');
  if (!el) return;
  const view = founderView({
    sobs: _sobs, invoices: _invoices, bills: _bills, payroll: _payroll, contracts: _contracts, ledger: _ledger,
    accounts: _accounts, projects: _projects, proposals: _proposals, budgets: _budgets, clients: _clients,
    paymentTermDays: APP_SETTINGS.finance.paymentTermDays,
    pendingSignups: _pendingSignups, pendingTimesheets: _pendingTimesheets,
  }, _period, localISODate());
  const updated = new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  el.innerHTML = founderPageHTML(view, _period, updated, _team);
}

export async function loadFounderView(): Promise<void> {
  const el = document.getElementById('founder-body');
  if (!el) return;
  if (_userRole !== 'admin') {
    el.innerHTML = '<div class="empty-state">The founder view is for admins only.</div>';
    return;
  }
  el.innerHTML = '<div class="empty-state">Loading…</div>';
  try {
    const [, signups, timesheets, team] = await Promise.all([
      loadFinance(), fetchPendingUsers(), countPendingTimesheets(), loadTeam(_period),
    ]);
    _pendingSignups = signups.length;
    _pendingTimesheets = timesheets;
    _team = team;
    render();
  } catch (error) {
    logger.error('loadFounderView', 'failed', error);
    el.innerHTML = '<div class="empty-state">Could not load the founder view. Please try again.</div>';
  }
}

export async function setFounderPeriod(): Promise<void> {
  const value = (document.getElementById('founder-period') as HTMLSelectElement | null)?.value as FounderPeriod | undefined;
  if (value) _period = value;
  render();
  // Timesheets are read per period, so the team box catches up a moment later.
  _team = await loadTeam(_period);
  render();
}

// Opens the screen a figure comes from: "finance/receivables/collections"
// shows the Finance page, then clicks each sub-tab in turn.
export function goToSource(path: string): void {
  const [page, ...tabs] = path.split('/');
  window.showPage(page);
  const pageEl = document.getElementById(`page-${page}`);
  for (const tab of tabs) {
    const target = [...(pageEl?.querySelectorAll<HTMLElement>('.sub-tab') ?? [])]
      .find(t => (t.getAttribute('onclick') ?? '').includes(`Tab('${tab}',`));
    target?.click();
  }
  // The sales box is this month's; open the Budget Planner on this month too.
  if (path === SOURCES.budget) {
    const today = localISODate();
    showBudgetFor(Number(today.slice(0, 4)), Number(today.slice(5, 7)));
  }
}
