import { pathTo } from '@shared/documents/docTransitions.ts';
import { formatCurrency } from '@shared/utils/formatUtils.ts';
import { formatDateShort } from '@shared/utils/dateUtils.ts';
import { escapeHtml } from '@shared/utils/helpers.ts';
import { validateRequired } from '@shared/utils/validators.ts';
import { APP_SETTINGS } from '@config/settings.ts';
import { nextDocNumber } from '@shared/services/documents/docNumberService.ts';
import { logDocActivity } from '@shared/services/documents/activityLogService.ts';
import { getCurrentUser } from '@shared/core/authService.ts';
import { buildDocPDF, docPDFTotals } from '@shared/documents/pdfTemplate.ts';
import {
  AP_CATEGORIES, AP_STATUSES, AP_STATUS_CLASS, apRowHTML, billFormHTML,
} from '../templates/bills.ts';
import { paginationBar } from '../templates/invoices.ts';
import { createBill, updateBill, deleteBill, billPaidDate } from '@hq/finance/financeService.ts';
import { _bills, _projects, _accounts } from '@hq/core/state.ts';
import { reverseSourceFromLedger, syncSourceLedger } from '../ledgerPosting.ts';
import {
  recordAttachments, pickedFiles, checkPickedFiles, uploadRecordFiles, reportUpload,
  openRecordAttachments, openRecordPaperclip, paperclipHTML,
} from '../attachments.ts';
import { attachmentSectionHTML } from '../templates/attachments.ts';
import { canManageFinance } from '../financePermissions.ts';
import { localISODate } from '@shared/utils/dateUtils.ts';
import { toast, openModal, closeModal } from '@hq/core/ui.ts';
import type { Bill } from '@shared/types.ts';
import { loadFinance } from '../finance.ts';
import { missingProjectProblem } from '../plCategories.ts';

// Single source of truth for what a paid expense looks like in the Cash Ledger,
// shared by "Mark Paid" and by editing an expense's status straight to Paid.
async function syncBillToLedger(bill: Bill, createdBy: string | null = null) {
  return syncSourceLedger({
    isCash: bill.status === 'Paid' && !bill.archived_at,
    sourceType: 'bill', sourceId: bill.id, moduleSource: 'AP',
    category: bill.category || 'Miscellaneous',  // uncategorised is overhead, not a project cost
    description: `Expense — ${bill.vendor ?? bill.payee}`,
    txnDate: bill.paid_at ?? bill.date ?? null,
    referenceNo: bill.expense_number ?? null,
    accounts: _accounts,
    projectId: bill.project_id ?? null,
    paymentMethod: null,
    cashOut: bill.amount,
    createdBy,
  });
}

// ── AP module-level state ─────────────────────────────────────────────────────
let _editingBillId: number | null   = null;
let _apFilterCategory               = '';
let _apFilterStatus                 = '';
let _apFilterSearch                 = '';
let _apFilterDateFrom               = '';
let _apFilterDateTo                 = '';
let _apBillPage                     = 1;
let _approvingBillId: number | null = null;
const AP_PAGE_SIZE                  = 20;

// ── AP (Payables) ─────────────────────────────────────────────────────────────

export function setApFilter() {
  _apFilterCategory = (document.getElementById('ap-filter-cat')    as HTMLSelectElement | null)?.value ?? '';
  _apFilterStatus   = (document.getElementById('ap-filter-status') as HTMLSelectElement | null)?.value ?? '';
  _apFilterSearch   = (document.getElementById('ap-filter-search') as HTMLInputElement  | null)?.value.toLowerCase() ?? '';
  _apFilterDateFrom = (document.getElementById('ap-filter-from')   as HTMLInputElement  | null)?.value ?? '';
  _apFilterDateTo   = (document.getElementById('ap-filter-to')     as HTMLInputElement  | null)?.value ?? '';
  _apBillPage = 1;
  renderAP(_bills);
}

export function clearApFilters() {
  _apFilterCategory = '';
  _apFilterStatus   = '';
  _apFilterSearch   = '';
  _apFilterDateFrom = '';
  _apFilterDateTo   = '';
  _apBillPage = 1;
  renderAP(_bills);
}

export function setApBillPage(p: number) {
  _apBillPage = p;
  renderAP(_bills);
}

export function renderAP(bills: Bill[]) {
  const container = document.getElementById('ptab-expenses');
  if (!container) return;

  const active    = bills.filter(b => !b.archived_at);
  const now       = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const pendingBills     = active.filter(b => b.status === 'Pending');
  const forApprovalBills = active.filter(b => b.status === 'For Approval');
  const approvedBills    = active.filter(b => b.status === 'Approved');
  // Counts the month the money left, not the month the supplier dated the bill.
  const paidThisMonth    = active.filter(b => b.status === 'Paid' && billPaidDate(b).startsWith(thisMonth));

  let filtered = active;
  if (_apFilterCategory) filtered = filtered.filter(b => b.category === _apFilterCategory);
  if (_apFilterStatus)   filtered = filtered.filter(b => b.status   === _apFilterStatus);
  if (_apFilterSearch)   filtered = filtered.filter(b =>
    (b.vendor ?? b.payee ?? '').toLowerCase().includes(_apFilterSearch) ||
    (b.expense_number ?? '').toLowerCase().includes(_apFilterSearch)
  );
  if (_apFilterDateFrom) filtered = filtered.filter(b => !!b.date && b.date >= _apFilterDateFrom);
  if (_apFilterDateTo)   filtered = filtered.filter(b => !!b.date && b.date <= _apFilterDateTo);

  const hasFilters = !!(  _apFilterCategory || _apFilterStatus || _apFilterSearch || _apFilterDateFrom || _apFilterDateTo);
  const total      = filtered.length;
  const paged      = filtered.slice((_apBillPage - 1) * AP_PAGE_SIZE, _apBillPage * AP_PAGE_SIZE);

  const sumOf = (arr: Bill[]) => arr.reduce((s, b) => s + b.amount, 0);

  container.innerHTML = `
    <div class="finance-stat-grid" style="margin-bottom:16px">
      <div class="stat-card">
        <div class="stat-label">Pending</div>
        <div class="stat-value" style="font-size:22px">${formatCurrency(sumOf(pendingBills))}</div>
        <div class="stat-change">${pendingBills.length} expense${pendingBills.length !== 1 ? 's' : ''}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Awaiting Approval</div>
        <div class="stat-value" style="font-size:22px;color:var(--amber)">${forApprovalBills.length}</div>
        <div class="stat-change">${formatCurrency(sumOf(forApprovalBills))}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Approved</div>
        <div class="stat-value" style="font-size:22px;color:var(--blue)">${formatCurrency(sumOf(approvedBills))}</div>
        <div class="stat-change">${approvedBills.length} expense${approvedBills.length !== 1 ? 's' : ''}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Paid This Month</div>
        <div class="stat-value" style="font-size:22px;color:var(--green)">${formatCurrency(sumOf(paidThisMonth))}</div>
        <div class="stat-change">${paidThisMonth.length} payment${paidThisMonth.length !== 1 ? 's' : ''}</div>
      </div>
    </div>

    <div class="page-actions" style="margin-bottom:12px;flex-wrap:wrap;gap:8px">
      <div style="display:flex;gap:8px;flex:1;flex-wrap:wrap;align-items:center">
        <input class="form-input" id="ap-filter-search" placeholder="Search vendor or expense #…" value="${escapeHtml(_apFilterSearch)}" oninput="setApFilter()" style="width:220px"/>
        <select class="form-input" id="ap-filter-cat" onchange="setApFilter()" style="width:160px">
          <option value="">All Categories</option>
          ${AP_CATEGORIES.map(c => `<option${_apFilterCategory === c ? ' selected' : ''}>${escapeHtml(c)}</option>`).join('')}
        </select>
        <select class="form-input" id="ap-filter-status" onchange="setApFilter()" style="width:150px">
          <option value="">All Statuses</option>
          ${AP_STATUSES.map(s => `<option${_apFilterStatus === s ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('')}
        </select>
        <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--ink-3)">From
          <input class="form-input" id="ap-filter-from" type="date" value="${_apFilterDateFrom}" onchange="setApFilter()" style="width:140px"/></label>
        <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--ink-3)">To
          <input class="form-input" id="ap-filter-to"   type="date" value="${_apFilterDateTo}"   onchange="setApFilter()" style="width:140px"/></label>
        ${hasFilters ? `<button class="btn btn-ghost" onclick="clearApFilters()" style="font-size:12px">Clear filters</button>` : ''}
      </div>
      <button class="btn btn-primary" onclick="openAddBill()">+ New Expense</button>
    </div>

    <div style="border:1px solid var(--ink-4);overflow-x:auto">
      <table class="ledger-table">
        <thead>
          <tr>
            <th>Expense #</th>
            <th>Vendor</th>
            <th>Category</th>
            <th>Project</th>
            <th>Date</th>
            <th>Due Date</th>
            <th>Amount</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${paged.length
            ? paged.map(b => apRowHTML(b, _projects, paperclipHTML('bill', b.id, 'var(--green)'))).join('')
            : `<tr><td colspan="9"><div class="empty-state">${hasFilters ? 'No expenses match filters' : 'No expenses yet'}</div></td></tr>`}
        </tbody>
      </table>
      ${paginationBar(_apBillPage, total, AP_PAGE_SIZE, 'setApBillPage')}
    </div>`;
}

// ── Receipts ──────────────────────────────────────────────────────────────────
// An expense receipt is what substantiates a deduction, so it has to stay
// readable for years. Files, their uploader and date live in attachments.ts.

function billReceiptsHTML(b: Partial<Bill>): string {
  const items = b.id ? recordAttachments('bill', b.id) : [];
  return attachmentSectionHTML('bill', b.id, items, canManageFinance(), 'fb-receipt-file');
}

// Kept under its old name: rows and the activity log still call it.
export function openBillReceipt(id: number): void {
  openRecordPaperclip('bill', id);
}

export function openAddBill() {
  _editingBillId = null;
  openModal('New Expense', billFormHTML({}, false, _projects, APP_SETTINGS.finance.ewtRates as string[], billReceiptsHTML({})), saveBill);
}

export function openEditBill(id: number) {
  const b = _bills.find(x => x.id === id);
  if (!b) return;
  _editingBillId = id;
  openModal('Edit Expense', billFormHTML(b, true, _projects, APP_SETTINGS.finance.ewtRates as string[], billReceiptsHTML(b)), saveBill);
}

export async function saveBill() {
  const vendor = (document.getElementById('fb-vendor') as HTMLInputElement).value.trim();
  const err = validateRequired(vendor, 'Vendor');
  if (err) { toast(err, 'error'); return; }
  const amount = +((document.getElementById('fb-amount') as HTMLInputElement).value);
  if (!amount || amount <= 0) { toast('Amount must be greater than ₱0', 'error'); return; }

  const projVal  = (document.getElementById('fb-project')     as HTMLSelectElement).value;
  const expInput = (document.getElementById('fb-expense-num') as HTMLInputElement).value.trim();
  const expenseNumber = expInput
    || (_editingBillId
      ? (_bills.find(b => b.id === _editingBillId)?.expense_number ?? null)
      : nextDocNumber('EXP', _bills.map(b => b.expense_number ?? '')));

  // Receipts are uploaded once the expense exists (they need its id), but a
  // wrong file is caught now, before anything is saved.
  const existingBill = _editingBillId ? _bills.find(b => b.id === _editingBillId) : null;
  const receiptFiles = pickedFiles('fb-receipt-file');
  const badFile = checkPickedFiles(receiptFiles);
  if (badFile) { toast(badFile, 'error'); return; }

  const category = (document.getElementById('fb-category') as HTMLSelectElement).value;
  const noProject = missingProjectProblem(category, 'out', projVal ? +projVal : null);
  if (noProject) { toast(noProject, 'error'); return; }

  const payload: Partial<Bill> = {
    vendor,
    payee:          vendor,
    expense_number: expenseNumber,
    amount,
    category,
    project_id:     projVal ? +projVal : null,
    invoice_number: (document.getElementById('fb-invoice-num') as HTMLInputElement).value.trim()    || null,
    purchase_order: (document.getElementById('fb-po')          as HTMLInputElement).value.trim()    || null,
    date:           (document.getElementById('fb-bill-date')   as HTMLInputElement).value           || null,
    due_date:       (document.getElementById('fb-due-date')    as HTMLInputElement).value           || null,
    ewt:            (document.getElementById('fb-ewt')         as HTMLSelectElement).value,
    remarks:        (document.getElementById('fb-remarks')     as HTMLTextAreaElement).value.trim() || null,
  };

  const user = await getCurrentUser();
  const actor = user?.name ?? user?.email ?? null;
  let billId = _editingBillId;
  if (_editingBillId) {
    const statusEl = document.getElementById('fb-status') as HTMLSelectElement | null;
    if (statusEl) payload.status = statusEl.value;
    // Setting the status straight to Paid from this form is a payment too — it
    // needs a paid date, or the expense lands in the wrong month.
    if (payload.status === 'Paid' && !existingBill?.paid_at) {
      payload.paid_at = payload.date || localISODate();
    } else if (payload.status && payload.status !== 'Paid') {
      payload.paid_at = null;
    }
    const ok = await updateBill(_editingBillId, payload);
    if (!ok) { toast('Could not update expense', 'error'); return; }
    toast('Expense updated', 'success');
    await logDocActivity('bill', _editingBillId, expenseNumber, 'updated', actor);
  } else {
    payload.status = 'Pending';
    const result = await createBill(payload);
    if (!result) { toast('Could not add expense. Please try again.', 'error'); return; }
    billId = result.id;
    toast('Expense added', 'success');
    await logDocActivity('bill', result.id, expenseNumber, 'created', actor);
  }

  // Editing an expense to Paid used to write nothing to the Cash Ledger, so the
  // dashboard never moved. Sync covers post, correct and reverse alike.
  // A brand-new expense starts Pending, so there is no ledger row to reconcile.
  if (billId && _editingBillId) {
    const merged = { ...(existingBill ?? {}), ...payload, id: billId } as Bill;
    const res = await syncBillToLedger(merged, actor);
    if (res === 'no-account' && merged.status === 'Paid') {
      toast('Saved, but no financial account exists yet — add one under Finance → Settings so this shows on the dashboard.', 'error');
    }
  }
  if (billId && receiptFiles.length) {
    reportUpload(await uploadRecordFiles('bill', billId, receiptFiles));
  }
  closeModal();
  loadFinance();
}

export function openUploadReceipt(id: number) {
  openRecordAttachments('bill', id);
}

export async function submitBillForApproval(id: number) {
  if (!confirm('Submit this expense for approval?')) return;
  const ok = await updateBill(id, { status: 'For Approval' });
  if (!ok) { toast('Could not submit for approval', 'error'); return; }
  toast('Expense submitted for approval', 'success');
  loadFinance();
}

export async function approveBill(id: number) {
  const b = _bills.find(x => x.id === id);
  if (!b) return;
  _approvingBillId = id;
  // Usually the person clicking is the approver; they can still change it.
  const me = b.approved_by ? null : await getCurrentUser();
  openModal('Approve Expense', `
    <div style="margin-bottom:14px;font-size:13px;color:var(--ink-2)">
      Approving expense from <strong>${escapeHtml(b.vendor ?? b.payee)}</strong><br>
      <span style="font-family:'Cormorant Garamond',serif;font-size:22px;font-weight:700;color:var(--ink)">${formatCurrency(b.amount)}</span>
    </div>
    <div class="form-grid">
      <div class="form-group full">
        <div class="form-label">Approved By *</div>
        <input class="form-input" id="ap-approver" value="${escapeHtml(b.approved_by ?? me?.name ?? '')}" placeholder="Name of approver"/>
      </div>
    </div>`, saveApproveBill, 'Approve');
}

export async function saveApproveBill() {
  if (!_approvingBillId) return;
  const approver = (document.getElementById('ap-approver') as HTMLInputElement).value.trim();
  if (!approver) { toast('Approver name is required', 'error'); return; }
  const bill = _bills.find(b => b.id === _approvingBillId);
  // An approver may approve straight from Pending; the status rules still need
  // it to pass through For Approval, so each step is saved in turn.
  const steps = pathTo('bill', bill?.status ?? 'Pending', 'Approved');
  if (!steps) { toast(`A ${bill?.status ?? ''} expense cannot be approved`, 'error'); return; }
  for (const status of steps) {
    const patch: Partial<Bill> = status === 'Approved' ? { status, approved_by: approver } : { status };
    const ok = await updateBill(_approvingBillId, patch);
    if (!ok) { toast('Could not approve expense', 'error'); loadFinance(); return; }
    // Logged as it happens, so a failure on the next step still leaves a trace.
    if (status === 'For Approval') {
      await logDocActivity('bill', _approvingBillId, bill?.expense_number ?? null, 'submitted', approver);
    }
  }
  toast('Expense approved', 'success');
  await logDocActivity('bill', _approvingBillId, bill?.expense_number ?? null, 'approved', approver);
  _approvingBillId = null;
  closeModal();
  loadFinance();
}

// Rejected is its own status (the rules don't allow For Approval → Pending);
// "Back to Pending" then lets whoever raised it fix it and submit again.
export async function rejectBill(id: number) {
  if (!confirm('Reject this expense? It can be sent back to Pending to fix and resubmit.')) return;
  const bill = _bills.find(b => b.id === id);
  const ok = await updateBill(id, { status: 'Rejected' });
  if (!ok) { toast('Could not reject expense', 'error'); return; }
  toast('Expense rejected', '');
  const user = await getCurrentUser();
  await logDocActivity('bill', id, bill?.expense_number ?? null, 'rejected', user?.name ?? user?.email ?? null);
  loadFinance();
}

export async function reopenRejectedBill(id: number) {
  const bill = _bills.find(b => b.id === id);
  const ok = await updateBill(id, { status: 'Pending' });
  if (!ok) { toast('Could not reopen expense', 'error'); return; }
  toast('Expense back to Pending — edit it and submit again', '');
  const user = await getCurrentUser();
  await logDocActivity('bill', id, bill?.expense_number ?? null, 'updated', user?.name ?? user?.email ?? null, 'Reopened after rejection');
  loadFinance();
}

export async function markBillPaid(id: number) {
  if (!confirm('Mark this expense as Paid?')) return;
  const bill = _bills.find(b => b.id === id);
  // paid_at is what "Paid This Month" counts on — without it a June-dated
  // expense paid today would land in June and today's card would not move.
  const paid_at = localISODate();
  const ok = await updateBill(id, { status: 'Paid', paid_at });
  if (!ok) { toast('Could not mark as paid', 'error'); return; }
  toast('Expense marked as Paid', 'success');
  const user = await getCurrentUser();
  const actor = user?.name ?? user?.email ?? null;
  await logDocActivity('bill', id, bill?.expense_number ?? null, 'paid', actor);

  // §7 integration — a paid expense auto-posts a cash-out row to the Cash Ledger.
  if (bill) {
    const res = await syncBillToLedger({ ...bill, status: 'Paid', paid_at }, actor);
    if (res === 'no-account') {
      toast('Marked Paid, but it is NOT on the dashboard yet — add a financial account under Finance → Settings, then reopen this expense and save it.', 'error');
    }
  }
  loadFinance();
}

export async function archiveBill(id: number) {
  if (!confirm('Archive this expense? It will be hidden from the main view.')) return;
  const bill = _bills.find(b => b.id === id);
  const archived_at = new Date().toISOString();
  const ok = await updateBill(id, { archived_at } as Partial<Bill>);
  if (!ok) { toast('Could not archive expense', 'error'); return; }
  toast('Expense archived', '');
  const user = await getCurrentUser();
  await logDocActivity('bill', id, bill?.expense_number ?? null, 'archived', user?.name ?? user?.email ?? null);
  // Archived expenses drop out of every AP figure — take their cash off the
  // ledger too so the dashboard halves agree.
  if (bill) await syncBillToLedger({ ...bill, archived_at });
  loadFinance();
}

export async function handleDeleteBill(id: number) {
  if (!confirm('Delete this expense? This cannot be undone.')) return;
  const ok = await deleteBill(id);
  if (!ok) { toast('Could not delete expense', 'error'); return; }
  await reverseSourceFromLedger('bill', id);
  toast('Expense deleted', '');
  loadFinance();
}

export async function printExpenseVoucher(id: number) {
  const b = _bills.find(x => x.id === id);
  if (!b) return;
  const { company } = APP_SETTINGS;
  const ewtRate = b.ewt && b.ewt !== '0%' ? parseFloat(b.ewt) / 100 : 0;
  const ewtAmt  = b.amount * ewtRate;
  const netPay  = b.amount - ewtAmt;
  const proj    = _projects.find(p => p.id === b.project_id);
  const statusCls = AP_STATUS_CLASS[b.status] ?? 'pending';

  const body = `
<div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-bottom:28px">
  <div>
    <div class="label">Vendor</div>
    <div class="value" style="font-weight:600">${escapeHtml(b.vendor ?? b.payee)}</div>
    ${b.invoice_number ? `<div class="label">Vendor Invoice #</div><div class="value">${escapeHtml(b.invoice_number)}</div>` : ''}
    ${b.purchase_order ? `<div class="label">Purchase Order</div><div class="value">${escapeHtml(b.purchase_order)}</div>` : ''}
  </div>
  <div>
    <div class="label">Category</div>
    <div class="value">${escapeHtml(b.category ?? '—')}</div>
    <div class="label">Date</div>
    <div class="value">${b.date ? formatDateShort(b.date) : '—'}</div>
    ${b.due_date ? `<div class="label">Due Date</div><div class="value">${formatDateShort(b.due_date)}</div>` : ''}
    ${proj ? `<div class="label">Project</div><div class="value">${escapeHtml(proj.name)}</div>` : ''}
  </div>
</div>
<hr class="divider"/>
${docPDFTotals({ subtotal: b.amount, ewtRate: b.ewt, ewtAmount: ewtAmt, total: netPay, totalLabel: 'Net Payable' })}
${b.remarks ? `<hr class="divider"/><div class="label">Remarks</div><div class="value">${escapeHtml(b.remarks)}</div>` : ''}`

  const html = buildDocPDF({
    title: 'EXPENSE VOUCHER',
    number: b.expense_number ?? `EXP-${b.id}`,
    status: b.status,
    statusClass: statusCls,
    company: { name: company.name, address: company.address, email: company.email },
    body,
    sigLeft:  { label: 'Prepared By' },
    sigRight: b.approved_by ? { label: 'Approved By', name: b.approved_by } : { label: 'Approved By' },
  });

  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) { toast('Pop-up blocked — please allow pop-ups and try again', 'error'); return; }
  try {
    w.document.write(html);
    w.document.close();
    const user = await getCurrentUser();
    await logDocActivity('bill', id, b.expense_number ?? null, 'downloaded', user?.name ?? user?.email ?? null);
  } catch (error) {
    console.error('printExpenseVoucher failed:', error);
    w.close();
    toast('Could not generate PDF. Please try again.', 'error');
  }
}

// ── BIR ───────────────────────────────────────────────────────────────────────

