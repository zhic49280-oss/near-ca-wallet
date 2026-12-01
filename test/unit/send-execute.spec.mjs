// Domain · Send 执行编排、跨链路由/报价、确认摘要与回执（真实调用）。
import { describe, expect, it, vi } from 'vitest';
import {
  SEND_EXECUTION_ERRORS,
  SEND_DUPLICATE_WINDOW_MS,
  buildSendIntentKey,
  createSendExecutionGuard,
  hasBlockingMultiStageSend,
  selectSendSigningMode,
  buildSendExecutionPlan,
  classifySendFailure,
  shouldDeferStaleNativeGasCheck
} from '../../src/domain/send/execute.mjs';
import {
  resolveOneClickAssetId,
  isOneClickSendAsset,
  resolveDestinationSendAsset
} from '../../src/domain/send/route.mjs';
import {
  SEND_CROSS_QUOTE_TTL_MS,
  buildSendCrossQuoteKey,
  isSendCrossQuoteFresh,
  resolveSendCrossAppFeeBps,
  planSendCrossQuoteRequest
} from '../../src/domain/send/cross-quote.mjs';
import { buildSendPreviewPlan } from '../../src/domain/send/preview.mjs';
import {
  resolveSendReceiptExplorerUrl,
  buildSendReceiptModel,
  buildSendFormResetPlan
} from '../../src/domain/send/receipt.mjs';

const EVM_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];
const t = (zh) => zh;

describe('createSendExecutionGuard', () => {
  it('blocks re-entry while a send is in flight and releases on finish', () => {
    let clock = 1_000;
    const guard = createSendExecutionGuard({ now: () => clock });
    expect(guard.begin({ walletId: 'w', chain: 'near', recipient: 'bob.near', amount: '1' }).ok).toBe(true);
    const second = guard.begin({ walletId: 'w', chain: 'near', recipient: 'bob.near', amount: '1' });
    expect(second.ok).toBe(false);
    expect(second.code).toBe(SEND_EXECUTION_ERRORS.IN_FLIGHT);
    guard.finish({ ok: true });
    expect(guard.isBusy()).toBe(false);
  });

  it('rejects a duplicate identical intent inside the window and allows it after', () => {
    let clock = 10_000;
    const guard = createSendExecutionGuard({ now: () => clock });
    guard.begin({ walletId: 'w', chain: 'near', recipient: 'bob.near', amount: '1' });
    guard.finish({ ok: true });

    const dup = guard.begin({ walletId: 'w', chain: 'near', recipient: 'bob.near', amount: '1' });
    expect(dup.ok).toBe(false);
    expect(dup.code).toBe(SEND_EXECUTION_ERRORS.DUPLICATE_SUBMIT);

    // 不同金额仍是新意图
    expect(guard.begin({ walletId: 'w', chain: 'near', recipient: 'bob.near', amount: '2' }).ok).toBe(true);
    guard.finish({ ok: false });

    clock += SEND_DUPLICATE_WINDOW_MS + 1;
    expect(guard.begin({ walletId: 'w', chain: 'near', recipient: 'bob.near', amount: '1' }).ok).toBe(true);
  });

  it('does not remember failed intents as duplicates', () => {
    const guard = createSendExecutionGuard({ now: () => 5_000 });
    guard.begin({ walletId: 'w', chain: 'sol', recipient: 'addr', amount: '0.1' });
    guard.finish({ ok: false });
    expect(guard.begin({ walletId: 'w', chain: 'sol', recipient: 'addr', amount: '0.1' }).ok).toBe(true);
  });

  it('builds deterministic intent keys', () => {
    expect(buildSendIntentKey({ walletId: 'w1', chain: 'near', assetId: 'a', recipient: 'b.near', amount: '1' }))
      .toBe('w1|near|a|b.near|1');
    expect(buildSendIntentKey({})).toBe('||||');
  });
});

describe('hasBlockingMultiStageSend', () => {
  const pendingOrder = {
    walletId: 'w', status: 'PENDING_BASE_BRIDGE', followUpBridgeOut: true, followUpExecuted: false
  };
  it('blocks when the same wallet still has a pending follow-up stage', () => {
    expect(hasBlockingMultiStageSend({ order: pendingOrder, walletId: 'w', hasPendingFollowUp: () => true })).toBe(true);
  });
  it('ignores other wallets, finished stages and executed follow-ups', () => {
    expect(hasBlockingMultiStageSend({ order: pendingOrder, walletId: 'other', hasPendingFollowUp: () => true })).toBe(false);
    expect(hasBlockingMultiStageSend({ order: { ...pendingOrder, status: 'SUCCESS' }, walletId: 'w', hasPendingFollowUp: () => true })).toBe(false);
    expect(hasBlockingMultiStageSend({ order: { ...pendingOrder, followUpExecuted: true }, walletId: 'w', hasPendingFollowUp: () => true })).toBe(false);
    expect(hasBlockingMultiStageSend({ order: { ...pendingOrder, status: 'FAILED' }, walletId: 'w', hasPendingFollowUp: () => true })).toBe(false);
    expect(hasBlockingMultiStageSend({ order: null, walletId: 'w' })).toBe(false);
  });
  it('treats an explicitly failed follow-up as blocking even before status flips', () => {
    expect(hasBlockingMultiStageSend({ order: { ...pendingOrder, followUpFailed: true }, walletId: 'w', hasPendingFollowUp: () => true })).toBe(true);
  });
});

describe('执行计划与签名方式', () => {
  it('selects local / mpc / none without ever seeing a private key', () => {
    expect(selectSendSigningMode({ hasLocalKey: true, hasMpcSigner: true })).toBe('local');
    expect(selectSendSigningMode({ hasLocalKey: false, hasMpcSigner: true })).toBe('mpc');
    expect(selectSendSigningMode({})).toBe('');
  });

  it('plans a single origin stage for same-chain and two stages for cross-chain', () => {
    const same = buildSendExecutionPlan({ asset: { blockchain: 'near' }, isSameChain: true, hasLocalKey: true });
    expect(same.stageOrder).toEqual(['origin']);
    expect(same.destinationRole).toBe('recipient');
    expect(same.requiresEthers).toBe(false);
    expect(same.canExecute).toBe(true);

    const cross = buildSendExecutionPlan({ asset: { blockchain: 'base' }, isSameChain: false, isEvmOrigin: true, hasMpcSigner: true });
    expect(cross.stageOrder).toEqual(['origin', 'settle']);
    expect(cross.destinationRole).toBe('depositAddress');
    expect(cross.requiresEthers).toBe(true);
    expect(cross.signerMode).toBe('mpc');
  });

  it('fails closed when no signing capability exists', () => {
    const plan = buildSendExecutionPlan({ asset: { blockchain: 'near' }, isSameChain: true });
    expect(plan.canExecute).toBe(false);
    expect(plan.signerMode).toBe('');
  });

  it('classifies deterministic rejections vs retryable failures', () => {
    const deterministic = classifySendFailure({ error: Object.assign(new Error('x'), { code: 'SEND_BALANCE_INSUFFICIENT' }) });
    expect(deterministic).toMatchObject({ retryable: false, code: 'SEND_BALANCE_INSUFFICIENT', closeTxFlow: true });
    const network = classifySendFailure({ error: new Error('HTTP 502 bad gateway'), stage: 'settle' });
    expect(network).toMatchObject({ retryable: true, aborted: false, stage: 'settle', code: 'SEND_FAILED' });
    const rejected = classifySendFailure({ error: new Error('User rejected the request') });
    expect(rejected.retryable).toBe(false);
    expect(rejected.aborted).toBe(true);
  });

  it('defers the stale gas check only for native Max sweeps or a same-key live cache', () => {
    const cacheKey = 'w:near:transfer';
    expect(shouldDeferStaleNativeGasCheck({ isNative: true, isMaxSweep: true })).toBe(true);
    expect(shouldDeferStaleNativeGasCheck({ isNative: true, liveGas: { key: cacheKey, data: {} }, cacheKey })).toBe(true);
    expect(shouldDeferStaleNativeGasCheck({ isNative: true, liveGas: { key: 'other', data: {} }, cacheKey })).toBe(false);
    expect(shouldDeferStaleNativeGasCheck({ isNative: false, isMaxSweep: true })).toBe(false);
  });
});

describe('1Click 路由资产解析', () => {
  const intents = {
    resolveOneClickAssetId: (tok) => tok.assetId || ''
  };

  it('accepts only 1Click-shaped asset ids', () => {
    expect(resolveOneClickAssetId({ assetId: 'nep141:usdc.omft.near' }, 'near', intents)).toBe('nep141:usdc.omft.near');
    expect(resolveOneClickAssetId({ assetId: '1cs_v1:near:nep141:prl.omft.near' }, 'near', intents)).toBe('1cs_v1:near:nep141:prl.omft.near');
    expect(resolveOneClickAssetId({ assetId: '0xdeadbeef' }, 'eth', intents)).toBe('');
    expect(resolveOneClickAssetId(null, 'near', intents)).toBe('');
  });

  it('rejects arc/hype and honours the live 1Click catalogue', () => {
    expect(isOneClickSendAsset({ assetId: 'nep141:x', blockchain: 'arc' }, 'arc', { intents })).toBe(false);
    expect(isOneClickSendAsset({ assetId: 'nep141:x', blockchain: 'hype' }, 'hype', { intents })).toBe(false);
    const live = [{ assetId: 'nep141:usdc.omft.near' }];
    expect(isOneClickSendAsset({ assetId: 'nep141:usdc.omft.near', blockchain: 'near' }, 'near', { intents, cachedDefuseTokens: live })).toBe(true);
    expect(isOneClickSendAsset({ assetId: 'nep141:usdt.omft.near', blockchain: 'near' }, 'near', { intents, cachedDefuseTokens: live })).toBe(false);
  });

  it('resolves the destination asset, including PRL/QTC special cases', () => {
    expect(resolveDestinationSendAsset({ symbol: 'PRL', detectedNet: 'near', intents })).toMatchObject({
      assetId: '1cs_v1:near:nep141:prl.omft.near', blockchain: 'near', symbol: 'PRL', decimals: 8
    });
    expect(resolveDestinationSendAsset({ symbol: 'QTC', detectedNet: 'near', intents })).toMatchObject({ symbol: 'QTC', decimals: 12 });
    expect(resolveDestinationSendAsset({ symbol: 'USDC', detectedNet: 'arc', intents })).toBe(null);
    expect(resolveDestinationSendAsset({ symbol: 'USDC', detectedNet: 'hype', intents })).toBe(null);
  });

  it('finds a core token on the requested EVM chain and never guesses an unknown one', () => {
    const core = [
      { blockchain: 'base', symbol: 'USDC', assetId: 'nep141:usdc.base', decimals: 6 },
      { blockchain: 'eth', symbol: 'USDC', assetId: 'nep141:usdc.eth', decimals: 6 }
    ];
    const base = resolveDestinationSendAsset({
      symbol: 'usdc', detectedNet: 'evm', evmChainKeys: EVM_KEYS, preferredEvmChain: 'base', coreTokens: core, intents
    });
    expect(base).toMatchObject({ blockchain: 'base', assetId: 'nep141:usdc.base' });
    const ethDefault = resolveDestinationSendAsset({
      symbol: 'USDC', detectedNet: 'evm', evmChainKeys: EVM_KEYS, preferredEvmChain: 'unknown', coreTokens: core, intents
    });
    expect(ethDefault.blockchain).toBe('eth');
    expect(resolveDestinationSendAsset({ symbol: 'BONK', detectedNet: 'base', coreTokens: core, intents })).toBe(null);
  });

  it('falls back to the live 1Click catalogue before the swap catalogue', () => {
    const cachedDefuseTokens = [{ assetId: 'nep141:bonk.omft.near', blockchain: 'sol', symbol: 'BONK', decimals: 5 }];
    const hit = resolveDestinationSendAsset({ symbol: 'BONK', detectedNet: 'sol', cachedDefuseTokens, swapCatalog: [], intents });
    expect(hit).toMatchObject({ symbol: 'BONK', decimals: 5 });
  });
});

describe('跨链报价计划', () => {
  const intents = {
    toBaseUnits: (amt, dec) => {
      const [whole, fracRaw = ''] = String(amt).split('.');
      const frac = (fracRaw + '0'.repeat(dec)).slice(0, dec);
      const raw = BigInt(whole || '0') * 10n ** BigInt(dec) + BigInt(frac || '0');
      return raw > 0n ? raw.toString() : null;
    }
  };
  const asset = { assetId: 'nep141:wrap.near', blockchain: 'near', symbol: 'NEAR', decimals: 24 };
  const destAsset = { assetId: '1cs_v1:sol:nep141:sol.omft.near', blockchain: 'sol', symbol: 'SOL', decimals: 9 };

  it('builds identical dry / real requests differing only by dry flag', () => {
    const dry = planSendCrossQuoteRequest({ asset, destAsset, rawAmountStr: '1.5', recipient: 'addr', refundTo: 'alice.near', decimals: 24, appFeeBps: 25, dry: true, intents });
    const real = planSendCrossQuoteRequest({ asset, destAsset, rawAmountStr: '1.5', recipient: 'addr', refundTo: 'alice.near', decimals: 24, appFeeBps: 25, dry: false, intents });
    expect(dry.request).toMatchObject({
      originAsset: 'nep141:wrap.near',
      destinationAsset: '1cs_v1:sol:nep141:sol.omft.near',
      amountRaw: '1500000000000000000000000',
      slippageBps: 100,
      recipient: 'addr',
      refundTo: 'alice.near',
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      appFeeBps: 25,
      dry: true
    });
    expect({ ...dry.request, dry: 'X' }).toEqual({ ...real.request, dry: 'X' });
    expect(dry.key).toBe(real.key);
  });

  it('refuses to build a request for zero/invalid amounts or missing parties', () => {
    expect(planSendCrossQuoteRequest({ asset, destAsset, rawAmountStr: '0', recipient: 'a', intents })).toBe(null);
    expect(planSendCrossQuoteRequest({ asset, destAsset, rawAmountStr: '1', recipient: '', intents })).toBe(null);
    expect(planSendCrossQuoteRequest({ asset, destAsset: null, rawAmountStr: '1', recipient: 'a', intents })).toBe(null);
  });

  it('keys and freshness follow the 15s TTL', () => {
    const key = buildSendCrossQuoteKey({ walletId: 'w', originAssetId: 'a', destinationAssetId: 'b', amountRaw: '1', recipient: 'r' });
    expect(key).toBe('w|a|b|1|r');
    expect(isSendCrossQuoteFresh({ cached: { key, ts: 1_000, quote: { ok: true } }, key, now: 1_000 + SEND_CROSS_QUOTE_TTL_MS - 1 })).toBe(true);
    expect(isSendCrossQuoteFresh({ cached: { key, ts: 1_000, quote: { ok: true } }, key, now: 1_000 + SEND_CROSS_QUOTE_TTL_MS })).toBe(false);
    expect(isSendCrossQuoteFresh({ cached: { key: 'other', ts: 1_000, quote: {} }, key, now: 1_100 })).toBe(false);
  });

  it('reads the app fee from config with a 25bps fallback', () => {
    expect(resolveSendCrossAppFeeBps({ SEND_CROSS_CHAIN_BPS: 40 })).toBe(40);
    expect(resolveSendCrossAppFeeBps({})).toBe(25);
    expect(resolveSendCrossAppFeeBps(null)).toBe(25);
  });
});

describe('确认摘要与回执', () => {
  const asset = { blockchain: 'near', symbol: 'NEAR', price: 4 };
  const ports = {
    t,
    chainName: (c) => ({ near: 'NEAR', sol: 'Solana', eth: 'Ethereum' }[c] || String(c).toUpperCase()),
    formatNum: (v) => String(v),
    formatUsd: (v) => `≈ $${Number(v).toFixed(2)}`,
    shortenAddress: (a) => `short(${a})`,
    symbolPrice: () => 0
  };

  it('builds a single-step same-chain confirmation', () => {
    const plan = buildSendPreviewPlan({ asset, exactAmountText: '0.5', amountNum: 0.5, recipient: 'bob.near', isSameChain: true }, ports);
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]).toMatchObject({ chain: 'near' });
    expect(plan.previewConfig).toMatchObject({
      subtitle: '0.5 NEAR',
      payAmountText: '0.5 NEAR',
      payUsdText: '≈ $2.00',
      receiveAmountText: '0.5 NEAR',
      recipientText: 'short(bob.near)',
      networkPath: 'NEAR',
      feeText: '由网络自动扣除'
    });
  });

  it('builds a two-step cross-chain confirmation using the quoted output', () => {
    const plan = buildSendPreviewPlan({
      asset,
      exactAmountText: '1',
      amountNum: 1,
      recipient: 'addr',
      isSameChain: false,
      detectedNet: 'sol',
      destAsset: { symbol: 'SOL' },
      crossQuote: { amountOutFormatted: '1.1' },
      gasPlan: { liveGas: { feeDisplay: '0.001 NEAR' } }
    }, ports);
    expect(plan.steps).toHaveLength(2);
    expect(plan.previewConfig.receiveAmountText).toBe('1.1 SOL');
    expect(plan.previewConfig.networkPath).toBe('NEAR → Solana');
    expect(plan.previewConfig.feeText).toBe('0.001 NEAR');
  });

  it('only exposes https explorer links and formats receipt rows', () => {
    expect(resolveSendReceiptExplorerUrl({ rawUrl: 'https://explorer.near.org/tx/abc', isValidHttpsUrl: (u) => u.startsWith('https://') })).toBe('https://explorer.near.org/tx/abc');
    expect(resolveSendReceiptExplorerUrl({ rawUrl: 'http://insecure', isValidHttpsUrl: (u) => u.startsWith('https://') })).toBe('');
    expect(resolveSendReceiptExplorerUrl({ rawUrl: 'https://x', isValidHttpsUrl: null })).toBe('');

    const model = buildSendReceiptModel(
      { chain: 'NEAR', symbol: 'NEAR', amount: 0.5, recipient: 'bob.near', txHash: 'HASH1234567890', statusText: 'OK', explorerUrl: 'https://x' },
      { formatAmount: (v, d) => Number(v).toFixed(Math.min(d, 6)), shortenAddress: (a, h = 6, t2 = 4) => `${a.slice(0, h)}…${a.slice(-t2)}` }
    );
    expect(model.rows.map((r) => r.key)).toEqual(['status', 'amount', 'recipient', 'txHash']);
    expect(model.rows[1].value).toBe('0.500000 NEAR');
    expect(model.rows[2].value).toBe('bob.ne…near');
    expect(model.rows[0].tone).toBe('emerald');
  });

  it('resets both the DOM fields and the persisted state fields', () => {
    expect(buildSendFormResetPlan()).toEqual({
      clearAmount: true,
      clearRecipient: true,
      clearCrossQuoteCache: true,
      clearMaxSweep: true,
      stateFields: ['recipient', 'amount', 'quote']
    });
  });
});
