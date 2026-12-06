import { statusOptions } from '@shared/documents/docTransitions.ts';
import { EXPENSE_CATEGORY_OPTIONS } from '../plCategories.ts';
import type { Bill, Project } from '@shared/types.ts';
import { escapeHtml, jsArg } from '@shared/utils/helpers.ts';
import { formatCurrency } from '@shared/utils/formatUtils.ts';
import { formatDateShort } from '@shared/utils/dateUtils.ts';
import { _userRole } from '../../core/state.ts';
import { actionMenuHTML } from '@shared/components/actionMenu.ts';

const isApprover = () => _userRole === 'admin' || _userRole === 'finance_officer';

function toISODate(val: string | null | undefined): string {
  if (!val || val === '—') return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  const d = new Date(val);
  return isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

export function displayDate(val: string | null | undefined): string {
  if (!val || val === '—') return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return formatDateShort(val);
  return escapeHtml(String(val));
}

// The one expense list (plCategories.ts), shared with the Cash Ledger and budgets.
export const AP_CATEGORIES = EXPENSE_CATEGORY_OPTIONS;
export const AP_STATUSES   = ['Pending','For Approval','Approved','Rejected','Paid','Cancelled'];
export const AP_STATUS_CLASS: Record<string, string> = {
  'Pending':      'pending',
  'For Approval': 'for-approval',
  'Approved':     'ap-approved',
  'Rejected':     'rejected',
  'Paid':         'paid',
  'Cancelled':    'cancelled',
};

// ── Bill row ──────────────────────────────────────────────────────────────────

// `paperclip` is the row's receipt button, built by attachments.ts (it needs
// the attachment list, which this template does not see).
export function apRowHTML(b: Bill, projects: Project[], paperclip = ''): string {
  const vendor    = escapeHtml(b.vendor ?? b.payee ?? '—');
  const proj      = projects.find(p => p.id === b.project_id);
  const projName  = proj ? escapeHtml(proj.name) : '—';
  const statusCls = AP_STATUS_CLASS[b.status] ?? 'pending';

  // One next step as a button, everything else in the ⋯ menu — the same
  // pattern as Proposals and Projects. Five buttons in a row ran off the edge
  // of the table on a laptop, so only "Edit" was visible.
  const primary = (label: string, fn: string, color = 'var(--green)') =>
    `<button class="btn btn-ghost" style="padding:3px 8px;font-size:11px;color:${color}" onclick="${fn}(${b.id})">${label}</button>`;
  const item = (label: string, onclick: string, danger = false) =>
    `<button role="menuitem"${danger ? ' class="menu-danger"' : ''} onclick="${onclick}">${label}</button>`;
  const edit     = item('Edit', `openEditBill(${b.id})`);
  const receipt  = item('📎 Attach receipt', `openUploadReceipt(${b.id})`);
  const pdf      = item('PDF voucher', `printExpenseVoucher(${b.id})`);
  const activity = item('Activity Log', `openDocActivityLog('bill',${b.id},${jsArg(b.expense_number ?? String(b.id))})`);
  const archive  = item('Archive', `archiveBill(${b.id})`);
  const del      = item('Delete', `handleDeleteBill(${b.id})`, true);
  const menu = (items: string[]) => actionMenuHTML(items.join(''), `Actions for ${b.expense_number ?? 'expense'}`);

  let actions = '';
  if (b.status === 'Pending') {
    actions = (isApprover() ? primary('Approve', 'approveBill') : primary('Submit', 'submitBillForApproval', 'var(--blue)'))
      + menu([edit, receipt, activity, del]);
  } else if (b.status === 'For Approval') {
    actions = primary('Approve', 'approveBill') + menu([item('Reject', `rejectBill(${b.id})`, true), activity]);
  } else if (b.status === 'Approved') {
    actions = primary('Mark Paid', 'markBillPaid') + menu([pdf, activity]);
  } else if (b.status === 'Paid') {
    actions = menu([pdf, activity, archive]);
  } else if (b.status === 'Rejected') {
    actions = primary('Back to Pending', 'reopenRejectedBill', 'var(--ink-2)') + menu([activity, del]);
  } else if (b.status === 'Cancelled') {
    actions = menu([activity, archive]);
  }

  return `<tr>
    <td style="font-size:11px;color:var(--ink-3)">${escapeHtml(b.expense_number ?? '—')}</td>
    <td style="font-weight:500;color:var(--ink)">${vendor}${paperclip}</td>
    <td style="font-size:11px;color:var(--ink-3)">${escapeHtml(b.category ?? '—')}</td>
    <td style="font-size:11px;color:var(--ink-3)">${projName}</td>
    <td style="font-size:11px;color:var(--ink-3)">${displayDate(b.date)}</td>
    <td style="font-size:11px;color:var(--ink-3)">${displayDate(b.due_date)}</td>
    <td class="amount-cell">${formatCurrency(b.amount)}</td>
    <td><span class="badge badge-${statusCls}">${escapeHtml(b.status)}</span></td>
    <td style="text-align:right;width:1%;white-space:nowrap"><div class="flex-gap" style="gap:4px;justify-content:flex-end">${actions}</div></td>
  </tr>`;
}

// ── Bill form ─────────────────────────────────────────────────────────────────

export function billFormHTML(
  b: Partial<Bill> = {},
  isEdit: boolean,
  projects: Project[],
  ewtRates: string[],
  receiptsHTML = '',
): string {
  // An older expense may carry a category no longer offered; keep it so saving
  // doesn't quietly change it.
  const cats     = b.category && !AP_CATEGORIES.includes(b.category) ? [b.category, ...AP_CATEGORIES] : AP_CATEGORIES;
  const catOpts  = cats.map(c => `<option${c === b.category ? ' selected' : ''}>${escapeHtml(c)}</option>`).join('');
  const ewtOpts  = ewtRates.map(e => `<option${e === (b.ewt ?? '0%') ? ' selected' : ''}>${e}</option>`).join('');
  const projOpts = `<option value="">— No project —</option>` +
    projects.map(p => `<option value="${p.id}"${b.project_id === p.id ? ' selected' : ''}>${escapeHtml(p.name)}</option>`).join('');
  // Only where this expense can go next — the database refuses the rest.
  const statusOpts = statusOptions('bill', b.status ?? 'Pending')
    .map(s => `<option${s === b.status ? ' selected' : ''}>${s}</option>`).join('');

  return `<div class="form-grid">
    <div class="form-group"><div class="form-label">Expense #</div><input class="form-input" id="fb-expense-num" value="${escapeHtml(b.expense_number ?? '')}" placeholder="Auto-generated" ${isEdit ? '' : 'readonly'}/></div>
    <div class="form-group"><div class="form-label">Vendor *</div><input class="form-input" id="fb-vendor" value="${escapeHtml(b.vendor ?? b.payee ?? '')}" placeholder="Supplier or vendor name" required/></div>
    <div class="form-group"><div class="form-label">Category</div><select class="form-input" id="fb-category">${catOpts}</select></div>
    <div class="form-group"><div class="form-label">Project (optional)</div><select class="form-input" id="fb-project">${projOpts}</select></div>
    <div class="form-group"><div class="form-label">Vendor Invoice #</div><input class="form-input" id="fb-invoice-num" value="${escapeHtml(b.invoice_number ?? '')}" placeholder="Vendor's invoice ref"/></div>
    <div class="form-group"><div class="form-label">Purchase Order</div><input class="form-input" id="fb-po" value="${escapeHtml(b.purchase_order ?? '')}" placeholder="PO number"/></div>
    <div class="form-group"><div class="form-label">Date</div><input class="form-input" id="fb-bill-date" type="date" value="${toISODate(b.date)}"/></div>
    <div class="form-group"><div class="form-label">Due Date</div><input class="form-input" id="fb-due-date" type="date" value="${toISODate(b.due_date)}"/></div>
    <div class="form-group"><div class="form-label">Amount (₱) *</div><input class="form-input" id="fb-amount" type="number" min="0" step="0.01" value="${b.amount ?? 0}"/></div>
    <div class="form-group"><div class="form-label">EWT Rate</div><select class="form-input" id="fb-ewt">${ewtOpts}</select></div>
    <div class="form-group full">
      <div class="form-label">Receipts</div>
      ${receiptsHTML}
    </div>
    <div class="form-group full"><div class="form-label">Remarks</div><textarea class="form-input" id="fb-remarks" rows="2" placeholder="Notes or additional details">${escapeHtml(b.remarks ?? '')}</textarea></div>
    ${isEdit ? `<div class="form-group"><div class="form-label">Status</div><select class="form-input" id="fb-status">${statusOpts}</select></div>` : ''}
  </div>`;
}
