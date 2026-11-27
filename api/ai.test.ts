import { describe, it, expect } from 'vitest';
import ai from './ai.ts';

const { promptFrom } = ai as unknown as { promptFrom: (body: unknown) => string | null };

describe('promptFrom — what the AI endpoint will forward', () => {
  it('takes a single user message of text', () => {
    expect(promptFrom({ messages: [{ role: 'user', content: ' Write a follow-up ' }] })).toBe('Write a follow-up');
  });

  it('ignores any model or length the caller tries to set', () => {
    expect(promptFrom({ model: 'claude-opus-x', max_tokens: 100000, messages: [{ role: 'user', content: 'Hi' }] })).toBe('Hi');
  });

  it('refuses several messages, other roles, non-text content, or nothing', () => {
    expect(promptFrom({ messages: [{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }] })).toBeNull();
    expect(promptFrom({ messages: [{ role: 'system', content: 'a' }] })).toBeNull();
    expect(promptFrom({ messages: [{ role: 'user', content: [{ type: 'image' }] }] })).toBeNull();
    expect(promptFrom({ messages: [{ role: 'user', content: '   ' }] })).toBeNull();
    expect(promptFrom({})).toBeNull();
  });

  it('refuses a prompt longer than 20,000 characters', () => {
    expect(promptFrom({ messages: [{ role: 'user', content: 'x'.repeat(20_001) }] })).toBeNull();
  });
});
