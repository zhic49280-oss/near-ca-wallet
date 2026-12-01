// Chains · NEAR 命名账户注册（create_account + 隐式账户 sweep）与 v1.signer MPC 载荷归一的真实行为测试。
// 安全不变量：本地校验/余额预检失败必须零 RPC；远端无法确认 0 FT 时绝不允许 DeleteAccount。
import { describe, it, expect, vi } from 'vitest';
import nodeCrypto from 'node:crypto';

import {
  registerNearNamedAccount,
  encodeTransferAction,
  hasLocalFtBalance,
  confirmRemoteFtZero,
  NEAR_NAMED_ACCOUNT_DEPOSIT_YOCTO
} from '../../src/chains/near/account.mjs';
import { buildDeleteAccountAction } from '../../src/chains/near/keys.mjs';
import { base58Encode } from '../../src/chains/near/transfer.mjs';
import {
  buildMpcSignRequest,
  decodeMpcSuccessValueJson,
  normalizeMpcDigest32,
  normalizeMpcEddsaPayload,
  NEAR_MPC_MAX_EDDSA_PAYLOAD_BYTES
} from '../../src/chains/near/mpc.mjs';

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const BLOCK_HASH = base58Encode(new Uint8Array(32).fill(3));
const IMPLICIT_SENDER = 'a'.repeat(64);

function keypair(seedByte) {
  const seed = Buffer.alloc(32, seedByte);
  const privateKey = nodeCrypto.createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8'
  });
  const rawPub = nodeCrypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32);
  return {
    privateKeyStr: `ed25519:${base58Encode(new Uint8Array(Buffer.concat([seed, rawPub])))}`,
    publicKeyStr: `ed25519:${base58Encode(new Uint8Array(rawPub))}`
  };
}

const KEY = keypair(31);

function makeRpc({ senderBalanceYocto = '200000000000000000000000', domainExists = true } = {}) {
  const broadcasts = [];
  const calls = [];
  const rpcPost = vi.fn(async (payload) => {
    calls.push(payload);
    if (payload.method === 'query' && payload.params.request_type === 'view_access_key') {
      return { jsonrpc: '2.0', id: payload.id, result: { nonce: 10, block_hash: BLOCK_HASH, permission: 'FullAccess' } };
    }
    if (payload.method === 'query' && payload.params.request_type === 'view_account') {
      if (payload.params.account_id === 'alice.near') {
        return domainExists
          ? { jsonrpc: '2.0', id: payload.id, result: { amount: '1000000000000000000000000' } }
          : { jsonrpc: '2.0', id: payload.id, error: { cause: { name: 'UNKNOWN_ACCOUNT' } } };
      }
      return { jsonrpc: '2.0', id: payload.id, result: { amount: senderBalanceYocto } };
    }
    if (payload.method === 'broadcast_tx_commit') {
      broadcasts.push(payload.params[0]);
      return { jsonrpc: '2.0', id: payload.id, result: { transaction: { hash: `tx_${broadcasts.length}` }, status: { SuccessValue: '' } } };
    }
    return { jsonrpc: '2.0', id: payload.id, error: { message: `unexpected ${payload.method}` } };
  });
  return { rpcPost, broadcasts, calls };
}

const noSleep = async () => {};

function actionSuffix(signedBase64) {
  const buf = Buffer.from(signedBase64, 'base64');
  return buf.subarray(0, buf.length - 65); // 去掉 1B keyType + 64B signature
}

describe('NEAR 命名账户注册', () => {
  it('非法 .near 域名本地拒绝：零 RPC', async () => {
    const { rpcPost, calls } = makeRpc();
    await expect(
      registerNearNamedAccount({
        rpcPost,
        sender: IMPLICIT_SENDER,
        publicKeyStr: KEY.publicKeyStr,
        privateKeyStr: KEY.privateKeyStr,
        newAccountId: 'not-a-domain',
        sleep: noSleep
      })
    ).rejects.toMatchObject({ code: 'NEAR_ACCOUNT_ID_INVALID' });
    expect(calls).toHaveLength(0);
  });

  it('余额预检（assertFunds）失败时零 RPC、零广播', async () => {
    const { rpcPost, calls, broadcasts } = makeRpc();
    await expect(
      registerNearNamedAccount({
        rpcPost,
        sender: IMPLICIT_SENDER,
        publicKeyStr: KEY.publicKeyStr,
        privateKeyStr: KEY.privateKeyStr,
        newAccountId: 'alice.near',
        assertFunds: () => { throw new Error('NEAR 余额不足'); },
        sleep: noSleep
      })
    ).rejects.toThrow(/余额不足/);
    expect(calls).toHaveLength(0);
    expect(broadcasts).toHaveLength(0);
  });

  it('确认 0 FT 时：create_account(0.05 NEAR) 后 DeleteAccount 全额 sweep', async () => {
    const { rpcPost, broadcasts } = makeRpc();
    const res = await registerNearNamedAccount({
      rpcPost,
      sender: IMPLICIT_SENDER,
      publicKeyStr: KEY.publicKeyStr,
      privateKeyStr: KEY.privateKeyStr,
      newAccountId: 'alice.near',
      localFtBalances: {},
      fetchAccountFtTokens: async () => ({ tokens: [] }),
      sleep: noSleep
    });

    expect(res.txHash).toBe('tx_1');
    expect(res.sweepTxHash).toBe('tx_2');
    expect(res.sweptMode).toBe('delete_account_full_sweep');
    expect(res.accountId).toBe('alice.near');
    expect(broadcasts).toHaveLength(2);

    const create = actionSuffix(broadcasts[0]);
    expect(create.includes(Buffer.from('create_account', 'utf8'))).toBe(true);
    // Action::FunctionCall tag = 2
    const actionStart = create.indexOf(Buffer.from('create_account', 'utf8'));
    expect(create[actionStart - 5]).toBe(2); // tag(1) + borsh 字符串长度(4)
    // create_account 押金必须是 0.05 NEAR（u128 末尾 16 字节）
    expect(BigInt(NEAR_NAMED_ACCOUNT_DEPOSIT_YOCTO)).toBe(50_000_000_000_000_000_000_000n);

    const del = actionSuffix(broadcasts[1]);
    const delAction = Buffer.from(buildDeleteAccountAction({ beneficiaryId: 'alice.near' }));
    expect(del.subarray(del.length - delAction.length).equals(delAction)).toBe(true);
  });

  it('远端 404（无法确认 0 FT）时绝不 DeleteAccount，改为只转 NEAR', async () => {
    const { rpcPost, broadcasts } = makeRpc({ senderBalanceYocto: '200000000000000000000000' });
    const res = await registerNearNamedAccount({
      rpcPost,
      sender: IMPLICIT_SENDER,
      publicKeyStr: KEY.publicKeyStr,
      privateKeyStr: KEY.privateKeyStr,
      newAccountId: 'alice.near',
      localFtBalances: {},
      fetchAccountFtTokens: async () => ({ status: 404 }),
      sleep: noSleep
    });
    expect(res.sweptMode).toBe('transfer_kept_ft');
    const sweep = actionSuffix(broadcasts[1]);
    expect(sweep[sweep.length - 17]).toBe(3); // Action::Transfer
    const delAction = Buffer.from(buildDeleteAccountAction({ beneficiaryId: 'alice.near' }));
    expect(sweep.subarray(sweep.length - delAction.length).equals(delAction)).toBe(false);
  });

  it('本地已知有 FT 时不查远端、不做 DeleteAccount', async () => {
    const { rpcPost, broadcasts } = makeRpc();
    const fetchFt = vi.fn(async () => ({ tokens: [] }));
    const res = await registerNearNamedAccount({
      rpcPost,
      sender: IMPLICIT_SENDER,
      publicKeyStr: KEY.publicKeyStr,
      privateKeyStr: KEY.privateKeyStr,
      newAccountId: 'alice.near',
      localFtBalances: { 'usdt.tether-token.near': { raw: '1000000', formatted: 1 } },
      fetchAccountFtTokens: fetchFt,
      sleep: noSleep
    });
    expect(fetchFt).not.toHaveBeenCalled();
    expect(res.sweptMode).toBe('transfer_kept_ft');
    expect(broadcasts).toHaveLength(2);
  });

  it('NEAR 太少（< 0.015）时保留隐式账户，不做 sweep 交易', async () => {
    const { rpcPost, broadcasts } = makeRpc({ senderBalanceYocto: '10000000000000000000000' }); // 0.01 NEAR
    const res = await registerNearNamedAccount({
      rpcPost,
      sender: IMPLICIT_SENDER,
      publicKeyStr: KEY.publicKeyStr,
      privateKeyStr: KEY.privateKeyStr,
      newAccountId: 'alice.near',
      localFtBalances: { 'usdt.tether-token.near': { raw: '1000000', formatted: 1 } },
      fetchAccountFtTokens: async () => ({ tokens: [] }),
      sleep: noSleep
    });
    expect(res.sweptMode).toBe('kept_ft_low_near');
    expect(res.sweepTxHash).toBeNull();
    expect(broadcasts).toHaveLength(1);
  });

  it('命名账户尚未在链上可见时不做 sweep（create_only）', async () => {
    const { rpcPost, broadcasts } = makeRpc({ domainExists: false });
    const res = await registerNearNamedAccount({
      rpcPost,
      sender: IMPLICIT_SENDER,
      publicKeyStr: KEY.publicKeyStr,
      privateKeyStr: KEY.privateKeyStr,
      newAccountId: 'alice.near',
      localFtBalances: {},
      fetchAccountFtTokens: async () => ({ tokens: [] }),
      domainVerifyAttempts: 2,
      sleep: noSleep
    });
    expect(res.sweptMode).toBe('create_only');
    expect(broadcasts).toHaveLength(1);
  });

  it('发送方是命名账户时不做隐式 sweep', async () => {
    const { rpcPost, broadcasts } = makeRpc();
    const res = await registerNearNamedAccount({
      rpcPost,
      sender: 'bob.near',
      publicKeyStr: KEY.publicKeyStr,
      privateKeyStr: KEY.privateKeyStr,
      newAccountId: 'alice.near',
      localFtBalances: {},
      fetchAccountFtTokens: async () => ({ tokens: [] }),
      sleep: noSleep
    });
    expect(res.sweptMode).toBe('create_only');
    expect(broadcasts).toHaveLength(1);
  });

  it('FT 余额判定纯函数：raw>0 或 formatted>0 才算有；空/零都不算', () => {
    expect(hasLocalFtBalance({ a: { raw: '1', formatted: 0 } })).toBe(true);
    expect(hasLocalFtBalance({ a: { raw: '0', formatted: 0.5 } })).toBe(true);
    expect(hasLocalFtBalance({ a: { raw: '0', formatted: 0 } })).toBe(false);
    expect(hasLocalFtBalance({})).toBe(false);
    expect(hasLocalFtBalance(null)).toBe(false);
  });

  it('远端 FT 判定纯函数：只有 tokens 数组才算确认；404/超时一律不确认', async () => {
    await expect(confirmRemoteFtZero({ fetchAccountFtTokens: async () => ({ tokens: [{ balance: '0' }] }) })).resolves.toMatchObject({ confirmed: true });
    await expect(confirmRemoteFtZero({ fetchAccountFtTokens: async () => ({ tokens: [{ balance: '5' }] }) })).resolves.toMatchObject({ confirmed: false });
    await expect(confirmRemoteFtZero({ fetchAccountFtTokens: async () => ({ status: 404 }) })).resolves.toMatchObject({ confirmed: false });
    await expect(confirmRemoteFtZero({ fetchAccountFtTokens: async () => { throw new Error('timeout'); } })).resolves.toMatchObject({ confirmed: false });
    await expect(confirmRemoteFtZero({})).resolves.toMatchObject({ confirmed: false });
  });

  it('buildTransferAction 编码 Action::Transfer(tag 3) 且拒绝 0 金额', () => {
    const bytes = encodeTransferAction(1500n);
    expect(bytes[0]).toBe(3);
    expect(bytes.length).toBe(17);
    expect(() => encodeTransferAction(0n)).toThrowError(/Transfer amount too small/);
  });
});

describe('v1.signer MPC 载荷归一', () => {
  it('32 字节摘要：hex / Uint8Array / number[] 都归一，长度错误抛稳定 code', () => {
    const digest = Array.from({ length: 32 }, (_, i) => i);
    expect(normalizeMpcDigest32(Buffer.from(digest).toString('hex'))).toEqual(digest);
    expect(normalizeMpcDigest32(Uint8Array.from(digest))).toEqual(digest);
    expect(normalizeMpcDigest32(digest)).toEqual(digest);
    expect(() => normalizeMpcDigest32('00')).toThrowError(/exactly 32 bytes/);
    expect(() => normalizeMpcDigest32(null)).toThrowError(/Invalid payloadHash32Bytes format/);
  });

  it('EdDSA 载荷：hex 归一为小写 hex，超过 1232 字节抛 NEAR_MPC_EDDSA_PAYLOAD_TOO_LARGE', () => {
    expect(normalizeMpcEddsaPayload(Uint8Array.from([1, 2, 3]))).toBe('010203');
    expect(normalizeMpcEddsaPayload('AABB')).toBe('aabb');
    const tooBig = new Uint8Array(NEAR_MPC_MAX_EDDSA_PAYLOAD_BYTES + 1).fill(1);
    expect(() => normalizeMpcEddsaPayload(tooBig)).toThrowError(/must not exceed 1232 bytes/);
    expect(() => normalizeMpcEddsaPayload({})).toThrowError(/Invalid EdDSA payload format/);
  });

  it('domainId 省略时用主网历史格式 { payload: [bytes], path, key_version }', () => {
    const digest = Array.from({ length: 32 }, () => 7);
    const built = buildMpcSignRequest({ payloadHash32Bytes: digest, path: 'ethereum-1', keyVersion: 3 });
    expect(built.isEddsa).toBe(false);
    expect(built.requestBody).toEqual({ request: { payload: digest, path: 'ethereum-1', key_version: 3 } });
  });

  it('domainId=0 → payload_v2.Ecdsa(hex)；domainId=1 → payload_v2.Eddsa(hex)', () => {
    const digest = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('hex');
    const ecdsa = buildMpcSignRequest({ payloadHash32Bytes: digest, domainId: 0, path: 'ethereum-1' });
    expect(ecdsa.requestBody.request).toEqual({ path: 'ethereum-1', domain_id: 0, payload_v2: { Ecdsa: digest } });

    const eddsa = buildMpcSignRequest({ payloadBytes: Uint8Array.from([9, 8, 7]), domainId: 1, path: 'solana-1' });
    expect(eddsa.isEddsa).toBe(true);
    expect(eddsa.domainId).toBe(1);
    expect(eddsa.requestBody.request).toEqual({ path: 'solana-1', domain_id: 1, payload_v2: { Eddsa: '090807' } });
  });

  it('domainId 是 1 但 payload 为空 → 本地拒绝（不发无意义签名请求）', () => {
    expect(() => buildMpcSignRequest({ payloadBytes: new Uint8Array([]), domainId: 1 })).toThrowError(/Invalid EdDSA payload format/);
    expect(() => buildMpcSignRequest({ payloadHash32Bytes: 'zz', domainId: 0 })).toThrowError(/exactly 32 bytes/);
    expect(() => buildMpcSignRequest({ payloadHash32Bytes: new Uint8Array(32), domainId: 7 })).toThrowError(/Unsupported MPC domain id/);
  });

  it('回执 SuccessValue(base64) 解码：合法 JSON 解析，非 JSON 返回 null', () => {
    const payload = { scheme: 'Ed25519', signature: [1, 2, 3] };
    const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
    expect(decodeMpcSuccessValueJson(b64)).toEqual(payload);
    expect(decodeMpcSuccessValueJson(Buffer.from('not-json').toString('base64'))).toBeNull();
    expect(decodeMpcSuccessValueJson('')).toBeNull();
    expect(decodeMpcSuccessValueJson(null)).toBeNull();
  });
});
