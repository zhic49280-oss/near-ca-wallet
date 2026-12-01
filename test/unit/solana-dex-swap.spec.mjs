// Chains · Solana DEX（Jupiter/Raydium）报价、交易构建、确认轮询与租金回收分批的真实行为测试。
// 全部调用真实实现，网络/时钟/睡眠全部注入，不读源码文本。
import { describe, it, expect, vi } from 'vitest';

import {
  SolanaDexError,
  quoteSolanaSwap,
  buildRaydiumSwapTransaction,
  buildJupiterSwapTransaction,
  resolveOwnedTokenAccountAddress
} from '../../src/chains/solana/jupiter.mjs';
import {
  SolanaRpcTxError,
  awaitSolanaSignatureStatus,
  broadcastAndConfirmSolanaTransaction
} from '../../src/chains/solana/rpc.mjs';
import {
  SolanaRentError,
  scanReclaimableTokenAccounts,
  planReclaimBatches,
  summarizeReclaimResult
} from '../../src/chains/solana/rent.mjs';
import { SOLANA_TOKEN_PROGRAM_ID, SOLANA_TOKEN_2022_PROGRAM_ID, base58Encode } from '../../src/chains/solana/transfer.mjs';

const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const OWNER = 'CDKfRrFcfgiMsNeyzUjGr9hEtnzWeSy2Gz5WmJj5xBK';
const FAST_RACE = { graceMs: 10, maxWaitMs: 300, requestTimeoutMs: 50 };

function fakeFetch(routes) {
  const calls = [];
  const fetchJson = async (url, init = {}, timeoutMs) => {
    calls.push({ url, init, timeoutMs });
    for (const [matcher, handler] of routes) {
      if (url.includes(matcher)) return handler(url, init);
    }
    throw new Error(`unexpected url ${url}`);
  };
  return { fetchJson, calls };
}

describe('Solana DEX 报价：双源竞速与 outAmount 裁定', () => {
  it('Raydium 报价更高时返回 Raydium 数值并保留 Jupiter 原始报价', async () => {
    const { fetchJson, calls } = fakeFetch([
      ['/quote?', () => ({ outAmount: '45000000', routePlan: [] })],
      ['/compute/swap-base-in', () => ({ success: true, data: { outputAmount: '46500000', inputAmount: '1000000000' } })]
    ]);
    const quote = await quoteSolanaSwap({
      inputMint: SOL,
      outputMint: USDC,
      amountRaw: '1000000000',
      slippageBps: 100,
      fetchJson,
      raceOptions: FAST_RACE
    });
    expect(quote.bestSource).toBe('Raydium V1');
    expect(quote.outAmount).toBe('46500000');
    expect(quote.comparedPools).toBe(2);
    expect(quote.serviceFeeBps).toBe(0);
    expect(quote._jupiterQuote.outAmount).toBe('45000000');
    // 没有手续费时不得带 platformFeeBps 参数（防止凭空加价）
    expect(calls.every((c) => !c.url.includes('platformFeeBps='))).toBe(true);
  });

  it('Jupiter 报价更高时胜出，并把平台费率写进请求参数', async () => {
    const { fetchJson, calls } = fakeFetch([
      ['/quote?', () => ({ outAmount: '99000000' })],
      ['/compute/swap-base-in', () => ({ success: true, data: { outputAmount: '46500000' } })]
    ]);
    const quote = await quoteSolanaSwap({
      inputMint: SOL,
      outputMint: USDC,
      amountRaw: '1000000000',
      slippageBps: 50,
      platformFeeBps: 25,
      fetchJson,
      raceOptions: FAST_RACE
    });
    expect(quote.bestSource).toBe('Jupiter V1');
    expect(quote.outAmount).toBe('99000000');
    expect(quote.serviceFeeBps).toBe(25);
    expect(calls.some((c) => c.url.includes('platformFeeBps=25'))).toBe(true);
    expect(calls.some((c) => c.url.includes('slippageBps=50'))).toBe(true);
  });

  it('两个源都无有效 outAmount 时抛稳定 code（带上游错误细节，不返回假报价）', async () => {
    const { fetchJson } = fakeFetch([
      ['/quote?', () => ({ error: 'No routes found' })],
      ['/compute/swap-base-in', () => ({ success: false })]
    ]);
    await expect(
      quoteSolanaSwap({ inputMint: SOL, outputMint: USDC, amountRaw: '1000', fetchJson, raceOptions: FAST_RACE })
    ).rejects.toMatchObject({ code: 'SOLANA_DEX_QUOTE_UNAVAILABLE', detail: 'No routes found' });
  });

  it('非法金额/缺少 mint 在本地直接拒绝，不发起任何请求', async () => {
    const { fetchJson, calls } = fakeFetch([['/', () => ({})]]);
    await expect(quoteSolanaSwap({ inputMint: SOL, outputMint: USDC, amountRaw: '0', fetchJson })).rejects.toMatchObject({
      code: 'SOLANA_DEX_AMOUNT_INVALID'
    });
    await expect(quoteSolanaSwap({ inputMint: '', outputMint: USDC, amountRaw: '10', fetchJson })).rejects.toMatchObject({
      code: 'SOLANA_DEX_MINT_REQUIRED'
    });
    expect(calls).toHaveLength(0);
    expect(new SolanaDexError('X', 'x')).toBeInstanceOf(Error);
  });
});

describe('Solana DEX 交易构建', () => {
  it('Raydium 交易构建会按 mint 归属派生 input/output ATA 并回传 base64 交易', async () => {
    const { fetchJson, calls } = fakeFetch([
      [
        '/transaction/swap-base-in',
        () => ({ success: true, data: [{ transaction: 'BASE64_RAY_TX' }] })
      ]
    ]);
    const runRpc = vi.fn(async (method, params) => {
      expect(method).toBe('getAccountInfo');
      return { value: { owner: params[0] === USDC ? SOLANA_TOKEN_2022_PROGRAM_ID : SOLANA_TOKEN_PROGRAM_ID } };
    });
    const tx = await buildRaydiumSwapTransaction({
      quote: {
        inputMint: SOL,
        outputMint: USDC,
        inAmount: '100',
        outAmount: '200',
        _raydiumRawResponse: { success: true, data: { outputAmount: '200' } }
      },
      owner: OWNER,
      runRpc,
      fetchJson
    });
    expect(tx).toBe('BASE64_RAY_TX');
    const body = JSON.parse(calls[0].init.body);
    expect(body.wallet).toBe(OWNER);
    expect(body.wrapSol).toBe(true); // SOL 作为输入需要 wrap
    expect(body.unwrapSol).toBe(false);
    expect(body.computeUnitPriceMicroLamports).toBe('100000');
    // wSOL 输入不传 inputAccount；USDC 输出必须带派生出来的 ATA
    expect(body.inputAccount).toBeUndefined();
    expect(body.outputAccount).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    const expectedAta = await resolveOwnedTokenAccountAddress({ owner: OWNER, mint: USDC, tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID });
    expect(body.outputAccount).toBe(expectedAta);
  });

  it('Raydium 构建失败（success=false）返回 null，由调用方回退 Jupiter', async () => {
    const { fetchJson } = fakeFetch([['/transaction/swap-base-in', () => ({ success: false, data: [] })]]);
    const tx = await buildRaydiumSwapTransaction({
      quote: { inputMint: SOL, outputMint: USDC, _raydiumRawResponse: { success: true } },
      owner: OWNER,
      runRpc: vi.fn(async () => ({ value: { owner: SOLANA_TOKEN_PROGRAM_ID } })),
      fetchJson
    });
    expect(tx).toBeNull();
  });

  it('Jupiter 交易请求体包含用户公钥与 wrap 开关，无 feeAccount 时不传该字段', async () => {
    const { fetchJson, calls } = fakeFetch([['/swap', () => ({ swapTransaction: 'JUP_TX' })]]);
    const res = await buildJupiterSwapTransaction({
      quote: { inputMint: SOL, outAmount: '5' },
      owner: OWNER,
      wrapAndUnwrapSol: true,
      fetchJson
    });
    expect(res.swapTransaction).toBe('JUP_TX');
    const body = JSON.parse(calls[0].init.body);
    expect(body.userPublicKey).toBe(OWNER);
    expect(body.wrapAndUnwrapSol).toBe(true);
    expect(body.feeAccount).toBeUndefined();
  });
});

describe('Solana 确认轮询与广播', () => {
  it('pending → confirmed 时返回真实状态对象', async () => {
    const responses = [
      { value: [{ confirmationStatus: 'processed', err: null }] },
      { value: [{ confirmationStatus: 'confirmed', err: null }] }
    ];
    let clock = 0;
    const verdict = await awaitSolanaSignatureStatus({
      runRpc: vi.fn(async () => responses.shift()),
      signature: 'SIG1',
      timeoutMs: 10_000,
      intervalMs: 1500,
      sleep: async (ms) => { clock += ms; },
      now: () => clock
    });
    expect(verdict.state).toBe('confirmed');
  });

  it('超时返回 null（不当成成功）', async () => {
    let clock = 0;
    const verdict = await awaitSolanaSignatureStatus({
      runRpc: vi.fn(async () => ({ value: [] })),
      signature: 'SIG2',
      timeoutMs: 3000,
      intervalMs: 1500,
      sleep: async (ms) => { clock += ms; },
      now: () => clock
    });
    expect(verdict).toBeNull();
  });

  it('链上 err 抛 SOLANA_TX_FAILED 并携带 txHash', async () => {
    await expect(
      awaitSolanaSignatureStatus({
        runRpc: vi.fn(async () => ({ value: [{ confirmationStatus: 'confirmed', err: { InstructionError: [0, 'Custom'] } }] })),
        signature: 'FAILED_SIG',
        timeoutMs: 5000
      })
    ).rejects.toMatchObject({ code: 'SOLANA_TX_FAILED', txHash: 'FAILED_SIG' });
  });

  it('sendTransaction 返回空签名 → SOLANA_TX_HASH_MISSING（稳定 code，绝不假成功）', async () => {
    await expect(
      broadcastAndConfirmSolanaTransaction({ runRpc: vi.fn(async () => ''), signedBase64: 'AAA' })
    ).rejects.toMatchObject({ code: 'SOLANA_TX_HASH_MISSING' });
    expect(new SolanaRpcTxError('X', 'x')).toBeInstanceOf(Error);
  });

  it('广播异常 → SOLANA_BROADCAST_FAILED；未确认 → SOLANA_CONFIRM_TIMEOUT（带 txHash）', async () => {
    await expect(
      broadcastAndConfirmSolanaTransaction({
        runRpc: vi.fn(async () => { throw new Error('rpc down'); }),
        signedBase64: 'AAA'
      })
    ).rejects.toMatchObject({ code: 'SOLANA_BROADCAST_FAILED' });

    let clock = 0;
    const seen = [];
    const runRpc = vi.fn(async (method) => {
      seen.push(method);
      if (method === 'sendTransaction') return 'TX_PENDING';
      return { value: [] };
    });
    await expect(
      broadcastAndConfirmSolanaTransaction({
        runRpc,
        signedBase64: 'AAA',
        confirmTimeoutMs: 2000,
        intervalMs: 1000,
        sleep: async (ms) => { clock += ms; }
      })
    ).rejects.toMatchObject({ code: 'SOLANA_CONFIRM_TIMEOUT', txHash: 'TX_PENDING' });
    expect(seen[0]).toBe('sendTransaction');
  });
});

describe('Solana 租金回收：扫描 / 分批 / 汇总', () => {
  it('两个 token program 的请求都失败时抛 SOLANA_RENT_SCAN_FAILED（不是“没有可回收账户”）', async () => {
    await expect(
      scanReclaimableTokenAccounts({ runRpc: vi.fn(async () => { throw new Error('429'); }), owner: OWNER })
    ).rejects.toMatchObject({ code: 'SOLANA_RENT_SCAN_FAILED' });
    expect(new SolanaRentError('X', 'x')).toBeInstanceOf(Error);
  });

  it('空账户被分类为 empty，粉尘账户按价格判定，汇总金额可复算', async () => {
    const emptyAccount = {
      pubkey: 'EmptyAta1111111111111111111111111111111111',
      account: {
        lamports: 2039280,
        owner: SOLANA_TOKEN_PROGRAM_ID,
        data: { parsed: { info: { mint: USDC, tokenAmount: { amount: '0', decimals: 6 } } } }
      }
    };
    const dustAccount = {
      pubkey: 'DustAta11111111111111111111111111111111111',
      account: {
        lamports: 2039280,
        owner: SOLANA_TOKEN_PROGRAM_ID,
        data: { parsed: { info: { mint: SOL, tokenAmount: { amount: '1', decimals: 9 } } } }
      }
    };
    const runRpc = vi.fn(async (method, params) => ({
      value: params[1] && params[1].programId === SOLANA_TOKEN_PROGRAM_ID ? [emptyAccount, dustAccount] : []
    }));
    const summary = await scanReclaimableTokenAccounts({
      runRpc,
      owner: OWNER,
      priceResolver: (mint) => (mint === SOL ? 100 : 1),
      toUiAmount: (raw, decimals) => Number(raw) / 10 ** decimals
    });
    expect(summary.emptyCount).toBe(1);
    expect(summary.dustCount).toBe(1);
    expect(summary.totalReclaimableSol).toBeCloseTo(0.00203928 * 2, 9);
  });

  it('17 个账户按 8 个一批切成 3 批，顺序稳定且非法条目被剔除', () => {
    const accounts = Array.from({ length: 17 }, (_, i) => ({ ataAddress: base58Encode(new Uint8Array(32).fill(i + 1)), mint: USDC, rawAmount: '0', rentSol: 0.002 }));
    const withJunk = [...accounts, null, { mint: USDC }, { ataAddress: 'x' }];
    const plan = planReclaimBatches(withJunk);
    expect(plan.list).toHaveLength(17);
    expect(plan.batchCount).toBe(3);
    expect(plan.batches.map((b) => b.length)).toEqual([8, 8, 1]);
    expect(plan.batches[0][0].ataAddress).toBe(accounts[0].ataAddress);
    expect(plan.batches[2][0].ataAddress).toBe(accounts[16].ataAddress);
  });

  it('回收汇总：销毁数只统计 rawAmount>0，空的 txHash 不进结果', () => {
    const summary = summarizeReclaimResult({
      accounts: [
        { ataAddress: 'a', mint: USDC, rawAmount: '0', rentSol: 0.001 },
        { ataAddress: 'b', mint: USDC, rawAmount: '5', rentSol: 0.002 }
      ],
      txHashes: ['HASH1', '', null]
    });
    expect(summary.closedCount).toBe(2);
    expect(summary.burnedCount).toBe(1);
    expect(summary.reclaimedSol).toBeCloseTo(0.003, 9);
    expect(summary.txHashes).toEqual(['HASH1']);
  });
});
