// The founder view page (Audit 2, Phase 5): admin only, read-only. It reuses
// the data Finance already loads, adds the two counts the action centre needs
// (sign-ups and timesheets waiting), and links every figure to its screen.
import { sb } from '@shared/core/supabase';
import { logger } from '@shared/utils/logger.ts';
import { localISODate } from '@shared/utils/dateUtils.ts';
import { fetchPendingUsers } from '@shared/core/userService.ts';
import {
  _userRole, _sobs, _invoices, _bills, _payroll, _contracts, _ledger, _accounts, _projects, _proposals, _budgets,
} from '@hq/core/state.ts';
import { loadFinance } from '@hq/finance/finance.ts';
import { founderView, type FounderPeriod } from './founderCalc.ts';
import { founderPageHTML } from './founder.templates.ts';

let _period: FounderPeriod = 'this_month';
let _pendingSignups = 0;
let _pendingTimesheets = 0;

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
    accounts: _accounts, projects: _projects, proposals: _proposals, budgets: _budgets,
    pendingSignups: _pendingSignups, pendingTimesheets: _pendingTimesheets,
  }, _period, localISODate());
  const updated = new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  el.innerHTML = founderPageHTML(view, _period, updated);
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
    const [, signups, timesheets] = await Promise.all([loadFinance(), fetchPendingUsers(), countPendingTimesheets()]);
    _pendingSignups = signups.length;
    _pendingTimesheets = timesheets;
    render();
  } catch (error) {
    logger.error('loadFounderView', 'failed', error);
    el.innerHTML = '<div class="empty-state">Could not load the founder view. Please try again.</div>';
  }
}

export function setFounderPeriod(): void {
  const value = (document.getElementById('founder-period') as HTMLSelectElement | null)?.value as FounderPeriod | undefined;
  if (value) _period = value;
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
}
