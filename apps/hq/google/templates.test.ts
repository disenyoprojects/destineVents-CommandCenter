import { describe, it, expect } from 'vitest';
import type { EmailActivity, Meeting } from '@shared/types.ts';
import { googleBarHTML, syncStatusHTML, reviewEmailHTML, composeFormHTML, emailHistoryHTML } from './templates.ts';

const off = { connected: false, email: null, connectedAt: null, error: null };

describe('googleBarHTML', () => {
  it('shows nothing to someone who cannot manage Google', () => {
    expect(googleBarHTML(null, null, false)).toBe('');
  });
  it('says when the server has no Google keys yet', () => {
    expect(googleBarHTML({ configured: false, calendar: off, gmail: off }, null, true)).toContain('not set up on the server');
  });
  it('offers Connect, Disconnect or Reconnect per service', () => {
    const html = googleBarHTML({
      configured: true,
      calendar: { ...off, connected: true, email: 'destinevents.biz@gmail.com' },
      gmail: { ...off, error: 'Access was revoked' },
    }, null, true);
    expect(html).toContain("disconnectGoogleAccount('calendar')");
    expect(html).toContain('destinevents.biz@gmail.com');
    expect(html).toContain("connectGoogle('gmail')");
    expect(html).toContain('Reconnect');
  });
});

describe('syncStatusHTML', () => {
  it('shows a failed sync with its reason, and nothing for a meeting never sent', () => {
    expect(syncStatusHTML({ sync_status: 'error', sync_error: 'Quota <exceeded>' } as Meeting)).toContain('Quota &lt;exceeded&gt;');
    expect(syncStatusHTML({ sync_status: 'not_synced' } as Meeting)).toBe('');
  });
});

describe('compose and review', () => {
  const state = { to: 'a@x.com', cc: '', subject: '<b>Hi</b>', body: 'Line 1\n<script>', template: 'blank' as const, about: 'Client: Acme' };
  it('escapes everything the person typed', () => {
    expect(reviewEmailHTML(state)).toContain('&lt;b&gt;Hi&lt;/b&gt;');
    expect(reviewEmailHTML(state)).not.toContain('<script>');
    expect(composeFormHTML(state)).toContain('&lt;script&gt;');
  });
  it('warns that sending cannot be undone', () => {
    expect(reviewEmailHTML(state)).toContain('cannot be unsent');
  });
});

describe('emailHistoryHTML', () => {
  it('lists what was sent, to whom and by whom', () => {
    const html = emailHistoryHTML([{ subject: 'Confirmed', to_addresses: 'a@x.com', sent_by_name: 'Gab', sent_at: '2026-12-01T02:00:00Z' } as EmailActivity]);
    expect(html).toContain('Confirmed');
    expect(html).toContain('sent by Gab');
    expect(emailHistoryHTML([])).toContain('No emails sent');
  });
});
