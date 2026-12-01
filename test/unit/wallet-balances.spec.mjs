// 真实行为测试：多链余额聚合/去重/整形/写回全部调用真实 Domain 函数并断言运行结果。
// 重点锁定红线：失败链 `isLive=false` 且金额 `null`（UI 显示 --），绝不写 0；同币多链不串链。
import { describe, it, expect } from 'vitest';
import {
  CHAIN_FAILED,
  CHAIN_LIVE,
  CHAIN_UNKNOWN,
  EXTRA_EVM_VAULT_TOKENS,
  applyChainBalanceResults,
  buildChainSyncEntries,
  buildEvmChainTokenQueries,
  buildPriceIndexMap,
  buildSolanaSplMints,
  classifyBalanceFetchFailure,
  normalizeChainFetchResult,
  planChainSyncTargets,
  resolveSymbolPrice
} from '../../src/domain/wallet/balances.mjs';

const USDC_ETH = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const WETH_BASE = '0x4200000000000000000000000000000000000006';
const SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';

const target = (over = {}) => ({ key: 'evm:eth', kind: 'evm', chain: 'eth', required: true, summary: true, queries: [], ...over });

describe('EVM/SPL 查询列生成：去重 + 过滤 + 每链隔离', () => {
  it('同一合约大小写重复只保留一条，非法地址与原生币哨兵被剔除', () => {
    const queries = buildEvmChainTokenQueries({
      chainKeys: ['eth'],
      dexTokensByChain: {
        eth: [
          { contractAddress: USDC_ETH, decimals: 6 },
          { contractAddress: USDC_ETH.toLowerCase(), decimals: 6 },
          { contractAddress: SENTINEL, decimals: 18 },
          { contractAddress: 'bad-address', decimals: 6 },
          { contractAddress: '0x1234', decimals: 6 },
          { contractAddress: '   ', decimals: 6 }
        ]
      },
      extraTokensByChain: {}
    });
    expect(queries.eth).toEqual([{ contract: USDC_ETH, decimals: 6 }]);
  });

  it('额外金库代币排在 DEX 之后，且与 DEX 重复时只保留先出现的那条', () => {
    const queries = buildEvmChainTokenQueries({
      chainKeys: ['eth'],
      dexTokensByChain: { eth: [{ contractAddress: EXTRA_EVM_VAULT_TOKENS.eth[0].contract, decimals: 8 }] },
      extraTokensByChain: EXTRA_EVM_VAULT_TOKENS
    });
    const list = queries.eth;
    // DEX 里已出现 stETH（精度 8，先到先得），额外表里的同名地址被去重
    expect(list).toHaveLength(EXTRA_EVM_VAULT_TOKENS.eth.length);
    expect(list[0]).toEqual({ contract: EXTRA_EVM_VAULT_TOKENS.eth[0].contract, decimals: 8 });
    expect(list.slice(1).map((q) => q.contract)).toEqual(EXTRA_EVM_VAULT_TOKENS.eth.slice(1).map((t) => t.contract));
  });

  it('各链查询列互不串链，缺精度回落 18', () => {
    const queries = buildEvmChainTokenQueries({
      chainKeys: ['eth', 'base'],
      dexTokensByChain: {
        eth: [{ contractAddress: USDC_ETH, decimals: 6 }],
        base: [{ contractAddress: WETH_BASE }]
      },
      extraTokensByChain: {}
    });
    expect(queries.eth).toEqual([{ contract: USDC_ETH, decimals: 6 }]);
    expect(queries.base).toEqual([{ contract: WETH_BASE, decimals: 18 }]);
    expect(queries.eth.some((q) => q.contract === WETH_BASE)).toBe(false);
  });

  it('SPL mint 去重、剔除包装 SOL 与空值', () => {
    const mints = buildSolanaSplMints({
      tokens: [
        { contractAddress: 'MintA' },
        { contractAddress: 'MintA' },
        { contractAddress: WRAPPED_SOL },
        { contractAddress: '  ' },
        null,
        { contractAddress: 'MintB' }
      ]
    });
    expect(mints).toEqual(['MintA', 'MintB']);
  });
});

describe('同步目标计划：顺序 / 必需性 / 汇总归属', () => {
  const plan = () => planChainSyncTargets({
    nearAccountId: 'alice.near',
    solAddress: 'SoLAddr',
    evmAddress: '0xEvm',
    prlAddress: 'prl1abc',
    btcAddress: 'bc1qxyz',
    evmChainKeys: ['eth', 'base'],
    evmQueriesByChain: { eth: [{ contract: USDC_ETH, decimals: 6 }], base: [] },
    solMints: ['MintA'],
    canFetch: {}
  });

  it('顺序与旧扇出完全一致：near → nep141 → sol → prl → btc → evm*', () => {
    expect(plan().map((t) => t.key)).toEqual([
      'near:native', 'near:nep141', 'sol:native', 'prl:native', 'btc:native', 'evm:eth', 'evm:base'
    ]);
  });

  it('NEP-141 明细不参与链状态汇总；PRL/BTC 走乐观扣款对账', () => {
    const targets = plan();
    expect(targets.find((t) => t.kind === 'nearNep141').summary).toBe(false);
    expect(targets.filter((t) => t.reconcile).map((t) => t.chain)).toEqual(['prl', 'btc']);
  });

  it('缺地址或缺抓取能力的目标直接不入清单（不会伪造失败链）', () => {
    expect(planChainSyncTargets({ nearAccountId: '', canFetch: {} })).toEqual([]);
    const noBtc = planChainSyncTargets({ nearAccountId: 'alice.near', btcAddress: 'bc1q', canFetch: { btc: false } });
    expect(noBtc.map((t) => t.chain)).not.toContain('btc');
    // SOL/EVM 的抓取函数在本构建里必然存在，缺能力也不静默跳过（旧行为：整轮刷新显式失败）
    const evm = planChainSyncTargets({ evmAddress: '0xEvm', evmChainKeys: ['eth'], canFetch: { evm: false } });
    expect(evm.map((t) => t.key)).toEqual(['evm:eth']);
  });
});

describe('抓取结果整形：失败链 null + isLive=false，真实 0 保留', () => {
  it('RPC/HTTP 失败 → status=failed、isLive=false、金额 null、tokens 空', () => {
    const res = normalizeChainFetchResult({
      target: target(),
      result: { ok: false, error: Object.assign(new Error('HTTP 502 Bad Gateway'), { code: 'HTTP_502' }) }
    });
    expect(res.status).toBe(CHAIN_FAILED);
    expect(res.isLive).toBe(false);
    expect(res.native).toBeNull();
    expect(res.tokens).toEqual([]);
    expect(res.failure).toEqual({ code: 'http5xx', retryable: true });
    expect(res.native).not.toBe(0);
  });

  it('超时信封 → failure.code=timeout，仍不写 0', () => {
    const res = normalizeChainFetchResult({
      target: target(),
      result: { ok: false, error: { code: 'TIMEOUT', message: 'balance fetch timed out' } }
    });
    expect(res.isLive).toBe(false);
    expect(res.failure.code).toBe('timeout');
    expect(res.native).toBeNull();
  });

  it('无结果（null）→ status=unknown、isLive=false', () => {
    const res = normalizeChainFetchResult({ target: target(), result: null });
    expect(res.status).toBe(CHAIN_UNKNOWN);
    expect(res.isLive).toBe(false);
    expect(res.native).toBeNull();
  });

  it('链上真的是 0 时保留 0（不是占位符）', () => {
    const res = normalizeChainFetchResult({ target: target(), result: { ok: true, value: { nativeFormatted: 0 } } });
    expect(res.status).toBe(CHAIN_LIVE);
    expect(res.isLive).toBe(true);
    expect(res.native).toEqual({ eth: 0 });
  });

  it('EVM 代币只收有限数值 + 有合约地址的项；单币回退进第一个查询列', () => {
    const batch = normalizeChainFetchResult({
      target: target({ queries: [{ contract: USDC_ETH, decimals: 6 }] }),
      result: {
        ok: true,
        value: {
          nativeFormatted: 1.5,
          tokens: {
            a: { contract: USDC_ETH, formatted: 123.45 },
            b: { contract: '0xdef', formatted: Number.NaN },
            c: { formatted: 9 },
            d: null
          }
        }
      }
    });
    expect(batch.native).toEqual({ eth: 1.5 });
    expect(batch.tokens).toEqual([{ contract: USDC_ETH, value: 123.45 }]);

    const single = normalizeChainFetchResult({
      target: target({ queries: [{ contract: USDC_ETH, decimals: 6 }] }),
      result: { ok: true, value: { tokenFormatted: 7.5 } }
    });
    expect(single.tokens).toEqual([{ contract: USDC_ETH, value: 7.5 }]);
    expect(single.native).toBeNull();
  });

  it('同币多链不串链：eth/base 各自独立，未返回的链不出现在 native 里', () => {
    const eth = normalizeChainFetchResult({ target: target(), result: { ok: true, value: { nativeFormatted: 1.25 } } });
    const base = normalizeChainFetchResult({
      target: target({ key: 'evm:base', chain: 'base' }),
      result: { ok: true, value: { nativeFormatted: 0.5 } }
    });
    expect(eth.native).toEqual({ eth: 1.25 });
    expect(base.native).toEqual({ base: 0.5 });
    expect(eth.native.base).toBeUndefined();
  });

  it('Solana：SPL 抓取失败时保留原生 SOL 且 spl=null（不清空缓存），成功时按 hasAta 规则整形', () => {
    const partial = normalizeChainFetchResult({
      target: { key: 'sol:native', kind: 'solana', chain: 'sol' },
      result: { ok: true, value: { nativeSol: 2.5, splFetchFailed: true, tokens: { MintA: { formatted: 9 } } } }
    });
    expect(partial.isLive).toBe(true);
    expect(partial.native).toEqual({ sol: 2.5 });
    expect(partial.spl).toBeNull();

    const full = normalizeChainFetchResult({
      target: { key: 'sol:native', kind: 'solana', chain: 'sol' },
      result: {
        ok: true,
        value: {
          nativeSol: 1,
          ataMints: { MintC: true, MintD: false },
          tokens: {
            MintA: { formatted: 3.5 },
            MintB: { formatted: 0, hasAta: false },
            MintC: { formatted: 0.25 },
            MintD: { formatted: 4, hasAta: true }
          }
        }
      }
    });
    expect(full.spl).toEqual({ MintA: 3.5, MintB: 0, MintC: 0.25, MintD: 4 });
    expect(full.ataMints).toEqual({ MintC: true, MintD: true, MintA: true });
  });

  it('PRL 只认 formatted，BTC 同时认 number 与 formatted', () => {
    expect(normalizeChainFetchResult({ target: { kind: 'prl', chain: 'prl' }, result: { ok: true, value: { formatted: 4.2 } } }).native)
      .toEqual({ prl: 4.2 });
    expect(normalizeChainFetchResult({ target: { kind: 'prl', chain: 'prl' }, result: { ok: true, value: 4.2 } }).isLive).toBe(false);
    expect(normalizeChainFetchResult({ target: { kind: 'btc', chain: 'btc' }, result: { ok: true, value: 0.75 } }).native)
      .toEqual({ btc: 0.75 });
    expect(normalizeChainFetchResult({ target: { kind: 'btc', chain: 'btc' }, result: { ok: true, value: { formatted: '0.5' } } }).native)
      .toEqual({ btc: 0.5 });
  });

  it('NEP-141 富结构原样透传（不得压成数字）', () => {
    const rich = { raw: '1500000', formatted: 1.5, symbol: 'USDC', decimals: 6, icon: 'x' };
    const res = normalizeChainFetchResult({ target: { kind: 'nearNep141', chain: 'near' }, result: { ok: true, value: { 'usdc.near': rich } } });
    expect(res.nep141['usdc.near']).toEqual(rich);
  });
});

describe('写回钱包：失败链不写、不写 NaN、不串链', () => {
  const failArb = normalizeChainFetchResult({
    target: target({ key: 'evm:arb', chain: 'arb' }),
    result: { ok: false, error: new Error('boom') }
  });
  const liveEth = normalizeChainFetchResult({ target: target(), result: { ok: true, value: { nativeFormatted: 1.25 } } });
  const liveBase = normalizeChainFetchResult({
    target: target({ key: 'evm:base', chain: 'base' }),
    result: { ok: true, value: { nativeFormatted: 0.5, tokens: { [WETH_BASE]: { contract: WETH_BASE, formatted: 2 } } } }
  });

  it('失败链保持 null（=--），成功链写真实值，总额只含 live 链', () => {
    const wallet = { id: 'w1', nativeBalances: { eth: null, base: null, arb: null } };
    const erc20 = [];
    const out = applyChainBalanceResults({
      wallet,
      results: [liveEth, failArb, liveBase],
      setErc20: (chain, contract, value) => erc20.push({ chain, contract, value })
    });
    expect(wallet.nativeBalances).toEqual({ eth: 1.25, base: 0.5, arb: null });
    expect(wallet.nativeBalances.arb).not.toBe(0);
    const liveTotal = Object.values(wallet.nativeBalances).filter((v) => typeof v === 'number').reduce((a, b) => a + b, 0);
    expect(liveTotal).toBe(1.75);
    expect(out.appliedChains).toEqual(['eth', 'base']);
    expect(out.skippedChains).toEqual(['arb']);
    expect(out.written).toBe(3);
    expect(erc20).toEqual([{ chain: 'base', contract: WETH_BASE, value: 2 }]);
  });

  it('乐观扣款对账只在 reconcile 链生效（PRL/BTC）', () => {
    const wallet = { id: 'w2', nativeBalances: { prl: 10, btc: 1, eth: 5 } };
    const reconciled = [];
    const prl = normalizeChainFetchResult({
      target: { key: 'prl:native', kind: 'prl', chain: 'prl', reconcile: true },
      result: { ok: true, value: { formatted: 10 } }
    });
    applyChainBalanceResults({
      wallet,
      results: [prl, liveEth],
      reconcileChainBalance: (chain, value) => {
        reconciled.push(chain);
        return value - 1;
      }
    });
    expect(reconciled).toEqual(['prl']);
    expect(wallet.nativeBalances.prl).toBe(9);
    expect(wallet.nativeBalances.eth).toBe(1.25);
  });

  it('SPL 空表要清掉旧缓存，SPL 失败（null）不能清空；NaN 一律不写', () => {
    const wallet = { id: 'w3', nativeBalances: {}, splBalances: { Old: 1 }, solAtaMints: { Old: true } };
    const failedSpl = normalizeChainFetchResult({
      target: { key: 'sol:native', kind: 'solana', chain: 'sol' },
      result: { ok: true, value: { nativeSol: Number.NaN, splFetchFailed: true } }
    });
    applyChainBalanceResults({ wallet, results: [failedSpl] });
    expect(wallet.splBalances).toEqual({ Old: 1 });
    expect(wallet.nativeBalances.sol).toBeUndefined();

    const emptySpl = normalizeChainFetchResult({
      target: { key: 'sol:native', kind: 'solana', chain: 'sol' },
      result: { ok: true, value: { nativeSol: 0, tokens: {}, ataMints: {} } }
    });
    applyChainBalanceResults({ wallet, results: [emptySpl] });
    expect(wallet.splBalances).toEqual({});
    expect(wallet.solAtaMints).toEqual({});
    expect(wallet.nativeBalances.sol).toBe(0);
  });

  it('NEP-141 缓存整体替换，失败时不改动', () => {
    const wallet = { id: 'w4', nativeBalances: {}, nearNep141Balances: { old: { formatted: 1 } } };
    const failed = normalizeChainFetchResult({ target: { kind: 'nearNep141', chain: 'near' }, result: null });
    applyChainBalanceResults({ wallet, results: [failed] });
    expect(wallet.nearNep141Balances).toEqual({ old: { formatted: 1 } });
    const ok = normalizeChainFetchResult({ target: { kind: 'nearNep141', chain: 'near' }, result: { ok: true, value: { usdc: { formatted: 2 } } } });
    applyChainBalanceResults({ wallet, results: [ok] });
    expect(wallet.nearNep141Balances).toEqual({ usdc: { formatted: 2 } });
  });
});

describe('同步汇总：失败链计入待定，NEP-141 明细不参与', () => {
  it('buildChainSyncEntries 过滤不进汇总的目标', () => {
    const results = [
      normalizeChainFetchResult({ target: target(), result: { ok: true, value: { nativeFormatted: 1 } } }),
      normalizeChainFetchResult({ target: target({ key: 'evm:arb', chain: 'arb' }), result: { ok: false, error: new Error('down') } }),
      normalizeChainFetchResult({ target: { kind: 'nearNep141', chain: 'near', summary: false }, result: { ok: true, value: { a: { formatted: 1 } } } })
    ];
    expect(buildChainSyncEntries({ results })).toEqual([
      { chain: 'eth', required: true, status: 'live' },
      { chain: 'arb', required: true, status: 'failed' }
    ]);
  });
});

describe('失败分类与价格索引', () => {
  it('失败分类：timeout / aborted / 5xx 可重试 / 4xx 不可重试 / 未知', () => {
    expect(classifyBalanceFetchFailure(Object.assign(new Error('x'), { code: 'ETIMEDOUT' }))).toEqual({ code: 'timeout', retryable: true });
    expect(classifyBalanceFetchFailure(Object.assign(new Error('x'), { name: 'AbortError' })).code).toBe('aborted');
    expect(classifyBalanceFetchFailure(new Error('HTTP 502 Bad Gateway'))).toEqual({ code: 'http5xx', retryable: true });
    expect(classifyBalanceFetchFailure(new Error('HTTP 403 Forbidden'))).toEqual({ code: 'http4xx', retryable: false });
    expect(classifyBalanceFetchFailure(new Error('HTTP 429 Too Many Requests'))).toEqual({ code: 'http4xx', retryable: true });
    expect(classifyBalanceFetchFailure(new Error('weird'))).toEqual({ code: 'unknown', retryable: false });
    expect(classifyBalanceFetchFailure(null)).toEqual({ code: 'unknown', retryable: false });
  });

  it('价格索引首个有效正价格胜出，零/负/非数跳过，WNEAR←NEAR 单向回填', () => {
    const index = buildPriceIndexMap({
      tokenLists: [
        [{ symbol: 'NEAR', price: 3.2 }, { symbol: 'weth', price: 2500 }],
        [{ symbol: 'NEAR', price: 9.9 }, { symbol: 'BAD', price: 0 }, { symbol: 'NEG', price: -1 }, { symbol: 'STR', price: '7' }],
        null,
        [{ symbol: 'SOL', price: 150 }]
      ]
    });
    expect(index.get('NEAR')).toBe(3.2);
    expect(index.get('WNEAR')).toBe(3.2);
    expect(index.get('WETH')).toBe(2500);
    expect(index.has('BAD')).toBe(false);
    expect(index.has('NEG')).toBe(false);
    expect(index.has('STR')).toBe(false);
    expect(resolveSymbolPrice({ index, symbol: 'near' })).toBe(3.2);
    expect(resolveSymbolPrice({ index, symbol: 'wNear' })).toBe(3.2);
    expect(resolveSymbolPrice({ index, symbol: 'DOGE' })).toBeNull();

    // 只有包装币价格时不反向编造 NEAR 价格
    const wrappedOnly = buildPriceIndexMap({ tokenLists: [[{ symbol: 'WNEAR', price: 2 }]] });
    expect(resolveSymbolPrice({ index: wrappedOnly, symbol: 'NEAR' })).toBeNull();
    expect(resolveSymbolPrice({ index: wrappedOnly, symbol: 'WNEAR' })).toBe(2);
  });
});
