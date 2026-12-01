import { describe, it, expect } from 'vitest';
import { renderEmailTemplate, EMAIL_TEMPLATES } from './emailTemplates.ts';

const ctx = { companyName: 'Destinevents', senderName: 'Gab', contactName: 'Ana' };

describe('renderEmailTemplate', () => {
  it('meeting confirmation names the meeting, when and where', () => {
    const d = renderEmailTemplate('meeting_confirmation', {
      ...ctx, meetingTitle: 'Discovery call', meetingWhen: 'Dec 3, 2026, 10:00 AM', meetingWhere: 'https://meet.google.com/abc',
    });
    expect(d.subject).toBe('Confirmed: Discovery call — Dec 3, 2026, 10:00 AM');
    expect(d.body).toContain('Hi Ana,');
    expect(d.body).toContain('Where: https://meet.google.com/abc');
    expect(d.body).toContain('Gab\nDestinevents');
  });

  it('meeting follow-up carries the next steps only when there are some', () => {
    expect(renderEmailTemplate('meeting_followup', { ...ctx, nextSteps: 'Send revised quote' }).body).toContain('Send revised quote');
    expect(renderEmailTemplate('meeting_followup', ctx).body).not.toContain('Next steps');
  });

  it('sales follow-up names the quotation', () => {
    expect(renderEmailTemplate('sales_followup', { ...ctx, quotationNumber: 'QUO-2026-004', quotationName: 'Website' }).subject)
      .toBe('Following up on QUO-2026-004 — Website');
  });

  it('greets "there" when no contact name is known', () => {
    expect(renderEmailTemplate('blank', { companyName: 'Destinevents' }).body).toContain('Hi there,');
  });

  it('offers the three templates the handover asks for, plus blank', () => {
    expect(EMAIL_TEMPLATES.map(t => t.key)).toEqual(['meeting_confirmation', 'meeting_followup', 'sales_followup', 'blank']);
  });
});
