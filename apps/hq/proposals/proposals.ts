import { validateRequired } from '@shared/utils/validators.ts';
import { escapeHtml } from '@shared/utils/helpers.ts';
import { formatCurrency } from '@shared/utils/formatUtils.ts';
import { APP_SETTINGS } from '@config/settings.ts';
import { nextDocNumber } from '@shared/services/documents/docNumberService.ts';
import { logDocActivity } from '@shared/services/documents/activityLogService.ts';
import { getCurrentUser } from '@shared/core/authService.ts';
import { buildDocPDF, docPDFLineItemsTable, docPDFTotals } from '@shared/documents/pdfTemplate.ts';
import { openDocEmail } from '@shared/documents/docEmail.ts';
import { canTransition } from '@shared/documents/docTransitions.ts';
import {
  fetchProposals, createProposal, updateProposal, deleteProposal, calcWinRate,
  fetchProposalLineItems, upsertProposalLineItems, proposalValue,
  resolveProposalValue,
} from './proposalService.ts';
import { isFilledLineItem } from '@shared/documents/lineItems.ts';
import { fetchProjects, updateProject } from '@hq/projects/projectService.ts';
import { fetchClients } from '@hq/clients/clientService.ts';
import { _clients, _proposals, _projects, setClients, setProposals, setProjects } from '@hq/core/state.ts';
import { toast, openModal, closeModal } from '@hq/core/ui.ts';
import type { Proposal, ProposalLineItem } from '@shared/types.ts';
import {
  proposalTableHTML, proposalFormHTML, proposalWinRateHTML, proposalValueSummaryHTML,
  quoLineRowHTML,
} from './proposals.templates.ts';
import { openEmailCompose } from '@hq/google/google.ts';
import { todayISO } from '@shared/utils/dateUtils.ts';

const gEl  = (id: string) => document.getElementById(id)!;

let _editingProposalId: number | null = null;

export async function loadProposals() {
  // Projects come along so a Won quotation can say whether it has already been
  // converted; the page loads on its own, so _projects may be empty otherwise.
  const [proposals, clients, projects] = await Promise.all([
    fetchProposals(), fetchClients(), fetchProjects(),
  ]);
  setProposals(proposals);
  setClients(clients || []);
  setProjects(projects || []);
  renderProposals(_proposals);
}

export function renderProposals(proposals: Proposal[]) {
  const stats = calcWinRate(proposals);
  gEl('win-rate-pct').textContent              = stats.winRate + '%';
  gEl('win-rate-breakdown').innerHTML          = proposalWinRateHTML(stats);
  gEl('proposals-value-summary').innerHTML     = proposalValueSummaryHTML(stats);
  gEl('proposals-summary').textContent         = `${stats.total} proposals`;
  gEl('proposals-tbody').innerHTML             = proposalTableHTML(proposals, _projects);
}

export async function openAddProposal() {
  _editingProposalId = null;
  const quoNum = nextDocNumber('QUO', _proposals.map(p => p.quo_number ?? ''));
  const user   = await getCurrentUser();
  openModal(
    'New Quotation',
    proposalFormHTML(_clients, { quo_number: quoNum, status: 'Draft', prepared_by: user?.name ?? '' }, []),
    saveProposal,
  );
}

export async function openEditProposal(id: number) {
  const p = _proposals.find(x => x.id === id);
  if (!p) return;
  _editingProposalId = id;
  const items = await fetchProposalLineItems(id);
  openModal('Edit Quotation', proposalFormHTML(_clients, p, items), saveProposal);
}

export async function saveProposal() {
  const name = (document.getElementById('fp-name') as HTMLInputElement).value.trim();
  const err  = validateRequired(name, 'Proposal name');
  if (err) { toast(err, 'error'); return; }

  const quoNum = (document.getElementById('fp-quo-num') as HTMLInputElement).value.trim()
    || nextDocNumber('QUO', _proposals.map(p => p.quo_number ?? ''));

  const rows       = _collectQuoRows();
  const subtotal   = rows.reduce((s, r) => s + r.quantity * r.unit_price, 0);
  const vatAmount  = rows.reduce((s, r) => s + r.quantity * r.unit_price * (r.vat_rate / 100), 0);
  const totalAmount = subtotal + vatAmount;

  // A priced row with no wording is kept now rather than dropped, so say what
  // is missing instead of saving a quotation the client cannot read. Name the
  // row and its figure — "one of them is blank" is not something you can act on
  // when the rows all look filled in.
  const nameless = rows.find(r => !r.description.trim());
  if (nameless) {
    const where = nameless.rowNumber ? `Line ${nameless.rowNumber}` : 'A line item';
    toast(
      `${where} has ${formatCurrency(nameless.quantity * nameless.unit_price)} but no description — add one, or press × to remove the row`,
      'error',
    );
    return;
  }

  const existingValue = _proposals.find(p => p.id === _editingProposalId)?.value ?? 0;
  const resolvedValue = resolveProposalValue(totalAmount, existingValue);

  // Saving a ₱0 quotation used to happen silently, and the zero followed it all
  // the way to the client's PDF.
  if (!resolvedValue) {
    toast('Add a line item with a quantity and unit price — this quotation would save as ₱0', 'error');
    return;
  }

  const payload: Partial<Proposal> = {
    name,
    quo_number:       quoNum,
    client:           (document.getElementById('fp-client')       as HTMLInputElement).value.trim()    || null,
    client_tin:       (document.getElementById('fp-client-tin')   as HTMLInputElement).value.trim()    || null,
    business_address: (document.getElementById('fp-biz-address')  as HTMLInputElement).value.trim()    || null,
    sent:             (document.getElementById('fp-sent')          as HTMLInputElement).value           || null,
    valid_until:      (document.getElementById('fp-valid-until')   as HTMLInputElement).value           || null,
    followup:         (document.getElementById('fp-followup')      as HTMLInputElement).value           || null,
    prepared_by:      (document.getElementById('fp-prepared-by')   as HTMLInputElement).value.trim()    || null,
    notes:            (document.getElementById('fp-notes')         as HTMLTextAreaElement).value.trim() || null,
    status:           (document.getElementById('fp-status')        as HTMLSelectElement).value,
    subtotal,
    vat_amount:  vatAmount,
    total_amount: totalAmount,
    value:       resolvedValue,
  };

  const user  = await getCurrentUser();
  const actor = user?.name ?? user?.email ?? null;

  if (_editingProposalId) {
    const ok = await updateProposal(_editingProposalId, payload);
    if (!ok) { toast('Could not update proposal', 'error'); return; }
    await upsertProposalLineItems(_editingProposalId, rows);
    toast('Quotation updated', 'success');
    await logDocActivity('quotation', _editingProposalId, quoNum, 'updated', actor);
    await _syncLinkedProjectValue(_editingProposalId, resolvedValue, actor);
  } else {
    const result = await createProposal(payload);
    if (!result) { toast('Could not add quotation. Please try again.', 'error'); return; }
    await upsertProposalLineItems(result.id, rows);
    toast('Quotation created', 'success');
    await logDocActivity('quotation', result.id, quoNum, 'created', actor);
  }

  closeModal();
  loadProposals();
}

// A quotation and the project it became must show the same figure. Converting
// copied the value across once and the two never spoke again, so correcting one
// left the other on the old number with nothing to show which was right.
//
// This is the quotation -> project direction; projects.ts has the mirror. Both
// write through the service rather than calling each other's save, so there is
// no loop.
async function _syncLinkedProjectValue(
  proposalId: number,
  newValue: number,
  actor: string | null,
): Promise<void> {
  const project = _projects.find(p => p.proposal_id === proposalId);

  // Projects created before the link column existed have no proposal_id, so
  // there is nothing to sync and saving looks like it did nothing. Say so when
  // a project of the same name is clearly the one meant.
  if (!project) {
    const name = (document.getElementById('fp-name') as HTMLInputElement | null)?.value.trim() ?? '';
    const unlinked = name
      ? _projects.find(p => !p.proposal_id && p.name.trim().toLowerCase() === name.toLowerCase())
      : undefined;
    if (unlinked) {
      toast(`Project “${unlinked.name}” is not linked to this quotation, so its value was left alone`, 'error');
    }
    return;
  }

  if (project.value === newValue) return;

  const ok = await updateProject(project.id, {
    value: newValue,
    updated_at: new Date().toISOString(),
  });
  if (!ok) { toast('Quotation saved, but the project value could not be updated', 'error'); return; }
  toast(`Project “${project.name}” updated to ${formatCurrency(newValue)} to match`, 'success');
  await logDocActivity('quotation', proposalId, null, 'updated', actor);
  setProjects(await fetchProjects());
}

// rowNumber is the row's position on screen, counting from 1, so an error can
// point at the row the person is actually looking at.
type CollectedQuoRow = ProposalLineItem & { rowNumber: number };

function _collectQuoRows(): CollectedQuoRow[] {
  return Array.from(document.querySelectorAll<HTMLTableRowElement>('#quo-line-rows .quo-li-row'))
    .map((row, i) => ({
      rowNumber:   i + 1,
      description: (row.querySelector('.quo-li-desc')  as HTMLInputElement | null)?.value.trim() ?? '',
      quantity:    parseFloat((row.querySelector('.quo-li-qty')   as HTMLInputElement | null)?.value ?? '') || 0,
      unit_price:  parseFloat((row.querySelector('.quo-li-price') as HTMLInputElement | null)?.value ?? '') || 0,
      vat_rate:    parseFloat((row.querySelector('.quo-li-vat')   as HTMLInputElement | null)?.value ?? '') || 0,
    }))
    .filter(isFilledLineItem);
}

export function addQuoRow() {
  const tbody = document.getElementById('quo-line-rows');
  if (!tbody) return;
  const tr = document.createElement('tr');
  tr.innerHTML = quoLineRowHTML().replace('<tr class="quo-li-row">', '').replace('</tr>', '');
  tr.className = 'quo-li-row';
  tbody.appendChild(tr);
  recalcQuo();
}

export function recalcQuo() {
  const rows = document.querySelectorAll<HTMLTableRowElement>('#quo-line-rows .quo-li-row');
  let subtotal = 0;
  let vat      = 0;

  rows.forEach(row => {
    const qty     = parseFloat((row.querySelector('.quo-li-qty')   as HTMLInputElement)?.value ?? '0') || 0;
    const price   = parseFloat((row.querySelector('.quo-li-price') as HTMLInputElement)?.value ?? '0') || 0;
    const vatRate = parseFloat((row.querySelector('.quo-li-vat')   as HTMLInputElement)?.value ?? '0') || 0;
    const lineAmt = qty * price;
    const lineVat = lineAmt * (vatRate / 100);
    subtotal += lineAmt;
    vat      += lineVat;
    const totalCell = row.querySelector('.quo-li-total');
    if (totalCell) totalCell.textContent = `₱${(lineAmt + lineVat).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;
  });

  const total = subtotal + vat;
  const fmt = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;
  const sub = document.getElementById('fq-subtotal'); if (sub) sub.textContent = fmt(subtotal);
  const v   = document.getElementById('fq-vat');       if (v)   v.textContent   = fmt(vat);
  const tot = document.getElementById('fq-total');     if (tot) tot.textContent = fmt(total);
}

export function sendQuotationEmail(id: number) {
  const p = _proposals.find(x => x.id === id);
  if (!p) return;
  const { company } = APP_SETTINGS;
  const displayValue = proposalValue(p);
  openDocEmail({
    modalTitle:     'Send Quotation',
    docSummary:     `${p.quo_number ?? '—'} · ${p.client ?? p.name} · ₱${displayValue.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`,
    defaultSubject: `Quotation from ${company.name}`,
    defaultBody:    `Dear ${p.client ?? p.name},\n\nThank you for your interest. Please find attached our quotation ${p.quo_number ?? ''} for ${p.name}.\n\nThis quotation is valid until ${p.valid_until ?? 'further notice'}. Should you have any questions, feel free to reach out.\n\nWarm regards,\n${company.name}`,
    pdfHint:        'Download the PDF first to attach it to your email.',
    onSend: async () => {
      const user = await getCurrentUser();
      await logDocActivity('quotation', id, p.quo_number ?? null, 'sent', user?.name ?? user?.email ?? null);
      // Emailing a quotation moves it to Sent, the same way sendInvoiceEmail and
      // openSOBSendEmail do. Without this the quotation stayed on Draft, and Won
      // is only reachable from Sent — so a won quotation could never be recorded.
      if (canTransition('quotation', p.status, 'Sent')) {
        await updateProposal(id, { status: 'Sent' } as Partial<Proposal>);
        loadProposals();
      }
    },
  });
}

// A sales follow-up for a quotation already sent, through the company Gmail
// (handover §13.5): compose from the template, review, then send. Logged
// against the quotation and its client.
export async function emailQuotationFollowUp(id: number) {
  const p = _proposals.find(x => x.id === id);
  if (!p) return;
  const client = _clients.find(c => c.name.trim().toLowerCase() === (p.client ?? '').trim().toLowerCase());
  await openEmailCompose({
    to: client?.email ?? '',
    about: `Quotation: ${p.quo_number ?? p.name}${p.client ? ` · ${p.client}` : ''}`,
    template: 'sales_followup',
    context: { contactName: client?.contact, quotationNumber: p.quo_number, quotationName: p.name },
    clientId: client?.id ?? null,
    proposalId: p.id,
  });
}

// For a quotation sent outside HQ. Same move the Email action makes, without
// pretending to send anything.
export async function markQuotationSent(id: number) {
  const p = _proposals.find(x => x.id === id);
  if (!p) return;
  if (!canTransition('quotation', p.status, 'Sent')) {
    toast(`A ${p.status} quotation cannot be marked as sent`, 'error');
    return;
  }
  // Record the day it went out, unless one was typed in already — the Sent
  // column and the follow-up reminder both read it.
  const ok = await updateProposal(id, { status: 'Sent', sent: p.sent || todayISO() } as Partial<Proposal>);
  if (!ok) return;                      // updateProposal already explains why
  toast(`${p.quo_number ?? 'Quotation'} marked as sent`, 'success');
  const user = await getCurrentUser();
  await logDocActivity('quotation', id, p.quo_number ?? null, 'sent', user?.name ?? user?.email ?? null);
  loadProposals();
}

// Won or Lost, straight from the list — before, the only way was Edit and
// changing the status there. Winning offers to create the project straight
// away (the same conversion as the row's "→ Project"), so a won quotation
// doesn't sit without one.
export async function markQuotationOutcome(id: number, outcome: 'Won' | 'Lost') {
  const p = _proposals.find(x => x.id === id);
  if (!p) return;
  if (!canTransition('quotation', p.status, outcome) || p.status === outcome) {
    toast(`A ${p.status} quotation cannot be marked ${outcome.toLowerCase()}`, 'error');
    return;
  }
  if (!confirm(`Mark ${p.quo_number ?? 'this quotation'} as ${outcome}?`)) return;
  const ok = await updateProposal(id, { status: outcome } as Partial<Proposal>);
  if (!ok) return;                      // updateProposal already explains why
  toast(`${p.quo_number ?? 'Quotation'} marked as ${outcome.toLowerCase()}`, 'success');
  const user = await getCurrentUser();
  await logDocActivity('quotation', id, p.quo_number ?? null, 'updated', user?.name ?? user?.email ?? null, `Marked ${outcome}`);
  await loadProposals();
  const hasProject = _projects.some(x => x.proposal_id === id);
  if (outcome === 'Won' && !hasProject && confirm(`Create the project for "${p.name}" now?`)) {
    // Loaded on use: the projects module imports this one.
    const { convertProposalToProject } = await import('@hq/projects/projects.ts');
    await convertProposalToProject(id);
  }
}

export async function handleDeleteProposal(id: number) {
  if (!confirm('Delete this proposal? This cannot be undone.')) return;
  const ok = await deleteProposal(id);
  if (!ok) { toast('Could not delete proposal', 'error'); return; }
  toast('Proposal deleted', '');
  loadProposals();
}

export async function printQuotation(id: number) {
  const p = _proposals.find(x => x.id === id);
  if (!p) return;
  const { company } = APP_SETTINGS;
  const items = await fetchProposalLineItems(id);

  const docItems = items.map(i => ({
    description: i.description,
    quantity:    i.quantity,
    unit_price:  i.unit_price,
    vat_rate:    i.vat_rate,
  }));

  // `||` not `??` — these columns were added with DEFAULT 0, so an older
  // quotation holds 0 rather than null and would print as ₱0.00.
  const subtotal    = p.subtotal || p.value || 0;
  const vatAmount   = p.vat_amount || 0;
  const totalAmount = proposalValue(p);

  const body = `
<div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-bottom:28px">
  <div>
    <div class="label">Prepared For</div>
    <div class="value" style="font-weight:600">${escapeHtml(p.client ?? '—')}</div>
    ${p.client_tin       ? `<div class="label">TIN</div><div class="value">${escapeHtml(p.client_tin)}</div>` : ''}
    ${p.business_address ? `<div class="label">Address</div><div class="value">${escapeHtml(p.business_address)}</div>` : ''}
  </div>
  <div>
    ${p.sent        ? `<div class="label">Date Issued</div><div class="value">${p.sent}</div>` : ''}
    ${p.valid_until ? `<div class="label">Valid Until</div><div class="value">${p.valid_until}</div>` : ''}
  </div>
</div>
${docItems.length ? `<hr class="divider"/>${docPDFLineItemsTable(docItems)}<hr class="divider"/>` : ''}
${docPDFTotals({ subtotal, vat: vatAmount, total: totalAmount })}
${p.notes ? `<hr class="divider"/><div class="label">Notes / Terms</div><div class="value" style="white-space:pre-line">${escapeHtml(p.notes)}</div>` : ''}`;

  const html = buildDocPDF({
    title:       'QUOTATION',
    number:      p.quo_number ?? `QUO-${p.id}`,
    status:      p.status,
    statusClass: p.status === 'Won' ? 'paid' : p.status === 'Lost' || p.status === 'Expired' ? 'cancelled' : p.status === 'Sent' ? 'sent' : 'draft',
    company:     { name: company.name, address: company.address, email: company.email },
    body,
    sigLeft:  p.prepared_by ? { label: 'Prepared By', name: p.prepared_by } : { label: 'Prepared By' },
    sigRight: { label: 'Accepted By', name: '' },
    showTin:  true,
    showBanking: false,
  });

  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) { toast('Pop-up blocked — please allow pop-ups and try again', 'error'); return; }
  try {
    w.document.write(html);
    w.document.close();
    const user = await getCurrentUser();
    await logDocActivity('quotation', id, p.quo_number ?? null, 'downloaded', user?.name ?? user?.email ?? null);
  } catch (error) {
    console.error('printQuotation failed:', error);
    w.close();
    toast('Could not generate PDF. Please try again.', 'error');
  }
}
