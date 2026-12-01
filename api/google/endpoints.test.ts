import { describe, it, expect } from 'vitest';
import calendarSync from './calendar-sync.ts';
import gmailSend from './gmail-send.ts';

const { calendarProblem } = calendarSync as unknown as {
  calendarProblem: (meeting: unknown, action: string) => { status: number; error: string } | null;
};
const { emailProblem } = gmailSend as unknown as {
  emailProblem: (input: unknown) => { status?: number; error?: string; email?: Record<string, unknown> };
};

describe('calendarProblem — which meetings can go to Google Calendar', () => {
  const meeting = { id: 1, status: 'Scheduled', start_datetime: '2026-12-03T02:00:00Z', end_datetime: '2026-12-03T03:00:00Z' };
  it('allows a scheduled meeting with a start time', () => {
    expect(calendarProblem(meeting, 'upsert')).toBeNull();
  });
  it('refuses a missing meeting, no start, a cancelled one, or one ending before it starts', () => {
    expect(calendarProblem(null, 'upsert')?.status).toBe(404);
    expect(calendarProblem({ ...meeting, start_datetime: null }, 'upsert')?.status).toBe(409);
    expect(calendarProblem({ ...meeting, status: 'Cancelled' }, 'upsert')?.status).toBe(409);
    expect(calendarProblem({ ...meeting, end_datetime: '2026-12-03T01:00:00Z' }, 'upsert')?.status).toBe(409);
  });
  it('can always cancel an existing meeting', () => {
    expect(calendarProblem({ ...meeting, status: 'Cancelled' }, 'cancel')).toBeNull();
  });
});

describe('emailProblem — nothing is sent unreviewed or malformed', () => {
  const ok = { to: 'ana@client.com', subject: 'Meeting confirmation', body: 'See you Tuesday.', reviewed: true, clientId: 4 };
  it('accepts a reviewed email and cleans it', () => {
    expect(emailProblem(ok).email).toMatchObject({ to: ['ana@client.com'], cc: [], clientId: 4, proposalId: null });
  });
  it('refuses an email that skipped review', () => {
    expect(emailProblem({ ...ok, reviewed: undefined }).status).toBe(400);
    expect(emailProblem({ ...ok, reviewed: 'true' }).status).toBe(400);
  });
  it('refuses bad recipients, a missing subject or body, and unknown ids', () => {
    expect(emailProblem({ ...ok, to: 'not an email' }).status).toBe(400);
    expect(emailProblem({ ...ok, cc: 'x@y.com, bad' }).status).toBe(400);
    expect(emailProblem({ ...ok, subject: '  ' }).status).toBe(400);
    expect(emailProblem({ ...ok, body: '' }).status).toBe(400);
    expect(emailProblem({ ...ok, clientId: 'abc' }).status).toBe(400);
    expect(emailProblem({ ...ok, to: Array.from({ length: 21 }, (_, i) => `a${i}@x.com`).join(',') }).status).toBe(400);
  });
});
