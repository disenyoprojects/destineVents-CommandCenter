import { describe, it, expect } from 'vitest';
import crypto from 'crypto';

const g = require('./google.js');

const KEY = crypto.randomBytes(32);

describe('encrypt / decrypt — tokens are stored sealed', () => {
  it('round-trips, and the sealed text does not contain the token', () => {
    const sealed = g.encrypt('ya29.secret-token', KEY);
    expect(sealed).not.toContain('secret');
    expect(g.decrypt(sealed, KEY)).toBe('ya29.secret-token');
  });

  it('refuses to open with another key or after tampering', () => {
    const sealed = g.encrypt('token', KEY);
    expect(() => g.decrypt(sealed, crypto.randomBytes(32))).toThrow();
    const [iv, tag, data] = sealed.split('.');
    expect(() => g.decrypt([iv, tag, Buffer.from('other').toString('base64')].join('.'), KEY)).toThrow();
    expect(data).toBeTruthy();
  });
});

describe('signState / verifyState — the connect request cannot be forged or replayed late', () => {
  it('accepts its own fresh state', () => {
    const state = g.signState({ kind: 'calendar', userId: 'u1' }, KEY, 1000);
    expect(g.verifyState(state, KEY, 2000)).toMatchObject({ kind: 'calendar', userId: 'u1' });
  });

  it('rejects a tampered, expired, foreign or unknown-kind state', () => {
    const state = g.signState({ kind: 'gmail', userId: 'u1' }, KEY, 0);
    const [body, sig] = state.split('.');
    const forged = Buffer.from(JSON.stringify({ kind: 'gmail', userId: 'attacker', exp: 1e15 })).toString('base64url');
    expect(g.verifyState(`${forged}.${sig}`, KEY, 1)).toBeNull();
    expect(g.verifyState(state, KEY, 11 * 60 * 1000)).toBeNull();
    expect(g.verifyState(state, crypto.randomBytes(32), 1)).toBeNull();
    expect(g.verifyState(g.signState({ kind: 'drive' }, KEY, 0), KEY, 1)).toBeNull();
    expect(g.verifyState('', KEY)).toBeNull();
    expect(body).toBeTruthy();
  });
});

describe('authUrl — asks only for what each connection needs', () => {
  it('calendar asks for events only, gmail for send only, both offline', () => {
    const cal = new URL(g.authUrl('calendar', 'https://hq.example.com', 's', 'cid'));
    expect(cal.searchParams.get('scope')).toContain('calendar.events');
    expect(cal.searchParams.get('scope')).not.toContain('gmail');
    expect(cal.searchParams.get('access_type')).toBe('offline');
    expect(cal.searchParams.get('redirect_uri')).toBe('https://hq.example.com/api/google/callback');
    const mail = new URL(g.authUrl('gmail', 'https://hq.example.com', 's', 'cid'));
    expect(mail.searchParams.get('scope')).toContain('gmail.send');
    expect(mail.searchParams.get('scope')).not.toContain('calendar');
  });
});

describe('eventIdFor / eventBody — one Calendar event per meeting', () => {
  it('derives a stable id Google accepts (a–v, 0–9)', () => {
    expect(g.eventIdFor(42)).toBe('hqmtg000042');
    expect(g.eventIdFor(42)).toMatch(/^[a-v0-9]{5,1024}$/);
  });

  it('carries times with the meeting timezone, valid attendees, and a Meet request only when asked', () => {
    const meeting = {
      id: 5, title: 'Discovery call', start_datetime: '2026-12-03T02:00:00Z', end_datetime: '2026-12-03T03:00:00Z',
      timezone: 'Asia/Manila', location: 'Zoom', meeting_notes: 'Bring deck', next_steps: 'Send quote',
      participants: [{ name: 'Ana', email: 'ana@client.com' }, { name: 'No email', email: null }, { name: 'Bad', email: 'nope' }],
      wants_meet_link: false,
    };
    const body = g.eventBody(meeting, 'req-1');
    expect(body.id).toBe('hqmtg000005');
    expect(body.start).toEqual({ dateTime: '2026-12-03T02:00:00.000Z', timeZone: 'Asia/Manila' });
    expect(body.attendees).toEqual([{ email: 'ana@client.com', displayName: 'Ana' }]);
    expect(body.description).toContain('Send quote');
    expect(body.conferenceData).toBeUndefined();
    expect(g.eventBody({ ...meeting, wants_meet_link: true }, 'req-1').conferenceData.createRequest.requestId).toBe('req-1');
  });

  it('defaults to one hour when there is no end time', () => {
    const body = g.eventBody({ id: 1, start_datetime: '2026-12-03T02:00:00Z' }, 'r');
    expect(body.end.dateTime).toBe('2026-12-03T03:00:00.000Z');
  });
});

describe('parseAddresses / rawEmail — what Gmail is asked to send', () => {
  it('accepts a list of emails and rejects anything else', () => {
    expect(g.parseAddresses('a@x.com, b@y.org')).toEqual(['a@x.com', 'b@y.org']);
    expect(g.parseAddresses('a@x.com, not-an-email')).toBeNull();
    expect(g.parseAddresses('a@x.com\r\nBcc: evil@x.com')).toBeNull();
  });

  it('builds a message whose subject cannot add headers', () => {
    const raw = g.rawEmail({ to: ['a@x.com'], cc: [], subject: 'Hi\r\nBcc: evil@x.com', body: 'Hello ₱1,500' });
    const text = Buffer.from(raw, 'base64url').toString('utf8');
    expect(text).toContain('To: a@x.com');
    expect(text).not.toMatch(/^Bcc:/m);
    const [, bodyPart] = text.split('\r\n\r\n');
    expect(Buffer.from(bodyPart, 'base64').toString('utf8')).toBe('Hello ₱1,500');
  });
});

describe('emailFromIdToken', () => {
  it('reads the connected account', () => {
    const payload = Buffer.from(JSON.stringify({ email: 'destinevents.biz@gmail.com' })).toString('base64url');
    expect(g.emailFromIdToken(`h.${payload}.s`)).toBe('destinevents.biz@gmail.com');
    expect(g.emailFromIdToken('garbage')).toBeNull();
  });
});
