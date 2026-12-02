// Chains 层 · NEAR 账户适配（src/chains/near/account.mjs）真实行为测试。
// 只调用模块对外导出的函数 + 模拟 RPC 节点；不读源码文本、不做字符串断言。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as accountMod from '../../src/chains/near/account.mjs';
import * as chainsShared from '../../src/chains/shared/index.mjs';
import { createNearContractsHost } from '../../src/chains/near/contracts-host.mjs';
import { createNearRefDexContractsHost } from '../../src/chains/near/refdex-contracts-host.mjs';
import * as infraMod from '../../src/infra/index.mjs';
import * as cryptoMod from '../../src/infra/crypto/index.mjs';
import * as amountsDomain from '../../src/domain/amounts/index.mjs';

vi.mock('../../src/chains/near/account.mjs', { spy: true });
import {
  NearAccountError,
  classifyNearRpcResponse,
  encodeActionList,
  encodeFunctionCallAction,
  formatNearRpcError,
  nearAmountToYoctoString,
  nearSeedHex,
  queryNearAccessKey,
  queryNearAccount,
  queryNearStorageBalance,
  queryNearStorageMinimum,
  sendNearActions,
  shapeNearSignerCredentials,
  summarizeNearAccount,
  viewNearContractCall
} from '../../src/chains/near/account.mjs';
import {
  base58Encode,
  concatBytes,
  encodeBorshString,
  encodeNearPublicKey,
  encodeU32LE,
  encodeU64LE,
  encodeU128LE,
  sha256Bytes
} from '../../src/chains/near/transfer.mjs';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58(bytes) {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
  let n = 0n;
  for (let i = zeros; i < bytes.length; i += 1) n = n * 256n + BigInt(bytes[i]);
  let out = '';
  while (n > 0n) { out = BASE58[Number(n % 58n)] + out; n /= 58n; }
  return '1'.repeat(zeros) + out;
}
const hexToBytes = (hex) => Uint8Array.from(hex.match(/../g).map((h) => parseInt(h, 16)));
const bytesToHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const jsonBytes = (obj) => Array.from(new TextEncoder().encode(JSON.stringify(obj)));

// RFC 8032 §7.1 TEST 1：种子 / 公钥都是公开测试向量。
const RFC_SEED_HEX = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
const RFC_PUB_B58 = 'FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z';
const RFC_PUB_KEY = `ed25519:${RFC_PUB_B58}`;
const RFC_PRIVATE_KEY = `ed25519:${base58(hexToBytes(RFC_SEED_HEX))}`;
const BLOCK_HASH = base58(new Uint8Array(32).fill(7));

/** 记录所有 RPC 调用的假节点；handler 决定每次返回什么。 */
function makeRpc(handler) {
  const calls = [];
  const rpcPost = async (payload, timeoutMs) => {
    calls.push({ payload, timeoutMs });
    return handler(payload, calls.length);
  };
  return { rpcPost, calls };
}

const ok = (result) => ({ jsonrpc: '2.0', id: 'x', result });
const rpcError = (message) => ({ jsonrpc: '2.0', id: 'x', error: { code: -32000, message } });

describe('NEAR RPC 失败分类：确定性错误绝不重试', () => {
  it('result / 确定性错误 / 限流 / 未知错误 / 畸形响应的分类与冷却时间', () => {
    expect(classifyNearRpcResponse(ok({ nonce: 1 }))).toMatchObject({ kind: 'result', accept: true, retryAfterMs: null });

    const deterministic = classifyNearRpcResponse(rpcError('UNKNOWN_ACCOUNT: account alice.near does not exist while viewing'));
    expect(deterministic.kind).toBe('deterministic');
    expect(deterministic.accept).toBe(true); // 交给调用方展示，但不重试
    expect(deterministic.retryAfterMs).toBeNull();

    expect(classifyNearRpcResponse(rpcError('MethodNotFound')).kind).toBe('deterministic');
    expect(classifyNearRpcResponse(rpcError('ContractExecutionError: panicked')).kind).toBe('deterministic');

    const retryable = classifyNearRpcResponse(rpcError('rate limit exceeded, please slow down'));
    expect(retryable).toMatchObject({ kind: 'retryable', accept: false, retryAfterMs: 90_000 });

    expect(classifyNearRpcResponse(rpcError('invalid params')).kind).toBe('unknown');
    expect(classifyNearRpcResponse({ jsonrpc: '2.0', id: 1 })).toMatchObject({ kind: 'malformed', accept: false, retryAfterMs: 30_000 });
    expect(classifyNearRpcResponse(null)).toMatchObject({ kind: 'malformed' });
  });

  it('确定性错误即使带 error 对象也按“已定论”返回，不再换节点', async () => {
    const { rpcPost, calls } = makeRpc(() => rpcError('UNKNOWN_ACCOUNT: account alice.near does not exist'));
    const res = await rpcPost({ method: 'query' });
    expect(classifyNearRpcResponse(res).accept).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('formatNearRpcError 依次取 data / message / Failure，最终回退到兜底文案', () => {
    expect(formatNearRpcError({ data: 'plain data' }, 'fb')).toBe('plain data');
    expect(formatNearRpcError({ message: 'msg' }, 'fb')).toBe('msg');
    expect(formatNearRpcError({ data: { Failure: 'boom' } }, 'fb')).toBe('boom');
    expect(formatNearRpcError(null, 'fb')).toBe('fb');
  });
});

describe('NEAR 访问密钥 / 账户查询整形', () => {
  it('queryNearAccessKey 整形 nonce 与 block_hash，并把 nonce 原样交给签名层', async () => {
    const { rpcPost, calls } = makeRpc(() => ok({ nonce: 42, block_hash: BLOCK_HASH, permission: 'FullAccess' }));
    const key = await queryNearAccessKey({ rpcPost, accountId: 'alice.near', publicKeyStr: RFC_PUB_KEY });
    expect(key).toMatchObject({ nonce: 42, blockHash: BLOCK_HASH, isFullAccess: true, responseKind: 'result' });
    expect(calls).toHaveLength(1);
    expect(calls[0].payload.params).toMatchObject({
      request_type: 'view_access_key',
      account_id: 'alice.near',
      public_key: RFC_PUB_KEY
    });
  });

  it('access key 不存在属于确定性错误：只查一次就抛 NEAR_ACCESS_KEY_MISSING', async () => {
    const { rpcPost, calls } = makeRpc(() => rpcError('UNKNOWN_ACCOUNT: access key does not exist'));
    await expect(queryNearAccessKey({ rpcPost, accountId: 'bob.near', publicKeyStr: RFC_PUB_KEY }))
      .rejects.toMatchObject({ name: 'NearAccountError', code: 'NEAR_ACCESS_KEY_MISSING' });
    expect(calls).toHaveLength(1);
  });

  it('queryNearAccount：存在则整形金额/存储，未知账户返回 null，其它失败抛错', async () => {
    const exists = makeRpc(() => ok({
      amount: '150000000000000000000000',
      storage_usage: 182,
      code_hash: '11111111111111111111111111111111',
      block_height: 900,
      block_hash: BLOCK_HASH
    }));
    const account = await queryNearAccount({ rpcPost: exists.rpcPost, accountId: 'alice.near' });
    expect(account).toMatchObject({
      accountId: 'alice.near',
      amountYocto: '150000000000000000000000',
      amountNear: 0.15,
      storageUsage: 182,
      blockHeight: 900
    });

    const missing = makeRpc(() => rpcError('AccountDoesNotExist: account does not exist'));
    await expect(queryNearAccount({ rpcPost: missing.rpcPost, accountId: 'ghost.near' })).resolves.toBeNull();
    expect(missing.calls).toHaveLength(1);

    const broken = makeRpc(() => rpcError('internal server failure'));
    await expect(queryNearAccount({ rpcPost: broken.rpcPost, accountId: 'alice.near' }))
      .rejects.toMatchObject({ code: 'NEAR_ACCOUNT_QUERY_FAILED' });
  });

  it('summarizeNearAccount 余额换算已知答案（24 位精度）', () => {
    expect(summarizeNearAccount({ accountId: 'a.near', account: { amount: '1' } }).amountNear).toBe(0.000000000000000000000001);
    expect(summarizeNearAccount({ accountId: 'a.near', account: { amount: '2500000000000000000000000' } }).amountNear).toBe(2.5);
    expect(summarizeNearAccount({ accountId: 'a.near', account: {} }).amountYocto).toBe('0');
  });

  it('storage：区分「查询失败」与「确认未注册」，押金下限兼容 bounds.min 与 min', async () => {
    const notRegistered = makeRpc((payload) => {
      const method = payload.params.method_name;
      if (method === 'storage_balance_of') return ok({ result: jsonBytes(null) });
      if (method === 'storage_balance_bounds') return ok({ result: jsonBytes({ min: '1250000000000000000000', max: null }) });
      return ok({ result: jsonBytes({ min: '2000000000000000000000' }) });
    });
    const r0 = await queryNearStorageBalance({ rpcPost: notRegistered.rpcPost, contractId: 'usdc.near', accountId: 'alice.near' });
    expect(r0).toMatchObject({ fetched: true, registered: false });
    expect(await queryNearStorageMinimum({ rpcPost: notRegistered.rpcPost, contractId: 'usdc.near', methodName: 'storage_balance_bounds' }))
      .toBe('1250000000000000000000');
    expect(await queryNearStorageMinimum({ rpcPost: notRegistered.rpcPost, contractId: 'usdc.near' }))
      .toBe('2000000000000000000000');

    const registered = makeRpc(() => ok({ result: jsonBytes({ total: '2500000000000000000000', available: '0' }) }));
    expect(await queryNearStorageBalance({ rpcPost: registered.rpcPost, contractId: 'usdc.near', accountId: 'alice.near' }))
      .toMatchObject({ fetched: true, registered: true, total: '2500000000000000000000' });

    const rpcDown = makeRpc(() => { throw new TypeError('Failed to fetch'); });
    expect(await queryNearStorageBalance({ rpcPost: rpcDown.rpcPost, contractId: 'usdc.near', accountId: 'alice.near' }))
      .toMatchObject({ fetched: false, registered: false });
  });

  it('viewNearContractCall 解码 JSON；失败回 null 且不影响调用方', async () => {
    const { rpcPost } = makeRpc(() => ok({ result: jsonBytes({ ok: 1 }) }));
    expect(await viewNearContractCall({ rpcPost, contractId: 'wrap.near', methodName: 'ft_total_supply' })).toEqual({ ok: 1 });

    const down = makeRpc(() => ({ jsonrpc: '2.0', id: 'x', error: { message: 'nope' } }));
    expect(await viewNearContractCall({ rpcPost: down.rpcPost, contractId: 'wrap.near', methodName: 'ft_total_supply' })).toBeNull();
  });
});

describe('NEAR 凭据整形与金额换算', () => {
  it('shapeNearSignerCredentials 命名账户优先，其次 discoveredNearAccounts，最后隐式地址', () => {
    expect(shapeNearSignerCredentials({ nearNamedAccount: 'alice.near', nearAddress: 'dead' })).toMatchObject({ accountId: 'alice.near' });
    expect(shapeNearSignerCredentials({ discoveredNearAccounts: ['a'.repeat(64), 'bob.near'] })).toMatchObject({ accountId: 'bob.near' });
    expect(shapeNearSignerCredentials({ nearAddress: 'c'.repeat(64) })).toMatchObject({ accountId: 'c'.repeat(64) });
    expect(shapeNearSignerCredentials(null)).toEqual({ accountId: '', publicKeyStr: '', privateKeyStr: '' });
  });

  it('nearSeedHex 支持 hex 与 base58(ed25519:) 两种私钥，非法私钥抛 NEAR_PRIVATE_KEY_INVALID', () => {
    expect(nearSeedHex(RFC_SEED_HEX)).toBe(RFC_SEED_HEX);
    expect(nearSeedHex(RFC_PRIVATE_KEY)).toBe(RFC_SEED_HEX);
    expect(() => nearSeedHex('ed25519:1111')).toThrowError(/私钥格式无效|Invalid NEAR private key/);
    expect(() => nearSeedHex('ed25519:1111')).toThrow(NearAccountError);
  });

  it('nearAmountToYoctoString 已知答案（24 位小数、超精度截断、非法输入为 0）', () => {
    expect(nearAmountToYoctoString('1')).toBe('1000000000000000000000000');
    expect(nearAmountToYoctoString('0.5')).toBe('500000000000000000000000');
    expect(nearAmountToYoctoString('0.000000000000000000000001')).toBe('1');
    expect(nearAmountToYoctoString('1.' + '1'.repeat(30))).toBe(`1${'1'.repeat(24)}`);
    expect(nearAmountToYoctoString('abc')).toBe('0');
  });
});

describe('NEAR Borsh action 编码（已知字节）', () => {
  it('transfer 0.5 NEAR = Action::Transfer(tag 3) + u128 LE 500000000000000000000000', () => {
    const { bytes, count } = encodeActionList([{ type: 'Transfer', amountNear: '0.5' }], { receiverId: 'bob.near' });
    expect(count).toBe(1);
    expect(bytes).toHaveLength(17);
    expect(bytes[0]).toBe(3);
    expect(BigInt(`0x${[...bytes.slice(1)].reverse().map((b) => b.toString(16).padStart(2, '0')).join('')}`))
      .toBe(500000000000000000000000n);
  });

  it('functionCall 布局：tag 2 + method + u32 长度 + args + u64 gas + u128 deposit', () => {
    const action = encodeFunctionCallAction({
      methodName: 'ft_transfer',
      argsJson: JSON.stringify({ receiver_id: 'bob.near', amount: '7' }),
      gas: '30000000000000',
      depositYocto: '1'
    });
    expect(action[0]).toBe(2);
    const argsJson = JSON.stringify({ receiver_id: 'bob.near', amount: '7' });
    const argsLen = new TextEncoder().encode(argsJson).length;
    const argsOffset = 1 + 4 + 'ft_transfer'.length; // tag + u32 方法名长度 + 方法名
    expect(action.slice(argsOffset, argsOffset + 4)).toEqual(encodeU32LE(argsLen));
    expect(action.slice(argsOffset + 4, argsOffset + 4 + argsLen)).toEqual(new TextEncoder().encode(argsJson));
    // 末尾 24 字节 = u64 gas + u128 deposit
    expect(action.slice(-24, -16)).toEqual(encodeU64LE('30000000000000'));
    expect(action.slice(-16)).toEqual(encodeU128LE('1'));
  });

  it('批量 action 保持顺序与数量；deleteAccount 带受益账户；未知类型抛错', () => {
    const batch = encodeActionList([
      { type: 'Transfer', amountYocto: '5' },
      { type: 'DeleteAccount', beneficiaryId: 'alice.near' }
    ], { receiverId: 'bob.near' });
    expect(batch.count).toBe(2);
    expect(batch.bytes[0]).toBe(3);
    expect(batch.bytes[17]).toBe(7);
    expect(new TextDecoder().decode(batch.bytes.slice(22))).toBe('alice.near'); // u32 长度前缀 + 账户名

    expect(() => encodeActionList([{ type: 'Teleport' }], { receiverId: 'bob.near' }))
      .toThrowError(/不支持的交易操作类型|Unsupported transaction operation/);
    expect(() => encodeActionList([], { receiverId: 'bob.near' })).toThrowError(/至少需要一个操作|at least one operation/);
  });
});

describe('sendNearActions：真实构造、真实 Ed25519 签名、广播一次', () => {
  it('nonce+1、action 数量、block_hash 与签名都可被独立复算', async () => {
    const actions = encodeActionList([{ type: 'Transfer', amountNear: '1' }], { receiverId: 'bob.near' });
    let broadcastPayload = null;
    const { rpcPost, calls } = makeRpc((payload) => {
      if (payload.method === 'query') return ok({ nonce: 5, block_hash: BLOCK_HASH });
      broadcastPayload = payload;
      return ok({ status: { SuccessValue: 'b2s=' }, transaction: { hash: 'HASH_FROM_NODE' } });
    });

    const out = await sendNearActions({
      rpcPost,
      accountId: 'alice.near',
      publicKeyStr: RFC_PUB_KEY,
      privateKeyStr: RFC_PRIVATE_KEY,
      receiverId: 'bob.near',
      actionsBytes: actions.bytes,
      actionCount: actions.count
    });

    // 1) 交易体按独立拼装复算（nonce=5 -> 6，action 数=1，block_hash 原样）
    const expectedTx = concatBytes(
      encodeBorshString('alice.near'),
      encodeNearPublicKey(RFC_PUB_KEY),
      encodeU64LE(6n),
      encodeBorshString('bob.near'),
      new Uint8Array(32).fill(7),
      encodeU32LE(1),
      actions.bytes
    );
    const signed = Uint8Array.from(Buffer.from(broadcastPayload.params[0], 'base64'));
    expect(signed.slice(0, expectedTx.length)).toEqual(expectedTx);
    expect(signed.length).toBe(expectedTx.length + 1 + 64);
    expect(signed[expectedTx.length]).toBe(0); // ED25519 签名类型

    // 2) 签名对 sha256(txBytes) 有效（RFC 8032 测试向量私钥）
    const digest = await sha256Bytes(expectedTx);
    const publicKey = await crypto.subtle.importKey(
      'raw',
      base58DecodeLocal(RFC_PUB_B58),
      { name: 'Ed25519' },
      false,
      ['verify']
    );
    expect(await crypto.subtle.verify('Ed25519', publicKey, signed.slice(expectedTx.length + 1), digest)).toBe(true);

    // 3) 交易哈希 = base58(sha256(txBytes))，优先采用节点返回的哈希与浏览器地址
    expect(out.txHash).toBe('HASH_FROM_NODE');
    expect(out.explorerUrl).toBe('https://nearblocks.io/txns/HASH_FROM_NODE');
    expect(out.successValueB64).toBe('b2s=');
    expect(calls.map((c) => c.payload.method)).toEqual(['query', 'broadcast_tx_commit']);
  });

  it('不要在缺访问密钥时广播：确定性失败只查一次、零广播', async () => {
    const { rpcPost, calls } = makeRpc(() => rpcError('UNKNOWN_ACCOUNT: access key does not exist'));
    await expect(sendNearActions({
      rpcPost,
      accountId: 'ghost.near',
      publicKeyStr: RFC_PUB_KEY,
      privateKeyStr: RFC_PRIVATE_KEY,
      receiverId: 'bob.near',
      actionsBytes: new Uint8Array([3, ...new Uint8Array(16)])
    })).rejects.toMatchObject({ code: 'NEAR_ACCESS_KEY_MISSING' });
    expect(calls.map((c) => c.payload.method)).toEqual(['query']);
  });

  it('回执失败（status.Failure）必须抛 NEAR_RECEIPT_FAILURE，绝不静默成功', async () => {
    const { rpcPost } = makeRpc((payload) => {
      if (payload.method === 'query') return ok({ nonce: 9, block_hash: BLOCK_HASH });
      return ok({ status: { Failure: { ActionError: { index: 0 } } }, transaction: { hash: 'FAILED_HASH' } });
    });
    await expect(sendNearActions({
      rpcPost,
      accountId: 'alice.near',
      publicKeyStr: RFC_PUB_KEY,
      privateKeyStr: RFC_PRIVATE_KEY,
      receiverId: 'bob.near',
      actionsBytes: new Uint8Array([3, ...encodeU128LE('1')])
    })).rejects.toMatchObject({ code: 'NEAR_RECEIPT_FAILURE' });
  });

  it('注入的签名端口优先于内置 Ed25519（钱包引擎签名路径）', async () => {
    const signed = [];
    const { rpcPost } = makeRpc((payload) => {
      if (payload.method === 'query') return ok({ nonce: 1, block_hash: BLOCK_HASH });
      return ok({ status: { SuccessValue: '' }, transaction: { hash: 'H' } });
    });
    await sendNearActions({
      rpcPost,
      accountId: 'alice.near',
      publicKeyStr: RFC_PUB_KEY,
      privateKeyStr: RFC_PRIVATE_KEY,
      receiverId: 'bob.near',
      actionsBytes: new Uint8Array([3, ...encodeU128LE('1')]),
      signDigest: async (digest, seedHex) => {
        signed.push({ digest: bytesToHex(digest), seedHex });
        return new Uint8Array(64).fill(1);
      }
    });
    expect(signed).toHaveLength(1);
    expect(signed[0].seedHex).toBe(RFC_SEED_HEX);
    expect(signed[0].digest).toHaveLength(64);
  });
});

function createTestNearHosts(cooldownStore = Object.create(null)) {
  const ENDPOINTS = ['https://free.rpc.fastnear.com', 'https://near.drpc.org', 'https://rpc.mainnet.near.org'];
  const rpcRegistry = chainsShared.createChainRpcPoolRegistry({
    getInfra: () => infraMod,
    shouldCooldown: infraMod.shouldCooldownHttpError,
    nearEndpoints: ENDPOINTS,
    nearCooldownStore: cooldownStore
  });
  const rt = {
    root: {},
    getInfra: () => infraMod,
    V1_SIGNER_CONTRACT: 'v1.signer',
    NEAR_EXPLORER_TX: 'https://nearblocks.io/txns/',
    getNearRpcPool: () => rpcRegistry.getNearRpcPool(),
    translateInfraRequestError: (err, infra) => chainsShared.translateInfraRequestError(err, infra, (zh) => zh),
    getCryptoEngine: () => cryptoMod.crypto,
    t: (zh) => zh,
    toBaseUnits: amountsDomain.toBaseUnits,
    fromBaseUnits: amountsDomain.fromBaseUnits,
    base64ToBytes: cryptoMod.base64ToBytes,
    fetchJsonWithTimeout: (url, options = {}, timeoutMs = 8000) => chainsShared.fetchJsonWithTimeout({ url, options, timeoutMs, infra: infraMod, translate: (zh) => zh }),
    fetchFastNearAccountFt: async () => ({}),
    ensureWalletSigningKeysAsync: async (w) => w,
    resolveWalletChainBalance: () => 0,
    validateSufficientChainBalance: () => {},
    withQuoteCacheAndDedup: (_k, _ttl, fn) => fn(),
    toUserFriendlyError: (err, z, e) => chainsShared.toUserFriendlyError(err, z, e, { lang: 'zh' }),
    api: {}
  };
  const near = createNearContractsHost({ rt }, {});
  const refdex = createNearRefDexContractsHost({ rt, consts: {} }, {
    requireNearAccountChains: near.requireNearAccountChains,
    nearRpcPostAsync: near.nearRpcPostAsync
  });
  return { near, refdex, ENDPOINTS };
}

describe('NEAR 宿主是薄 delegate：真实调用 Chains 适配器', () => {
  const { near, refdex } = createTestNearHosts();

  it('signAndSendNearFunctionCall 走 Chains 的 action 编码 + 广播实现', async () => {
    const broadcasts = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
      const body = JSON.parse(options.body || '{}');
      if (body.method === 'query') {
        return jsonResponse({ jsonrpc: '2.0', id: body.id, result: { nonce: 3, block_hash: BLOCK_HASH } });
      }
      broadcasts.push(JSON.parse(options.body).params[0]);
      return jsonResponse({ jsonrpc: '2.0', id: body.id, result: { status: { SuccessValue: '' }, transaction: { hash: 'DELEGATED_TX' } } });
    };
    try {
      const txHash = await near.signAndSendNearFunctionCall({
        accountId: 'alice.near',
        publicKeyStr: RFC_PUB_KEY,
        privateKeyStr: RFC_PRIVATE_KEY,
        receiverId: 'wrap.near',
        methodName: 'near_deposit',
        argsJson: '{}',
        gas: '30000000000000',
        depositYocto: '1'
      });
      expect(txHash).toBe('DELEGATED_TX');
      expect(broadcasts).toHaveLength(1);
      expect(accountMod.encodeFunctionCallAction).toHaveBeenCalled();
      expect(accountMod.sendNearActions).toHaveBeenCalled();
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('getWalletNearSignerCredentials / viewNearContractCall 也走同一份 Chains 实现', async () => {
    expect(near.getWalletNearSignerCredentials({ nearNamedAccount: 'alice.near' })).toMatchObject({ accountId: 'alice.near' });
    expect(accountMod.shapeNearSignerCredentials).toHaveBeenCalled();

    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
      const body = JSON.parse(options.body || '{}');
      return jsonResponse({ jsonrpc: '2.0', id: body.id, result: { result: jsonBytes('12345') } });
    };
    try {
      expect(await refdex.viewNearContractCall('wrap.near', 'ft_balance_of', { account_id: 'alice.near' })).toBe('12345');
      expect(accountMod.viewNearContractCall).toHaveBeenCalled();
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('旧分片 nearRpcPostAsync：确定性错误不重试、只有限流/网络错才换节点', () => {
  const cooldownStore = Object.create(null);
  const { near, ENDPOINTS } = createTestNearHosts(cooldownStore);
  const payload = {
    jsonrpc: '2.0',
    id: 'ak',
    method: 'query',
    params: { request_type: 'view_access_key', finality: 'final', account_id: 'alice.near', public_key: RFC_PUB_KEY }
  };
  let realFetch;
  let calls;

  beforeEach(() => {
    realFetch = globalThis.fetch;
    calls = [];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 60 * 60_000);
    for (const key of Object.keys(cooldownStore)) delete cooldownStore[key];
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.useRealTimers();
  });

  function mock(handler) {
    globalThis.fetch = async (url, options = {}) => {
      calls.push(String(url));
      return handler(String(url), options);
    };
  }

  it('确定性错误（UNKNOWN_ACCOUNT）只请求一次，返回给调用方而不是换节点', async () => {
    mock(() => jsonResponse({
      jsonrpc: '2.0',
      id: 'ak',
      error: { code: -32000, data: { error_message: 'UNKNOWN_ACCOUNT: account does not exist' } }
    }, 200));
    const res = await near.nearRpcPostAsync(payload, 4000);
    expect(res.error).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toBe(ENDPOINTS[0]);
  });

  it('限流（429 / rate limit）换到下一个节点重试', async () => {
    mock((url) => (url === ENDPOINTS[0]
      ? jsonResponse({ jsonrpc: '2.0', id: 'ak', error: { code: -429, message: 'rate limit exceeded' } }, 200)
      : jsonResponse({ jsonrpc: '2.0', id: 'ak', result: { nonce: 1, block_hash: BLOCK_HASH } }, 200)));
    const res = await near.nearRpcPostAsync(payload, 4000);
    expect(res.result).toMatchObject({ nonce: 1 });
    expect(calls).toEqual([ENDPOINTS[0], ENDPOINTS[1]]);
  });

  it('网络错误（fetch 抛 TypeError）换节点重试', async () => {
    mock((url) => {
      if (url === ENDPOINTS[0]) throw new TypeError('Failed to fetch');
      return jsonResponse({ jsonrpc: '2.0', id: 'ak', result: { nonce: 2, block_hash: BLOCK_HASH } }, 200);
    });
    const res = await near.nearRpcPostAsync(payload, 4000);
    expect(res.result).toMatchObject({ nonce: 2 });
    expect(calls).toEqual([ENDPOINTS[0], ENDPOINTS[1]]);
  });
});

function jsonResponse(body, status = 200, statusText = 'OK') {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    text: async () => text,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body)
  };
}

function base58DecodeLocal(text) {
  let n = 0n;
  for (const ch of text) n = n * 58n + BigInt(BASE58.indexOf(ch));
  const bytes = [];
  while (n > 0n) { bytes.push(Number(n & 0xffn)); n >>= 8n; }
  let zeros = 0;
  while (zeros < text.length && text[zeros] === '1') zeros += 1;
  return Uint8Array.from([...new Array(zeros).fill(0), ...bytes.reverse()]);
}
