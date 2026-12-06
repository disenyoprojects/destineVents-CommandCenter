// Keeps each project's status in step with what has been paid on it: some
// paid → 'Payment', all paid → 'Official Receipt' (stageAfterPayment). Run
// whenever Finance loads, so every way a payment arrives — Collections, a
// receipt's Record payment, editing a receipt to Paid, an online PayMongo
// payment — moves the project the same way. Only ever forward; never to
// Completed, which stays a person's decision.
import { toast } from '@hq/core/ui.ts';
import { localISODate } from '@shared/utils/dateUtils.ts';
import { stageAfterPayment, projectStatusLabel } from '@shared/projects/projectStatus.ts';
import { _projects, _sobs, _invoices, setProjects } from '@hq/core/state.ts';
import { updateProjectStatus } from '@hq/projects/projectService.ts';
import { projectBilling } from './businessPL.ts';
import { canManageFinance } from './financePermissions.ts';

// The projects whose status payments have moved on, and to what. Pure.
export function projectStageChanges(): { id: number; name: string; status: string }[] {
  const billing = projectBilling({ sobs: _sobs, invoices: _invoices, projects: _projects }, localISODate());
  return _projects.flatMap(p => {
    const b = billing.find(x => x.projectId === p.id);
    const next = b ? stageAfterPayment(p.status, b.billed, b.collected) : null;
    return next ? [{ id: p.id, name: p.name, status: next }] : [];
  });
}

export async function syncProjectStagesWithPayments(): Promise<void> {
  // Read-only roles can't change projects; the next finance user's load will.
  if (!canManageFinance()) return;
  const changes = projectStageChanges();
  if (!changes.length) return;
  const done = new Map<number, string>();
  for (const c of changes) {
    if (await updateProjectStatus(c.id, c.status)) done.set(c.id, c.status);
  }
  if (!done.size) return;
  setProjects(_projects.map(p => (done.has(p.id) ? { ...p, status: done.get(p.id) as string } : p)));
  const names = changes.filter(c => done.has(c.id)).map(c => `${c.name} → ${projectStatusLabel(c.status)}`);
  toast(names.length === 1 ? `${names[0]}` : `${names.length} projects moved on after payment`, 'success');
}
