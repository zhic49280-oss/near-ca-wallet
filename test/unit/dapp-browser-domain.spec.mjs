// 真实行为测试：内置 DApp 浏览器的 Domain 规则 + Infra 适配（全部调用真函数，无源码字符串断言）。
import { describe, it, expect } from 'vitest';

import {
  classifyDappMethod,
  sanitizeDappUrl,
  resolveTrustedDappOrigin,
  resolvePageChangedState,
  resolveActiveEvmChain,
  toEvmChainList,
  buildDappWcParams,
  buildDappWcInvocation,
  buildInjectedProviderConfig,
  createDappSession,
  serializeDappError,
  dappRpcError,
  DAPP_SIGN_METHODS,
  DAPP_WC_METHODS
} from '../../src/domain/wallet/dapp-policy.mjs';
import {
  parseDappConnectionKey,
  makeDappConnectionKey,
  normalizeDappConnectionKeys,
  createDappConnectionState,
  markOriginConnected,
  markOriginDisconnected,
  disconnectOriginEverywhere,
  disconnectWalletOrigins,
  clearWalletConnections,
  listConnectedOrigins,
  filterDappCatalog,
  isCatalogOrigin,
  connectedNamespacesFor
} from '../../src/domain/wallet/dapp-connections.mjs';
import {
  toDappWalletView,
  toDappWalletRef,
  buildReadOnlyDappContext,
  buildApprovalDetails,
  buildAccountsChangedEvents
} from '../../src/domain/wallet/dapp-context.mjs';
import { adaptDappResult, buildNearFinalExecutionOutcome } from '../../src/domain/wallet/dapp-results.mjs';
import { mergeNearAccountLists, filterNamedNearAccounts } from '../../src/domain/wallet/dapp-accounts.mjs';
import { runWcRequest, authorizeRequest } from '../../src/domain/wallet/wc-request.mjs';
import { crypto as infraCrypto } from '../../src/infra/crypto/index.mjs';
import { createDappOriginStore } from '../../src/infra/dapp-storage.mjs';
import { createNativeDappBridge } from '../../src/infra/dapp-native-bridge.mjs';
import { createDappAccountDiscovery, buildFastNearPublicKeyUrl } from '../../src/infra/dapp-account-discovery.mjs';

const CODECS = {
  base64ToBytes: infraCrypto.base64ToBytes,
  bytesToBase64: infraCrypto.bytesToBase64,
  bytesToBase58: infraCrypto.base58Encode,
  base58ToBytes: infraCrypto.base58Decode
};

const WALLET_REF = {
  walletId: 'w1',
  evmAddress: '0x1111111111111111111111111111111111111111',
  solAddress: '9xQeWvG816bUx9EPf1Wq1i7t3f9Jp3Y8Y9h1kK7rXyZa',
  nearAccountId: 'alice.near'
};

const EVM_CHAINS = [
  { key: 'ethereum', chainId: 1, symbol: 'ETH' },
  { key: 'base', chainId: 8453, symbol: 'ETH' }
];

describe('URL 策略：危险协议与明文 http 一律拒绝', () => {
  it('javascript:/data:/file:/blob:/about:/chrome-extension: 全部返回 null', () => {
    const bad = [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      '  javascript:void(0)',
      'data:text/html;base64,PHNjcmlwdD4=',
      'file:///etc/passwd',
      'blob:https://app.uniswap.org/1234',
      'about:blank',
      'chrome-extension://abcd/page.html',
      'ftp://files.example.com/a.zip',
      'vbscript:msgbox(1)'
    ];
    for (const url of bad) {
      expect(sanitizeDappUrl(url), url).toBeNull();
      expect(sanitizeDappUrl(url, { allowHttpLocalhost: true }), `${url} (dev)`).toBeNull();
    }
  });

  it('https 正常放行并保留路径；裸域名补 https', () => {
    expect(sanitizeDappUrl('https://app.uniswap.org/swap?chain=1')).toBe('https://app.uniswap.org/swap?chain=1');
    expect(sanitizeDappUrl('app.rhea.finance')).toBe('https://app.rhea.finance/');
    expect(sanitizeDappUrl('  https://near.com  ')).toBe('https://near.com/');
  });

  it('http 只有回环地址 + 显式开发开关才放行', () => {
    expect(sanitizeDappUrl('http://example.com/app')).toBeNull();
    expect(sanitizeDappUrl('http://example.com/app', { allowHttpLocalhost: true })).toBeNull();
    expect(sanitizeDappUrl('http://localhost:5173/')).toBeNull();
    expect(sanitizeDappUrl('http://localhost:5173/', { allowHttpLocalhost: true })).toBe('http://localhost:5173/');
    expect(sanitizeDappUrl('127.0.0.1:3000', { allowHttpLocalhost: true })).toBe('http://127.0.0.1:3000/');
  });

  it('带用户名/密码、空白字符、非法主机的 URL 返回 null', () => {
    expect(sanitizeDappUrl('https://user:pass@evil.example/')).toBeNull();
    expect(sanitizeDappUrl('https://app.uniswap.org/<script>')).toBeNull();
    expect(sanitizeDappUrl('https://app.uniswap.org/\n/x')).toBeNull();
    expect(sanitizeDappUrl('')).toBeNull();
    expect(sanitizeDappUrl(null)).toBeNull();
  });
});

describe('来源可信：只认原生壳上报且同源', () => {
  it('nativeOrigin 与 nativeUrl 不同源 = 伪造，返回 null', () => {
    expect(resolveTrustedDappOrigin({
      nativeOrigin: 'https://app.rhea.finance',
      nativeUrl: 'https://evil.example/phish'
    })).toBeNull();
  });

  it('同源时取 origin/url，并忽略页面自报字段', () => {
    const trusted = resolveTrustedDappOrigin({
      nativeOrigin: 'https://app.rhea.finance/',
      nativeUrl: 'https://app.rhea.finance/swap',
      request: { origin: 'https://evil.example' }
    });
    expect(trusted).toEqual({ origin: 'https://app.rhea.finance', url: 'https://app.rhea.finance/swap' });
  });

  it('危险协议的 nativeOrigin 被拒绝；浏览器未打开且无原生信息时返回 null', () => {
    expect(resolveTrustedDappOrigin({ nativeOrigin: 'javascript:alert(1)' })).toBeNull();
    expect(resolveTrustedDappOrigin({})).toBeNull();
    expect(resolveTrustedDappOrigin({ nativeOpen: true, currentOrigin: 'https://near.com', currentUrl: 'https://near.com/x' }))
      .toEqual({ origin: 'https://near.com', url: 'https://near.com/x' });
  });

  it('pageChanged 只接受通过策略闸门的 URL', () => {
    expect(resolvePageChangedState({ url: 'javascript:alert(1)' })).toEqual({ currentUrl: '', currentOrigin: '' });
    expect(resolvePageChangedState({ url: 'https://app.rhea.finance/pool' }))
      .toEqual({ currentUrl: 'https://app.rhea.finance/pool', currentOrigin: 'https://app.rhea.finance' });
  });
});

describe('方法分类：签名方法必须映射到 WalletConnect 方法名', () => {
  it('EVM/Solana/NEAR 签名方法全部映射，只读方法不映射', () => {
    expect(classifyDappMethod('evm', 'personal_sign')).toEqual({ kind: 'sign', namespace: 'evm', method: 'personal_sign', wcMethod: 'personal_sign' });
    expect(classifyDappMethod('evm', 'eth_sendTransaction')).toMatchObject({ kind: 'sign', wcMethod: 'eth_sendTransaction' });
    expect(classifyDappMethod('evm', 'eth_getBalance')).toMatchObject({ kind: 'read', wcMethod: '' });
    expect(classifyDappMethod('evm', 'eth_accounts')).toMatchObject({ kind: 'read' });
    expect(classifyDappMethod('solana', 'signMessage')).toMatchObject({ kind: 'sign', wcMethod: 'solana_signMessage' });
    expect(classifyDappMethod('solana', 'connect')).toMatchObject({ kind: 'read' });
    expect(classifyDappMethod('near', 'signAndSendTransactions')).toMatchObject({ kind: 'sign', wcMethod: 'near_signAndSendTransactions' });
    expect(classifyDappMethod('near', 'getAccountId')).toMatchObject({ kind: 'read' });
  });

  it('每个签名方法都有 WC 映射；未知方法/命名空间是 unsupported', () => {
    for (const ns of ['evm', 'solana', 'near']) {
      for (const method of DAPP_SIGN_METHODS[ns]) {
        const cls = classifyDappMethod(ns, method);
        expect(cls.kind, `${ns}.${method}`).toBe('sign');
        expect(cls.wcMethod, `${ns}.${method}`).toBe(DAPP_WC_METHODS[ns][method]);
        expect(typeof cls.wcMethod).toBe('string');
      }
    }
    expect(classifyDappMethod('evm', 'eth_signTransaction')).toMatchObject({ kind: 'unsupported' });
    expect(classifyDappMethod('tron', 'signMessage')).toMatchObject({ kind: 'unsupported' });
    expect(classifyDappMethod('evm', '')).toMatchObject({ kind: 'unsupported' });
  });
});

describe('授权裁决：未授权来源 → 拒绝且 0 次签名调用', () => {
  const baseRequest = {
    id: 7,
    namespace: 'evm',
    method: 'personal_sign',
    params: ['0x68656c6c6f', WALLET_REF.evmAddress]
  };

  it('来源未连接（无命名空间）→ 4100，runWcRequest 0 次签名', async () => {
    const invocation = buildDappWcInvocation({
      request: baseRequest,
      origin: 'https://untrusted.example',
      walletRef: WALLET_REF,
      walletId: 'w1',
      connectedNamespaces: [],
      evmChains: EVM_CHAINS,
      codecs: CODECS
    });
    expect(invocation.ok).toBe(false);
    expect(invocation.error.code).toBe(4100);

    const signCalls = [];
    const outcome = await runWcRequest({
      event: { id: 7, topic: 'dapp:https://untrusted.example', params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: baseRequest.params } } },
      session: createDappSession({ walletRef: WALLET_REF, connectedNamespaces: [], evmChains: EVM_CHAINS }),
      walletRef: WALLET_REF,
      mappedWalletId: 'w1',
      evmChains: EVM_CHAINS,
      ports: { signEvmMessage: async (plan) => { signCalls.push(plan); return '0xdeadbeef'; } }
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.stage).toBe('authorize');
    expect(signCalls).toHaveLength(0);
  });

  it('已连接 EVM 但请求 Solana 签名 → 4100，0 次签名', async () => {
    const invocation = buildDappWcInvocation({
      request: { id: 8, namespace: 'solana', method: 'signMessage', params: [{ messageBase64: 'aGVsbG8=' }] },
      origin: 'https://app.rhea.finance',
      walletRef: WALLET_REF,
      walletId: 'w1',
      connectedNamespaces: ['evm'],
      evmChains: EVM_CHAINS,
      codecs: CODECS
    });
    expect(invocation.ok).toBe(false);
    expect(invocation.error.code).toBe(4100);

    const signCalls = [];
    const outcome = await runWcRequest({
      event: { id: 8, params: { chainId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', request: { method: 'solana_signMessage', params: [{ message: 'x' }] } } },
      session: createDappSession({ walletRef: WALLET_REF, connectedNamespaces: ['evm'], evmChains: EVM_CHAINS }),
      walletRef: WALLET_REF,
      mappedWalletId: 'w1',
      evmChains: EVM_CHAINS,
      ports: { signSolanaMessage: async (plan) => { signCalls.push(plan); return { signature: 'x' }; } }
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.stage).toBe('authorize');
    expect(signCalls).toHaveLength(0);
  });

  it('已连接 EVM + personal_sign → 交给 chains 端口恰好 1 次', async () => {
    const invocation = buildDappWcInvocation({
      request: baseRequest,
      origin: 'https://app.uniswap.org',
      url: 'https://app.uniswap.org/swap',
      walletRef: WALLET_REF,
      walletId: 'w1',
      connectedNamespaces: ['evm'],
      evmChains: EVM_CHAINS,
      codecs: CODECS
    });
    expect(invocation.ok).toBe(true);
    expect(invocation.event.params.chainId).toBe('eip155:1');
    expect(invocation.event.params.request.method).toBe('personal_sign');

    const signCalls = [];
    const outcome = await runWcRequest({
      event: invocation.event,
      session: invocation.session,
      walletRef: invocation.walletRef,
      mappedWalletId: invocation.mappedWalletId,
      evmChains: invocation.evmChains,
      ports: { signEvmMessage: async (plan) => { signCalls.push(plan); return '0xsigned'; } }
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.result).toBe('0xsigned');
    expect(signCalls).toHaveLength(1);
    expect(signCalls[0]).toMatchObject({ kind: 'evm_message_sign', method: 'personal_sign' });
  });

  it('会话视图只含地址，不含任何私钥/助记词字段', () => {
    const session = createDappSession({
      walletRef: { ...WALLET_REF, evmPrivateKey: '0x' + '11'.repeat(32), mnemonic: 'abandon abandon' },
      connectedNamespaces: ['evm', 'solana', 'near'],
      evmChains: EVM_CHAINS
    });
    const serialized = JSON.stringify(session);
    expect(serialized).not.toMatch(/privateKey|mnemonic|seed/i);
    expect(Object.keys(session.namespaces)).toEqual(['eip155', 'solana', 'near']);
    expect(session.namespaces.eip155.accounts).toContain('eip155:1:0x1111111111111111111111111111111111111111');
  });

  it('只读方法不能借签名入口执行（buildDappWcInvocation 拒绝）', () => {
    const invocation = buildDappWcInvocation({
      request: { id: 9, namespace: 'evm', method: 'eth_getBalance', params: [] },
      origin: 'https://app.uniswap.org',
      walletRef: WALLET_REF,
      walletId: 'w1',
      connectedNamespaces: ['evm'],
      evmChains: EVM_CHAINS,
      codecs: CODECS
    });
    expect(invocation.ok).toBe(false);
    expect(invocation.error.code).toBe(4200);
  });

  it('authorizeRequest 复核链白名单：未批准的 chainId 被拒', () => {
    const session = createDappSession({ walletRef: WALLET_REF, connectedNamespaces: ['evm'], evmChains: EVM_CHAINS });
    const verdict = authorizeRequest({
      session,
      event: { params: { chainId: 'eip155:137', request: { method: 'personal_sign', params: ['0x01', WALLET_REF.evmAddress] } } },
      walletRef: WALLET_REF,
      mappedWalletId: 'w1'
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.error.code).toBe(4100);
  });
});

describe('参数整形：Solana 消息必须 base58（不能把 base64 当 base58 解析）', () => {
  const messageBytes = new Uint8Array([0x68, 0x65, 0x6c, 0x6c, 0x6f]); // "hello"
  const messageBase64 = infraCrypto.bytesToBase64(messageBytes);

  it('signMessage：base64 输入 → base58 输出，解码回原字节', () => {
    const params = buildDappWcParams({ namespace: 'solana', method: 'signMessage', params: [{ messageBase64 }], codecs: CODECS });
    expect(params).toHaveLength(1);
    expect(params[0].message).toBe(infraCrypto.base58Encode(messageBytes));
    expect(infraCrypto.bytesToBase64(infraCrypto.base58Decode(params[0].message))).toBe(messageBase64);
  });

  it('交易类参数按 WC 口径搬运；缺参数报 -32602', () => {
    expect(buildDappWcParams({ namespace: 'solana', method: 'signTransaction', params: [{ transactionBase64: 'AAA' }] }))
      .toEqual([{ transaction: 'AAA' }]);
    expect(buildDappWcParams({ namespace: 'solana', method: 'signAllTransactions', params: [{ transactionsBase64: ['a', 'b'] }] }))
      .toEqual([{ transactions: ['a', 'b'] }]);
    expect(() => buildDappWcParams({ namespace: 'solana', method: 'signMessage', params: [{}], codecs: CODECS }))
      .toThrowError(/missing/i);
    expect(() => buildDappWcParams({ namespace: 'solana', method: 'signMessage', params: [{ messageBase64 }] }))
      .toThrowError(/codecs/i);
  });

  it('NEAR 批量交易：数组入参包装成 { transactions }', () => {
    const txs = [{ receiverId: 'a.near', actions: [] }, { receiverId: 'b.near', actions: [] }];
    expect(buildDappWcParams({ namespace: 'near', method: 'signAndSendTransactions', params: [txs] }))
      .toEqual([{ transactions: txs }]);
    expect(buildDappWcParams({ namespace: 'near', method: 'signAndSendTransactions', params: [{ transactions: txs }] }))
      .toEqual([{ transactions: txs }]);
    const single = [{ receiverId: 'a.near', actions: [] }];
    expect(buildDappWcParams({ namespace: 'near', method: 'signAndSendTransaction', params: single })).toEqual(single);
  });

  it('EVM 参数原样透传', () => {
    const params = ['0xabc', WALLET_REF.evmAddress];
    expect(buildDappWcParams({ namespace: 'evm', method: 'personal_sign', params })).toEqual(params);
  });
});

describe('结果整形：字段搬运不造签名', () => {
  it('solana signMessage：base58 → base64 signatureBase64', () => {
    const bytes = new Uint8Array(64).fill(7);
    const base58 = infraCrypto.base58Encode(bytes);
    const adapted = adaptDappResult({ namespace: 'solana', method: 'signMessage', result: { signature: base58 }, codecs: CODECS });
    expect(adapted.signatureBase64).toBe(infraCrypto.bytesToBase64(bytes));
    expect(adapted.publicKey).toBe('');
  });

  it('solana 交易类结果字段映射；缺签名直接抛错（不兜底假签名）', () => {
    expect(adaptDappResult({ namespace: 'solana', method: 'signTransaction', result: { signature: 'x', transaction: 'SIGNED' }, codecs: CODECS }))
      .toEqual({ signedBase64: 'SIGNED' });
    expect(adaptDappResult({ namespace: 'solana', method: 'signAllTransactions', result: { transactions: ['a', 'b'] }, codecs: CODECS }))
      .toEqual({ signedBase64List: ['a', 'b'] });
    expect(adaptDappResult({ namespace: 'solana', method: 'signAndSendTransaction', result: { signature: 'HASH' }, codecs: CODECS }))
      .toEqual({ signature: 'HASH', txHash: 'HASH' });
    expect(() => adaptDappResult({ namespace: 'solana', method: 'signMessage', result: {}, codecs: CODECS }))
      .toThrowError(/no signature/i);
  });

  it('EVM 结果原样返回（签名 / 交易哈希）', () => {
    expect(adaptDappResult({ namespace: 'evm', method: 'personal_sign', result: '0xsig' })).toBe('0xsig');
    expect(adaptDappResult({ namespace: 'evm', method: 'eth_sendTransaction', result: '0xhash' })).toBe('0xhash');
  });

  it('NEAR 终局回执：有哈希就用真实哈希，没有就是空串', () => {
    const withHash = buildNearFinalExecutionOutcome({
      accountId: 'alice.near',
      publicKey: 'ed25519:abc',
      receiverId: 'bob.near',
      rawOutcome: { txHash: 'HASH1' }
    });
    expect(withHash.txHash).toBe('HASH1');
    expect(withHash.transaction.hash).toBe('HASH1');
    expect(withHash.transaction.signer_id).toBe('alice.near');

    const empty = buildNearFinalExecutionOutcome({ accountId: 'alice.near', receiverId: 'bob.near', rawOutcome: '' });
    expect(empty.txHash).toBe('');
    expect(empty.transactionHashes).toEqual([]);
  });
});

describe('书签/连接记录：去重、排序、钱包隔离', () => {
  it('连接键往返与脏数据过滤', () => {
    expect(makeDappConnectionKey('w1', 'evm', 'https://a.com')).toBe('w1:evm:https://a.com');
    expect(parseDappConnectionKey('w1:solana:https://a.com:8443')).toEqual({ walletId: 'w1', namespace: 'solana', origin: 'https://a.com:8443' });
    expect(parseDappConnectionKey('w1:tron:https://a.com')).toBeNull();
    expect(parseDappConnectionKey('w1:evm:')).toBeNull();
    expect(makeDappConnectionKey('', 'evm', 'https://a.com')).toBe('');
  });

  it('持久化列表去重 + 字典序（已知答案）', () => {
    const input = ['w1:evm:https://b.com', 'w1:evm:https://a.com', 'w1:evm:https://b.com', 'garbage', 'w1:solana:https://a.com'];
    expect(normalizeDappConnectionKeys(input)).toEqual([
      'w1:evm:https://a.com',
      'w1:evm:https://b.com',
      'w1:solana:https://a.com'
    ]);
  });

  it('连接/断开互斥；断开某来源会覆盖三个命名空间', () => {
    const state = createDappConnectionState({ connected: ['w1:evm:https://a.com'], disconnected: ['w1:near:https://a.com'] });
    const connected = markOriginConnected(state, 'w1:near:https://a.com');
    expect(connected.connected.has('w1:near:https://a.com')).toBe(true);
    expect(connected.disconnected.has('w1:near:https://a.com')).toBe(false);

    const disconnected = markOriginDisconnected(connected, 'w1:evm:https://a.com');
    expect(connectedNamespacesFor(disconnected, 'w1', 'https://a.com')).toEqual(['near']);

    const allOff = disconnectOriginEverywhere(disconnected, 'w1', 'https://a.com');
    expect(Array.from(allOff.connected)).toEqual([]);
    expect(Array.from(allOff.disconnected).sort()).toEqual([
      'w1:evm:https://a.com',
      'w1:near:https://a.com',
      'w1:solana:https://a.com'
    ]);
  });

  it('删除钱包只清自己的记录，不影响其他钱包', () => {
    const state = createDappConnectionState({
      connected: ['w1:evm:https://a.com', 'w2:evm:https://a.com'],
      disconnected: ['w1:near:https://b.com', 'w2:near:https://b.com']
    });
    const cleared = clearWalletConnections(state, 'w1');
    expect(Array.from(cleared.connected)).toEqual(['w2:evm:https://a.com']);
    expect(Array.from(cleared.disconnected)).toEqual(['w2:near:https://b.com']);

    const allOff = disconnectWalletOrigins(state, 'w2');
    expect(Array.from(allOff.connected)).toEqual(['w1:evm:https://a.com']);
    expect(Array.from(allOff.disconnected).sort()).toEqual([
      'w1:near:https://b.com',
      'w2:evm:https://a.com',
      'w2:near:https://b.com'
    ]);
  });

  it('已连接书签按 host 排序、徽标顺序固定 EVM→SOL→NEAR', () => {
    const set = new Set([
      'w1:evm:https://app.rhea.finance',
      'w1:near:https://app.rhea.finance',
      'w1:solana:https://app.rhea.finance',
      'w1:evm:https://app.uniswap.org',
      'w2:evm:https://other.example'
    ]);
    expect(listConnectedOrigins(set, 'w1')).toEqual([
      { origin: 'https://app.rhea.finance', host: 'app.rhea.finance', badges: 'EVM · SOL · NEAR' },
      { origin: 'https://app.uniswap.org', host: 'app.uniswap.org', badges: 'EVM' }
    ]);
    expect(listConnectedOrigins(set, 'w2')).toEqual([
      { origin: 'https://other.example', host: 'other.example', badges: 'EVM' }
    ]);
  });

  it('目录筛选按 url 去重 + 链过滤；收录判定按 origin', () => {
    const catalog = [
      { name: 'Rhea', url: 'https://app.rhea.finance', chain: 'NEAR' },
      { name: 'Rhea dup', url: 'https://app.rhea.finance', chain: 'NEAR' },
      { name: 'Uniswap', url: 'https://app.uniswap.org', chain: 'EVM' },
      { name: 'Jupiter', url: 'https://jup.ag', chain: 'Solana' },
      { name: 'Broken' }
    ];
    expect(filterDappCatalog(catalog, 'ALL').map((d) => d.name)).toEqual(['Rhea', 'Uniswap', 'Jupiter']);
    expect(filterDappCatalog(catalog, 'NEAR').map((d) => d.name)).toEqual(['Rhea']);
    expect(isCatalogOrigin('https://app.uniswap.org/swap?x=1', catalog)).toBe(true);
    expect(isCatalogOrigin('https://evil.example', catalog)).toBe(false);
    expect(isCatalogOrigin('not-a-url', catalog)).toBe(false);
  });
});

describe('只读上下文降权：旧 dapp-browser 拿不到任何签名能力', () => {
  const wallet = {
    id: 'w1',
    evmAddress: WALLET_REF.evmAddress,
    mpcEvmAddress: WALLET_REF.evmAddress,
    solAddress: WALLET_REF.solAddress,
    nearAddress: 'alice.near',
    nearNamedAccount: 'alice.near',
    nearPublicKey: 'ed25519:abc',
    evmPrivateKey: '0x' + '11'.repeat(32),
    nearPrivateSeedHex: '22'.repeat(32),
    solPrivateSeedHex: '33'.repeat(32),
    mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
  };

  it('钱包视图剔除私钥/助记词/seed', () => {
    const view = toDappWalletView(wallet);
    expect(JSON.stringify(view)).not.toMatch(/privateKey|mnemonic|seed/i);
    expect(view.evmAddress).toBe(WALLET_REF.evmAddress);
    expect(view.nearNamedAccount).toBe('alice.near');
    expect(toDappWalletRef(wallet)).toEqual({
      walletId: 'w1',
      evmAddress: WALLET_REF.evmAddress,
      solAddress: WALLET_REF.solAddress,
      nearAccountId: 'alice.near'
    });
  });

  it('contracts/crypto 只有只读白名单，签名入口全部不存在', () => {
    const contracts = {
      EVM_CHAINS: { ethereum: { chainId: 1 } },
      callEvmRpc: async () => null,
      resolveWalletEvmSender: () => WALLET_REF.evmAddress,
      fromBaseUnits: (x) => String(x),
      getWalletNearSignerCredentials: () => ({
        accountId: 'alice.near',
        publicKeyStr: 'ed25519:abc',
        privateKeyStr: 'ed25519:secret',
        nearPrivateSeedHex: 'secret'
      }),
      executeEvmRawSteps: async () => ({ txHash: '0xbypass' }),
      sendEvmMpcSignedTransaction: async () => ({ txHash: '0xbypass' }),
      requestNearMpcChainSignature: async () => ({ mpcSignature: {} }),
      signEvmTypedDataUnified: async () => ({ signature: '0xbypass' }),
      signAndSendNearActionsBatch: async () => ({}),
      ensureWalletSigningKeysAsync: async () => {}
    };
    const ctx = buildReadOnlyDappContext({
      contracts,
      codecs: CODECS,
      wallet,
      origin: 'https://app.uniswap.org',
      url: 'https://app.uniswap.org/',
      hooks: {}
    });
    for (const forbidden of ['executeEvmRawSteps', 'sendEvmMpcSignedTransaction', 'requestNearMpcChainSignature', 'signEvmTypedDataUnified', 'signAndSendNearActionsBatch', 'ensureWalletSigningKeysAsync']) {
      expect(ctx.contracts[forbidden], forbidden).toBeUndefined();
    }
    expect(ctx.contracts.getWalletNearSignerCredentials()).toEqual({ accountId: 'alice.near', publicKeyStr: 'ed25519:abc' });
    expect(typeof ctx.contracts.callEvmRpc).toBe('function');
    expect(ctx.contracts.resolveWalletEvmSender()).toBe(WALLET_REF.evmAddress);

    for (const forbidden of ['ed25519SignAsync', 'signNep413IntentMessageAsync', 'hashMessage']) {
      expect(ctx.crypto[forbidden], forbidden).toBeUndefined();
    }
    expect(typeof ctx.crypto.base64ToBytes).toBe('function');
  });

  it('审批明细：eth_sign 带高危盲签标记，交易/消息摘要可读', () => {
    const blind = buildApprovalDetails({
      plan: { kind: 'evm_digest_sign', chainId: 'eip155:1', message: '0xdeadbeef' },
      origin: 'https://app.uniswap.org',
      method: 'eth_sign',
      account: WALLET_REF.evmAddress
    });
    expect(blind.kind).toBe('blindSign');
    expect(blind.isHighRisk).toBe(true);
    expect(blind.requireSecondConfirm).toBe(true);
    expect(blind.riskWarning.length).toBeGreaterThan(0);

    const tx = buildApprovalDetails({
      plan: { kind: 'evm_transaction', chainId: 'eip155:1', chainKey: 'ethereum', to: '0xabc', valueNative: '0.5', symbol: 'ETH', data: '0x1234' },
      origin: 'https://app.uniswap.org',
      method: 'eth_sendTransaction',
      account: WALLET_REF.evmAddress
    });
    expect(tx.kind).toBe('sendTransaction');
    expect(tx.summary).toContain('0xabc');
    expect(tx.summary).toContain('0.5 ETH');

    const approvePlan = {
      kind: 'evm_transaction',
      chainId: 'eip155:1',
      chainKey: 'eth',
      to: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      valueNative: '0',
      symbol: 'ETH',
      data: '0x095ea7b3'
    };
    const risky = buildApprovalDetails({
      plan: approvePlan,
      origin: 'https://app.uniswap.org',
      method: 'eth_sendTransaction',
      account: WALLET_REF.evmAddress,
      approval: {
        isHighRisk: true,
        riskWarning: '⚠️ High-risk unlimited token approval (无限授权)',
        summaryLines: ['Approval: ERC-20 approve', 'Spender: 0x2222222222222222222222222222222222222222', 'Allowance: Unlimited Approval (无限授权)']
      }
    });
    expect(risky.isHighRisk).toBe(true);
    expect(risky.riskWarning).toContain('无限授权');
    expect(risky.summary).toContain('0x2222222222222222222222222222222222222222');

    const safeApprove = buildApprovalDetails({ plan: approvePlan, origin: 'https://app.uniswap.org', method: 'eth_sendTransaction', account: WALLET_REF.evmAddress, approval: null });
    expect(safeApprove.isHighRisk).toBeUndefined();

    const batch = buildApprovalDetails({
      plan: { kind: 'near_transactions', txs: [{ receiverId: 'a.near' }, { receiverId: 'b.near' }] },
      origin: 'https://near.com',
      method: 'near_signAndSendTransactions',
      account: 'alice.near'
    });
    expect(batch.kind).toBe('sendTransactions');
    expect(batch.summary).toContain('a.near');
  });

  it('provider 事件只下发已授权地址', () => {
    expect(buildAccountsChangedEvents({
      evmAddress: '0xabc',
      solAddress: 'SOL',
      nearAccountId: 'alice.near',
      connectedNamespaces: ['evm']
    })).toEqual([
      ['evm', 'accountsChanged', '["0xabc"]'],
      ['solana', 'disconnect', 'null'],
      ['near', 'accountsChanged', '[]']
    ]);
  });

  it('注入脚本参数：未授权命名空间一律空串', () => {
    const cfg = buildInjectedProviderConfig({
      authorizedOrigin: 'https://near.com',
      evmAddress: '0xabc',
      solAddress: 'SOL',
      nearAccountId: 'alice.near',
      nearPublicKey: 'ed25519:pk',
      chainId: 8453,
      connectedNamespaces: []
    });
    expect(cfg.evmAddress).toBe('');
    expect(cfg.solanaPublicKey).toBe('');
    expect(cfg.nearAccountId).toBe('');
    expect(cfg.chainIdHex).toBe('0x2105');
    expect(cfg.authorizedOrigin).toBe('https://near.com');
  });
});

describe('EVM 链表与错误序列化', () => {
  it('链表归一：数字 chainId 升序，激活链回退 eth', () => {
    const list = toEvmChainList({ base: { chainId: 8453, symbol: 'ETH' }, ethereum: { chainId: 1, symbol: 'ETH' }, bad: { chainId: 'x' } });
    expect(list).toEqual([
      { key: 'ethereum', chainId: 1, symbol: 'ETH' },
      { key: 'base', chainId: 8453, symbol: 'ETH' }
    ]);
    expect(resolveActiveEvmChain({ ethereum: { chainId: 1 }, base: { chainId: 8453 } }, 'base')).toEqual({ chainId: 8453 });
    expect(resolveActiveEvmChain({}, 'nope')).toEqual({ chainId: 1 });
  });

  it('错误码透传，未知错误落 -32603（不伪造 4001/成功）', () => {
    expect(serializeDappError(dappRpcError(4100, 'Untrusted DApp origin'))).toEqual({ code: 4100, message: 'Untrusted DApp origin' });
    expect(serializeDappError(new Error('boom'))).toEqual({ code: -32603, message: 'boom' });
    expect(serializeDappError(null)).toEqual({ code: -32603, message: 'Unknown error' });
  });
});

describe('NEAR 账户名规则', () => {
  it('过滤隐式地址与非法项，合并去重且 .near 优先', () => {
    expect(filterNamedNearAccounts(['alice.near', 'a'.repeat(64), 'bob.tg', 'nodot', ''])).toEqual(['alice.near', 'bob.tg']);
    expect(mergeNearAccountLists([
      ['bob.near', 'a'.repeat(64)],
      ['alice.tg', 'bob.near', 'carol.near']
    ])).toEqual(['bob.near', 'carol.near', 'alice.tg']);
  });
});

describe('Infra：连接记录持久化 / 原生壳桥 / 账户发现', () => {
  function memoryStorage() {
    const map = new Map();
    return {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => { map.set(k, String(v)); },
      dump: () => map
    };
  }

  it('连接记录读写往返；损坏 JSON 退化为空数组', () => {
    const storage = memoryStorage();
    const store = createDappOriginStore({ storage });
    expect(store.load()).toEqual({ connected: [], disconnected: [] });
    store.save({ connected: ['w1:evm:https://a.com'], disconnected: ['w1:near:https://b.com'] });
    expect(store.load()).toEqual({ connected: ['w1:evm:https://a.com'], disconnected: ['w1:near:https://b.com'] });

    storage.setItem('near_ca_dapp_connections_v1', '{not json');
    expect(store.load().connected).toEqual([]);
  });

  it('原生壳桥：openUrl/sendResponse/emit 都真调用插件，缺失时安静返回 false', async () => {
    const calls = [];
    const plugin = {
      addListener: (name, fn) => { calls.push(['addListener', name]); return { remove() {} }; },
      openUrl: async (opts) => { calls.push(['openUrl', opts]); },
      setOverlayVisible: async (opts) => { calls.push(['overlay', opts]); },
      emitProviderEvent: async (opts) => { calls.push(['emit', opts]); },
      sendResponse: async (opts) => { calls.push(['respond', opts]); }
    };
    const bridge = createNativeDappBridge({ host: {}, plugin });
    expect(bridge.available()).toBe(true);
    await bridge.openUrl({ url: 'https://a.com', injectedScript: 'x' });
    await bridge.sendResponse({ id: 1, result: { ok: true } });
    await bridge.sendResponse({ id: 2, error: { code: 4100, message: 'no' } });
    await bridge.emitProviderEvent('evm', 'accountsChanged', '[]');
    await bridge.setOverlayVisible(false);
    const handle = bridge.addListener('bridgeMessage', () => {});
    expect(handle).not.toBeNull();

    expect(calls[0]).toEqual(['openUrl', { url: 'https://a.com', injectedScript: 'x' }]);
    expect(calls[1]).toEqual(['respond', { id: '1', resultJson: '{"ok":true}' }]);
    expect(calls[2]).toEqual(['respond', { id: '2', errorJson: '{"code":4100,"message":"no"}' }]);
    expect(calls[3]).toEqual(['emit', { namespace: 'evm', eventName: 'accountsChanged', payload: '[]' }]);
    expect(calls[4]).toEqual(['overlay', { visible: false }]);

    const headless = createNativeDappBridge({ host: {}, plugin: null });
    expect(headless.available()).toBe(false);
    expect(await headless.openUrl({ url: 'x', injectedScript: '' })).toBe(false);
    expect(await headless.sendResponse({ id: 3, result: 1 })).toBe(false);
    expect(await headless.emitProviderEvent('evm', 'x', '[]')).toBe(false);
    expect(headless.addListener('bridgeMessage', () => {})).toBeNull();
  });

  it('账户发现：fastnear 返回 account_ids，冷却期跳过、找到后清冷却', async () => {
    let now = 1000;
    const fetched = [];
    const discovery = createDappAccountDiscovery({
      fetchImpl: async (url) => {
        fetched.push(url);
        return { ok: true, json: async () => ({ account_ids: ['alice.near'] }) };
      },
      now: () => now,
      cooldownMs: 15000
    });
    expect(buildFastNearPublicKeyUrl('ed25519:abc')).toBe('https://api.fastnear.com/v1/public_key/ed25519%3Aabc/all');
    expect(await discovery.fetchFastNearAccountIds('ed25519:abc')).toEqual(['alice.near']);
    expect(fetched).toHaveLength(1);

    expect(discovery.isCoolingDown('w1')).toBe(false);
    discovery.markEmpty('w1');
    expect(discovery.isCoolingDown('w1')).toBe(true);
    now += 15001;
    expect(discovery.isCoolingDown('w1')).toBe(false);
    discovery.markEmpty('w1');
    discovery.clear('w1');
    expect(discovery.isCoolingDown('w1')).toBe(false);
  });

  it('账户发现：多来源并行，单路失败不影响其它来源', async () => {
    const discovery = createDappAccountDiscovery({ fetchImpl: null, timeoutMs: 50 });
    const lists = await discovery.discover({
      sources: [
        async () => ['a.near'],
        async () => { throw new Error('rpc down'); },
        async () => ['b.near']
      ]
    });
    expect(lists).toEqual([['a.near'], ['b.near']]);
    expect(mergeNearAccountLists(lists)).toEqual(['a.near', 'b.near']);
  });
});
