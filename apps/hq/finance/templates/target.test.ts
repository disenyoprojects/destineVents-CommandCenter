import { describe, it, expect } from 'vitest';
import { targetPanelHTML } from './target.ts';

const progress = { target: 100000, billed: 30000, retainersDue: 1500, committed: 31500, expected: 40000, gap: 28500, pct: 71.5 };

describe('targetPanelHTML', () => {
  it('shows target, committed, expected and gap', () => {
    const html = targetPanelHTML(progress, 'November 2026', '');
    expect(html).toContain('Gap to target');
    expect(html).toContain('Still to sell · 72% covered');
    expect(html).toContain('₱30,000 billed');
    expect(html).toContain('retainers due');
  });

  it('says when no target is set, still showing what is committed', () => {
    const html = targetPanelHTML({ ...progress, target: null, gap: null, pct: null }, '2026 (whole year)', '<button>Set target</button>');
    expect(html).toContain('No sales target set');
    expect(html).toContain('Set target');
    expect(html).not.toContain('Gap to target');
  });

  it('a covered target shows no gap', () => {
    expect(targetPanelHTML({ ...progress, gap: 0 }, 'Nov', '')).toContain('Target covered');
  });
});
