// 真实行为测试：Send 可用余额/最大可花/实时 Gas 预取/执行编排/地址视图/共享守卫。
import { describe, it, expect, beforeEach } from 'vitest';
import {
  buildSendAvailabilityView,
  evaluateSendAmountHintView,
  planSendMaxAmount,
  resolveSendMaxAmount,
  planSendLiveGasPrefetch,
  runSendLiveGasPrefetch,
  resolveWalletSendGasPlan
} from '../../src/domain/send/availability.mjs';
import {
  SEND_FLOW_CODES,
  SEND_CROSS_ORDER_STATUS,
  buildSendFlowPorts,
  runUnifiedSendFlow
} from '../../src/domain/send/flow.mjs';
import { checkSendRecipientAddress } from '../../src/domain/send/input.mjs';
import { resolveSendRecipientUi } from '../../src/domain/send/sheet.mjs';
import { resolveSendLiveGasForSign } from '../../src/domain/send/gas-reconcile.mjs';
import { getSendExecutionGuard, resetSendExecutionGuard } from '../../src/domain/send/execute.mjs';

const NEAR_ASSET = {
  key: 'near|nep141:wrap.near|',
  symbol: 'NEAR',
  symbolKey: 'NEAR',
  blockchain: 'near',
  assetId: 'nep141:wrap.near',
  decimals: 24,
  kind: 'native'
};

const USDC_ERC20 = {
  key: 'eth|nep141:eth-usdc|0xA0b8',
  symbol: 'USDC',
  symbolKey: 'USDC',
  blockchain: 'eth',
  assetId: 'nep141:eth-usdc',
  contractAddress: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  decimals: 6,
  kind: 'token'
};

describe('send availability & gas prefetch', () => {
  it('buildSendAvailabilityView keeps null when syncing and formats effective available', () => {
    const syncing = buildSendAvailabilityView({ asset: NEAR_ASSET, avail: null, gasPlan: null });
    expect(syncing.available).toBeNull();
    expect(syncing.availableEffective).toBeNull();
    expect(syncing.availableText).toBe('--');

    const ready = buildSendAvailabilityView({
      asset: NEAR_ASSET,
      avail: 1.5,
      gasPlan: { isNative: true, gasBuffer: 0.01, liveGas: null },
      formatBalance: (v) => Number(v).toFixed(4)
    });
    expect(ready.availableEffective).toBe(1.5);
    expect(ready.availableText).toBe('1.5000');
  });

  it('evaluateSendAmountHintView honors formatBalance fallback for gas text', () => {
    const hint = evaluateSendAmountHintView({
      asset: NEAR_ASSET,
      amountStr: '1.0',
      avail: 1.0,
      gasPlan: { isNative: true, gasBuffer: 0.01, liveGas: null },
      t: (zh) => zh,
      formatBalance: (v) => Number(v).toFixed(6)
    });
    expect(hint.showFix).toBe(true);
    expect(hint.text).toContain('0.010000 NEAR');
    expect(hint.text).toContain('0.99 NEAR');
  });

  it('planSendMaxAmount & resolveSendMaxAmount handle syncing, native gas deduction, and non-native raw units', async () => {
    expect(planSendMaxAmount({ asset: NEAR_ASSET, bal: null }).code).toBe('SEND_BALANCE_SYNCING');
    expect(planSendMaxAmount({ asset: NEAR_ASSET, bal: 0 }).code).toBe('SEND_BALANCE_EMPTY');

    const nativeMax = planSendMaxAmount({
      asset: NEAR_ASSET,
      bal: 1.0,
      gasPlan: { isNative: true, gasBuffer: 0.002, liveGas: null }
    });
    expect(nativeMax).toEqual({ ok: true, code: '', amountStr: '0.998' });

    const tokenMax = await resolveSendMaxAmount({
      asset: USDC_ERC20,
      bal: 50,
      deps: {
        contracts: { fromBaseUnits: (raw, dec) => String(Number(raw) / 10 ** dec) },
        readRawUnits: () => '50123456'
      }
    });
    expect(tokenMax).toEqual({ ok: true, code: '', amountStr: '50.123456' });

    const stale = await resolveSendMaxAmount({
      asset: NEAR_ASSET,
      bal: 1.0,
      deps: { prefetchLiveGas: async () => null },
      isStale: () => true
    });
    expect(stale.code).toBe('SEND_MAX_STALE');
  });

  it('runSendLiveGasPrefetch respects TTL cache and updates on fresh fetch', async () => {
    const now = Date.now();
    const wallet = { id: 'w1' };
    const stalePlan = planSendLiveGasPrefetch({ asset: NEAR_ASSET, wallet, liveGasCache: null, now });
    expect(stalePlan.shouldFetch).toBe(true);
    expect(stalePlan.cacheKey).toBe('w1:near:transfer');

    let cache = null;
    let updated = 0;
    const fetched = await runSendLiveGasPrefetch({
      asset: NEAR_ASSET,
      wallet,
      deps: {
        contracts: { estimateLiveNativeGasAsync: async () => ({ gasReserve: 0.003, isLive: true }) },
        readCache: () => cache,
        writeCache: (rec) => { cache = rec; },
        onUpdated: () => { updated += 1; }
      }
    });
    expect(fetched).toEqual({ gasReserve: 0.003, isLive: true });
    expect(cache.key).toBe('w1:near:transfer');
    expect(updated).toBe(1);

    const plan = resolveWalletSendGasPlan({ asset: NEAR_ASSET, wallet, liveGasCache: cache, buffers: { near: 0.01 } });
    expect(plan.gasBuffer).toBe(0.003);
  });
});

describe('send recipient UI & gas reconcile & shared guard', () => {
  beforeEach(() => resetSendExecutionGuard());

  it('checkSendRecipientAddress & resolveSendRecipientUi map empty/unrecognized/invalid/valid EVM', () => {
    const empty = resolveSendRecipientUi({ address: '   ' });
    expect(empty.empty).toBe(true);

    const unrec = checkSendRecipientAddress({
      address: 'bad',
      detectNetwork: () => '',
      t: (_zh, en) => en
    });
    expect(unrec).toEqual({ network: '', valid: false, code: 'SEND_RECIPIENT_UNRECOGNIZED', error: 'Unrecognized address format' });

    const badChecksum = checkSendRecipientAddress({
      address: '0xAb5801a7D398351b8bE11C439e05C5B3259aeC9b',
      detectNetwork: () => 'evm',
      validateAddress: () => ({ valid: false, error: 'Bad EIP-55 checksum' })
    });
    expect(badChecksum.valid).toBe(false);
    expect(badChecksum.error).toBe('Bad EIP-55 checksum');

    const evmOk = resolveSendRecipientUi({
      address: '0x000000000000000000000000000000000000dEaD',
      detectNetwork: () => 'evm',
      validateAddress: () => ({ valid: true }),
      chainMeta: (ck) => ({ name: ck === 'base' ? 'Base' : 'Ethereum' }),
      targetEvmChain: 'base',
      t: (_zh, en) => en
    });
    expect(evmOk.empty).toBe(false);
    expect(evmOk.valid).toBe(true);
    expect(evmOk.showEvmRow).toBe(true);
    expect(evmOk.text).toBe('Detected Network: Base (EVM)');
  });

  it('resolveSendLiveGasForSign enforces Solana rent exemption with gasBuffer', async () => {
    const solAsset = { blockchain: 'sol', symbol: 'SOL', decimals: 9, kind: 'native' };
    const res = await resolveSendLiveGasForSign({
      asset: solAsset,
      avail: 1.0,
      rawAmtStr: '0.9994',
      isNative: true,
      gasPlan: { isNative: true, gasBuffer: 0.0001, liveGas: null },
      ports: {
        describeError: (r) => r.code,
        resolveFeePlan: ({ amount, avail, gasBuffer }) => (
          amount + gasBuffer <= avail ? { mode: 'ok' } : { mode: 'insufficient_gas' }
        )
      }
    });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('SEND_SOL_RENT_EXEMPT');
  });

  it('getSendExecutionGuard returns singleton and resetSendExecutionGuard clears it', () => {
    const g1 = getSendExecutionGuard();
    const g2 = getSendExecutionGuard();
    expect(g1).toBe(g2);
    expect(g1.begin({ walletId: 'w1', chain: 'near', assetId: 'a', recipient: 'b.near', amount: '1' }).ok).toBe(true);
    expect(g2.isBusy()).toBe(true);
    resetSendExecutionGuard();
    const g3 = getSendExecutionGuard();
    expect(g3).not.toBe(g1);
    expect(g3.isBusy()).toBe(false);
  });
});

describe('runUnifiedSendFlow & buildSendFlowPorts', () => {
  it('blocks syncing balance locally before auth/dispatch', async () => {
    const toasts = [];
    let dispatched = 0;
    const res = await runUnifiedSendFlow({
      input: { wallet: { id: 'w1' }, asset: NEAR_ASSET, recipientText: 'bob.near', amountText: '1', avail: null },
      ports: {
        t: (_zh, en) => en,
        toast: (m) => toasts.push(m),
        dispatch: async () => { dispatched += 1; return { txHash: 'nope' }; }
      }
    });
    expect(res.ok).toBe(false);
    expect(res.code).toBe(SEND_FLOW_CODES.BALANCE_SYNCING);
    expect(dispatched).toBe(0);
    expect(toasts[0]).toMatch(/Balance syncing/i);
  });

  it('executes same-chain send end-to-end, records activity, resets form, and releases guard', async () => {
    const activities = [];
    const receipts = [];
    let resets = 0;
    let refreshes = 0;
    const busyStates = [];
    const guard = getSendExecutionGuard();
    guard.reset();

    const ports = buildSendFlowPorts({
      wallet: { id: 'w1', nearNamedAccount: 'alice.near', nativeBalances: { near: 2.0 } },
      asset: NEAR_ASSET,
      deps: {
        t: (_zh, en) => en,
        toast: () => {},
        describeError: (r) => r.code,
        friendlyError: (e) => e.message,
        shortenAddress: (s) => s.slice(0, 6),
        formatAmount: (v) => String(v),
        crypto: { detectAddressNetwork: () => 'near' },
        validateAddress: () => ({ valid: true }),
        contracts: { getNativeGasReserve: () => 0.01, resolveWalletChainBalance: () => 2.0 },
        resolveGasPlan: () => ({ isNative: true, gasBuffer: 0.01, liveGas: null }),
        authorize: async () => true,
        dispatch: async () => ({ txHash: 'near_tx_hash_123', fee: 0.001, netSent: 0.5 }),
        recordActivity: (item) => activities.push(item),
        showReceipt: (p) => receipts.push(p),
        resetForm: () => { resets += 1; },
        refreshBalances: () => { refreshes += 1; },
        setBusy: (b) => busyStates.push(b),
        guard
      }
    });

    const out = await runUnifiedSendFlow({
      input: {
        wallet: { id: 'w1', nearNamedAccount: 'alice.near', nativeBalances: { near: 2.0 } },
        asset: NEAR_ASSET,
        recipientText: 'bob.near',
        amountText: '0.5',
        avail: 2.0,
        evmChainKeys: ['eth'],
        targetEvmChain: 'eth'
      },
      ports
    });

    expect(out.ok).toBe(true);
    expect(out.kind).toBe('same_chain');
    expect(out.txHash).toBe('near_tx_hash_123');
    expect(activities).toHaveLength(1);
    expect(receipts).toHaveLength(1);
    expect(resets).toBe(1);
    expect(refreshes).toBe(1);
    expect(busyStates).toEqual([true, false]);
    expect(guard.isBusy()).toBe(false);
  });

  it('executes cross-chain send with dry + real quote, submits deposit hash, and writes PENDING_DEPOSIT order', async () => {
    const dryCalls = [];
    const orders = [];
    const deposits = [];
    const guard = getSendExecutionGuard();
    guard.reset();

    const destSolUsdc = { symbol: 'USDC', blockchain: 'sol', assetId: 'nep141:sol-usdc', decimals: 6 };
    const ports = buildSendFlowPorts({
      wallet: { id: 'w2', nearNamedAccount: 'alice.near', nativeBalances: { eth: 1.0 } },
      asset: USDC_ERC20,
      deps: {
        t: (_zh, en) => en,
        toast: () => {},
        describeError: (r) => r.code,
        friendlyError: (e) => e.message,
        shortenAddress: (s) => s.slice(0, 6),
        formatAmount: (v) => String(v),
        crypto: { detectAddressNetwork: () => 'sol' },
        validateAddress: () => ({ valid: true }),
        resolveDestAsset: () => destSolUsdc,
        contracts: { getNativeGasReserve: () => 0.005, resolveWalletChainBalance: () => 1.0 },
        resolveGasPlan: () => ({ isNative: false, gasBuffer: null, liveGas: null }),
        quoteCrossChain: async ({ dry }) => {
          dryCalls.push(dry);
          return {
            plan: { key: 'k1', request: {} },
            quote: { ok: true, depositAddress: '0xDeposit123', amountOut: '9950000', amountOutFormatted: '9.95' }
          };
        },
        authorize: async () => true,
        dispatch: async ({ toAddress }) => ({ txHash: toAddress === '0xDeposit123' ? '0xEthSent999' : '', fee: 0.002 }),
        submitDepositHash: async (p) => deposits.push(p),
        applyOrder: (o) => orders.push(o),
        guard
      }
    });

    const out = await runUnifiedSendFlow({
      input: {
        wallet: { id: 'w2', nearNamedAccount: 'alice.near', nativeBalances: { eth: 1.0 } },
        asset: USDC_ERC20,
        recipientText: 'So11111111111111111111111111111111111111112',
        amountText: '10',
        avail: 50,
        evmChainKeys: ['eth'],
        targetEvmChain: 'eth',
        oneClickSupported: true
      },
      ports
    });

    expect(out.ok).toBe(true);
    expect(out.kind).toBe('cross_chain');
    expect(dryCalls).toEqual([true, false]);
    expect(deposits).toEqual([{ depositAddress: '0xDeposit123', txHash: '0xEthSent999', nearSenderAccount: 'alice.near' }]);
    expect(orders).toHaveLength(1);
    expect(orders[0].status).toBe(SEND_CROSS_ORDER_STATUS);
  });
});
