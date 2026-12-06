import type { Client, Project, Proposal, Invoice, SOB } from '@shared/types.ts';
import { escapeHtml, statusClass, jsArg } from '@shared/utils/helpers.ts';
import { localISODate } from '@shared/utils/dateUtils.ts';
import { projectBilling } from '@hq/finance/businessPL.ts';
import { formatCurrency } from '@shared/utils/formatUtils.ts';
import { formatDateShort } from '@shared/utils/dateUtils.ts';
import { actionMenuHTML } from '@shared/components/actionMenu.ts';
import { APP_SETTINGS } from '@config/settings.ts';
import { statusOptions, isDocumentDerived, documentDerivedNote, projectStatusLabel } from '@shared/projects/projectStatus.ts';
import { PROJECT_PIPELINE } from '@shared/projects/projectStatus.ts';

function activityDot(status: string): string {
  if (status === 'Won' || status === 'Active' || status === 'Paid') return 'green';
  if (status === 'Lost' || status === 'Overdue') return 'red';
  return 'blue';
}

// ── Project list templates ────────────────────────────────────────────────────

// The OR numbers raised against a project. Matched on the invoice's project
// link, not on the client's name — a client with several projects would
// otherwise show the same receipts under every one of them.
// What the client has paid on this project, in one line — rather than a list
// of every receipt, which grows by one per part payment. The receipts are in
// the project's details window.
export interface ProjectPayments {
  billed: number;
  collected: number;
  receipts: number;     // paid official receipts
}

export function projectPaymentsCell(pay: ProjectPayments | undefined): string {
  if (!pay || pay.billed <= 0) return '<span style="font-size:11px;color:var(--ink-3)">Not billed yet</span>';
  const receipts = pay.receipts
    ? `<div style="font-size:10.5px;color:var(--ink-3)">${pay.receipts} receipt${pay.receipts !== 1 ? 's' : ''}</div>` : '';
  if (pay.collected >= pay.billed) {
    return `<div style="font-size:12px;color:var(--green);font-weight:600;white-space:nowrap">Paid in full</div>${receipts}`;
  }
  const pct = Math.max(0, Math.min(100, Math.round((pay.collected / pay.billed) * 100)));
  return `<div style="font-size:12px;white-space:nowrap">${formatCurrency(pay.collected)} <span style="color:var(--ink-3)">of ${formatCurrency(pay.billed)}</span></div>
    <div style="height:4px;background:var(--linen-3);border-radius:2px;margin:4px 0 2px;max-width:140px" aria-label="${pct}% paid">
      <div style="height:100%;width:${pct}%;background:var(--green);border-radius:2px"></div></div>${receipts}`;
}

export function projectRowHTML(p: Project, payments?: ProjectPayments): string {
  return `
    <tr>
      <td>
        <div class="project-name">${escapeHtml(p.name)}</div>
        <div class="project-client">${escapeHtml(p.client || '—')}${p.code ? ` · ${escapeHtml(p.code)}` : ''}</div>
      </td>
      <td><span class="badge badge-${statusClass(p.status)}" style="white-space:nowrap">${escapeHtml(projectStatusLabel(p.status))}</span></td>
      <td style="font-size:11px;color:var(--ink-3)">${escapeHtml(p.category || '—')}<div>${escapeHtml(p.brand || '—')}</div></td>
      <td class="project-value">${formatCurrency(p.value)}</td>
      <td>${projectPaymentsCell(payments)}</td>
      <td style="font-size:10.5px;color:var(--ink-3)">${formatDateShort((p.updated_at || p.created_at || '').slice(0, 10))}</td>
      <td style="text-align:right;width:1%;white-space:nowrap">
        ${actionMenuHTML(`
          <button role="menuitem" onclick="openProjectDetail(${p.id})">View</button>
          <button role="menuitem" onclick="openEditProject(${p.id})">Edit</button>
          <div class="action-menu-sep"></div>
          <button role="menuitem" class="menu-danger" onclick="handleDeleteProject(${p.id})">Delete</button>`,
          `Actions for ${p.name}`)}
      </td>
    </tr>`;
}

export function projectTableHTML(projects: Project[], payments: Record<number, ProjectPayments> = {}): string {
  return projects.length
    ? projects.map(p => projectRowHTML(p, payments[p.id])).join('')
    : `<tr><td colspan="7"><div class="empty-state">No projects yet — start one with \\ New Project</div></td></tr>`;
}

// ── Project form template ─────────────────────────────────────────────────────

// A stage a document put the project in is shown, not offered. Editing the
// project's notes must never be able to walk its billing back a step, and a
// status that disagrees with the paperwork is worse than one you cannot change
// here — the Billing Pipeline moves it when the next document is raised.
//
// The hidden input keeps #fp2-status readable by saveProject either way.
function statusFieldHTML(current: string, options: string): string {
  if (!isDocumentDerived(current))
    return `<select class="form-input" id="fp2-status">${options}</select>`;

  return `
    <input type="hidden" id="fp2-status" value="${escapeHtml(current)}"/>
    <div class="form-input" style="background:var(--ink-5);color:var(--ink-2);display:flex;align-items:center;gap:6px;cursor:not-allowed">
      <span class="badge badge-${statusClass(current)}">${escapeHtml(projectStatusLabel(current))}</span>
    </div>
    <div style="font-size:10.5px;color:var(--ink-3);margin-top:4px">${escapeHtml(documentDerivedNote(current))}</div>`;
}

export function projectFormHTML(clients: Client[], p: Partial<Project> = {}): string {
  const brands     = (APP_SETTINGS.company.brands || ['DestineVents', 'DDC', 'AYA Baguio']).map((b: string) => `<option${b === p.brand ? ' selected' : ''}>${escapeHtml(b)}</option>`).join('');
  const statuses   = statusOptions(p.status ?? '').map(s => `<option value="${escapeHtml(s)}"${s === p.status ? ' selected' : ''}>${escapeHtml(projectStatusLabel(s))}</option>`).join('');
  const cats       = ['Events', 'Training', 'Digital', 'CSR', 'Community'].map(c => `<option${c === p.category ? ' selected' : ''}>${c}</option>`).join('');
  const clientOpts = clients.map(c => `<option value="${escapeHtml(c.name)}"/>`).join('');
  return `
    <datalist id="hq-client-list">${clientOpts}</datalist>
    <div id="fp2-error" class="modal-error"></div>
    <div class="form-grid">
      <div class="form-group full"><div class="form-label">Project Name</div><input class="form-input" id="fp2-name" value="${escapeHtml(p.name || '')}" placeholder="e.g. DTI MSME Innovation Summit"/></div>
      <div class="form-group"><div class="form-label">Project Code</div><input class="form-input" id="fp2-code" value="${escapeHtml(p.code || '')}" placeholder="Auto-generated if blank"/></div>
      <div class="form-group"><div class="form-label">Client</div><input class="form-input" id="fp2-client" value="${escapeHtml(p.client || '')}" list="hq-client-list" placeholder="Client / org name" autocomplete="off"/></div>
      <div class="form-group"><div class="form-label">Value (₱)</div><input class="form-input" id="fp2-value" type="number" value="${p.value || 0}" min="0"/></div>
      <div class="form-group"><div class="form-label">Brand</div><select class="form-input" id="fp2-brand">${brands}</select></div>
      <div class="form-group"><div class="form-label">Category</div><select class="form-input" id="fp2-category">${cats}</select></div>
      <div class="form-group"><div class="form-label">Status</div>${statusFieldHTML(p.status ?? '', statuses)}</div>
      <div class="form-group full"><div class="form-label">Notes</div><textarea class="form-input" id="fp2-notes" rows="2" placeholder="Any relevant details…">${escapeHtml(p.notes || '')}</textarea></div>
    </div>`;
}

export function newClientBannerHTML(clientName: string): string {
  return `
    <div id="new-client-banner" style="background:#fef9ec;border:1px solid var(--amber);border-radius:4px;padding:10px 14px;margin-bottom:16px;display:flex;align-items:center;gap:10px;font-size:12px">
      <span style="color:var(--amber);font-size:14px">⚠</span>
      <span style="flex:1"><strong>${escapeHtml(clientName)}</strong> is not in your client list yet.</span>
      <button class="btn btn-ghost" style="font-size:11px;padding:3px 10px" onclick="addClientFromProposal(${jsArg(clientName)})">+ Add as Client</button>
    </div>`;
}

// ── Project detail template ───────────────────────────────────────────────────

export function projectDetailHTML(p: Project, proposals: Proposal[], invoices: Invoice[], sobs: SOB[] = []): string {
  const match  = (n: string | null | undefined) => n?.toLowerCase() === (p.client || '').toLowerCase();
  const pProps = proposals.filter(x => match(x.client));
  // The proposal this project was actually converted from, as opposed to the
  // list below, which is every proposal sharing the client's name.
  const origin = p.proposal_id ? proposals.find(x => x.id === p.proposal_id) ?? null : null;
  const pInvs  = invoices.filter(i => match(i.client));
  // Invoices raised against this project, kept apart from the client's others.
  // Mixing them meant a client with several projects saw the same receipts on
  // every one, with no way to tell which job had actually been billed.
  const mineInvs  = invoices.filter(i => i.project_id === p.id);
  const otherInvs = pInvs.filter(i => i.project_id !== p.id);
  // This project's own money, worked out like the Collections tab. These used
  // to add up every invoice for the client by name, so each of a client's
  // projects showed the client's total.
  const billing = projectBilling({ sobs, invoices, projects: [p] }, localISODate()).find(r => r.projectId === p.id);
  const paid   = billing?.collected ?? 0;
  const owed   = billing?.outstanding ?? 0;

  return `
    <div style="margin-bottom:12px">
      <span class="badge badge-${statusClass(p.status)}">${escapeHtml(projectStatusLabel(p.status))}</span>
      <span style="font-size:11px;color:var(--ink-3);margin-left:8px">${escapeHtml(p.category || '—')} · ${escapeHtml(p.brand || '—')}</span>
      ${p.client ? `<span style="font-size:11px;color:var(--ink-3);margin-left:8px">· ${escapeHtml(p.client)}</span>` : ''}
      ${origin ? `<span style="font-size:11px;color:var(--ink-3);margin-left:8px" title="This project was created from that quotation">· won from ${escapeHtml(origin.name)}</span>` : ''}
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:16px">
      <div class="stat-card" style="padding:10px 12px"><div class="stat-label">Project Value</div><div style="font-family:'Cormorant Garamond',serif;font-size:18px;font-weight:700">${formatCurrency(p.value)}</div></div>
      <div class="stat-card" style="padding:10px 12px"><div class="stat-label">Revenue Paid</div><div style="font-family:'Cormorant Garamond',serif;font-size:18px;font-weight:700;color:var(--green)">${formatCurrency(paid)}</div></div>
      <div class="stat-card" style="padding:10px 12px"><div class="stat-label">Outstanding</div><div style="font-family:'Cormorant Garamond',serif;font-size:18px;font-weight:700;${owed > 0 ? 'color:var(--amber)' : ''}">${formatCurrency(owed)}</div></div>
    </div>
    ${p.status === PROJECT_PIPELINE[0] ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;padding:8px 10px;border:1px solid var(--ink-4);border-radius:6px">
      <span style="font-size:11.5px;color:var(--ink-2)">Next step: bill the client for this project.</span>
      <button class="btn btn-primary btn-sm" onclick="openARProjectSOB(${p.id})">Raise statement of billing</button>
    </div>` : ''}
    ${p.notes ? `<div style="font-size:11.5px;color:var(--ink-2);margin-bottom:14px;padding:8px 10px;background:var(--ink-5);border-radius:6px">${escapeHtml(p.notes)}</div>` : ''}
    <div class="card-title" style="margin-bottom:6px">Client Proposals (${pProps.length})</div>
    ${pProps.length ? pProps.map(x => `
      <div class="activity-item">
        <div class="activity-dot ${activityDot(x.status)}"></div>
        <div style="flex:1"><div class="activity-text">${escapeHtml(x.name)}${x.id === p.proposal_id ? ` <span style="font-size:10px;color:var(--green)">· won this project</span>` : ''}</div></div>
        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-family:'Cormorant Garamond',serif;font-size:13px">${formatCurrency(x.value)}</span>
          <span class="badge badge-${statusClass(x.status)}">${escapeHtml(x.status)}</span>
        </div>
      </div>`).join('') : '<div style="font-size:11px;color:var(--ink-3);padding:4px 0 10px">No proposals for this client</div>'}
    <div class="card-title" style="margin:12px 0 6px">Invoices &amp; Official Receipts (${mineInvs.length})</div>
    ${mineInvs.length ? mineInvs.map(invoiceLineHTML).join('') : '<div style="font-size:11px;color:var(--ink-3);padding:4px 0">No invoices raised against this project yet</div>'}
    ${otherInvs.length ? `
      <div class="card-title" style="margin:12px 0 6px">Other invoices for ${escapeHtml(p.client ?? 'this client')} (${otherInvs.length})</div>
      <div style="font-size:10.5px;color:var(--ink-3);margin-bottom:4px">Not linked to this project</div>
      ${otherInvs.map(invoiceLineHTML).join('')}` : ''}`;
}

function invoiceLineHTML(i: Invoice): string {
  return `
    <div class="activity-item">
      <div class="activity-dot ${activityDot(i.status)}"></div>
      <div style="flex:1"><div class="activity-text">${escapeHtml(i.or_num)}</div></div>
      <div style="display:flex;align-items:center;gap:8px">
        <span style="font-family:'Cormorant Garamond',serif;font-size:13px">${formatCurrency(i.amount)}</span>
        <span class="badge badge-${statusClass(i.status)}">${escapeHtml(i.status)}</span>
      </div>
    </div>`;
}
