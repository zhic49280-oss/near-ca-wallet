// WalletConnect 端口（src/chains/*/wc-ports.mjs）、请求/会话编排（wc-request-flow / wc-session）
// 与 Infra（timeout / session-wallets / module-bridge / client-lifecycle）真实行为测试。
// 核心安全断言：NEAR privateKeyStr 只在 src/chains/near/ 内消费，绝不透传给 rpcPost、contracts 或返回值。
import { describe, expect, it, vi } from 'vitest';
import { createEvmWcPorts } from '../../src/chains/evm/wc-ports.ts';
import { createSolanaWcPorts } from '../../src/chains/solana/wc-ports.ts';
import { createEvmWcPorts } from '../../src/chains/evm/wc-ports.ts';
import { createSolanaWcPorts } from '../../src/chains/solana/wc-ports.ts';
import { createNearWcPorts } from '../../src/chains/near/wc-ports.mjs';
import { buildWcRequestVm, parseHexBigInt } from '../../src/domain/wallet/wc-request.ts';
import { createWcRequestFlow } from '../../src/domain/wallet/wc-request-flow.mjs';
import { createWcSessionOps, normalizeTopicWalletMap, pruneTopicWalletMap } from '../../src/domain/wallet/wc-session.mjs';
import { crypto as cryptoEngine } from '../../src/infra/crypto/index.mjs';
import {
  wcWithTimeout,
  createWcSessionWalletStore,
  createWcModuleBridge,
  createWcClientLifecycle
} from '../../src/infra/walletconnect/index.mjs';

const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const TEST_NEAR_PRIV = 'ed25519:3D4YudUahN1nawWv3q1r3vR5V7h7tC4W6vG5Q8xP9jK2mN4pQ6rS8tU1vW2xY3zA4bC5dE6fG7hJ8kL9mN1pQ2r';
const TEST_EVM_ADDR = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

describe('src/chains/near/wc-ports.mjs（消除 privateKeyStr 透传）', () => {
  it('signNearMessage 只向 signerCredentials 传递 accountId 与 publicKeyStr，绝不含 privateKeyStr', async () => {
    const derived = cryptoEngine.deriveNearFromSeed(TEST_MNEMONIC, 0);
    const spyCalls = [];
    const ports = createNearWcPorts({
      wallet: {
        nearNamedAccount: 'alice.near',
        nearPublicKey: derived.nearPublicKey,
        nearPrivateKey: derived.nearPrivateKey,
        nearPrivateSeedHex: derived.nearPrivateSeedHex
      },
      chains: {
        near: {
          signWcNearMessage: async (arg) => {
            spyCalls.push(arg);
            return { signature: 'sig_b64', publicKey: derived.nearPublicKey, accountId: arg.signerCredentials.accountId };
          }
        }
      }
    });

    const out = await ports.signNearMessage({ message: 'hi', recipient: 'dapp.near', nonce: 'AA==', callbackUrl: '' });
    expect(out.signature).toBe('sig_b64');
    expect(spyCalls).toHaveLength(1);
    expect(spyCalls[0].signerCredentials).toEqual({ accountId: 'alice.near', publicKeyStr: derived.nearPublicKey });
    expect('privateKeyStr' in spyCalls[0].signerCredentials).toBe(false);
  });

  it('sendNearTransactions 在 Chains 内完成编码/签名/广播，rpcPost 与结果均无私钥', async () => {
    const derived = cryptoEngine.deriveNearFromSeed(TEST_MNEMONIC, 0);
    const rpcPayloads = [];
    const ports = createNearWcPorts({
      wallet: { nearNamedAccount: 'alice.near', nearPublicKey: derived.nearPublicKey, nearPrivateKey: derived.nearPrivateKey },
      chains: { near: { signWcNearMessage: async () => ({}) } },
      rpcPost: async (payload) => {
        rpcPayloads.push(payload);
        if (payload.method === 'query') {
          return { result: { nonce: 10, block_hash: '11111111111111111111111111111111' } };
        }
        if (payload.method === 'broadcast_tx_commit') {
          return {
            result: {
              status: { SuccessValue: '' },
              transaction: { hash: 'tx_hash_near_1', signer_id: 'alice.near', receiver_id: 'bob.near' },
              receipts_outcome: []
            }
          };
        }
        throw new Error(`Unexpected RPC method: ${payload.method}`);
      }
    });

    const outcome = await ports.sendNearTransactions({
      single: true,
      txs: [{ receiverId: 'bob.near', actions: [{ type: 'Transfer', params: { deposit: '1000000000000000000000000' } }] }]
    });

    expect(rpcPayloads.map((p) => p.method)).toEqual(['query', 'broadcast_tx_commit']);
    expect(JSON.stringify(rpcPayloads)).not.toContain(derived.nearPrivateKey);
    expect(JSON.stringify(outcome)).not.toContain(derived.nearPrivateKey);
    expect(outcome.transaction.signer_id).toBe('alice.near');
    expect(outcome.transaction.receiver_id).toBe('bob.near');
    expect(outcome.transaction.hash).toBe('tx_hash_near_1');
  });

  it('缺少 NEAR 签名凭据或 rpcPost 时显式报错', async () => {
    const portsNoRpc = createNearWcPorts({
      wallet: { nearNamedAccount: 'alice.near', nearPublicKey: 'ed25519:abc', nearPrivateKey: TEST_NEAR_PRIV },
      chains: { near: { signWcNearMessage: async () => ({}) } }
    });
    await expect(portsNoRpc.sendNearTransactions({ single: true, txs: [] })).rejects.toMatchObject({ code: 'NEAR_RPC_REQUIRED' });

    const portsNoCreds = createNearWcPorts({
      wallet: { nearNamedAccount: 'alice.near' },
      chains: { near: { signWcNearMessage: async () => ({}) } },
      rpcPost: async () => ({})
    });
    await expect(portsNoCreds.sendNearTransactions({ single: true, txs: [] })).rejects.toMatchObject({ code: 'NEAR_TX_PARAMS_MISSING' });
  });
});

describe('src/chains/{evm,solana}/wc-ports.mjs', () => {
  it('EVM confirmRequest 缺端口抛 WC_SECURITY_PORT_MISSING；取消返回 false 且不触发自愈', async () => {
    const ensureSigningKeys = vi.fn();
    const noSec = createEvmWcPorts({
      wallet: {},
      chains: { evm: { signWcPersonalMessage: async () => ({}) } },
      ensureSigningKeys
    });
    await expect(noSec.confirmRequest()).rejects.toMatchObject({ code: 'WC_SECURITY_PORT_MISSING' });
    expect(ensureSigningKeys).not.toHaveBeenCalled();

    const cancelled = createEvmWcPorts({
      wallet: {},
      chains: { evm: { signWcPersonalMessage: async () => ({}) } },
      confirmSecurity: async () => false,
      ensureSigningKeys
    });
    expect(await cancelled.confirmRequest()).toBe(false);
    expect(ensureSigningKeys).not.toHaveBeenCalled();
  });

  it('EVM eth_sign 盲签缺确认端口时 fail-closed 返回 false；switchEvmChain 不支持链抛 4902', () => {
    const ports = createEvmWcPorts({
      wallet: { mpcEvmAddress: TEST_EVM_ADDR },
      chains: { evm: { signWcPersonalMessage: async () => ({}) } },
      contracts: { EVM_CHAINS: { ethereum: { chainId: 1, symbol: 'ETH' } } }
    });
    expect(ports.confirm({ message: '0x1234' })).toBe(false);
    expect(ports.switchEvmChain({ targetChainId: '0x1', targetChainIdNum: 1 })).toBeNull();
    expect(() => ports.switchEvmChain({ targetChainId: '0x999', targetChainIdNum: 0x999 })).toThrow(/0x999/);
    try {
      ports.switchEvmChain({ targetChainId: '0x999', targetChainIdNum: 0x999 });
    } catch (e) {
      expect(e.code).toBe(4902);
    }
  });

  it('Solana 端口转发消息/交易签名与广播', async () => {
    const sol = {
      signWcSolanaMessage: vi.fn(async ({ message }) => ({ signature: `msg:${message}` })),
      signWcSolanaTransaction: vi.fn(async ({ base64Tx }) => ({ signature: `tx:${base64Tx}` })),
      sendWcSolanaTransaction: vi.fn(async ({ runRpc }) => {
        await runRpc('sendTransaction', ['raw'], 3000);
        return { signature: 'sol_sig_1' };
      }),
      signWcSolanaTransactions: vi.fn(async ({ base64Txs }) => ({ transactions: base64Txs }))
    };
    const rpcSpy = vi.fn(async () => 'ok');
    const ports = createSolanaWcPorts({ wallet: { id: 'w1' }, chains: { solana: sol }, runSolanaRpc: rpcSpy });
    expect(await ports.signSolanaMessage({ message: 'abc' })).toEqual({ signature: 'msg:abc' });
    expect(await ports.signSolanaTransaction({ base64Tx: 'AQ==' })).toEqual({ signature: 'tx:AQ==' });
    expect(await ports.sendSolanaTransaction({ base64Tx: 'AQ==' })).toEqual({ signature: 'sol_sig_1' });
    expect(rpcSpy).toHaveBeenCalledWith('sendTransaction', ['raw'], 3000);
    expect(await ports.signSolanaTransactions({ base64Txs: ['AQ==', 'Ag=='] })).toEqual({ transactions: ['AQ==', 'Ag=='] });
  });
});

describe('Domain wc-request-flow / buildWcRequestVm / wc-session ops', () => {
  it('parseHexBigInt 与 buildWcRequestVm 正确处理 0x 空值与转账金额', () => {
    expect(parseHexBigInt('0x')).toBe(0n);
    expect(parseHexBigInt(null)).toBe(0n);
    expect(parseHexBigInt('0xde0b6b3a7640000')).toBe(1000000000000000000n);

    expect(buildWcRequestVm({ event: null })).toEqual({ empty: true });
    const vm = buildWcRequestVm({
      event: {
        id: 1,
        topic: 't1',
        params: { chainId: 'eip155:137', request: { method: 'eth_sendTransaction', params: [{ value: '0x0de0b6b3a7640000' }] } }
      },
      session: { peer: { metadata: { name: 'PolyDApp' } } },
      approving: true,
      evmChains: { polygon: { chainId: 137, symbol: 'POL' } }
    });
    expect(vm.empty).toBe(false);
    expect(vm.dappName).toBe('PolyDApp');
    expect(vm.approving).toBe(true);
    expect(vm.valueText).toBe('1');
    expect(vm.symbol).toBe('POL');
  });

  it('wc-request-flow：设备验证取消不发送响应、保留待处理请求且正确重置 busy', async () => {
    const responded = [];
    const busyStates = [];
    const shiftSpy = vi.fn();
    const st = { wc: { pendingRequest: { id: 9, topic: 't1', params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: [TEST_EVM_ADDR, 'hi'] } } } } };
    const session = {
      topic: 't1',
      namespaces: { eip155: { chains: ['eip155:1'], accounts: [`eip155:1:${TEST_EVM_ADDR}`], methods: ['personal_sign'] } }
    };
    const client = {
      session: { get: () => session },
      respondSessionRequest: async (arg) => responded.push(arg),
      _nexusShiftNextRequest: shiftSpy
    };
    const flow = createWcRequestFlow({
      getState: () => st,
      getClient: () => client,
      getWallet: () => ({ id: 'w1' }),
      getWalletRef: () => ({ walletId: 'w1', evmAddress: TEST_EVM_ADDR.toLowerCase(), solAddress: '', nearAccountId: '' }),
      getSessionWallets: () => ({ sync: () => ({ t1: 'w1' }) }),
      buildPorts: () => ({
        evmChains: [],
        ports: { confirmRequest: async () => false, signEvmMessage: vi.fn() }
      }),
      messages: { cancelled: ['已取消', 'Cancelled'], signed: ['完成', 'Signed'], respondTimeout: ['超时', 'Timeout'] }
    });

    await flow.approveRequest({ setBusy: (v) => busyStates.push(v) });
    expect(busyStates).toEqual([true, false]);
    expect(responded).toHaveLength(0);
    expect(shiftSpy).not.toHaveBeenCalled();
    expect(st.wc.pendingRequest).not.toBeNull();
  });

  it('wc-session ops：disconnectSession 清缓存、排空请求并触发 toast', async () => {
    const storeMap = { t1: 'w1', t2: 'w2' };
    const store = {
      sync: () => storeMap,
      set: (k, v) => { storeMap[k] = v; },
      remove: (k) => { const had = k in storeMap; delete storeMap[k]; return had; },
      save: vi.fn()
    };
    const drained = [];
    const toasts = [];
    const client = {
      disconnectSession: vi.fn(async () => {}),
      _nexusDrainTopicRequests: (topic) => drained.push(topic)
    };
    const ops = createWcSessionOps({
      getState: () => ({ wc: { client } }),
      getClient: () => client,
      store,
      messages: { disconnected: ['已断开 DApp 连接', 'Disconnected'] },
      ui: { renderSessions: vi.fn(), renderHeaderAndHero: vi.fn(), toast: (p) => toasts.push(p) }
    });

    await ops.disconnectSession('t1');
    expect(client.disconnectSession).toHaveBeenCalledTimes(1);
    expect(storeMap.t1).toBeUndefined();
    expect(store.save).toHaveBeenCalledTimes(1);
    expect(drained).toEqual(['t1']);
    expect(toasts).toEqual([{ zh: '已断开 DApp 连接', en: 'Disconnected' }]);
  });
});

describe('Infra walletconnect 原语（timeout / session-wallets / module-bridge / lifecycle）', () => {
  it('wcWithTimeout 超时 reject；createWcSessionWalletStore 同步外部变更与剪枝', async () => {
    await expect(wcWithTimeout(new Promise(() => {}), 20, 'timed out')).rejects.toThrow('timed out');
    expect(await wcWithTimeout(Promise.resolve(42), 200, 'nope')).toBe(42);

    const backing = new Map([['near_ca_wc_session_wallets_v1', JSON.stringify({ t1: 'w1', stale: 'w2' })]]);
    const fakeStorage = {
      getItem: (k) => backing.get(k) || null,
      setItem: (k, v) => backing.set(k, v)
    };
    const store = createWcSessionWalletStore({
      storageKey: 'near_ca_wc_session_wallets_v1',
      storage: fakeStorage,
      normalize: normalizeTopicWalletMap,
      prune: pruneTopicWalletMap
    });
    expect(store.sync()).toEqual({ t1: 'w1', stale: 'w2' });
    const pruned = store.pruneToLive(new Set(['t1']));
    expect(pruned.removedTopics).toEqual(['stale']);
    expect(JSON.parse(backing.get('near_ca_wc_session_wallets_v1'))).toEqual({ t1: 'w1' });
  });

  it('createWcModuleBridge 晚就绪时不缓存空值并在 Node 回退中加载 wc-request-flow', () => {
    const fakeHost = {};
    let chainsReady = false;
    let domainTag = 'v1';
    const bridge = createWcModuleBridge({
      host: fakeHost,
      requireModule: (id) => {
        if (id.includes('wc-request-flow')) return { createWcRequestFlow, version: domainTag };
        if (chainsReady && id.includes('wc-signer')) return { ready: true };
        return null;
      }
    });
    const domain = bridge.requireDomain('test');
    expect(typeof domain.createWcRequestFlow).toBe('function');
    expect(domain.version).toBe('v1');
    expect(() => bridge.requireChains('test')).toThrow();
    chainsReady = true;
    expect(bridge.requireChains('test')).toHaveProperty('evm');
    domainTag = 'v2';
    bridge.reset();
    expect(bridge.requireDomain('test').version).toBe('v2');
    expect(bridge.requireChains('test')).toHaveProperty('evm');
  });

  it('createWcClientLifecycle 初始化失败后不死锁，重试成功并正确剪枝会话', async () => {
    const st = { wc: { client: null, initProjectId: '', pendingProposal: null, pendingRequest: null } };
    let attempts = 0;
    const lifecycle = createWcClientLifecycle({
      getState: () => st,
      domain: { createRequestQueue: () => ({ pending: null, push() {}, shift() {}, drainTopic() {}, clear() {} }) },
      loadSdk: async () => ({
        Core: function Core() {},
        Web3Wallet: {
          init: async () => {
            attempts += 1;
            if (attempts === 1) throw new Error('handshake fail');
            return {
              core: { relayer: { connected: true, on() {}, off() {} } },
              on() {},
              off() {},
              getActiveSessions: () => ({})
            };
          }
        }
      }),
      messages: { initTimeout: ['超时', 'Timeout'], sdkMissing: ['缺SDK', 'No SDK'] }
    });

    await expect(lifecycle.ensure('pid_1234567890123456')).rejects.toThrow('handshake fail');
    const client = await lifecycle.ensure('pid_1234567890123456');
    expect(attempts).toBe(2);
    expect(st.wc.client).toBe(client);
  });
});
