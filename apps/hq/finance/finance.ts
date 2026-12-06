// Finance module orchestrator — owns loadFinance, the overview render, and
// re-exports everything app.ts needs from the AR / AP / BIR sub-modules.
import { formatCurrency } from '@shared/utils/formatUtils.ts';
import { escapeHtml } from '@shared/utils/helpers.ts';
import { displayDate } from './templates/invoices.ts';
import {
  fetchInvoices, fetchBills, fetchPayrollRuns, calcFinanceSummary,
} from '@hq/finance/financeService.ts';
import { fetchSOBs } from '@hq/finance/sobService.ts';
import { fetchContracts } from '@shared/services/documents/contractService.ts';
import { fetchProposals } from '@hq/proposals/proposalService.ts';
import { fetchClients } from '@hq/clients/clientService.ts';
import { fetchProjects } from '@hq/projects/projectService.ts';
import { fetchPartners } from '@hq/partners/partnerService.ts';
import { fetchBirFilings } from '@hq/finance/birService.ts';
import { fetchPurchaseOrders } from '@shared/services/documents/poService.ts';
import { fetchAccounts, fetchLedger } from '@hq/finance/ledgerService.ts';
import { fetchFounderCapital } from '@hq/finance/founderService.ts';
import { fetchBudgets } from '@hq/finance/budgetService.ts';
import {
  _projects, _invoices, _bills, _payroll, _birFilings, _sobs, _pos,
  _accounts, _ledger, _founderCapital, _contracts, _proposals, _budgets, _clients,
  setClients, setProjects, setPartners, setInvoices, setBills,
  setPayroll, setBirFilings, setSOBs, setPOs,
  setAccounts, setLedger, setFounderCapital, setBudgets, setAttachments, setPaymentsToReview, setContracts, setProposals,
} from '@hq/core/state.ts';
import { cashPosition, founderEquity, INTERNAL_CATEGORIES } from './ledgerCalc.ts';
import { monthlySummary, expenseByCategory, revenueByCategory, filterEntries } from './reportsCalc.ts';
import { projectBilling, projectGrossProfit } from './businessPL.ts';
import { financeSnapshot } from './snapshotCalc.ts';
import { syncProjectStagesWithPayments } from './projectProgress.ts';
import { APP_SETTINGS } from '@config/settings.ts';
import { snapshotHTML } from './templates/snapshot.ts';
import { calendarDay } from './arCalc.ts';
import { localISODate } from '@shared/utils/dateUtils.ts';
import { barChartHTML, chartHeadingHTML, monthlyBarsHTML, cashFlowTrendHTML } from './templates/reports.ts';
import { renderSOB } from './sob.ts';
import { renderCollections } from './ar/collections.ts';
import { fetchAttachments } from './attachmentService.ts';
import { fetchPaymentsToReview } from './paymentService.ts';
import { renderPayroll } from './payroll.ts';
import type { Invoice, Bill } from '@shared/types.ts';

// The ⋯ row menu now lives with the other shared components; re-exported here
// so app.ts's window shims keep finding it where they always have.
export { toggleActionMenu } from '@shared/components/actionMenu.ts';

// ── Sub-module imports (circular refs are safe — used only in function bodies)
import {
  renderAR, renderARPipeline, renderReceivablesDashboard, renderOfficialReceipts,
  setORPage,
  toggleArchivedInvoices, openAddInvoice, openEditInvoice,
  saveInvoice, handleDeleteInvoice, openDuplicateInvoice, printInvoice,
  archiveInvoice, restoreInvoice, addInvoiceRow, recalcInvoice,
  togglePaymentFields, openRecordPayment, saveRecordPayment, issueInvoice,
  openBpiQr, openRecordPaymentBpi, copyBpiText, downloadBpiQr,
  openPaymentLink, copyPaymentLink, openPaymentHistory,
  openARProjectSOB, advanceARProjectStage,
  sendInvoiceEmail, printOfficialReceipt, openInvoiceFromSOB,
} from './ar/ar.ts';
import {
  renderAP,
  setApFilter, clearApFilters, setApBillPage,
  openAddBill, openEditBill, saveBill, handleDeleteBill,
  openUploadReceipt, openBillReceipt, submitBillForApproval,
  approveBill, saveApproveBill, rejectBill, reopenRejectedBill,
  markBillPaid, archiveBill, printExpenseVoucher,
} from './ap/ap.ts';
import {
  renderPO,
  openAddPO, openEditPO, savePO, handleDeletePO,
  sendPO, approvePO, markPOFulfilled, cancelPO, archivePO, printPO,
  addPORow, recalcPO, setPOFilter, clearPOFilters, setPOPage,
} from './ap/po.ts';
import {
  renderBIR, showBIRTab, renderBIRReports,
  setBIRReportPeriod, setBIRReportYear, setBIRReportMonth, setBIRReportQuarter,
  printBIRReport, exportBIRReportCSV, exportBIRReportExcel,
  openFileBir, saveBirFiling,
} from './bir/bir.ts';
import {
  renderCashLedger, renderAccountsSettings,
  setLedgerFilter, clearLedgerFilters,
  openAddLedgerEntry, openEditLedgerEntry, handleDeleteLedgerEntry, openLedgerAttachment,
  openAddAccount, openEditAccount, handleDeleteAccount, setDefaultAccount,
} from './ledger.ts';
import {
  renderFounderCapital,
  openAddFounderEntry, openEditFounderEntry, handleDeleteFounderEntry,
} from './founder.ts';
import { renderProjections } from './projections.ts';
import { renderMonthlySummary, setMonthlySummaryFilter } from './monthlySummary.ts';
import {
  renderBudgetPlanner, openAddBudget, openEditBudget, saveBudget,
  handleDeleteBudget, setBudgetFilter,
} from './budget.ts';
import {
  renderReports, setReportType, setReportFilter,
  exportFinanceReportCSV, exportFinanceReportExcel, printFinanceReport,
} from './reports.ts';

// ── Re-export everything app.ts expects from a single finance entry point ─────
export {
  renderAR, renderARPipeline, renderReceivablesDashboard, renderOfficialReceipts,
  setORPage,
  toggleArchivedInvoices, openAddInvoice, openEditInvoice,
  saveInvoice, handleDeleteInvoice, openDuplicateInvoice, printInvoice,
  archiveInvoice, restoreInvoice, addInvoiceRow, recalcInvoice,
  togglePaymentFields, openRecordPayment, saveRecordPayment, issueInvoice,
  openBpiQr, openRecordPaymentBpi, copyBpiText, downloadBpiQr,
  openPaymentLink, copyPaymentLink, openPaymentHistory,
  openARProjectSOB, advanceARProjectStage,
  sendInvoiceEmail, printOfficialReceipt, openInvoiceFromSOB,
  renderAP,
  setApFilter, clearApFilters, setApBillPage,
  openAddBill, openEditBill, saveBill, handleDeleteBill,
  openUploadReceipt, openBillReceipt, submitBillForApproval,
  approveBill, saveApproveBill, rejectBill, reopenRejectedBill,
  markBillPaid, archiveBill, printExpenseVoucher,
  renderPO,
  openAddPO, openEditPO, savePO, handleDeletePO,
  sendPO, approvePO, markPOFulfilled, cancelPO, archivePO, printPO,
  addPORow, recalcPO, setPOFilter, clearPOFilters, setPOPage,
  renderBIR, showBIRTab, renderBIRReports,
  setBIRReportPeriod, setBIRReportYear, setBIRReportMonth, setBIRReportQuarter,
  printBIRReport, exportBIRReportCSV, exportBIRReportExcel,
  openFileBir, saveBirFiling,
  // Cash Ledger + Settings
  renderCashLedger, renderAccountsSettings,
  setLedgerFilter, clearLedgerFilters,
  openAddLedgerEntry, openEditLedgerEntry, handleDeleteLedgerEntry, openLedgerAttachment,
  openAddAccount, openEditAccount, handleDeleteAccount, setDefaultAccount,
  // Founder Capital
  renderFounderCapital,
  openAddFounderEntry, openEditFounderEntry, handleDeleteFounderEntry,
  // Projections
  renderProjections,
  // Monthly Summary
  renderMonthlySummary, setMonthlySummaryFilter,
  // Budget Planner
  renderBudgetPlanner, openAddBudget, openEditBudget, saveBudget,
  handleDeleteBudget, setBudgetFilter,
  // Reports
  renderReports, setReportType, setReportFilter,
  exportFinanceReportCSV, exportFinanceReportExcel, printFinanceReport,
};

const gEl = (id: string) => document.getElementById(id)!;

export async function loadFinance() {
  const [inv, bil, pay, bir, clients, projs, parts, sobs, pos, accts, ledger, founder, budgets, attachments, toReview, contracts, proposals] = await Promise.all([
    fetchInvoices(),
    fetchBills(),
    fetchPayrollRuns(),
    fetchBirFilings(),
    fetchClients(),
    fetchProjects(),
    fetchPartners(),
    fetchSOBs(),
    fetchPurchaseOrders(),
    fetchAccounts(),
    fetchLedger(),
    fetchFounderCapital(),
    fetchBudgets(),
    fetchAttachments(),
    fetchPaymentsToReview(),
    fetchContracts(),
    fetchProposals(),
  ]);
  setClients(clients || []);
  setProjects(projs || []);
  setPartners(parts || []);
  setInvoices(inv || []);
  setBills(bil || []);
  setPayroll(pay || []);
  setBirFilings(bir || []);
  setSOBs(sobs || []);
  setPOs(pos || []);
  setAccounts(accts || []);
  setLedger(ledger || []);
  setFounderCapital(founder || []);
  setBudgets(budgets || []);
  setAttachments(attachments || []);
  setPaymentsToReview(toReview || []);
  setContracts(contracts || []);
  setProposals(proposals || []);
  // Before drawing, so every screen shows the project's up-to-date status.
  await syncProjectStagesWithPayments();
  renderFinanceOverview(_invoices, _bills);
  renderReceivablesDashboard();
  renderARPipeline();
  renderAR(_invoices);
  renderOfficialReceipts();
  renderAP(_bills);
  renderPO(_pos);
  renderPayroll(_payroll);
  renderBIR();
  renderSOB(_sobs);
  renderCollections();
  renderCashLedger();
  renderFounderCapital();
  renderBudgetPlanner();
  renderMonthlySummary();
  renderProjections();
  renderReports();
  renderAccountsSettings();
}

export function showFinanceTab(name: string, el: HTMLElement) {
  document.querySelectorAll('.ftab').forEach(t => t.classList.remove('active'));
  gEl('ftab-' + name).classList.add('active');
  document.querySelectorAll('#finance-subtabs .sub-tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
}

export function showReceivablesTab(name: string, el: HTMLElement) {
  document.querySelectorAll('#ftab-receivables .rtab').forEach(t => t.classList.remove('active'));
  gEl('rtab-' + name).classList.add('active');
  document.querySelectorAll('#receivables-subtabs .sub-tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
}

export function showAnalysisTab(name: string, el: HTMLElement) {
  document.querySelectorAll('#ftab-analysis .atab').forEach(t => t.classList.remove('active'));
  gEl('ftab-' + name).classList.add('active');
  document.querySelectorAll('#analysis-subtabs .sub-tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
}

export function showPayablesTab(name: string, el: HTMLElement) {
  document.querySelectorAll('#ftab-payables .ptab').forEach(t => t.classList.remove('active'));
  gEl('ptab-' + name).classList.add('active');
  document.querySelectorAll('#payables-subtabs .sub-tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
}

// Billed, collected and still owed per project, worked out the same way as
// the Collections tab (projectBilling). It used to add up every invoice,
// drafts and cancelled ones included, and showed cancelled invoices as owed.
function renderRevenueByProject() {
  const el = document.getElementById('finance-revenue-by-project');
  if (!el) return;
  const rows = projectBilling({ sobs: _sobs, invoices: _invoices, projects: _projects }, localISODate());
  if (!rows.length) { el.innerHTML = '<div class="empty-state">Nothing billed yet</div>'; return; }
  el.innerHTML = `
    <table class="ledger-table" style="margin-top:0">
      <thead><tr><th>Project</th><th style="text-align:right">Billed</th><th style="text-align:right">Collected</th><th style="text-align:right">Still Owed</th></tr></thead>
      <tbody>
        ${rows.map(r => `
          <tr>
            <td style="font-weight:500;color:var(--ink)">${escapeHtml(r.name)}</td>
            <td class="amount-cell">${formatCurrency(r.billed)}</td>
            <td class="amount-cell" style="color:var(--green)">${formatCurrency(r.collected)}</td>
            <td class="amount-cell" style="${r.outstanding > 0 ? 'color:var(--red)' : ''}">${formatCurrency(r.outstanding)}</td>
          </tr>`).join('')}
      </tbody>
    </table>`;
}

// The §2 Dashboard as 7 labeled KPI groups (Cash Position, Revenue, Expenses,
// Profitability, Cash Flow, Receivables & Payables, Founder Capital) sharing
// one grid. Ledger figures come from the Cash Ledger + Founder Capital; AR/AP
// come from the invoice/bill summary, which is why each group says which — the
// charts below read revenue from paid invoices instead, and the two disagree
// legitimately. One canonical card per metric.
function _dashboardGroupsHTML(summary: ReturnType<typeof calcFinanceSummary>): string {
  const pos  = cashPosition(_ledger, _accounts);
  const eq   = founderEquity(_founderCapital);
  const now  = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const thisMonth = monthlySummary(_ledger, _founderCapital, { year, month, projectId: null });
  const thisYear  = monthlySummary(_ledger, _founderCapital, { year, month: null, projectId: null });
  const allTime   = monthlySummary(_ledger, _founderCapital, { year: null, month: null, projectId: null });
  const activeCount = _accounts.filter(a => a.is_active).length;

  const card = (label: string, value: number, color = '', sub = '', wide = false) =>
    `<div class="stat-card${wide ? ' kpi-hero' : ''}"><div class="stat-label">${label}</div><div class="stat-value" style="font-size:22px${color ? `;color:${color}` : ''}">${formatCurrency(value)}</div>${sub ? `<div class="stat-change">${sub}</div>` : ''}</div>`;
  // The groups label rows of one continuous grid rather than each opening a
  // grid of its own. Separate grids sized their columns to how many cards the
  // group happened to hold, so a card's width told you nothing and no two
  // groups lined up down the page.
  const group = (label: string, source: string, cards: string) =>
    `<div class="kpi-group-label">${label}${source ? `<span class="kpi-group-source">${source}</span>` : ''}</div>${cards}`;

  return `<div class="kpi-board">${[
    // One figure, not four. The per-type split is still computed and still
    // available per account in the Cash Ledger's own filter — it was just noise
    // at dashboard level, where the question is only "how much have we got".
    group('Cash Position', 'Cash ledger',
      card('Current Cash Balance', pos.total, 'var(--green)', `Across ${activeCount} account${activeCount !== 1 ? 's' : ''}`, true)),
    group('Revenue', 'Cash ledger',
      card('Revenue This Month', thisMonth.revenue, 'var(--green)') +
      card('Revenue This Year', thisYear.revenue, 'var(--green)')),
    group('Expenses', 'Cash ledger',
      card('Expenses This Month', thisMonth.expenses, 'var(--red)') +
      card('Expenses This Year', thisYear.expenses, 'var(--red)')),
    // Operating Expenses used to sit here too, holding thisYear.expenses — the
    // same number as Expenses This Year directly above, and worse, placed
    // beside Gross Income as though the two subtracted to Net Profit. They do
    // not: gross income takes off only the cost of services, net profit takes
    // off everything.
    group('Profitability', 'Cash ledger',
      card('Net Profit', thisYear.netProfit, thisYear.netProfit >= 0 ? 'var(--green)' : 'var(--red)', 'This year · revenue − all expenses') +
      card('Gross Income', thisYear.grossProfit, '', 'This year · revenue − cost of services')),
    group('Cash Flow', 'Cash ledger',
      card('Total Cash In', allTime.totalCashIn, 'var(--green)', 'All time') +
      card('Total Cash Out', allTime.totalCashOut, 'var(--red)', 'All time')),
    group('Receivables &amp; Payables', 'Invoices and bills',
      card('Accounts Receivable', summary.arOutstanding, '', `${summary.overdueCount} overdue (7+ days late)`) +
      card('Accounts Payable', summary.apOutstanding, '', `${summary.pendingBillsCount} pending bills`)),
    group('Founder Capital', '',
      card('Capital Invested', eq.totalCapital) +
      card('Owner Withdrawals', eq.totalWithdrawals) +
      card('Net Owner Equity', eq.netEquity, '', 'Capital − withdrawals')),
  ].join('')}</div>`;
}

// The founder's ten numbers (handover §9), added above the existing groups
// rather than rearranging them.
function _snapshotSectionHTML(): string {
  return snapshotHTML(financeSnapshot({
    sobs: _sobs, invoices: _invoices, bills: _bills, contracts: _contracts, ledger: _ledger,
    accounts: _accounts, projects: _projects, proposals: _proposals, budgets: _budgets, clients: _clients,
    paymentTermDays: APP_SETTINGS.finance.paymentTermDays,
  }, localISODate()));
}

export function renderFinanceOverview(invoices: Invoice[], bills: Bill[]) {
  const summary = calcFinanceSummary(invoices, bills, _payroll, new Date(), _sobs);

  // ── KPI groups (handout §2) ─────────────────────────────────────────────────
  // The snapshot is the summary; the older cash-ledger cards are kept, folded
  // away, until the founder signs off the Founder View (Audit 2) — showing both
  // put two different "profit" figures side by side.
  gEl('finance-stats').innerHTML = _snapshotSectionHTML() + `<details class="cash-details">
      <summary>Cash details · from the Cash Ledger</summary>
      ${_dashboardGroupsHTML(summary)}
    </details>`;

  // ── Charts ────────────────────────────────────────────────────────────────
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
    return { key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: d.toLocaleString('en-PH', { month: 'short' }) };
  });

  // From the Cash Ledger, like the cards above: money in and out by month,
  // leaving out founder money, transfers and adjustments. These used to read
  // paid invoices and bills, so they missed payroll and manual entries and
  // disagreed with the cards.
  const revByMonth  = Object.fromEntries(months.map(m => [m.key, 0]));
  const expByMonth  = Object.fromEntries(months.map(m => [m.key, 0]));
  for (const e of _ledger) {
    if (INTERNAL_CATEGORIES.includes(e.category ?? '')) continue;
    const k = (calendarDay(e.txn_date) ?? '').slice(0, 7);
    if (k in revByMonth) revByMonth[k] += e.cash_in || 0;
    if (k in expByMonth) expByMonth[k] += e.cash_out || 0;
  }
  const maxAR_AP  = Math.max(summary.arOutstanding, summary.apOutstanding, 1);

  // Gross profit per project this year: billed less direct costs. This chart
  // was labelled profitability but showed paid invoices — sales, not profit.
  const year = now.getFullYear();
  const projProfit = projectGrossProfit(
    { sobs: _sobs, invoices: _invoices, ledger: _ledger, projects: _projects },
    { from: `${year}-01-01`, to: `${year}-12-31` },
  ).sort((a, b) => Math.abs(b.grossProfit) - Math.abs(a.grossProfit)).slice(0, 5);  // biggest losses matter too
  const maxProj = Math.max(...projProfit.map(p => Math.abs(p.grossProfit)), 1);
  const yearEntries = filterEntries(_ledger, { year, month: null, projectId: null });

  const chartsEl = document.getElementById('finance-charts');
  if (chartsEl) {
    const paidDocs = 'Money in and out, from the Cash Ledger';
    chartsEl.innerHTML = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px">
        ${monthlyBarsHTML(
          'Monthly Revenue vs Expenses',
          months.map(m => ({ label: m.label, a: revByMonth[m.key], b: expByMonth[m.key] })),
          { a: 'Revenue', b: 'Expenses' },
          { a: 'var(--gold)', b: 'var(--linen-3)' },
          paidDocs,
        )}
        ${cashFlowTrendHTML(
          'Cash Flow Trend',
          months.map(m => ({ label: m.label, net: revByMonth[m.key] - expByMonth[m.key] })),
          `${paidDocs} · revenue less expenses`,
        )}
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px">
        <div class="card" style="padding:16px">
          ${chartHeadingHTML('Receivables vs Payables', 'Unpaid invoices and bills')}
          <div style="display:flex;flex-direction:column;gap:10px">
            <div>
              <div style="display:flex;justify-content:space-between;margin-bottom:4px"><span style="font-size:11px;color:var(--ink-2)">AR Outstanding</span><span style="font-size:11px;font-weight:600">${formatCurrency(summary.arOutstanding)}</span></div>
              <div style="height:8px;background:var(--linen-3);border-radius:4px"><div style="height:100%;width:${Math.round(summary.arOutstanding / maxAR_AP * 100)}%;background:var(--gold);border-radius:4px"></div></div>
            </div>
            <div>
              <div style="display:flex;justify-content:space-between;margin-bottom:4px"><span style="font-size:11px;color:var(--ink-2)">AP Outstanding</span><span style="font-size:11px;font-weight:600">${formatCurrency(summary.apOutstanding)}</span></div>
              <div style="height:8px;background:var(--linen-3);border-radius:4px"><div style="height:100%;width:${Math.round(summary.apOutstanding / maxAR_AP * 100)}%;background:var(--red);border-radius:4px;opacity:0.7"></div></div>
            </div>
          </div>
        </div>
        <div class="card" style="padding:16px">
          ${chartHeadingHTML('Project Profitability', `Gross profit (billed − direct costs), ${year}`)}
          ${projProfit.length === 0
            ? '<div style="font-size:12px;color:var(--ink-3)">Nothing billed to a project this year yet</div>'
            : projProfit.map(p => `
              <div style="margin-bottom:8px">
                <div style="display:flex;justify-content:space-between;margin-bottom:3px"><span style="font-size:11px;color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:60%">${escapeHtml(p.name)}</span><span style="font-size:11px;font-weight:600;color:${p.grossProfit >= 0 ? 'var(--ink)' : 'var(--red)'}">${formatCurrency(p.grossProfit)}${p.marginPct == null ? '' : ` · ${p.marginPct.toFixed(0)}%`}</span></div>
                <div style="height:6px;background:var(--linen-3);border-radius:3px"><div style="height:100%;width:${Math.round(Math.abs(p.grossProfit) / maxProj * 100)}%;background:${p.grossProfit >= 0 ? 'var(--green)' : 'var(--red)'};border-radius:3px;opacity:0.8"></div></div>
              </div>`).join('')}
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px">
        ${barChartHTML('Expense by Category', expenseByCategory(yearEntries), 'var(--red)', `From the cash ledger, ${year}`)}
        ${barChartHTML('Revenue by Category', revenueByCategory(yearEntries), 'var(--green)', `From the cash ledger, ${year}`)}
      </div>`;
  }

  // ── Revenue by Project table ───────────────────────────────────────────────
  renderRevenueByProject();

  // ── Unified Recent Activity feed ───────────────────────────────────────────
  const activity = [
    ...invoices.map(i => ({
      text: i.status === 'Paid'
        ? `Payment received — ${escapeHtml(i.client ?? '')}`
        : `Invoice ${escapeHtml(i.or_num)} issued — ${escapeHtml(i.client ?? '')}`,
      time: i.status === 'Paid' ? (i.payment_date || i.date || i.created_at || '') : (i.created_at || i.date || ''),
      dot: i.status === 'Paid' ? 'green' : i.status === 'Overdue' ? 'red' : 'blue',
      sub: formatCurrency(i.amount),
    })),
    ...bills.map(b => ({
      text: `Expense — ${escapeHtml(b.payee ?? '')} · ${escapeHtml(b.category ?? '')}`,
      time: b.created_at || b.date || '',
      dot: b.status === 'Paid' ? 'green' : 'blue',
      sub: formatCurrency(b.amount),
    })),
    ..._payroll.filter(p => p.status === 'Paid').map(p => ({
      text: `Payroll paid — ${escapeHtml(p.period)}`,
      time: p.created_at || '',
      dot: 'green',
      sub: formatCurrency(p.net),
    })),
    ..._birFilings.map(f => ({
      text: `BIR filing — ${escapeHtml(f.form)} · ${escapeHtml(f.period)}`,
      time: f.created_at || '',
      dot: 'blue',
      sub: '',
    })),
  ].filter(a => a.time).sort((a, b) => b.time.localeCompare(a.time)).slice(0, 8);

  const activityEl = document.getElementById('finance-recent-activity');
  if (activityEl) {
    activityEl.innerHTML = activity.length === 0
      ? '<div style="font-size:12px;color:var(--ink-3);padding:12px 0">No recent activity</div>'
      : activity.map(a => `
        <div class="activity-item">
          <div class="activity-dot ${a.dot}"></div>
          <div style="flex:1"><div class="activity-text">${a.text}</div><div class="activity-time">${displayDate(calendarDay(a.time) ?? a.time)}</div></div>
          ${a.sub ? `<div style="font-family:'Cormorant Garamond',serif;font-size:13px;font-weight:600;color:var(--ink-2)">${a.sub}</div>` : ''}
        </div>`).join('');
  }

  // Keep legacy AR/AP feeds if their containers still exist
  const arEl = document.getElementById('finance-recent-ar');
  const apEl = document.getElementById('finance-recent-ap');
  if (arEl) arEl.innerHTML = '';
  if (apEl) apEl.innerHTML = '';
}
