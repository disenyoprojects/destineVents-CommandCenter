// One way to tell which client a record belongs to, used wherever figures are
// added up per client. The linked client (client_id, migration 029) wins;
// otherwise the typed name is looked up among the clients (ignoring case and
// extra spaces); only a name no client has stays a name of its own. Mixing
// "#id" for some rows and a bare name for others would split one client in
// two. Pure; unit-tested in clientKey.test.ts.
import type { Client } from '@shared/types.ts';

export const normaliseClientName = (name: string | null | undefined): string =>
  (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

export function clientKeyFor(
  name: string | null | undefined, clientId: number | null | undefined, clients: Client[],
): string {
  if (clientId != null) return `#${clientId}`;
  const wanted = normaliseClientName(name);
  const matches = clients.filter(c => normaliseClientName(c.name) === wanted);
  return matches.length === 1 ? `#${matches[0].id}` : wanted;
}
