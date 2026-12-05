import { describe, it, expect } from 'vitest';
import type { Client } from '@shared/types.ts';
import { clientKeyFor } from './clientKey.ts';

const clients = [{ id: 5, name: 'Acme Corp' }, { id: 6, name: 'Twin' }, { id: 7, name: 'twin' }] as unknown as Client[];

describe('clientKeyFor', () => {
  it('a linked row and an unlinked row with the same client name get the same key', () => {
    expect(clientKeyFor('whatever', 5, clients)).toBe('#5');
    expect(clientKeyFor('  acme   corp ', null, clients)).toBe('#5');
  });
  it('a name no client has, or two clients share, stays a name', () => {
    expect(clientKeyFor('Unknown Co', null, clients)).toBe('unknown co');
    expect(clientKeyFor('Twin', null, clients)).toBe('twin');
  });
});
