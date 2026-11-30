import { describe, expect, it } from 'vitest';
import {
  createContactRecord,
  isDuplicateContact,
  removeContactById,
  isContactCompatibleWithNetwork
} from '../../src/domain/contacts/contact-record.mjs';

describe('contact-record', () => {
  it('creates a trimmed contact record with normalized network', () => {
    const record = createContactRecord({
      id: 'c1',
      name: '  Alice  ',
      address: '  alice.near ',
      network: 'NEAR',
      createdAt: '2026-01-01T00:00:00.000Z'
    });
    expect(record).toEqual({
      id: 'c1',
      name: 'Alice',
      address: 'alice.near',
      network: 'near',
      createdAt: '2026-01-01T00:00:00.000Z'
    });
  });

  it('rejects empty name or address', () => {
    expect(() => createContactRecord({ name: '', address: 'a' })).toThrow('CONTACT_NAME_AND_ADDRESS_REQUIRED');
    expect(() => createContactRecord({ name: 'a', address: '   ' })).toThrow('CONTACT_NAME_AND_ADDRESS_REQUIRED');
  });

  it('detects duplicate addresses case-insensitively and ignores empty addresses', () => {
    const contacts = [{ id: 'c1', address: 'Alice.NEAR' }];
    expect(isDuplicateContact(contacts, ' alice.near ')).toBe(true);
    expect(isDuplicateContact(contacts, 'bob.near')).toBe(false);
    expect(isDuplicateContact(contacts, '')).toBe(false);
    expect(isDuplicateContact(null, 'alice.near')).toBe(false);
  });

  it('removes a contact by id without mutating the original array', () => {
    const contacts = [{ id: 'c1' }, { id: 'c2' }];
    const next = removeContactById(contacts, 'c1');
    expect(next).toEqual([{ id: 'c2' }]);
    expect(contacts).toHaveLength(2);
    expect(removeContactById(null, 'c1')).toEqual([]);
  });

  it('matches exact networks and EVM aliases only', () => {
    const evmKeys = ['eth', 'base', 'arb'];
    expect(isContactCompatibleWithNetwork('near', 'near', evmKeys)).toBe(true);
    expect(isContactCompatibleWithNetwork('evm', 'base', evmKeys)).toBe(true);
    expect(isContactCompatibleWithNetwork('evm', 'sol', evmKeys)).toBe(false);
    expect(isContactCompatibleWithNetwork('sol', 'sol', evmKeys)).toBe(true);
    expect(isContactCompatibleWithNetwork('', 'near', evmKeys)).toBe(false);
  });
});
