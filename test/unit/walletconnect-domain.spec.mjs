// WalletConnect Domain 层真实行为测试（配对归一 / 会话归属 / 请求队列 / 权限裁决 / 计划对象 / 编排）。
// 安全红线断言：未授权会话、未批准链、未批准方法必须本地拒绝，且签名端口 0 次调用；
// Domain 层导出与运行时计划对象里不得出现任何私钥/助记词字段（用真实模块对象检查，不读源码文本）。
import { describe, expect, it, vi } from 'vitest';
import * as wcPairing from '../../src/domain/wallet/wc-pairing.mjs';
import * as wcSession from '../../src/domain/wallet/wc-session.mjs';
import * as wcRequest from '../../src/domain/wallet/wc-request.mjs';

const { extractPairingUri, isLegacyPairingUri, parseScannedPayload } = wcPairing;
const {
  collectWalletTopics,
  filterSessionsForWallet,
  planProposalNamespaces,
  pruneTopicWalletMap,
  sessionMatchesWallet,
  toWalletRef
} = wcSession;
const {
  WC_ERROR_CODES,
  authorizeRequest,
  createRequestQueue,
  planRequest,
  runWcRequest
} = wcRequest;

const WALLET_A = toWalletRef({
  walletId: 'w_a',
  evmAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  solAddress: 'F25s3DdjXdCxYBhh2z8FBusVEMT4b9bGNFVKJi3wFoF4',
  nearAccountId: 'alice.near'
});
const WALLET_B = toWalletRef({
  walletId: 'w_b',
  evmAddress: '0x2222222222222222222222222222222222222222'
});

function makeSession(overrides = {}) {
  return {
    topic: 'topic_a',
    peer: { metadata: { name: 'DApp A', url: 'https://a.example' } },
    namespaces: {
      eip155: {
        chains: ['eip155:1'],
        accounts: [`eip155:1:${WALLET_A.evmAddress}`],
        methods: ['personal_sign', 'eth_signTypedData_v4', 'eth_sendTransaction']
      }
    },
    ...overrides
  };
}

function requestEvent(method, params, chainId = 'eip155:1', id = 7) {
  return { id, topic: 'topic_a', params: { chainId, request: { method, params } } };
}

const EVM_CHAINS = [
  { key: 'ethereum', chainId: 1, symbol: 'ETH' },
  { key: 'base', chainId: 8453, symbol: 'ETH' }
];

function makeAllPorts() {
  const calls = [];
  const mk = (name) => vi.fn(async (plan) => {
    calls.push({ name, plan });
    return `${name}-result`;
  });
  const ports = {
    validateBalance: vi.fn(async (plan) => { calls.push({ name: 'validateBalance', plan }); }),
    confirmRequest: vi.fn(async () => true),
    signEvmMessage: mk('signEvmMessage'),
    signEvmTypedData: mk('signEvmTypedData'),
    sendEvmTransaction: mk('sendEvmTransaction'),
    switchEvmChain: mk('switchEvmChain'),
    signSolanaMessage: mk('signSolanaMessage'),
    signSolanaTransaction: mk('signSolanaTransaction'),
    sendSolanaTransaction: mk('sendSolanaTransaction'),
    signSolanaTransactions: mk('signSolanaTransactions'),
    signNearMessage: mk('signNearMessage'),
    sendNearTransactions: mk('sendNearTransactions')
  };
  const signingCalls = () => calls.filter((c) => c.name !== 'validateBalance');
  const signerInvocations = () => Object.entries(ports)
    .filter(([name]) => !['validateBalance', 'confirmRequest'].includes(name))
    .reduce((sum, [, fn]) => sum + fn.mock.calls.length, 0);
  return { ports, calls, signingCalls, signerInvocations };
}

describe('配对 URI 与扫码载荷归一（唯一实现在 Domain）', () => {
  it('解包 wc://、metamask app link 与自定义 scheme', () => {
    expect(extractPairingUri('wc://wc?uri=wc%3Aabc123%402%3Frelay-protocol%3Dirn%26symKey%3Dxyz'))
      .toBe('wc:abc123@2?relay-protocol=irn&symKey=xyz');
    expect(extractPairingUri('nexuswallet://wc?uri=wc:def456@2?relay-protocol=irn&symKey=abc'))
      .toBe('wc:def456@2?relay-protocol=irn&symKey=abc');
    expect(extractPairingUri('https://metamask.app.link/wc?uri=wc%3Aghi789%402%3Frelay-protocol%3Dirn%26symKey%3D123'))
      .toBe('wc:ghi789@2?relay-protocol=irn&symKey=123');
    expect(extractPairingUri('wc://wc?uri=')).toBe('');
  });

  it('拒绝 WalletConnect v1 链接', () => {
    expect(isLegacyPairingUri('wc:legacy@1?bridge=https://bridge.walletconnect.org&key=123')).toBe(true);
    expect(isLegacyPairingUri('wc:abc123@2?relay-protocol=irn')).toBe(false);
  });

  it('扫码原文归一：wc 配对 / 链 scheme 地址 / 空', () => {
    expect(parseScannedPayload('wc:abc123@2?relay-protocol=irn&symKey=xyz'))
      .toEqual({ type: 'wc', value: 'wc:abc123@2?relay-protocol=irn&symKey=xyz' });
    expect(parseScannedPayload('ethereum:0x742d35Cc6634C0532925a3b844Bc454e4438f44e@1?value=100'))
      .toEqual({ type: 'address', value: '0x742d35Cc6634C0532925a3b844Bc454e4438f44e' });
    expect(parseScannedPayload('bitcoin:bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297?amount=0.05'))
      .toEqual({ type: 'address', value: 'bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297' });
    expect(parseScannedPayload('   ')).toEqual({ type: 'empty', value: '' });
  });
});

describe('会话归属与批准命名空间计划（链无关，只吃地址）', () => {
  it('topic 绑定优先，其次按已批准账户地址匹配', () => {
    const session = makeSession();
    expect(sessionMatchesWallet(session, WALLET_A)).toBe(true);
    expect(sessionMatchesWallet(session, WALLET_B)).toBe(false);
    expect(sessionMatchesWallet(session, WALLET_A, { mappedWalletId: 'w_b' })).toBe(false);
    expect(sessionMatchesWallet(session, WALLET_B, { mappedWalletId: 'w_b' })).toBe(true);
  });

  it('只返回当前钱包的会话', () => {
    const sessions = {
      topic_a: makeSession(),
      topic_b: makeSession({ topic: 'topic_b', namespaces: { eip155: { chains: ['eip155:1'], accounts: [`eip155:1:${WALLET_B.evmAddress}`] } } })
    };
    const mine = filterSessionsForWallet(sessions, WALLET_A, {});
    expect(mine.map((s) => s.topic)).toEqual(['topic_a']);
    const mapped = filterSessionsForWallet(sessions, WALLET_B, { topic_b: 'w_b' });
    expect(mapped.map((s) => s.topic)).toEqual(['topic_b']);
  });

  it('批准命名空间：EVM 默认链 ∩ 钱包支持链 + 请求链，账户用真实地址填充', () => {
    const proposal = {
      params: {
        requiredNamespaces: { eip155: { chains: ['eip155:1', 'eip155:999'] } },
        optionalNamespaces: { solana: { chains: ['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'] } }
      }
    };
    const namespaces = planProposalNamespaces({
      proposal,
      walletRef: WALLET_A,
      supportedEvmChainIds: ['eip155:1', 'eip155:8453', 'eip155:56', 'eip155:42161']
    });
    expect(namespaces.eip155.chains).toEqual(['eip155:1', 'eip155:8453', 'eip155:56', 'eip155:42161']);
    expect(namespaces.eip155.accounts).toEqual([
      `eip155:1:${WALLET_A.evmAddress}`,
      `eip155:8453:${WALLET_A.evmAddress}`,
      `eip155:56:${WALLET_A.evmAddress}`,
      `eip155:42161:${WALLET_A.evmAddress}`
    ]);
    expect(namespaces.eip155.methods).toContain('eth_sendTransaction');
    expect(namespaces.solana.chains).toEqual(['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp']);
    expect(namespaces.solana.accounts).toEqual([`solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:${WALLET_A.solAddress}`]);
    expect(namespaces.near).toBeUndefined();
  });

  it('剪枝与按钱包收集 topic', () => {
    const pruned = pruneTopicWalletMap({ topic_a: 'w_a', topic_b: 'w_b' }, new Set(['topic_a']));
    expect(pruned.map).toEqual({ topic_a: 'w_a' });
    expect(pruned.removedTopics).toEqual(['topic_b']);

    const topics = collectWalletTopics({
      mapping: { topic_a: 'w_a', topic_b: 'w_b' },
      sessions: { topic_a: makeSession(), topic_b: makeSession({ topic: 'topic_b' }) },
      walletRef: WALLET_A
    });
    expect(topics).toEqual(['topic_a']);
  });
});

describe('请求队列（纯状态机，pending 永远等于队首）', () => {
  it('入队 / 前移 / 按会话排空 / 全清', () => {
    const queue = createRequestQueue();
    expect(queue.pending).toBeNull();
    expect(queue.push({ id: 1, topic: 'a' })).toBe('pending');
    expect(queue.push({ id: 2, topic: 'b' })).toBe('queued');
    expect(queue.push({ id: 3, topic: 'a' })).toBe('queued');
    expect(queue.pending).toEqual({ id: 1, topic: 'a' });

    expect(queue.shift()).toEqual({ id: 2, topic: 'b' });
    // 排空 topic a 的排队项后，队首是下一个待处理请求（topic b）
    expect(queue.drainTopic('a')).toEqual({ id: 2, topic: 'b' });
    expect(queue.shift()).toBeNull();
    expect(queue.size).toBe(0);

    queue.push({ id: 4, topic: 'c' });
    queue.clear();
    expect(queue.pending).toBeNull();
  });
});

describe('本地权限裁决：未授权一律拒绝（0 次签名调用）', () => {
  it('没有会话 → 4100', () => {
    const res = authorizeRequest({ session: null, event: requestEvent('personal_sign', ['0x1234']), walletRef: WALLET_A });
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe(WC_ERROR_CODES.UNAUTHORIZED);
    expect(res.error.codeKey).toBe('UNAUTHORIZED');
  });

  it('topic 绑定到别的钱包 → 4100', () => {
    const res = authorizeRequest({
      session: makeSession(),
      event: requestEvent('personal_sign', ['0x1234']),
      walletRef: WALLET_B,
      mappedWalletId: 'w_a'
    });
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe(4100);
    expect(res.error.message).toMatch(/account mismatch/i);
  });

  it('会话未批准该链 → 4100', () => {
    const res = authorizeRequest({
      session: makeSession(),
      event: requestEvent('personal_sign', ['0x1234'], 'eip155:56'),
      walletRef: WALLET_A
    });
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe(4100);
    expect(res.error.message).toMatch(/not approved/i);
  });

  it('会话未批准该方法 → 4100', () => {
    const res = authorizeRequest({
      session: makeSession(),
      event: requestEvent('solana_signMessage', [{ message: 'hi' }], 'eip155:1'),
      walletRef: WALLET_A
    });
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe(4100);
    expect(res.error.message).toMatch(/not approved/i);
  });

  it('钱包不支持的全局方法 → 4200', () => {
    const res = authorizeRequest({
      session: makeSession(),
      event: requestEvent('eth_accounts', [], 'eip155:1'),
      walletRef: WALLET_A
    });
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe(WC_ERROR_CODES.UNSUPPORTED_METHOD);
    expect(res.error.codeKey).toBe('UNSUPPORTED_METHOD');
  });

  it('账户不属于该会话 → 4100', () => {
    const res = authorizeRequest({
      session: makeSession(),
      event: requestEvent('personal_sign', ['0x1234']),
      walletRef: WALLET_B
    });
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe(4100);
    expect(res.error.message).toMatch(/account mismatch/i);
  });
});

describe('计划对象：请求体形状用已知答案钉住', () => {
  it('eth_sendTransaction → chainId / chainKey / from / to / value / gas 全部归一', () => {
    const plan = planRequest({
      event: requestEvent('eth_sendTransaction', [{
        from: WALLET_A.evmAddress,
        to: '0x2222222222222222222222222222222222222222',
        value: '0xde0b6b3a7640000', // 1 ETH
        data: '0x',
        gas: '0x5208' // 21000
      }]),
      evmChains: EVM_CHAINS
    });
    expect(plan).toEqual({
      kind: 'evm_transaction',
      method: 'eth_sendTransaction',
      chainId: 'eip155:1',
      chainKey: 'ethereum',
      symbol: 'ETH',
      from: WALLET_A.evmAddress,
      to: '0x2222222222222222222222222222222222222222',
      data: '0x',
      valueWei: '1000000000000000000',
      valueNative: '1',
      gasLimit: '21000'
    });
  });

  it('不支持/未配置的链 → 4902', () => {
    expect(() => planRequest({
      event: requestEvent('eth_sendTransaction', [{ to: '0x2222222222222222222222222222222222222222' }], 'eip155:999'),
      evmChains: EVM_CHAINS
    })).toThrowError(/Unsupported chainId/);
    try {
      planRequest({ event: requestEvent('eth_sendTransaction', [{}], 'eip155:999'), evmChains: EVM_CHAINS });
    } catch (err) {
      expect(err.code).toBe(WC_ERROR_CODES.UNRECOGNIZED_CHAIN);
    }
  });

  it('personal_sign 的地址/消息参数顺序两种都识别', () => {
    const addrFirst = planRequest({ event: requestEvent('personal_sign', [WALLET_A.evmAddress, '0x68656c6c6f']), evmChains: EVM_CHAINS });
    expect(addrFirst.kind).toBe('evm_message_sign');
    expect(addrFirst.message).toBe('0x68656c6c6f');
    expect(addrFirst.isHex).toBe(true);
    const msgFirst = planRequest({ event: requestEvent('personal_sign', ['0x68656c6c6f', WALLET_A.evmAddress]), evmChains: EVM_CHAINS });
    expect(msgFirst.message).toBe('0x68656c6c6f');
    expect(addrFirst.requiresConfirmation).toBe(false);
  });

  it('eth_sign 标记盲签需二次确认', () => {
    const plan = planRequest({ event: requestEvent('eth_sign', [WALLET_A.evmAddress, `0x${'aa'.repeat(32)}`]), evmChains: EVM_CHAINS });
    expect(plan.kind).toBe('evm_digest_sign');
    expect(plan.requiresConfirmation).toBe(true);
  });

  it('eth_signTypedData_v4 去掉 EIP712Domain 并保留 domain/types/value', () => {
    const typedData = {
      types: {
        EIP712Domain: [{ name: 'name', type: 'string' }],
        Person: [{ name: 'name', type: 'string' }, { name: 'wallet', type: 'address' }]
      },
      primaryType: 'Person',
      domain: { name: 'Nexus Test', version: '1', chainId: 1, verifyingContract: `0x${'11'.repeat(20)}` },
      message: { name: 'Alice', wallet: `0x${'22'.repeat(20)}` }
    };
    const plan = planRequest({ event: requestEvent('eth_signTypedData_v4', [WALLET_A.evmAddress, JSON.stringify(typedData)]), evmChains: EVM_CHAINS });
    expect(plan.kind).toBe('evm_typed_data');
    expect(plan.types.EIP712Domain).toBeUndefined();
    expect(plan.types.Person).toHaveLength(2);
    expect(plan.domain.name).toBe('Nexus Test');
    expect(plan.value.wallet).toBe(`0x${'22'.repeat(20)}`);
  });

  it('非法 typed data JSON → -32602', () => {
    try {
      planRequest({ event: requestEvent('eth_signTypedData', [WALLET_A.evmAddress, '{not-json']), evmChains: EVM_CHAINS });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe(WC_ERROR_CODES.INVALID_PARAMS);
    }
  });

  it('solana_signTransaction 提取 base64 交易', () => {
    const plan = planRequest({
      event: requestEvent('solana_signTransaction', [{ transaction: 'AQIDBA==' }], 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'),
      evmChains: EVM_CHAINS
    });
    expect(plan.kind).toBe('solana_transaction_sign');
    expect(plan.base64Tx).toBe('AQIDBA==');
  });

  it('wallet_switchEthereumChain 标记目标链是否受支持', () => {
    const supported = planRequest({ event: requestEvent('wallet_switchEthereumChain', [{ chainId: '0x2105' }]), evmChains: EVM_CHAINS });
    expect(supported).toMatchObject({ kind: 'chain_switch', targetChainIdNum: 8453, supported: true });
    const unsupported = planRequest({ event: requestEvent('wallet_switchEthereumChain', [{ chainId: '0x1f5' }]), evmChains: EVM_CHAINS });
    expect(unsupported.supported).toBe(false);
  });
});

describe('runWcRequest 编排：权限不通过 = 0 次签名调用', () => {
  const session = makeSession();

  it('未授权会话：签名端口一次都没被调用', async () => {
    const { ports, signerInvocations } = makeAllPorts();
    const outcome = await runWcRequest({
      event: requestEvent('personal_sign', [WALLET_A.evmAddress, '0x1234']),
      session: null,
      walletRef: WALLET_A,
      evmChains: EVM_CHAINS,
      ports
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.stage).toBe('authorize');
    expect(outcome.error.code).toBe(4100);
    expect(signerInvocations()).toBe(0);
  });

  it('未批准的链：签名端口一次都没被调用', async () => {
    const { ports, signerInvocations } = makeAllPorts();
    const outcome = await runWcRequest({
      event: requestEvent('personal_sign', [WALLET_A.evmAddress, '0x1234'], 'eip155:56'),
      session,
      walletRef: WALLET_A,
      evmChains: EVM_CHAINS,
      ports
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error.code).toBe(4100);
    expect(signerInvocations()).toBe(0);
  });

  it('不支持的方法：4200 且 0 次签名调用', async () => {
    const { ports, signerInvocations } = makeAllPorts();
    const outcome = await runWcRequest({
      event: requestEvent('eth_getBalance', []),
      session,
      walletRef: WALLET_A,
      evmChains: EVM_CHAINS,
      ports
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error.code).toBe(4200);
    expect(signerInvocations()).toBe(0);
  });

  it('授权通过：先校验余额再签名，端口只拿到计划对象', async () => {
    const { ports, calls, signerInvocations } = makeAllPorts();
    const outcome = await runWcRequest({
      event: requestEvent('eth_sendTransaction', [{
        from: WALLET_A.evmAddress,
        to: '0x2222222222222222222222222222222222222222',
        value: '0x1'
      }]),
      session,
      walletRef: WALLET_A,
      evmChains: EVM_CHAINS,
      ports
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.result).toBe('sendEvmTransaction-result');
    expect(calls[0].name).toBe('validateBalance');
    expect(calls[1].name).toBe('sendEvmTransaction');
    expect(signerInvocations()).toBe(1);
    expect(calls[1].plan.chainKey).toBe('ethereum');
    expect(calls[1].plan.valueWei).toBe('1');
  });

  it('设备验证取消：不调用签名端口', async () => {
    const { ports, signerInvocations } = makeAllPorts();
    ports.confirmRequest.mockResolvedValueOnce(false);
    const outcome = await runWcRequest({
      event: requestEvent('personal_sign', [WALLET_A.evmAddress, '0x1234']),
      session,
      walletRef: WALLET_A,
      evmChains: EVM_CHAINS,
      ports
    });
    expect(outcome.cancelled).toBe(true);
    expect(signerInvocations()).toBe(0);
  });

  it('缺签名端口 = 本地拒绝（4200），不会静默成功', async () => {
    const outcome = await runWcRequest({
      event: requestEvent('personal_sign', [WALLET_A.evmAddress, '0x1234']),
      session,
      walletRef: WALLET_A,
      evmChains: EVM_CHAINS,
      ports: { confirmRequest: async () => true }
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error.code).toBe(4200);
  });
});

describe('安全边界：Domain 层不含任何私钥字段', () => {
  const FORBIDDEN = /(privatekey|privkey|mnemonic|seedhex|secretkey|private_key)/i;
  const modules = { wcPairing, wcSession, wcRequest };

  it('三个 Domain 模块的导出名 / 常量对象键都不含私钥字段', () => {
    for (const [modName, mod] of Object.entries(modules)) {
      for (const [name, value] of Object.entries(mod)) {
        expect(FORBIDDEN.test(name), `${modName}.${name} 导出名不应含私钥字段`).toBe(false);
        if (value && typeof value === 'object') {
          for (const key of Object.keys(value)) {
            expect(FORBIDDEN.test(key), `${modName}.${name}.${key} 键名不应含私钥字段`).toBe(false);
          }
        }
      }
    }
  });

  it('运行时计划对象与编排结果都不夹带私钥/助记词', async () => {
    const { ports } = makeAllPorts();
    const outcome = await runWcRequest({
      event: requestEvent('eth_sendTransaction', [{
        from: WALLET_A.evmAddress,
        to: '0x2222222222222222222222222222222222222222',
        value: '0x1'
      }]),
      session: makeSession(),
      walletRef: WALLET_A,
      evmChains: EVM_CHAINS,
      ports
    });
    const serialized = JSON.stringify(outcome);
    expect(serialized).not.toMatch(FORBIDDEN);
    expect(serialized).not.toMatch(/0x[0-9a-fA-F]{64}/); // 任何 32 字节私钥形态都不应出现
  });
});
