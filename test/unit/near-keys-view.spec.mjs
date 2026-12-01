import { describe, it, expect } from 'vitest';
import {
  NEAR_KEY_PERMISSION_TAG,
  classifyNearAuthSecret,
  nearAccountKeyStatusBadge,
  nearAccountSummaryDisplay,
  nearDomainAvailabilityStatus,
  nearKeyDeleteConfirmText,
  nearKeyPermissionLabel,
  nearKeyPermissionTag,
  normalizeNearKeysForDisplay,
  parseNearKeyRef
} from '../../src/domain/wallet/near-keys.mjs';
import { base58Decode, base58Encode } from '../../src/chains/near/transfer.mjs';

const FULL_PK = 'ed25519:3D4YudUahN1nawWogh8pAKSj92s7UbwLLAt1bGDT1Fy7';
const OTHER_PK = 'ed25519:FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z';
const zh = (zhText) => zhText;
const en = (zhText, enText) => enText;

function fullKey(publicKey) {
  return { public_key: publicKey, access_key: { permission: 'FullAccess' } };
}
function appKey(publicKey, receiverId = 'app.near') {
  return { public_key: publicKey, access_key: { permission: { FunctionCall: { receiver_id: receiverId, method_names: ['swap'] } } } };
}

describe('NEAR key reference parsing', () => {
  it('parses wallet handles and bare on-chain keys into one comparable handle', () => {
    expect(parseNearKeyRef(FULL_PK)).toEqual({
      raw: FULL_PK,
      scheme: 'ed25519',
      key: FULL_PK.slice('ed25519:'.length),
      handle: FULL_PK
    });
    const bare = parseNearKeyRef(FULL_PK.slice('ed25519:'.length));
    expect(bare.scheme).toBe('');
    expect(bare.handle).toBe(FULL_PK.slice('ed25519:'.length));
    expect(parseNearKeyRef('secp256k1:abc')).toMatchObject({ scheme: 'secp256k1', key: 'abc', handle: 'secp256k1:abc' });
    expect(parseNearKeyRef('')).toEqual({ raw: '', scheme: '', key: '', handle: '' });
  });

  it('labels permissions in both languages', () => {
    expect(nearKeyPermissionTag(fullKey(FULL_PK))).toBe(NEAR_KEY_PERMISSION_TAG.FULL);
    expect(nearKeyPermissionTag(appKey(FULL_PK))).toBe(NEAR_KEY_PERMISSION_TAG.APP);
    expect(nearKeyPermissionTag({ isFullAccess: true })).toBe(NEAR_KEY_PERMISSION_TAG.FULL);
    expect(nearKeyPermissionLabel(zh, NEAR_KEY_PERMISSION_TAG.FULL)).toBe('完全权限密钥');
    expect(nearKeyPermissionLabel(en, NEAR_KEY_PERMISSION_TAG.APP)).toBe('App Key');
  });
});

describe('NEAR key list shaping (operability matrix)', () => {
  it('marks the in-use key current and permanently un-deletable', () => {
    const view = normalizeNearKeysForDisplay({ keys: [fullKey(FULL_PK), fullKey(OTHER_PK)], currentPublicKeys: [FULL_PK], t: zh });
    expect(view.fullAccessCount).toBe(2);
    expect(view.items[0]).toMatchObject({ publicKey: FULL_PK, isCurrent: true, canDelete: false, isFull: true, permissionLabel: '完全权限密钥' });
    expect(view.items[1]).toMatchObject({ publicKey: OTHER_PK, isCurrent: false, canDelete: true });
  });

  it('blocks deleting the only full-access key but still allows deleting app keys', () => {
    const view = normalizeNearKeysForDisplay({
      keys: [fullKey(FULL_PK), appKey(OTHER_PK)],
      currentPublicKeys: ['ed25519:not-in-list'],
      t: en
    });
    expect(view.items.map((k) => k.canDelete)).toEqual([false, true]);
    expect(view.items[1].permissionTag).toBe(NEAR_KEY_PERMISSION_TAG.APP);
    expect(view.items[1].permissionLabel).toBe('App Key');
  });

  it('matches the current key through the bare base58 form (no false delete button)', () => {
    const bare = FULL_PK.slice('ed25519:'.length);
    const view = normalizeNearKeysForDisplay({ keys: [fullKey(bare), fullKey(OTHER_PK)], currentPublicKeys: [FULL_PK], t: zh });
    expect(view.items[0].isCurrent).toBe(true);
    expect(view.items[0].canDelete).toBe(false);
    expect(view.items[0].publicKey).toBe(bare);
  });

  it('returns an empty view for an unactivated account', () => {
    const view = normalizeNearKeysForDisplay({ keys: [], currentPublicKeys: [FULL_PK], t: zh });
    expect(view).toMatchObject({ total: 0, hasKeys: false, fullAccessCount: 0, items: [] });
  });
});

describe('NEAR account status and summary display', () => {
  it('maps unactivated / named / standard accounts to badge + card visibility', () => {
    expect(nearAccountKeyStatusBadge({ unactivated: true, t: zh })).toMatchObject({
      text: '未激活',
      className: 'badge badge-cyan',
      showRotateCard: false,
      showGuide: true
    });
    expect(nearAccountKeyStatusBadge({ namedAccount: 'alice.near', t: zh })).toMatchObject({
      text: '已激活 .near',
      className: 'badge badge-emerald',
      showRotateCard: true,
      showGuide: false,
      showRegisterCard: false
    });
    expect(nearAccountKeyStatusBadge({ namedAccount: '', t: en })).toMatchObject({
      text: 'Active Account',
      showRegisterCard: true
    });
  });

  it('shows -- instead of 0 when the NEAR balance has never been fetched', () => {
    const unknown = nearAccountSummaryDisplay({ wallet: { nearAddress: 'abc.near' }, shortenAddr: (a) => a, formatBal: (n, d) => `${n.toFixed(d)}`, t: zh });
    expect(unknown.balanceText).toBe('--');
    expect(unknown.accountLabel).toBe('abc.near');

    const zero = nearAccountSummaryDisplay({
      wallet: { nearAddress: 'abc.near', nativeBalances: { near: 0 } },
      shortenAddr: (a) => a,
      formatBal: (n, d) => `${n.toFixed(d)}`,
      t: zh
    });
    expect(zero.balanceText).toBe('0.00000 NEAR');
  });

  it('describes domain availability with the right colour and copy', () => {
    expect(nearDomainAvailabilityStatus({ result: { accountId: 'alice.near', available: true }, t: zh })).toEqual({
      color: 'var(--near-emerald)',
      text: '✓ alice.near 可注册'
    });
    expect(nearDomainAvailabilityStatus({ result: { accountId: 'bob.near', available: false }, t: en }).text)
      .toContain('is already taken');
  });

  it('builds the irreversible-delete confirmation copy', () => {
    expect(nearKeyDeleteConfirmText({ publicKey: FULL_PK, shortenAddr: (pk) => pk.slice(0, 6), t: zh }))
      .toBe('确认永久删除 NEAR 访问密钥 ed2551？删除后该密钥将立即失效且不可恢复。');
  });
});

describe('NEAR auth secret classification', () => {
  const seedHex = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
  const pubHex = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';
  const priv64B58 = '49W385L4rePHy6PAaQUovbD2aacgN4HsKXSMeUzRg4fmwXszN91JuMFrQRj3vMDpZuRF3ZknQBuRBoWQJEfXstMw';
  const ports = { base58Decode, base58Encode };

  it('derives the public key from an ed25519 private key (known answer)', () => {
    const parsed = classifyNearAuthSecret(`ed25519:${priv64B58}`, { ...ports, validateMnemonic: () => ({ valid: false }) });
    expect(parsed.kind).toBe('privateKey');
    expect(parsed.cleanB58).toBe(priv64B58);
    expect(parsed.authPub).toBe('ed25519:FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z');
    expect(parsed.authPriv).toBe(`ed25519:${priv64B58}`);
    expect(Buffer.from(priv64B58.length ? base58Decode(priv64B58) : []).toString('hex')).toBe(seedHex + pubHex);
  });

  it('accepts a bare base58 private key without the ed25519 prefix', () => {
    const parsed = classifyNearAuthSecret(priv64B58, { ...ports, validateMnemonic: () => ({ valid: false }) });
    expect(parsed.kind).toBe('privateKey');
    expect(parsed.authPriv).toBe(`ed25519:${priv64B58}`);
  });

  it('rejects a too-short key instead of guessing', () => {
    expect(() => classifyNearAuthSecret('ed25519:abc', { ...ports, validateMnemonic: () => ({ valid: false }) }))
      .toThrow(/private key/i);
  });

  it('normalizes a valid mnemonic and rejects an invalid one', () => {
    const parsed = classifyNearAuthSecret('round   number', {
      ...ports,
      validateMnemonic: (phrase) => ({ valid: true, words: phrase.split(/\s+/).filter(Boolean) })
    });
    expect(parsed).toEqual({ kind: 'mnemonic', phrase: 'round number', words: ['round', 'number'] });
    expect(() => classifyNearAuthSecret('nope', { ...ports, validateMnemonic: () => ({ valid: false, error: 'bad words' }) }))
      .toThrow(/bad words/);
  });

  it('requires a non-empty secret', () => {
    expect(() => classifyNearAuthSecret('   ', { ...ports, validateMnemonic: () => ({ valid: false }) }))
      .toThrow(/missing/i);
  });
});
