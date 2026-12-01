// Starting text for emails sent from HQ through Gmail (handover §13.5). Every
// template only fills the compose form; a person edits and reviews it before
// anything is sent. Pure; unit-tested in emailTemplates.test.ts.

export type EmailTemplateKey = 'meeting_confirmation' | 'meeting_followup' | 'sales_followup' | 'blank';

export interface EmailContext {
  contactName?: string | null;
  companyName: string;
  senderName?: string | null;
  meetingTitle?: string | null;
  meetingWhen?: string | null;      // already formatted in the meeting's timezone
  meetingWhere?: string | null;     // location or Meet link
  nextSteps?: string | null;
  quotationNumber?: string | null;
  quotationName?: string | null;
}

export interface EmailDraft {
  subject: string;
  body: string;
}

export const EMAIL_TEMPLATES: ReadonlyArray<{ key: EmailTemplateKey; label: string }> = [
  { key: 'meeting_confirmation', label: 'Meeting confirmation' },
  { key: 'meeting_followup',     label: 'Meeting follow-up' },
  { key: 'sales_followup',       label: 'Sales follow-up' },
  { key: 'blank',                label: 'Blank email' },
];

const greeting = (c: EmailContext) => `Hi ${c.contactName?.trim() || 'there'},`;
const signOff = (c: EmailContext) => `Best regards,\n${c.senderName?.trim() ? `${c.senderName.trim()}\n` : ''}${c.companyName}`;
const lines = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join('\n\n');

export function renderEmailTemplate(key: EmailTemplateKey, c: EmailContext): EmailDraft {
  const meeting = c.meetingTitle?.trim() || 'our meeting';
  const quotation = [c.quotationNumber, c.quotationName].filter(Boolean).join(' — ') || 'our quotation';
  switch (key) {
    case 'meeting_confirmation':
      return {
        subject: `Confirmed: ${meeting}${c.meetingWhen ? ` — ${c.meetingWhen}` : ''}`,
        body: lines(
          greeting(c),
          `This confirms ${meeting}${c.meetingWhen ? ` on ${c.meetingWhen}` : ''}.`,
          c.meetingWhere ? `Where: ${c.meetingWhere}` : null,
          'If you need to move it, just reply to this email.',
          signOff(c),
        ),
      };
    case 'meeting_followup':
      return {
        subject: `Following up: ${meeting}`,
        body: lines(
          greeting(c),
          `Thank you for your time at ${meeting}.`,
          c.nextSteps?.trim() ? `Next steps:\n${c.nextSteps.trim()}` : null,
          'Let us know if anything is unclear or if you have questions.',
          signOff(c),
        ),
      };
    case 'sales_followup':
      return {
        subject: `Following up on ${quotation}`,
        body: lines(
          greeting(c),
          `I wanted to follow up on ${quotation}. Do you have any questions, or would you like us to adjust anything?`,
          'We would be happy to walk you through it on a short call.',
          signOff(c),
        ),
      };
    case 'blank':
      return { subject: '', body: lines(greeting(c), '', signOff(c)) };
  }
}
