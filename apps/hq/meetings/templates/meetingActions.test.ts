import { describe, it, expect } from 'vitest';
import type { Meeting } from '@shared/types.ts';
import { meetingTableHTML, meetingFormHTML } from './meetings.ts';

const meeting = (over: Partial<Meeting>) => ({
  id: 1, client_id: null, stage: 'Discovery', status: 'Scheduled', title: 'Call',
  start_datetime: '2026-12-10T02:00:00Z', end_datetime: null, owner_id: 'u1', ...over,
} as unknown as Meeting);

describe('meeting actions — owners manage their own, admin all (25 Nov)', () => {
  it('offers Google sync only on meetings the person may sync, and Delete only to admin', () => {
    const html = meetingTableHTML([meeting({ id: 1, owner_id: 'u1' }), meeting({ id: 2, owner_id: 'u2' })], [], {
      canSync: m => m.owner_id === 'u1', canEmail: false, canDelete: false,
    });
    expect(html).toContain('retryMeetingSync(1)');
    expect(html).not.toContain('retryMeetingSync(2)');
    expect(html).not.toContain('handleDeleteMeeting');
    expect(html).not.toContain('emailMeetingParticipants');
  });

  it('locks the owner to the person creating it when they are not an admin', () => {
    const html = meetingFormHTML({}, { clients: [], users: [], proposals: [], lockOwner: { id: 'u1', name: 'Ana <Finance>' } });
    expect(html).toContain('id="mt-owner" disabled');
    expect(html).toContain('Ana &lt;Finance&gt;');
  });
});
