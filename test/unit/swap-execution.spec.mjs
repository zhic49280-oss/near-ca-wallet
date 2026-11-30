import { describe, expect, it } from 'vitest';
import {
  SWAP_DEST_GAS_TTL_MS,
  computeNetSwapOutput,
  getSwapOrderStatusLabel,
  getTargetChainGasReserveInfo,
  hasPendingSwapFollowUp,
  resolveEffectiveSwapGasPlan,
  validateSwapNearGasRequirement
} from '../../src/domain/swap/execution.mjs';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const NEW_SPL = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const EXISTING_SPL = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const NEAR_TOK = { blockchain: 'near', symbol: 'NEAR', contractAddress: 'wrap.near' };
const SOL_NATIVE_TOK = { blockchain: 'sol', symbol: 'SOL', contractAddress: SOL_MINT };
const NEW_SPL_TOK = { blockchain: 'sol', symbol: 'BONK', contractAddress: NEW_SPL, decimals: 5 };
const EXISTING_SPL_TOK = { blockchain: 'sol', symbol: 'USDC', contractAddress: EXISTING_SPL, decimals: 6 };
const BASE_USDC_TOK = { blockchain: 'base', symbol: 'USDC', contractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 };
const BASE_ETH_TOK = { blockchain: 'base', symbol: 'ETH', contractAddress: '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE', decimals: 18 };
const POL_MATIC_TOK = { blockchain: 'pol', symbol: 'USDC', contractAddress: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6 };

const zhT = (zh) => zh;
const fromBaseUnits = (raw, decimals) => String(Number(raw) / 10 ** decimals);

const destDexQuote = (chain = 'sol') => ({
  compositeType: 'SMART_HUB_ROUTE',
  stages: [{ type: 'BRIDGE_OUT' }, { type: 'DEST_DEX', chain }]
});

const emptyWallet = () => ({ nativeBalances: { sol: 0, base: 0, pol: 0 }, splBalances: {}, solAtaMints: {} });
const fundedSolWallet = () => ({ nativeBalances: { sol: 0.05, base: 0.01, pol: 1 }, splBalances: {}, solAtaMints: {} });

describe('getTargetChainGasReserveInfo', () => {
  it('returns the neutral shape for missing arguments and native targets', () => {
    const neutral = {
      showSelector: false, chainKey: '', gasSymbol: '', isNewSolAta: false,
      currentGasBal: 0, recommendedReserve: 0, extraReserve: 0, selectedReserve: 0
    };
    expect(getTargetChainGasReserveInfo(null, NEAR_TOK, NEW_SPL_TOK)).toEqual(neutral);
    expect(getTargetChainGasReserveInfo(emptyWallet(), null, NEW_SPL_TOK)).toEqual(neutral);
    expect(getTargetChainGasReserveInfo(emptyWallet(), NEAR_TOK, SOL_NATIVE_TOK, 'auto', destDexQuote())).toEqual(neutral);
    expect(getTargetChainGasReserveInfo(emptyWallet(), NEAR_TOK, BASE_ETH_TOK, 'auto', destDexQuote('base'))).toEqual(neutral);
  });

  it('never guesses target gas without a resolved DEST_DEX stage', () => {
    expect(getTargetChainGasReserveInfo(emptyWallet(), NEAR_TOK, NEW_SPL_TOK, 'auto').showSelector).toBe(false);
    expect(getTargetChainGasReserveInfo(emptyWallet(), NEAR_TOK, BASE_USDC_TOK, 'auto', {
      compositeType: 'ONECLICK_DIRECT',
      stages: [{ type: 'ONECLICK' }]
    }).showSelector).toBe(false);
  });

  it('reserves ATA rent + gas for a new SPL token and gas only for an existing ATA', () => {
    const fresh = getTargetChainGasReserveInfo(emptyWallet(), NEAR_TOK, NEW_SPL_TOK, 'auto', destDexQuote());
    expect(fresh).toMatchObject({ showSelector: true, chainKey: 'sol', gasSymbol: 'SOL', isNewSolAta: true, recommendedReserve: 0.0035, selectedReserve: 0.0035 });

    // 无 solAtaMints 追踪表时退回 splBalances 判断：已持有该 SPL 即视为已有 ATA
    const heldWallet = { nativeBalances: { sol: 0 }, splBalances: { [EXISTING_SPL]: { formatted: 0 } } };
    const existing = getTargetChainGasReserveInfo(heldWallet, NEAR_TOK, EXISTING_SPL_TOK, 'auto', destDexQuote());
    expect(existing.isNewSolAta).toBe(false);
    expect(existing.recommendedReserve).toBe(0.001);

    // 有 solAtaMints 追踪表时以追踪表为准
    const trackedWallet = { nativeBalances: { sol: 0 }, solAtaMints: { [EXISTING_SPL]: 'ata-1' } };
    expect(getTargetChainGasReserveInfo(trackedWallet, NEAR_TOK, EXISTING_SPL_TOK, 'auto', destDexQuote()).isNewSolAta).toBe(false);
    expect(getTargetChainGasReserveInfo(trackedWallet, NEAR_TOK, NEW_SPL_TOK, 'auto', destDexQuote()).isNewSolAta).toBe(true);
  });

  it('normalizes reserve mode: only "extra" switches, anything else is auto', () => {
    expect(getTargetChainGasReserveInfo(emptyWallet(), NEAR_TOK, NEW_SPL_TOK, 'extra', destDexQuote()).selectedReserve).toBe(0.01);
    expect(getTargetChainGasReserveInfo(emptyWallet(), NEAR_TOK, NEW_SPL_TOK, 'none', destDexQuote()).selectedReserve).toBe(0.0035);
  });

  it('drops the auto reserve to zero once the target chain gas balance covers it', () => {
    const funded = getTargetChainGasReserveInfo(fundedSolWallet(), NEAR_TOK, NEW_SPL_TOK, 'auto', destDexQuote());
    expect(funded.recommendedReserve).toBe(0);
    expect(funded.selectedReserve).toBe(0);
    const fundedBase = getTargetChainGasReserveInfo(fundedSolWallet(), NEAR_TOK, BASE_USDC_TOK, 'auto', destDexQuote('base'));
    expect(fundedBase.selectedReserve).toBe(0);
  });

  it('keeps the requirement for zero and negative target-chain balances', () => {
    const zero = getTargetChainGasReserveInfo({ nativeBalances: { sol: 0 }, splBalances: {} }, NEAR_TOK, NEW_SPL_TOK, 'auto', destDexQuote());
    expect(zero.currentGasBal).toBe(0);
    expect(zero.selectedReserve).toBe(0.0035);

    const negative = getTargetChainGasReserveInfo({ nativeBalances: { sol: -0.5 }, splBalances: {} }, NEAR_TOK, NEW_SPL_TOK, 'auto', destDexQuote());
    expect(negative.currentGasBal).toBe(-0.5);
    expect(negative.selectedReserve).toBe(0.0035);
  });

  it('uses per-chain EVM defaults and extra reserves for cross-chain DEX targets', () => {
    const base = getTargetChainGasReserveInfo(emptyWallet(), NEAR_TOK, BASE_USDC_TOK, 'auto', destDexQuote('base'));
    expect(base.gasSymbol).toBe('ETH');
    expect(base.recommendedReserve).toBe(0.0003);
    expect(base.extraReserve).toBe(0.002);

    const pol = getTargetChainGasReserveInfo(emptyWallet(), NEAR_TOK, POL_MATIC_TOK, 'extra', destDexQuote('pol'));
    expect(pol.gasSymbol).toBe('POL');
    expect(pol.recommendedReserve).toBe(0.05);
    expect(pol.selectedReserve).toBe(0.2);
  });

  it('takes a fresh live DEST_DEX gas reading (ceil to 1e-6) and ignores stale/wrong-key cache', () => {
    const now = 1_000_000;
    const liveData = { isLive: true, gasReserve: 0.00246928 };
    const fresh = getTargetChainGasReserveInfo(emptyWallet(), NEAR_TOK, NEW_SPL_TOK, 'auto', destDexQuote(), {
      now: () => now,
      getDestDexLiveGas: () => ({ key: 'sol:1', ts: now - 1000, data: liveData })
    });
    expect(fresh.recommendedReserve).toBe(0.00247);
    expect(fresh.extraReserve).toBe(0.01);

    const stale = getTargetChainGasReserveInfo(emptyWallet(), NEAR_TOK, NEW_SPL_TOK, 'auto', destDexQuote(), {
      now: () => now,
      getDestDexLiveGas: () => ({ key: 'sol:1', ts: now - SWAP_DEST_GAS_TTL_MS - 1, data: liveData })
    });
    expect(stale.recommendedReserve).toBe(0.0035);

    const wrongKey = getTargetChainGasReserveInfo(emptyWallet(), NEAR_TOK, NEW_SPL_TOK, 'auto', destDexQuote(), {
      now: () => now,
      getDestDexLiveGas: () => ({ key: 'sol:0', ts: now, data: liveData })
    });
    expect(wrongKey.recommendedReserve).toBe(0.0035);
  });
});

describe('computeNetSwapOutput', () => {
  const deps = { fromBaseUnits };
  const selectorInfo = (selectedReserve, chainKey = 'sol') => ({ showSelector: true, selectedReserve, chainKey });

  it('returns zero net output for non-positive or unparsable gross output', () => {
    expect(computeNetSwapOutput(null, NEW_SPL_TOK, selectorInfo(0.01), null, deps)).toEqual({ netOutNum: 0, ratio: 1 });
    expect(computeNetSwapOutput({ amountOut: '0', amountOutFormatted: '0' }, NEW_SPL_TOK, selectorInfo(0.01), null, deps)).toEqual({ netOutNum: 0, ratio: 1 });
    expect(computeNetSwapOutput({ amountOut: '100' }, NEW_SPL_TOK, selectorInfo(0.01), -5, deps)).toEqual({ netOutNum: 0, ratio: 1 });
  });

  it('does not deduct anything when no reserve is selected', () => {
    const quote = { amountOutFormatted: '100', stages: [{ type: 'BRIDGE_OUT', expectedOut: '1000000000' }, { type: 'DEST_DEX' }] };
    expect(computeNetSwapOutput(quote, NEW_SPL_TOK, { showSelector: false, selectedReserve: 0 }, null, deps)).toEqual({ netOutNum: 100, ratio: 1 });
    expect(computeNetSwapOutput(quote, NEW_SPL_TOK, selectorInfo(0), null, deps)).toEqual({ netOutNum: 100, ratio: 1 });
  });

  it('scales gross output by the remaining bridge principal', () => {
    const quote = { amountOutFormatted: '100', stages: [{ type: 'BRIDGE_OUT', expectedOut: '1000000000' }, { type: 'DEST_DEX' }] };
    const { netOutNum, ratio } = computeNetSwapOutput(quote, NEW_SPL_TOK, selectorInfo(0.01), null, deps);
    expect(ratio).toBeCloseTo(0.99, 12);
    expect(netOutNum).toBeCloseTo(99, 9);
  });

  it('zeroes the output when the reserve eats the whole bridge principal', () => {
    const quote = { amountOutFormatted: '100', stages: [{ type: 'BRIDGE_OUT', expectedOut: '5000000' }, { type: 'DEST_DEX' }] };
    expect(computeNetSwapOutput(quote, NEW_SPL_TOK, selectorInfo(0.01), null, deps)).toEqual({ netOutNum: 0, ratio: 0 });
  });

  it('falls back to intermediaryRaw when DEST_DEX is the first stage', () => {
    const quote = { amountOutFormatted: '100', intermediaryRaw: '2000000000', stages: [{ type: 'DEST_DEX' }] };
    const { netOutNum, ratio } = computeNetSwapOutput(quote, NEW_SPL_TOK, selectorInfo(0.5), null, deps);
    expect(ratio).toBeCloseTo(0.75, 12);
    expect(netOutNum).toBeCloseTo(75, 9);
  });
});

describe('validateSwapNearGasRequirement', () => {
  const depsFor = (plan) => ({ resolveNearPlan: () => plan, t: zhT });

  it('passes through without a plan when wallet or tokens are missing', () => {
    expect(validateSwapNearGasRequirement({}, {})).toEqual({ ok: true, requiredNear: 0, availNearForGas: 0, needsNearHub: false, needsMpcSign: false });
  });

  it('throws the exact bilingual-ready message when NEAR gas is insufficient', () => {
    const deps = depsFor({ requiredNear: 0.02, availNearForGas: 0, needsNearHub: true, needsMpcSign: false });
    expect(() => validateSwapNearGasRequirement({ wallet: {}, fromToken: NEAR_TOK, toToken: NEW_SPL_TOK }, deps))
      .toThrow('NEAR 余额不足以支付中转/MPC Gas (需至少 0.02 NEAR，当前可用: 0.0000 NEAR)');
  });

  it('accepts an exact balance and reports the plan numbers', () => {
    const deps = depsFor({ requiredNear: 0.03, availNearForGas: 0.03, needsNearHub: true, needsMpcSign: true });
    expect(validateSwapNearGasRequirement({ wallet: {}, fromToken: NEAR_TOK, toToken: NEW_SPL_TOK }, deps))
      .toEqual({ ok: true, requiredNear: 0.03, availNearForGas: 0.03, needsNearHub: true, needsMpcSign: true });
  });

  it('never throws when no NEAR gas is required', () => {
    const deps = depsFor({ requiredNear: 0, availNearForGas: 0, needsNearHub: false, needsMpcSign: false });
    expect(() => validateSwapNearGasRequirement({ wallet: {}, fromToken: NEAR_TOK, toToken: SOL_NATIVE_TOK }, deps)).not.toThrow();
  });
});

describe('resolveEffectiveSwapGasPlan', () => {
  const deps = (overrides = {}) => ({
    fromBaseUnits,
    isNativeSwapToken: (tok) => Boolean(tok) && !tok.contractAddress,
    isSameChainContractSwap: (from, to) => Boolean(from && to && from.blockchain === to.blockchain && from.contractAddress && to.contractAddress),
    gasBuffers: { near: 0.02, eth: 0.0002 },
    buildLiveGasCacheKey: () => 'key:1',
    getFreshLiveGas: () => null,
    resolveNearPlan: () => ({ requiredNear: 0, exactFeeBaseUnits: null }),
    now: () => 0,
    getDestDexLiveGas: () => null,
    ...overrides
  });
  const nearNative = { blockchain: 'near', symbol: 'NEAR' };
  const nearSpl = { blockchain: 'near', symbol: 'PRL', contractAddress: 'prl.omft.near' };
  const solTransfer = { blockchain: 'sol', symbol: 'SOL' };
  const solSplIn = { blockchain: 'sol', symbol: 'USDC', contractAddress: EXISTING_SPL };
  const ethNative = { blockchain: 'eth', symbol: 'ETH' };

  it('returns no buffer for a non-native input token', () => {
    const plan = resolveEffectiveSwapGasPlan(emptyWallet(), nearSpl, NEAR_TOK, 'auto', null, deps());
    expect(plan.gasBuffer).toBeNull();
    expect(plan.exactFeeBaseUnits).toBeNull();
    // 同链 NEP-141 之间的兑换在旧逻辑里算 dex_swap（kind 与是否原生无关）
    expect(plan.kind).toBe('dex_swap');
    expect(plan.gasReserveInfo).toBeTruthy();
  });

  it('marks same-chain contract swaps as dex_swap', () => {
    const plan = resolveEffectiveSwapGasPlan(emptyWallet(), solSplIn, SOL_NATIVE_TOK, 'auto', null, deps({ isNativeSwapToken: () => true }));
    expect(plan.kind).toBe('dex_swap');
  });

  it('uses SOL transfer and SOL dex fallbacks when no live gas is cached', () => {
    const transfer = resolveEffectiveSwapGasPlan(emptyWallet(), solTransfer, NEAR_TOK, 'auto', null, deps());
    expect(transfer.gasBuffer).toBe(0.000005);
    expect(transfer.exactFeeBaseUnits).toBe('5000');

    const dex = resolveEffectiveSwapGasPlan(emptyWallet(), solSplIn, SOL_NATIVE_TOK, 'auto', null, deps({ isNativeSwapToken: () => true }));
    expect(dex.gasBuffer).toBe(0.0015);
    expect(dex.exactFeeBaseUnits).toBe('1500000');
  });

  it('prefers live gas, rejects negative live gas, and falls back to chain buffers', () => {
    const live = resolveEffectiveSwapGasPlan(emptyWallet(), ethNative, NEAR_TOK, 'auto', null, deps({
      getFreshLiveGas: () => ({ gasReserve: 0.00042, exactFeeBaseUnits: '420000000000000' })
    }));
    expect(live.gasBuffer).toBe(0.00042);
    expect(live.exactFeeBaseUnits).toBe('420000000000000');

    const negative = resolveEffectiveSwapGasPlan(emptyWallet(), ethNative, NEAR_TOK, 'auto', null, deps({
      getFreshLiveGas: () => ({ gasReserve: -1 })
    }));
    expect(negative.gasBuffer).toBe(0.0002);
  });

  it('raises the NEAR buffer to the hub/MPC requirement and keeps the exact fee units', () => {
    const plan = resolveEffectiveSwapGasPlan(emptyWallet(), nearNative, NEW_SPL_TOK, 'auto', null, deps({
      resolveNearPlan: () => ({ requiredNear: 0.03, exactFeeBaseUnits: '123456789012345678901234' })
    }));
    expect(plan.gasBuffer).toBe(0.03);
    expect(plan.exactFeeBaseUnits).toBe('123456789012345678901234');
  });

  it('falls back to the NEAR buffer when the hub requirement is zero', () => {
    const plan = resolveEffectiveSwapGasPlan(emptyWallet(), nearNative, NEAR_TOK, 'auto', null, deps());
    expect(plan.gasBuffer).toBe(0.02);
  });

  it('lets a SOL ATA gas reserve dominate the SOL buffer and clears the exact fee units', () => {
    const plan = resolveEffectiveSwapGasPlan(emptyWallet(), solTransfer, NEW_SPL_TOK, 'extra', destDexQuote(), deps());
    expect(plan.gasReserveInfo.selectedReserve).toBe(0.01);
    expect(plan.gasBuffer).toBe(0.01);
    expect(plan.exactFeeBaseUnits).toBeNull();
  });
});

describe('getSwapOrderStatusLabel', () => {
  const cases = {
    PENDING_DEPOSIT: '等待源链充值',
    PENDING_ARC_BRIDGE: 'Arc 跨链桥接中',
    PENDING_BASE_BRIDGE: 'Base 跨链桥接中',
    PROCESSING: '跨链处理中',
    SUCCESS: '已完成',
    COMPLETED: '已完成',
    FAILED: '失败',
    REFUNDED: '已退款'
  };

  it('maps every known status and is case-insensitive', () => {
    for (const [status, label] of Object.entries(cases)) {
      expect(getSwapOrderStatusLabel(status, zhT)).toBe(label);
      expect(getSwapOrderStatusLabel(status.toLowerCase(), zhT)).toBe(label);
    }
  });

  it('passes unknown statuses through and defaults to the raw PENDING fallback', () => {
    expect(getSwapOrderStatusLabel('WEIRD_STATE', zhT)).toBe('WEIRD_STATE');
    // 旧行为：空状态在映射表里没有 PENDING 词条，回落成原始字符串 'PENDING'
    expect(getSwapOrderStatusLabel('', zhT)).toBe('PENDING');
    expect(getSwapOrderStatusLabel(null, zhT)).toBe('PENDING');
  });
});

describe('hasPendingSwapFollowUp', () => {
  const flags = [
    'followUpConfidentialSwap', 'followUpRefSwap', 'followUpDclSwap', 'followUpBridgeOut',
    'followUpSolBridgeOut', 'followUpSolDexSwap', 'followUpEvmDexSwap', 'followUpArcRelay',
    'followUpArcDexSwap', 'followUpBaseOneClick'
  ];

  it('is false for missing or already executed orders', () => {
    expect(hasPendingSwapFollowUp(null)).toBe(false);
    expect(hasPendingSwapFollowUp(undefined)).toBe(false);
    expect(hasPendingSwapFollowUp({ followUpExecuted: true, followUpSolDexSwap: true })).toBe(false);
  });

  it('is false when no follow-up flag is set', () => {
    expect(hasPendingSwapFollowUp({})).toBe(false);
    expect(hasPendingSwapFollowUp({ status: 'PROCESSING', followUpExecuted: false })).toBe(false);
  });

  it('detects every follow-up stage flag', () => {
    for (const flag of flags) {
      expect(hasPendingSwapFollowUp({ [flag]: true })).toBe(true);
    }
    expect(flags).toHaveLength(10);
  });
});
