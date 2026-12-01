import { describe, it, expect } from 'vitest';
import {
  NearKeysError,
  addNearAccessKey,
  assertNearKeyRemovalSafe,
  buildAddKeyAction,
  buildDeleteAccountAction,
  buildDeleteKeyAction,
  checkNearAccountAvailability,
  deleteNearAccessKey,
  fetchNearAccessKeys,
  isFullAccessPermission,
  normalizeAccessKeyRecord,
  normalizeNearAccountId,
  summarizeNearAccessKeys,
  waitForNearAccessKeyVisible
} from '../../src/chains/near/keys.mjs';
import { base58Encode } from '../../src/chains/near/transfer.mjs';

// 已知答案：ed25519:3D4YudUahN1nawWogh8pAKSj92s7UbwLLAt1bGDT1Fy7 的原始 32 字节
const TARGET_PK = 'ed25519:3D4YudUahN1nawWogh8pAKSj92s7UbwLLAt1bGDT1Fy7';
const TARGET_PK_BYTES = '20ce5b9275e1ff8c5d914e48c67c7c18dd27044ae9869d08024bb946d7e8b88e';
// RFC 8032 §7.1 TEST 1 的 ed25519 种子/公钥（公开测试向量）
const RFC_SEED_HEX = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
const RFC_PUB_HEX = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';
const RFC_PUB_B58 = 'FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z';
const ZERO_BLOCK_HASH = '11111111111111111111111111111111';

const toHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function localBase58(bytes) {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
  let n = 0n;
  for (let i = zeros; i < bytes.length; i += 1) n = n * 256n + BigInt(bytes[i]);
  let out = '';
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  return '1'.repeat(zeros) + out;
}
function base64ToBytes(text) {
  const binary = atob(text);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** 记录调用顺序的 RPC 打桩；不访问网络，返回字节原样交给断言。 */
function makeRpc({ keys = [], nonce = 7, broadcastResult = null } = {}) {
  const calls = [];
  const broadcasts = [];
  const rpcPost = async (payload, timeoutMs) => {
    calls.push({ method: payload.method, type: payload.params && payload.params.request_type, timeoutMs });
    if (payload.method === 'query' && payload.params.request_type === 'view_access_key_list') {
      return { jsonrpc: '2.0', id: payload.id, result: { keys } };
    }
    if (payload.method === 'query' && payload.params.request_type === 'view_access_key') {
      return { jsonrpc: '2.0', id: payload.id, result: { nonce, block_hash: ZERO_BLOCK_HASH } };
    }
    if (payload.method === 'broadcast_tx_commit') {
      broadcasts.push(payload.params[0]);
      return broadcastResult || {
        jsonrpc: '2.0',
        id: payload.id,
        result: { status: { SuccessValue: '' }, transaction: { hash: 'BROADCASTED_HASH' } }
      };
    }
    throw new Error(`unexpected rpc ${payload.method}`);
  };
  return { rpcPost, calls, broadcasts };
}

function fullKey(publicKey) {
  return { public_key: publicKey, access_key: { nonce: 1, permission: 'FullAccess' } };
}
function appKey(publicKey, receiverId = 'app.near') {
  return {
    public_key: publicKey,
    access_key: { nonce: 2, permission: { FunctionCall: { receiver_id: receiverId, method_names: ['ft_transfer'], allowance: null } } }
  };
}

describe('NEAR access key actions (Borsh known answers)', () => {
  it('builds AddKey with key type tag, zero nonce and FullAccess tag', () => {
    const bytes = buildAddKeyAction({ newPublicKeyStr: TARGET_PK });
    expect(toHex(bytes)).toBe(`05` + `00${TARGET_PK_BYTES}` + '0000000000000000' + '01');
    expect(bytes[0]).toBe(5);
    expect(bytes.length).toBe(1 + 1 + 32 + 8 + 1);
  });

  it('refuses non-FullAccess permissions instead of silently downgrading', () => {
    expect(() => buildAddKeyAction({ newPublicKeyStr: TARGET_PK, permission: 'FunctionCall' }))
      .toThrow(/full-permission|完全权限/i);
    try {
      buildAddKeyAction({ newPublicKeyStr: TARGET_PK, permission: 'FunctionCall' });
    } catch (err) {
      expect(err).toBeInstanceOf(NearKeysError);
      expect(err.code).toBe('NEAR_KEYS_PERMISSION_UNSUPPORTED');
    }
  });

  it('builds DeleteKey as tag 6 + public key', () => {
    expect(toHex(buildDeleteKeyAction({ targetPublicKeyStr: TARGET_PK }))).toBe(`06` + `00${TARGET_PK_BYTES}`);
  });

  it('builds DeleteAccount as tag 7 + borsh beneficiary and rejects a missing beneficiary', () => {
    expect(toHex(buildDeleteAccountAction({ beneficiaryId: 'alice.near' }))).toBe('07' + '0a000000' + '616c6963652e6e656172');
    expect(toHex(buildDeleteAccountAction({ beneficiaryId: 'Alice.NEAR' }))).toBe('07' + '0a000000' + '616c6963652e6e656172');
    expect(() => buildDeleteAccountAction({ beneficiaryId: '  ' })).toThrow(/beneficiary|受益账户/i);
  });
});

describe('NEAR access key permission and ownership rules', () => {
  it('classifies on-chain permission shapes', () => {
    expect(isFullAccessPermission('FullAccess')).toBe(true);
    expect(isFullAccessPermission({ FullAccess: {} })).toBe(true);
    expect(isFullAccessPermission({ FunctionCall: { receiver_id: 'x.near' } })).toBe(false);
    expect(isFullAccessPermission(undefined)).toBe(false);
  });

  it('normalizes records and summarizes counts', () => {
    const record = normalizeAccessKeyRecord(appKey(TARGET_PK));
    expect(record.publicKey).toBe(TARGET_PK);
    expect(record.permissionKind).toBe('functionCall');
    expect(record.receiverId).toBe('app.near');
    expect(record.methodNames).toEqual(['ft_transfer']);

    const summary = summarizeNearAccessKeys([fullKey(TARGET_PK), appKey('ed25519:abc'), null]);
    expect(summary.total).toBe(2);
    expect(summary.fullAccessCount).toBe(1);
    expect(summary.functionCallCount).toBe(1);
    expect(summary.publicKeys).toEqual([TARGET_PK, 'ed25519:abc']);
  });

  it('blocks deleting the key currently in use without touching the network', () => {
    expect(() => assertNearKeyRemovalSafe({ targetPublicKeyStr: TARGET_PK, currentPublicKeys: [TARGET_PK] }))
      .toThrow(/Safety block|安全拦截/i);
  });

  it('blocks deleting the last full-access key and allows it when another full key remains', () => {
    const other = 'ed25519:FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z';
    expect(() => assertNearKeyRemovalSafe({
      targetPublicKeyStr: TARGET_PK,
      currentPublicKeys: [other],
      accessKeys: [fullKey(TARGET_PK)]
    })).toThrow(/last full-permission|最后一把/i);

    expect(assertNearKeyRemovalSafe({
      targetPublicKeyStr: TARGET_PK,
      currentPublicKeys: [other],
      accessKeys: [fullKey(TARGET_PK), fullKey(other)]
    })).toEqual({ target: TARGET_PK, fullAccessCount: 2, remainingFullAccess: 1 });
  });

  it('requires a target public key', () => {
    expect(() => assertNearKeyRemovalSafe({ targetPublicKeyStr: '' })).toThrow(/target public key|缺少/i);
  });
});

describe('NEAR key RPC reads', () => {
  it('treats UNKNOWN_ACCOUNT as an unactivated account instead of an error', async () => {
    const res = await fetchNearAccessKeys({
      accountId: 'NewWhale.NEAR',
      rpcPost: async (payload) => ({
        jsonrpc: '2.0',
        id: payload.id,
        error: { cause: { name: 'UNKNOWN_ACCOUNT' }, message: 'account newwhale.near does not exist' }
      })
    });
    expect(res.accountId).toBe('newwhale.near');
    expect(res.exists).toBe(false);
    expect(res.keys).toEqual([]);
    expect(res.summary.fullAccessCount).toBe(0);
  });

  it('surfaces query failures with a code', async () => {
    await expect(fetchNearAccessKeys({
      accountId: 'alice.near',
      rpcPost: async () => ({ error: { message: 'node busy' } })
    })).rejects.toMatchObject({ code: 'NEAR_KEYS_QUERY_FAILED', message: 'node busy' });
  });

  it('validates the .near domain locally before any RPC', async () => {
    let calls = 0;
    await expect(checkNearAccountAvailability({
      accountId: 'not-a-domain',
      rpcPost: async () => { calls += 1; return {}; }
    })).rejects.toMatchObject({ code: 'NEAR_ACCOUNT_ID_INVALID' });
    expect(calls).toBe(0);
  });

  it('reports availability from view_account', async () => {
    const taken = await checkNearAccountAvailability({
      accountId: 'taken.near',
      rpcPost: async () => ({ result: { amount: '1000000000000000000000000' } })
    });
    expect(taken).toMatchObject({ available: false, exists: true, accountId: 'taken.near' });

    const free = await checkNearAccountAvailability({
      accountId: 'fresh.near',
      rpcPost: async () => ({ error: { cause: { name: 'UNKNOWN_ACCOUNT' }, message: 'no account' } })
    });
    expect(free).toMatchObject({ available: true, exists: false, accountId: 'fresh.near' });
  });

  it('polls until the new key is visible and reports how many attempts it took', async () => {
    let calls = 0;
    const res = await waitForNearAccessKeyVisible({
      accountId: 'alice.near',
      publicKeyStr: TARGET_PK,
      attempts: 4,
      delayMs: 0,
      sleep: async () => {},
      rpcPost: async (payload) => {
        calls += 1;
        return calls >= 3 ? { result: { permission: 'FullAccess' } } : { result: null };
      }
    });
    expect(res).toMatchObject({ visible: true, attempts: 3 });
    expect(calls).toBe(3);
  });

  it('reports invisible when the key never shows up', async () => {
    const res = await waitForNearAccessKeyVisible({
      accountId: 'alice.near',
      publicKeyStr: TARGET_PK,
      attempts: 2,
      delayMs: 0,
      sleep: async () => {},
      rpcPost: async () => ({ result: null })
    });
    expect(res.visible).toBe(false);
    expect(res.attempts).toBe(2);
  });
});

describe('NEAR key delete/add safety order', () => {
  it('never sends a request when the target is the in-use key', async () => {
    const rpc = makeRpc();
    await expect(deleteNearAccessKey({
      rpcPost: rpc.rpcPost,
      accountId: 'alice.near',
      publicKeyStr: `ed25519:${RFC_PUB_B58}`,
      privateKeyStr: RFC_SEED_HEX,
      targetPublicKeyStr: `ed25519:${RFC_PUB_B58}`,
      currentPublicKeys: [`ed25519:${RFC_PUB_B58}`]
    })).rejects.toMatchObject({ code: 'NEAR_KEYS_SELF_DELETE_BLOCKED' });
    expect(rpc.calls.length).toBe(0);
    expect(rpc.broadcasts.length).toBe(0);
  });

  it('fetches the key list but never broadcasts when the target is the last full-access key', async () => {
    const rpc = makeRpc({ keys: [fullKey(TARGET_PK)] });
    await expect(deleteNearAccessKey({
      rpcPost: rpc.rpcPost,
      accountId: 'alice.near',
      publicKeyStr: `ed25519:${RFC_PUB_B58}`,
      privateKeyStr: RFC_SEED_HEX,
      targetPublicKeyStr: TARGET_PK,
      currentPublicKeys: [`ed25519:${RFC_PUB_B58}`]
    })).rejects.toMatchObject({ code: 'NEAR_KEYS_LAST_FULL_KEY_BLOCKED' });
    expect(rpc.calls.map((c) => c.type)).toEqual(['view_access_key_list']);
    expect(rpc.broadcasts.length).toBe(0);
  });

  it('runs the injected balance pre-check before signing, and skips broadcast when it fails', async () => {
    const rpc = makeRpc({ keys: [fullKey(TARGET_PK), fullKey(`ed25519:${RFC_PUB_B58}`)] });
    let balanceChecks = 0;
    await expect(deleteNearAccessKey({
      rpcPost: rpc.rpcPost,
      accountId: 'alice.near',
      publicKeyStr: `ed25519:${RFC_PUB_B58}`,
      privateKeyStr: RFC_SEED_HEX,
      targetPublicKeyStr: TARGET_PK,
      currentPublicKeys: [`ed25519:${RFC_PUB_B58}`],
      assertFunds: async () => { balanceChecks += 1; throw new Error('NEAR balance too low'); }
    })).rejects.toThrow(/balance too low/i);
    expect(balanceChecks).toBe(1);
    expect(rpc.broadcasts.length).toBe(0);
    expect(rpc.calls.some((c) => c.method === 'broadcast_tx_commit')).toBe(false);
  });

  it('signs a real DeleteKey transaction that verifies against the signing public key', async () => {
    const rpc = makeRpc({ keys: [fullKey(TARGET_PK), fullKey(`ed25519:${RFC_PUB_B58}`)], nonce: 7 });
    const res = await deleteNearAccessKey({
      rpcPost: rpc.rpcPost,
      accountId: 'alice.near',
      publicKeyStr: `ed25519:${RFC_PUB_B58}`,
      privateKeyStr: RFC_SEED_HEX,
      targetPublicKeyStr: TARGET_PK,
      currentPublicKeys: [`ed25519:${RFC_PUB_B58}`]
    });

    expect(rpc.calls.map((c) => c.method)).toEqual(['query', 'query', 'broadcast_tx_commit']);
    expect(rpc.broadcasts.length).toBe(1);
    expect(res.txHash).toBe('BROADCASTED_HASH');
    expect(res.explorerUrl).toBe('https://nearblocks.io/txns/BROADCASTED_HASH');

    const signed = base64ToBytes(rpc.broadcasts[0]);
    const txBytes = signed.slice(0, signed.length - 65);
    const signatureTag = signed[signed.length - 65];
    const signature = signed.slice(signed.length - 64);
    expect(signatureTag).toBe(0); // ED25519

    // 结构：signer + keytype/pubkey + nonce(8) + receiver + 32 字节 block hash + u32(1) + action
    const expected = toHex(new Uint8Array([
      // "alice.near" 长度前缀 10
      10, 0, 0, 0, 97, 108, 105, 99, 101, 46, 110, 101, 97, 114,
      0
    ])) +
      RFC_PUB_HEX +
      '0800000000000000' +
      '0a000000' + '616c6963652e6e656172' +
      '00'.repeat(32) +
      '01000000' +
      '06' + '00' + TARGET_PK_BYTES;
    expect(toHex(txBytes)).toBe(expected);

    // 签名必须能被真实 WebCrypto 用同一公钥验证（NEAR 签的是 tx 的 sha256）
    const rawPub = Uint8Array.from(RFC_PUB_HEX.match(/../g).map((h) => parseInt(h, 16)));
    const verifyKey = await crypto.subtle.importKey('raw', rawPub, { name: 'Ed25519' }, false, ['verify']);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', txBytes));
    expect(await crypto.subtle.verify('Ed25519', verifyKey, signature, digest)).toBe(true);
    expect(base58Encode(digest)).toBe(localBase58(digest));
  });

  it('adds a full-access key with the injected balance pre-check', async () => {
    const rpc = makeRpc();
    let balanceChecks = 0;
    const res = await addNearAccessKey({
      rpcPost: rpc.rpcPost,
      accountId: 'alice.near',
      publicKeyStr: `ed25519:${RFC_PUB_B58}`,
      privateKeyStr: RFC_SEED_HEX,
      newPublicKeyStr: TARGET_PK,
      assertFunds: () => { balanceChecks += 1; }
    });
    expect(balanceChecks).toBe(1);
    expect(res.txHash).toBe('BROADCASTED_HASH');
    const signed = base64ToBytes(rpc.broadcasts[0]);
    const txBytes = signed.slice(0, signed.length - 65);
    expect(toHex(txBytes).endsWith('05' + '00' + TARGET_PK_BYTES + '0000000000000000' + '01')).toBe(true);
  });

  it('normalizes account ids to lowercase in requests', async () => {
    expect(normalizeNearAccountId('  Alice.NEAR ')).toBe('alice.near');
    const rpc = makeRpc();
    await fetchNearAccessKeys({ accountId: 'Alice.NEAR', rpcPost: rpc.rpcPost });
    expect(rpc.calls.length).toBe(1);
  });
});
