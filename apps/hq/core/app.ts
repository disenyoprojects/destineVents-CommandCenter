// ─── HQ APP SHELL: auth, routing, realtime, dashboard, window shims ──────────
// Top of the module graph. index.html keeps its inline onclick handlers, so
// every function they reference is re-attached to window at the bottom.
import { sb } from '@shared/core/supabase';
import { signIn, signOut, getSession } from '@shared/core/authService.ts';
import { formatCurrency } from '@shared/utils/formatUtils.ts';
import { isInFlight } from '@shared/projects/projectStatus.ts';
import { formatDateShort, todayISO } from '@shared/utils/dateUtils.ts';
import { escapeHtml } from '@shared/utils/helpers.ts';
import { fetchClients } from '@hq/clients/clientService.ts';
import { fetchProposals, calcWinRate } from '@hq/proposals/proposalService.ts';
import { fetchPartners } from '@hq/partners/partnerService.ts';
import { fetchInvoices, fetchBills } from '@hq/finance/financeService.ts';
import { fetchProjects } from '@hq/projects/projectService.ts';
import {
  _clients, _proposals, _partners, _invoices, _projects,
  setClients, setProposals, setPartners, setInvoices, setBills, setProjects, setUserRole,
} from './state.ts';
import { toast, closeModal, saveModal, toggleHqNav } from './ui.ts';
import {
  loadClients, openAddClient, openEditClient, handleDeleteClient,
  openClientDetail, setClientStageFilter, emailClient,
} from '../clients/clients.ts';
import {
  loadProposals, openAddProposal, openEditProposal, handleDeleteProposal,
  printQuotation, addQuoRow, recalcQuo, sendQuotationEmail, markQuotationSent, emailQuotationFollowUp, markQuotationOutcome,
} from '../proposals/proposals.ts';
import { openDocActivityLog } from '@shared/documents/activityLogUI.ts';
import {
  loadPartners, filterPartners, openAddPartner, openEditPartner, handleDeletePartner,
} from '../partners/partners.ts';
import {
  loadDocuments, handleFileSelect, openDocPreview, closeDocPreview, handleDeleteDocument,
  showDocumentsTab,
} from '../documents/documents.ts';
import {
  loadContracts,
  openAddContract, openEditContract, saveContract, handleDeleteContract,
  sendContract, markContractSigned, activateContract, completeContract,
  terminateContract, archiveContract, printContract,
  setContractFilter, clearContractFilters,
} from '../documents/contracts.ts';
import {
  loadImpact, saveImpactEntry, openEditImpact, handleDeleteImpact,
} from '../impact/impact.ts';
import {
  loadFinance, showFinanceTab, openFileBir, saveBirFiling,
  openAddInvoice, openEditInvoice, saveInvoice, handleDeleteInvoice,
  openDuplicateInvoice, printInvoice, archiveInvoice, restoreInvoice,
  toggleArchivedInvoices, openInvoiceFromSOB,
  openPaymentLink, copyPaymentLink,
  openBpiQr, copyBpiText, downloadBpiQr,
  openRecordPayment, openRecordPaymentBpi, saveRecordPayment, issueInvoice,
  addInvoiceRow, recalcInvoice, togglePaymentFields,
  openAddBill, openEditBill, handleDeleteBill, saveBill,
  openUploadReceipt, openBillReceipt,
  submitBillForApproval, approveBill, saveApproveBill, rejectBill, reopenRejectedBill,
  markBillPaid, archiveBill, printExpenseVoucher,
  setApFilter, clearApFilters, setApBillPage,
  openAddPO, openEditPO, savePO, handleDeletePO,
  sendPO, approvePO, markPOFulfilled, cancelPO, archivePO, printPO,
  addPORow, recalcPO, setPOFilter, clearPOFilters, setPOPage,
  openARProjectSOB, advanceARProjectStage,
  sendInvoiceEmail, printOfficialReceipt, openPaymentHistory,
  toggleActionMenu,
  togglePaidInvoices, setInvoicePage, setORPage,
  showReceivablesTab, showPayablesTab, showAnalysisTab,
  showBIRTab, renderBIRReports,
  setBIRReportPeriod, setBIRReportYear, setBIRReportMonth, setBIRReportQuarter,
  printBIRReport, exportBIRReportCSV, exportBIRReportExcel,
  setLedgerFilter, clearLedgerFilters,
  openAddLedgerEntry, openEditLedgerEntry, handleDeleteLedgerEntry, openLedgerAttachment,
  openAddAccount, openEditAccount, handleDeleteAccount, setDefaultAccount,
  openAddFounderEntry, openEditFounderEntry, handleDeleteFounderEntry,
  setMonthlySummaryFilter,
  setReportType, setReportFilter, exportFinanceReportCSV, exportFinanceReportExcel, printFinanceReport,
  openAddBudget, openEditBudget, saveBudget, handleDeleteBudget, setBudgetFilter,
} from '../finance/finance.ts';
import { loadProjects, openAddProject, openEditProject, handleDeleteProject, convertProposalToProject, openProjectDetail, addClientFromProposal } from '../projects/projects.ts';
import { selectTemplate, copyAIOutput, simulateAI, saveAIOutput, initAIAutocomplete } from '../ai/ai.ts';
import {
  loadEvents, openAddEvent, openEditEvent, handleDeleteEvent,
  filterEvents, viewEventRegistrations, backToEvents, copyRegisterUrl,
  handleUpdateRegistrationStatus, openIssueEventInvoice,
} from '../events/events.ts';
import { HQ_ALLOWED_PAGES, isHQRole, isICCRole } from '@config/roles.ts';
import type { UserRole } from '@shared/types';
import { loadUsers, approveUser, changeUserRole, removeUser, toggleUserEmailSender } from './users.ts';
import {
  loadMeetings, showMeetingTab, setMeetingFilter, clearMeetingFilters,
  openAddMeeting, openEditMeeting, saveMeeting, handleDeleteMeeting,
  markMeetingCompleted, markMeetingNoShow, cancelMeeting, openRescheduleMeeting, onMeetingTimezoneChange,
  retryMeetingSync, emailMeetingParticipants,
} from '../meetings/meetings.ts';
import { loadFounderView, setFounderPeriod, goToSource } from '../founder/founder.ts';
import {
  connectGoogle, disconnectGoogleAccount, applyEmailTemplate, backToEmailEdit, handleGoogleReturn,
} from '../google/google.ts';
import {
  openAddPayroll, openEditPayroll, handleDeletePayroll,
  recalcPayroll, autoFillDeductions, markPayrollPaid,
  printPayslip, sendPayrollEmail,
  setPayrollFilter, clearPayrollFilters,
} from '../finance/payroll.ts';
import {
  openAddSOB, openEditSOB, saveSOB, handleDeleteSOB, openSOBForRetainer,
  openDuplicateSOB, archiveSOB, restoreSOB, convertSOBToInvoice,
  toggleArchivedSOBs, addSOBRow, recalcSOB, printSOB, openSOBSendEmail,
  setSOBPage,
} from '../finance/sob.ts';
import {
  openSOBRecordPayment, setCollectionsFilter, logSOBFollowUp,
} from '../finance/ar/collections.ts';
import {
  openRecordPaperclip, viewRecordAttachment, downloadRecordAttachment, removeRecordAttachment,
} from '../finance/attachments.ts';

const gEl = (id: string) => document.getElementById(id)!;

async function init() {
  const session = await getSession();
  if (session) {
    const { data: profile, error: profileError } = await sb
      .from('intern_users')
      .select('role')
      .eq('id', session.user.id)
      .single();
    if (profileError || !profile) {
      (gEl('login-screen') as HTMLElement).style.display = 'flex';
      gEl('login-error').textContent =
        'Could not verify your account. Please sign in again.';
      return;
    }
    const role = profile.role as UserRole;
    if (role === 'pending') {
      window.location.href = 'login.html';
      return;
    }
    if (isICCRole(role)) {
      window.location.href = 'intern.html';
      return;
    }
    if (!isHQRole(role)) {
      window.location.href = 'login.html';
      return;
    }
    const name = session.user.user_metadata?.full_name || session.user.user_metadata?.name || '';
    enterApp(session.user.email, name, role);
    handleGoogleReturn();
  } else {
    (gEl('login-screen') as HTMLElement).style.display = 'flex';
  }
}

function applyHQRoleAccess(role: UserRole) {
  if (role === 'admin') return;
  const allowed = HQ_ALLOWED_PAGES[role] ?? [];
  document.querySelectorAll<HTMLElement>('.nav-item[data-page]').forEach(el => {
    el.style.display = allowed.includes(el.dataset['page'] ?? '') ? '' : 'none';
  });
  // Only admin can switch to the Intern portal
  const switchBtn = document.getElementById('nav-switch-intern');
  if (switchBtn) switchBtn.style.display = 'none';
  // Payroll is admin-only (founder's decision, 25 Nov); the database refuses
  // everyone else, so the tab would only ever show an empty table.
  document.querySelectorAll<HTMLElement>('[data-admin-only]').forEach(el => { el.style.display = 'none'; });
  if (role === 'external_accountant') {
    document.body.classList.add('hq-readonly');
  }
}

function enterApp(email: string | undefined, name: string, role: UserRole = 'admin') {
  (gEl('login-screen') as HTMLElement).style.display = 'none';
  const hour = new Date().getHours();
  const timeOfDay = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  gEl('dashboard-greeting').textContent = name
    ? `${timeOfDay}, ${name}.`
    : `${timeOfDay}.`;
  const now = new Date();
  const dateFmt = now.toLocaleDateString('en-PH', {
    weekday: 'short',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
  const dateEl = document.getElementById('topbar-date');
  if (dateEl) dateEl.textContent = dateFmt;
  if (email) {
    const initials = email.split('@')[0].slice(0, 2).toUpperCase();
    const av = document.getElementById('topbar-avatar');
    const sav = document.getElementById('sidebar-avatar');
    const sem = document.getElementById('sidebar-email');
    if (av) av.textContent = initials;
    if (sav) sav.textContent = initials;
    if (sem) sem.textContent = email;
  }
  setUserRole(role);
  setupRealtime();
  applyHQRoleAccess(role);

  const requested = pageFromHash();
  showPage(canOpenPage(requested, role) ? requested : 'dashboard');
  window.addEventListener('hashchange', () => {
    const next = pageFromHash();
    if (next !== _currentPage && canOpenPage(next, role)) showPage(next);
  });
}

function setupRealtime() {
  if (!sb) return;
  const pageMap: Record<string, { page: string; reload: () => void }> = {
    clients: { page: 'clients', reload: () => loadClients() },
    proposals: { page: 'proposals', reload: () => loadProposals() },
    partners: { page: 'partners', reload: () => loadPartners() },
    invoices: { page: 'finance', reload: () => loadFinance() },
    bills: { page: 'finance', reload: () => loadFinance() },
    payroll_runs: { page: 'finance', reload: () => loadFinance() },
    bir_filings: { page: 'finance', reload: () => loadFinance() },
    financial_accounts: { page: 'finance', reload: () => loadFinance() },
    cash_ledger: { page: 'finance', reload: () => loadFinance() },
    founder_capital: { page: 'finance', reload: () => loadFinance() },
    budgets: { page: 'finance', reload: () => loadFinance() },
    documents: { page: 'documents', reload: () => loadDocuments() },
    contracts: { page: 'documents', reload: () => loadContracts() },
    projects: { page: 'projects', reload: () => loadProjects() },
    impact_entries:       { page: 'impact',  reload: () => loadImpact() },
    events:               { page: 'events',    reload: () => loadEvents() },
    event_registrations:  { page: 'events',    reload: () => loadEvents() },
  };
  const ch = sb.channel('db-realtime');
  Object.entries(pageMap).forEach(([table, { page, reload }]) => {
    ch.on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => {
      const pageEl = document.getElementById('page-' + page);
      if (pageEl && pageEl.classList.contains('active')) {
        reload();
      }
      if (payload.eventType === 'INSERT') {
        toast(`New ${table.replace('_runs', '')} added`, 'success');
      } else if (payload.eventType === 'DELETE') {
        toast(`A ${table.replace('_runs', '')} record was removed`, '');
      }
    });
  });
  ch.subscribe();

}

async function handleSignIn() {
  const email = (gEl('login-email') as HTMLInputElement).value.trim();
  const pass  = (gEl('login-pass') as HTMLInputElement).value;
  const errEl = gEl('login-error');
  errEl.textContent = '';
  if (!email || !pass) {
    errEl.textContent = 'Email and password required.';
    return;
  }
  const { data, error } = await signIn(email, pass);
  if (error) {
    errEl.textContent = (error as { message: string }).message;
    return;
  }
  if (!data || !data.user) {
    errEl.textContent = 'Sign in failed. Please try again.';
    return;
  }
  const { data: profile, error: profileError } = await sb
    .from('intern_users')
    .select('role')
    .eq('id', data.user.id)
    .single();
  if (profileError || !profile) {
    errEl.textContent = 'Could not load your account. Please try again or contact support.';
    return;
  }
  const role = profile.role as UserRole;
  if (role === 'pending') {
    errEl.textContent = 'Your account is pending approval. Jenn will assign your access shortly.';
    return;
  }
  if (isICCRole(role)) {
    window.location.href = 'intern.html';
    return;
  }
  if (!isHQRole(role)) {
    errEl.textContent = 'Your account does not have HQ access. Please use the correct portal.';
    return;
  }
  const name = data.user.user_metadata?.full_name || data.user.user_metadata?.name || '';
  enterApp(data.user.email, name, role);
}

async function handleSignOut() {
  await signOut();
  window.location.href = 'login.html';
}

// ─── ROUTING ───
// The open page lives in the URL hash (#finance), so a refresh — or a shared
// link — comes back to where you were instead of resetting to the dashboard.

let _currentPage = '';

function pageFromHash(): string {
  try {
    return decodeURIComponent(window.location.hash.slice(1)).trim();
  } catch {
    return '';
  }
}

// A hash is user-supplied: it must name a real page, and one this role is
// allowed to see, before we open it.
function canOpenPage(name: string, role: UserRole): boolean {
  if (!name || !document.getElementById('page-' + name)) return false;
  if (role === 'admin') return true;
  return (HQ_ALLOWED_PAGES[role] ?? []).includes(name);
}

function showPage(name: string) {
  toggleHqNav(false);
  const page = document.getElementById('page-' + name);
  if (!page) return;

  document.querySelectorAll('.page').forEach((p) => p.classList.remove('active'));
  page.classList.add('active');
  _currentPage = name;
  // Assignment (not replaceState) so browser back/forward walks the pages too.
  // The hashchange listener below no-ops when the hash already matches.
  if (pageFromHash() !== name) window.location.hash = name;
  loadPage(name);

  document.querySelectorAll('.nav-item').forEach((n) => n.classList.remove('active'));
  const activeNav = document.querySelector(`.nav-item[data-page="${name}"]`);
  if (activeNav) activeNav.classList.add('active');
}

function loadPage(name: string) {
  switch (name) {
    case 'dashboard':
      loadDashboard();
      break;
    case 'clients':
      loadClients();
      break;
    case 'proposals':
      loadProposals();
      break;
    case 'projects':
      loadProjects();
      break;
    case 'partners':
      loadPartners();
      break;
    case 'documents':
      loadDocuments();
      loadContracts();
      break;
    case 'finance':
      loadFinance();
      break;
    case 'founder':
      loadFounderView();
      break;
    case 'impact':
      loadImpact();
      break;
    case 'meetings':
      loadMeetings();
      break;
    case 'events':
      loadEvents();
      break;
    case 'ai':
      initAIAutocomplete();
      break;
    case 'users':
      loadUsers();
      break;
  }
}

async function loadDashboard() {
  const [clients, proposals, projects, invoices, bills, partners] = await Promise.all([
    fetchClients(),
    fetchProposals(),
    fetchProjects(),
    fetchInvoices(),
    fetchBills(),
    fetchPartners(),
  ]);
  setClients(clients || []);
  setProposals(proposals || []);
  setProjects(projects || []);
  setInvoices(invoices || []);
  setBills(bills || []);
  setPartners(partners || []);
  renderDashboard();
}

function renderDashboard() {
  const el = (id: string) => document.getElementById(id)!;

  // ── Stat cards ──
  // Every project still moving through billing, not just the ones someone
  // remembered to mark. The old 'Active' status sat outside the pipeline, so
  // this card read 0 while the whole book was being invoiced.
  const activeProjects  = _projects.filter(p => isInFlight(p.status)).length;
  // Same source as the Proposals page, so the two pages cannot disagree.
  const proposalStats   = calcWinRate(_proposals);
  const openLeads       = _clients.filter(c => c.status === 'Lead').length;
  const totalClients    = _clients.length;

  el('dash-stats').innerHTML = `
    <div class="stat-card"><div class="stat-accent" style="background:var(--green)"></div><div class="stat-label">Active Projects</div><div class="stat-value">${activeProjects}</div><div class="stat-change">of ${_projects.length} total</div></div>
    <div class="stat-card"><div class="stat-accent" style="background:var(--blue)"></div><div class="stat-label">Pipeline Value</div><div class="stat-value" style="font-size:24px">${formatCurrency(proposalStats.pipelineValue)}</div><div class="stat-change">${proposalStats.open} open proposals</div></div>
    <div class="stat-card"><div class="stat-accent" style="background:var(--amber)"></div><div class="stat-label">Open Leads</div><div class="stat-value">${openLeads}</div><div class="stat-change">${_clients.filter(c => c.status === 'Active').length} converted to active</div></div>
    <div class="stat-card"><div class="stat-accent" style="background:var(--forest)"></div><div class="stat-label">Total Clients</div><div class="stat-value">${totalClients}</div><div class="stat-change up">across all brands</div></div>`;

  // ── Pipeline by proposal status ──
  const stageCounts: Record<string, number> = {};
  _proposals.forEach(p => { stageCounts[p.status] = (stageCounts[p.status] || 0) + 1; });
  const maxStage = Math.max(1, ...Object.values(stageCounts));
  el('dash-pipeline').innerHTML = Object.keys(stageCounts).length
    ? Object.entries(stageCounts).map(([s, n]) => `
        <div class="pipeline-bar">
          <div class="pipeline-label"><span>${escapeHtml(s)}</span><span>${n}</span></div>
          <div class="pipeline-track"><div class="pipeline-fill" style="width:${Math.round(n / maxStage * 100)}%"></div></div>
        </div>`).join('')
    : '<div style="font-size:11px;color:var(--ink-3);padding:8px 0">No proposals yet</div>';

  // ── Activity feed (newest clients + invoices + projects) ──
  const activity = [
    ..._clients.slice(0, 4).map(c => ({ text: `New client — ${c.name}`, time: c.created_at || '', dot: 'blue', action: `openClientDetail(${c.id})` })),
    ..._invoices.slice(0, 4).map(i => ({ text: `Invoice ${i.or_num} — ${i.client} · ${i.status}`, time: i.created_at || i.date || '', dot: i.status === 'Paid' ? 'green' : i.status === 'Overdue' ? 'red' : 'blue', action: `showPage('finance')` })),
    ..._projects.slice(0, 2).map(p => ({ text: `Project — ${p.name} · ${p.status}`, time: p.created_at || '', dot: 'green', action: `openProjectDetail(${p.id})` })),
  ].sort((a, b) => b.time.localeCompare(a.time)).slice(0, 5);

  el('dash-activity').innerHTML = activity.length
    ? activity.map(a => `
        <div class="activity-item" onclick="${a.action}" style="cursor:pointer" onmouseenter="this.style.background='var(--ink-5)'" onmouseleave="this.style.background=''">
          <div class="activity-dot ${a.dot}"></div>
          <div><div class="activity-text">${escapeHtml(a.text)}</div><div class="activity-time">${formatDateShort((a.time || '').slice(0, 10))}</div></div>
          <div style="color:var(--ink-3);font-size:10px;margin-left:auto;padding-left:8px">→</div>
        </div>`).join('')
    : '<div style="font-size:11px;color:var(--ink-3);padding:8px 0">No activity yet — add clients and projects to get started</div>';

  // ── Revenue chart (money received, last 6 months) ──
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
    return { label: d.toLocaleString('en-US', { month: 'short' }), key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` };
  });
  const revByMonth: Record<string, number> = {};
  // By the date the money arrived, not the invoice's issue date.
  _invoices.filter(i => i.status === 'Paid' && !i.archived_at).forEach(i => {
    const k = (i.payment_date || i.date || '').slice(0, 7);
    if (k) revByMonth[k] = (revByMonth[k] || 0) + (i.amount || 0);
  });
  const maxRev = Math.max(1, ...months.map(m => revByMonth[m.key] || 0));
  el('dash-chart').innerHTML = months.map(m => {
    const h = Math.max(3, Math.round(((revByMonth[m.key] || 0) / maxRev) * 100));
    return `<div class="bar"><div class="bar-fill" style="height:${h}%"></div></div>`;
  }).join('');
  const firstYear = months[0].key.slice(0, 4);
  const lastYear  = months[5].key.slice(0, 4);
  el('dash-chart-label').textContent = firstYear === lastYear
    ? `${months[0].label} — ${months[5].label} ${lastYear}`
    : `${months[0].label} ${firstYear} — ${months[5].label} ${lastYear}`;

  // ── Follow-ups due (open quotations) ──
  // Overdue ones first and in red: they used to vanish the day after their
  // date, which is exactly when they most needed doing.
  const today = todayISO();
  const followups = _proposals
    .filter(p => p.followup && !['Won', 'Lost', 'Expired'].includes(p.status))
    .sort((a, b) => (a.followup ?? '').localeCompare(b.followup ?? ''))
    .slice(0, 5);
  el('dash-followups').innerHTML = followups.length
    ? followups.map(p => {
        const late = (p.followup ?? '') < today;
        return `<div${late ? ' style="color:var(--red)"' : ''}>${escapeHtml(p.followup)}${late ? ' (overdue)' : ''} — <strong>${escapeHtml(p.client || p.name)}</strong></div>`;
      }).join('')
    : '<div style="color:var(--ink-3)">No follow-ups due soon</div>';

  // ── Quick stats ──
  const won   = _proposals.filter(p => p.status === 'Won').length;
  const closed = _proposals.filter(p => p.status === 'Won' || p.status === 'Lost').length;
  const winRate = closed ? Math.round(won / closed * 100) : 0;
  el('dash-quickstats').innerHTML = `
    <div>${_proposals.length} total proposal${_proposals.length !== 1 ? 's' : ''}</div>
    <div>Win rate: <strong>${winRate}%</strong></div>
    <div>${_partners.length} partner${_partners.length !== 1 ? 's' : ''}</div>`;
}

function filterTable(input: HTMLInputElement, tbodyId: string) {
  const q = input.value.toLowerCase();
  document.querySelectorAll('#' + tbodyId + ' tr').forEach((tr) => {
    (tr as HTMLElement).style.display = (tr.textContent || '').toLowerCase().includes(q) ? '' : 'none';
  });
}

// index.html keeps its inline onclick/oninput handlers — every function they
// (or HQ-generated template literals) reference must be a window global.
declare global {
  interface Window {
    showPage: typeof showPage; handleSignIn: typeof handleSignIn; handleSignOut: typeof handleSignOut;
    toggleHqNav: typeof toggleHqNav; filterTable: typeof filterTable;
    closeModal: typeof closeModal; saveModal: typeof saveModal; toast: typeof toast;
    openAddClient: typeof openAddClient; openEditClient: typeof openEditClient;
    handleDeleteClient: typeof handleDeleteClient; openClientDetail: typeof openClientDetail; emailClient: typeof emailClient;
    setClientStageFilter: typeof setClientStageFilter;
    openAddProposal: typeof openAddProposal; openEditProposal: typeof openEditProposal;
    handleDeleteProposal: typeof handleDeleteProposal;
    printQuotation: typeof printQuotation; addQuoRow: typeof addQuoRow; recalcQuo: typeof recalcQuo;
    sendQuotationEmail: typeof sendQuotationEmail; markQuotationSent: typeof markQuotationSent; emailQuotationFollowUp: typeof emailQuotationFollowUp; markQuotationOutcome: typeof markQuotationOutcome;
    openDocActivityLog: typeof openDocActivityLog;
    openAddProject: typeof openAddProject; openEditProject: typeof openEditProject;
    handleDeleteProject: typeof handleDeleteProject; convertProposalToProject: typeof convertProposalToProject;
    openProjectDetail: typeof openProjectDetail; addClientFromProposal: typeof addClientFromProposal;
    openAddInvoice: typeof openAddInvoice; openEditInvoice: typeof openEditInvoice;
    saveInvoice: typeof saveInvoice; handleDeleteInvoice: typeof handleDeleteInvoice;
    openDuplicateInvoice: typeof openDuplicateInvoice; printInvoice: typeof printInvoice;
    archiveInvoice: typeof archiveInvoice; restoreInvoice: typeof restoreInvoice;
    toggleArchivedInvoices: typeof toggleArchivedInvoices; openInvoiceFromSOB: typeof openInvoiceFromSOB;
    openAddSOB: typeof openAddSOB; openEditSOB: typeof openEditSOB; saveSOB: typeof saveSOB; openSOBForRetainer: typeof openSOBForRetainer;
    handleDeleteSOB: typeof handleDeleteSOB; openDuplicateSOB: typeof openDuplicateSOB;
    archiveSOB: typeof archiveSOB; restoreSOB: typeof restoreSOB;
    convertSOBToInvoice: typeof convertSOBToInvoice; toggleArchivedSOBs: typeof toggleArchivedSOBs;
    addSOBRow: typeof addSOBRow; recalcSOB: typeof recalcSOB; printSOB: typeof printSOB;
    openSOBRecordPayment: typeof openSOBRecordPayment; openSOBSendEmail: typeof openSOBSendEmail;
    setCollectionsFilter: typeof setCollectionsFilter; logSOBFollowUp: typeof logSOBFollowUp;
    openPaymentLink: typeof openPaymentLink; copyPaymentLink: typeof copyPaymentLink;
    openBpiQr: typeof openBpiQr; copyBpiText: typeof copyBpiText; downloadBpiQr: typeof downloadBpiQr;
    openRecordPayment: typeof openRecordPayment; openRecordPaymentBpi: typeof openRecordPaymentBpi; saveRecordPayment: typeof saveRecordPayment; issueInvoice: typeof issueInvoice;
    addInvoiceRow: typeof addInvoiceRow; recalcInvoice: typeof recalcInvoice;
    togglePaymentFields: typeof togglePaymentFields;
    openARProjectSOB: typeof openARProjectSOB; advanceARProjectStage: typeof advanceARProjectStage;
    sendInvoiceEmail: typeof sendInvoiceEmail; printOfficialReceipt: typeof printOfficialReceipt;
    openPaymentHistory: typeof openPaymentHistory; toggleActionMenu: typeof toggleActionMenu;
    togglePaidInvoices: typeof togglePaidInvoices; setInvoicePage: typeof setInvoicePage;
    setORPage: typeof setORPage; setSOBPage: typeof setSOBPage;
    showReceivablesTab: typeof showReceivablesTab; showAnalysisTab: typeof showAnalysisTab;
    openAddBill: typeof openAddBill; saveBill: typeof saveBill;
    openEditBill: typeof openEditBill; handleDeleteBill: typeof handleDeleteBill;
    openUploadReceipt: typeof openUploadReceipt; openBillReceipt: typeof openBillReceipt;
    submitBillForApproval: typeof submitBillForApproval;
    approveBill: typeof approveBill; saveApproveBill: typeof saveApproveBill;
    rejectBill: typeof rejectBill; reopenRejectedBill: typeof reopenRejectedBill; markBillPaid: typeof markBillPaid;
    archiveBill: typeof archiveBill; printExpenseVoucher: typeof printExpenseVoucher;
    setApFilter: typeof setApFilter; clearApFilters: typeof clearApFilters;
    setApBillPage: typeof setApBillPage;
    openAddPO: typeof openAddPO; openEditPO: typeof openEditPO;
    savePO: typeof savePO; handleDeletePO: typeof handleDeletePO;
    sendPO: typeof sendPO; approvePO: typeof approvePO;
    markPOFulfilled: typeof markPOFulfilled; cancelPO: typeof cancelPO;
    archivePO: typeof archivePO; printPO: typeof printPO;
    addPORow: typeof addPORow; recalcPO: typeof recalcPO;
    setPOFilter: typeof setPOFilter; clearPOFilters: typeof clearPOFilters;
    setPOPage: typeof setPOPage; showPayablesTab: typeof showPayablesTab;
    openAddPayroll: typeof openAddPayroll; openEditPayroll: typeof openEditPayroll;
    handleDeletePayroll: typeof handleDeletePayroll;
    recalcPayroll: typeof recalcPayroll; autoFillDeductions: typeof autoFillDeductions;
    markPayrollPaid: typeof markPayrollPaid;
    printPayslip: typeof printPayslip; sendPayrollEmail: typeof sendPayrollEmail;
    setPayrollFilter: typeof setPayrollFilter; clearPayrollFilters: typeof clearPayrollFilters;
    openFileBir: typeof openFileBir; saveBirFiling: typeof saveBirFiling;
    showFinanceTab: typeof showFinanceTab;
    showBIRTab: typeof showBIRTab; renderBIRReports: typeof renderBIRReports;
    setBIRReportPeriod: typeof setBIRReportPeriod; setBIRReportYear: typeof setBIRReportYear;
    setBIRReportMonth: typeof setBIRReportMonth; setBIRReportQuarter: typeof setBIRReportQuarter;
    printBIRReport: typeof printBIRReport; exportBIRReportCSV: typeof exportBIRReportCSV; exportBIRReportExcel: typeof exportBIRReportExcel;
    setLedgerFilter: typeof setLedgerFilter; clearLedgerFilters: typeof clearLedgerFilters;
    openAddLedgerEntry: typeof openAddLedgerEntry; openEditLedgerEntry: typeof openEditLedgerEntry;
    handleDeleteLedgerEntry: typeof handleDeleteLedgerEntry;
    openLedgerAttachment: typeof openLedgerAttachment;
    openRecordPaperclip: typeof openRecordPaperclip; viewRecordAttachment: typeof viewRecordAttachment;
    downloadRecordAttachment: typeof downloadRecordAttachment; removeRecordAttachment: typeof removeRecordAttachment;
    openAddAccount: typeof openAddAccount; openEditAccount: typeof openEditAccount;
    handleDeleteAccount: typeof handleDeleteAccount; setDefaultAccount: typeof setDefaultAccount;
    openAddFounderEntry: typeof openAddFounderEntry; openEditFounderEntry: typeof openEditFounderEntry;
    handleDeleteFounderEntry: typeof handleDeleteFounderEntry;
    setMonthlySummaryFilter: typeof setMonthlySummaryFilter;
    setReportType: typeof setReportType; setReportFilter: typeof setReportFilter;
    exportFinanceReportCSV: typeof exportFinanceReportCSV; printFinanceReport: typeof printFinanceReport;
    exportFinanceReportExcel: typeof exportFinanceReportExcel;
    openAddBudget: typeof openAddBudget; openEditBudget: typeof openEditBudget;
    saveBudget: typeof saveBudget; handleDeleteBudget: typeof handleDeleteBudget;
    setBudgetFilter: typeof setBudgetFilter;
    filterPartners: typeof filterPartners; handleFileSelect: typeof handleFileSelect;
    saveImpactEntry: typeof saveImpactEntry;
    openEditImpact: typeof openEditImpact; handleDeleteImpact: typeof handleDeleteImpact;
    openDocPreview: typeof openDocPreview; closeDocPreview: typeof closeDocPreview;
    handleDeleteDocument: typeof handleDeleteDocument; showDocumentsTab: typeof showDocumentsTab;
    openAddContract: typeof openAddContract; openEditContract: typeof openEditContract;
    saveContract: typeof saveContract; handleDeleteContract: typeof handleDeleteContract;
    sendContract: typeof sendContract; markContractSigned: typeof markContractSigned;
    activateContract: typeof activateContract; completeContract: typeof completeContract;
    terminateContract: typeof terminateContract; archiveContract: typeof archiveContract;
    printContract: typeof printContract;
    setContractFilter: typeof setContractFilter; clearContractFilters: typeof clearContractFilters;
    openAddEvent: typeof openAddEvent; openEditEvent: typeof openEditEvent;
    handleDeleteEvent: typeof handleDeleteEvent; loadEvents: typeof loadEvents;
    filterEvents: typeof filterEvents; viewEventRegistrations: typeof viewEventRegistrations;
    backToEvents: typeof backToEvents; copyRegisterUrl: typeof copyRegisterUrl;
    updateRegistrationStatus: typeof handleUpdateRegistrationStatus;
    openIssueEventInvoice: typeof openIssueEventInvoice;
    selectTemplate: typeof selectTemplate; copyAIOutput: typeof copyAIOutput;
    simulateAI: typeof simulateAI; saveAIOutput: typeof saveAIOutput;
    approveUser: typeof approveUser; changeUserRole: typeof changeUserRole; toggleUserEmailSender: typeof toggleUserEmailSender;
    removeUser: typeof removeUser;
    loadMeetings: typeof loadMeetings; showMeetingTab: typeof showMeetingTab;
    setMeetingFilter: typeof setMeetingFilter; clearMeetingFilters: typeof clearMeetingFilters;
    openAddMeeting: typeof openAddMeeting; openEditMeeting: typeof openEditMeeting;
    saveMeeting: typeof saveMeeting; handleDeleteMeeting: typeof handleDeleteMeeting;
    markMeetingCompleted: typeof markMeetingCompleted; markMeetingNoShow: typeof markMeetingNoShow;
    openRescheduleMeeting: typeof openRescheduleMeeting; onMeetingTimezoneChange: typeof onMeetingTimezoneChange;
    cancelMeeting: typeof cancelMeeting;
    retryMeetingSync: typeof retryMeetingSync; emailMeetingParticipants: typeof emailMeetingParticipants;
    connectGoogle: typeof connectGoogle; disconnectGoogleAccount: typeof disconnectGoogleAccount;
    applyEmailTemplate: typeof applyEmailTemplate; backToEmailEdit: typeof backToEmailEdit;
    setFounderPeriod: typeof setFounderPeriod; goToSource: typeof goToSource;
  }
}

Object.assign(window, {
  showPage, handleSignIn, handleSignOut, toggleHqNav, filterTable,
  closeModal, saveModal, toast,
  // Clients
  openAddClient, openEditClient, handleDeleteClient, openClientDetail, setClientStageFilter, emailClient,
  // Proposals
  openAddProposal, openEditProposal, handleDeleteProposal,
  printQuotation, addQuoRow, recalcQuo, sendQuotationEmail, markQuotationSent, emailQuotationFollowUp, markQuotationOutcome,
  openDocActivityLog,
  // Partners
  openAddPartner, openEditPartner, handleDeletePartner,
  // Projects
  openAddProject, openEditProject, handleDeleteProject, convertProposalToProject, openProjectDetail, addClientFromProposal,
  // Finance
  openAddInvoice, openEditInvoice, saveInvoice, handleDeleteInvoice,
  openDuplicateInvoice, printInvoice, archiveInvoice, restoreInvoice,
  toggleArchivedInvoices, openInvoiceFromSOB,
  openPaymentLink, copyPaymentLink,
  openBpiQr, copyBpiText, downloadBpiQr,
  openRecordPayment, openRecordPaymentBpi, saveRecordPayment, issueInvoice,
  addInvoiceRow, recalcInvoice, togglePaymentFields,
  openARProjectSOB, advanceARProjectStage,
  sendInvoiceEmail, printOfficialReceipt, openPaymentHistory,
  toggleActionMenu,
  togglePaidInvoices, setInvoicePage, setORPage,
  showReceivablesTab, showAnalysisTab,
  openAddBill, openEditBill, handleDeleteBill, saveBill,
  openUploadReceipt, openBillReceipt,
  submitBillForApproval, approveBill, saveApproveBill, rejectBill, reopenRejectedBill,
  markBillPaid, archiveBill, printExpenseVoucher,
  setApFilter, clearApFilters, setApBillPage,
  // Purchase Orders
  openAddPO, openEditPO, savePO, handleDeletePO,
  sendPO, approvePO, markPOFulfilled, cancelPO, archivePO, printPO,
  addPORow, recalcPO, setPOFilter, clearPOFilters, setPOPage, showPayablesTab,
  openAddPayroll, openEditPayroll, handleDeletePayroll,
  recalcPayroll, autoFillDeductions, markPayrollPaid,
  printPayslip, sendPayrollEmail,
  setPayrollFilter, clearPayrollFilters,
  openFileBir, saveBirFiling, showFinanceTab,
  showBIRTab, renderBIRReports,
  setBIRReportPeriod, setBIRReportYear, setBIRReportMonth, setBIRReportQuarter,
  printBIRReport, exportBIRReportCSV, exportBIRReportExcel,
  // Cash Ledger + Settings + Founder Capital
  setLedgerFilter, clearLedgerFilters,
  openAddLedgerEntry, openEditLedgerEntry, handleDeleteLedgerEntry, openLedgerAttachment,
  openAddAccount, openEditAccount, handleDeleteAccount, setDefaultAccount,
  openAddFounderEntry, openEditFounderEntry, handleDeleteFounderEntry,
  setMonthlySummaryFilter,
  setReportType, setReportFilter, exportFinanceReportCSV, exportFinanceReportExcel, printFinanceReport,
  openAddBudget, openEditBudget, saveBudget, handleDeleteBudget, setBudgetFilter,
  // Operations
  filterPartners, handleFileSelect,
  saveImpactEntry, openEditImpact, handleDeleteImpact,
  openDocPreview, closeDocPreview, handleDeleteDocument, showDocumentsTab,
  // Contracts
  openAddContract, openEditContract, saveContract, handleDeleteContract,
  sendContract, markContractSigned, activateContract, completeContract,
  terminateContract, archiveContract, printContract,
  setContractFilter, clearContractFilters,
  // Events
  loadEvents, openAddEvent, openEditEvent, handleDeleteEvent,
  filterEvents, viewEventRegistrations, backToEvents, copyRegisterUrl,
  updateRegistrationStatus: handleUpdateRegistrationStatus,
  openIssueEventInvoice,
  // AI
  selectTemplate, copyAIOutput, simulateAI, saveAIOutput,
  // SOB (Statement of Billing)
  openAddSOB, openEditSOB, saveSOB, handleDeleteSOB, openSOBForRetainer,
  openDuplicateSOB, archiveSOB, restoreSOB, convertSOBToInvoice,
  toggleArchivedSOBs, addSOBRow, recalcSOB, printSOB, openSOBRecordPayment, openSOBSendEmail,
  setSOBPage,
  // Collections (Receivables)
  setCollectionsFilter, logSOBFollowUp,
  // Receipt attachments (expenses + Cash Ledger)
  openRecordPaperclip, viewRecordAttachment, downloadRecordAttachment, removeRecordAttachment,
  // Users (admin)
  approveUser, changeUserRole, removeUser, toggleUserEmailSender,
  // Meetings
  loadMeetings, showMeetingTab, setMeetingFilter, clearMeetingFilters,
  openAddMeeting, openEditMeeting, saveMeeting, handleDeleteMeeting,
  markMeetingCompleted, markMeetingNoShow, cancelMeeting, openRescheduleMeeting, onMeetingTimezoneChange,
  retryMeetingSync, emailMeetingParticipants,
  // Google
  connectGoogle, disconnectGoogleAccount, applyEmailTemplate, backToEmailEdit,
  // Founder view
  setFounderPeriod, goToSource,
});

export { showPage };

init();
