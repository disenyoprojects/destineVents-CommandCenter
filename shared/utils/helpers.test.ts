import { describe, it, expect } from 'vitest';
import { jsArg, safeUrl, avatarEl } from './helpers.ts';

// What the browser hands to the JavaScript engine: the attribute's text with
// HTML entities decoded.
const decodeAttribute = (s: string) => s
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// Runs the handler text the way a click would, returning the argument received.
const runHandler = (arg: string): string => {
  let received = '';
  new Function('capture', `capture(${decodeAttribute(arg)})`)((v: string) => { received = v; });
  return received;
};

describe('jsArg', () => {
  it.each([
    ['plain', 'SOB-2026-001'],
    ['apostrophe', "Client's SOB"],
    ['double quote', 'The "big" one'],
    ['backslash at the end', 'OR\\'],
    ['backslash escape look-alike', 'C:\\x41\\u00'],
    ['newline', 'line one\nline two'],
    ['html', '<img src=x onerror=alert(1)>'],
  ])('passes a value with %s through a click unchanged', (_label, value) => {
    expect(runHandler(jsArg(value))).toBe(value);
  });

  it('never leaves a raw quote or angle bracket in the attribute', () => {
    expect(jsArg(`a'b"c<d>`)).not.toMatch(/["'<>]/);
  });

  it('turns a missing value into an empty string', () => {
    expect(runHandler(jsArg(null))).toBe('');
  });
});

describe('safeUrl', () => {
  it('lets ordinary web links through', () => {
    expect(safeUrl('https://drive.google.com/file/d/abc')).toBe('https://drive.google.com/file/d/abc');
    expect(safeUrl('  http://example.com  ')).toBe('http://example.com');
  });
  it('refuses javascript:, data: and anything that is not a web link', () => {
    expect(safeUrl('javascript:alert(1)')).toBe('');
    expect(safeUrl('JaVaScRiPt:alert(1)')).toBe('');
    expect(safeUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(safeUrl('drive.google.com/abc')).toBe('');
    expect(safeUrl(null)).toBe('');
  });
  it('escapes a web link so it cannot break out of the attribute', () => {
    expect(safeUrl('https://x.com/"onmouseover="alert(1)')).not.toMatch(/"/);
  });
});

describe('avatarEl', () => {
  it('shows typed initials as text, never as markup', () => {
    expect(avatarEl('<img src=x onerror=alert(1)>')).not.toContain('<img');
  });
});
