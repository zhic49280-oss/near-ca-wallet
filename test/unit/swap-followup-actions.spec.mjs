// 真实行为测试：Swap 后续交付（Stage 2/3）动作描述符表（src/domain/swap/followup-*.mjs）。
// 只调用真实 Domain 函数并断言运行结果（步骤优先级/能力探测、取额双封顶、失败金额归零、
// 阶段 1 未增余额文案、终态不再产出动作），不 mock 任何 Domain 逻辑。
import { describe, expect, it } from 'vitest';
import {
  SWAP_FOLLOWUP_ACTIONS,
  planSwapFollowUpReads,
  planSwapFollowUpStep,
  resolveSwapFollowUpAction,
  resolveSwapFollowUpArrivalDelta
} from '../../src/domain/swap/followup-actions.mjs';
import { SWAP_FOLLOWUP_STEP_ORDER } from '../../src/domain/swap/order-followup.mjs';
import { fromBaseUnits, toBaseUnits } from '../../src/domain/amounts/base-units.mjs';

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const ARC_USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const OTHER_EVM = '0x2222222222222222222222222222222222222222';

const intents = {
  DEFAULT_REFERRAL_ACCOUNT: 'referral.near',
  BASE_USDC_EVM: BASE_USDC,
  BASE_USDC_1CLICK_ID: 'nep141:base-usdc.omft.near',
  ARC_USDC_CONTRACT: ARC_USDC,
  executeNearcomConfidentialSwapAndWithdraw: async () => ({}),
  quoteIntentSwapOrWithdraw: async () => ({}),
  submitExternalDepositTxHash: async () => ({ ok: true }),
  quoteRelayBridge: async () => ({ ok: true, steps: [] })
};

const contracts = {
  CHAIN_MIN_GAS_RESERVES: { eth: 0.005, base: 0.0005, arc: 0.0005 },
  quoteNearDclPoolSwap: async () => ({}),
  executeNearDclPoolSwap: async () => ({}),
  executeNearRefFinanceSwap: async () => ({}),
  quoteSolanaJupiterSwap: async () => ({}),
  executeSolanaJupiterSwap: async () => ({}),
  quoteEvmDexSwap: async () => ({}),
  executeEvmDexSwap: async () => ({}),
  executeEvmRawSteps: async () => ({}),
  executeEvmTransfer: async () => ({}),
  executeSolanaNativeTransfer: async () => ({})
};

const deps = { contracts, intents, t: (zh, en) => en, fromBaseUnits, toBaseUnits };
const site = { nearId: 'alice.near', evmAddr: '0x1111111111111111111111111111111111111111', solAddr: 'So111SolAddr' };

const nearRead = (raw) => ({ map: raw == null ? null : { 'usdc.near': { raw, formatted: Number(fromBaseUnits(raw, 6)) } }, raw, formatted: raw == null ? null : Number(fromBaseUnits(raw, 6)) });

describe('后续交付动作描述符表', () => {
  it('步骤顺序与旧 if-chain 完全一致，且每条步骤都声明链与是否需要 ethers', () => {
    expect(SWAP_FOLLOWUP_ACTIONS.map((step) => step.key)).toEqual(SWAP_FOLLOWUP_STEP_ORDER);
    expect(SWAP_FOLLOWUP_ACTIONS.map((step) => step.chain)).toEqual([
      'near', 'near', 'near', 'sol', 'near', 'sol', 'evm', 'arc', 'arc', 'base'
    ]);
    expect(SWAP_FOLLOWUP_ACTIONS.filter((step) => step.needsEthers).map((step) => step.key)).toEqual([
      'followUpEvmDexSwap', 'followUpArcRelay', 'followUpArcDexSwap', 'followUpBaseOneClick'
    ]);
  });

  it('按优先级挑步骤：bridgeOut 先于 solDexSwap，终态订单不再产出动作', () => {
    const order = { followUpSolDexSwap: {}, followUpBridgeOut: { destinationAsset: 'x' } };
    expect(planSwapFollowUpStep({ order, deps })).toMatchObject({ key: 'followUpBridgeOut', chain: 'near' });
    expect(planSwapFollowUpStep({ order: { ...order, followUpExecuted: true }, deps })).toBeNull();
    expect(planSwapFollowUpStep({ order: {}, deps })).toBeNull();
  });

  it('能力探测：缺链上方法时跳过该步骤，exclude 后继续往后看', () => {
    const bare = { ...contracts, executeNearDclPoolSwap: undefined };
    const dclOnly = { followUpDclSwap: { tokenIn: 'usdc.near', tokenOut: 'wrap.near' } };
    expect(planSwapFollowUpStep({ order: dclOnly, deps: { ...deps, contracts: bare } })).toBeNull();

    const both = { followUpBridgeOut: { destinationAsset: 'x' }, followUpSolDexSwap: {} };
    expect(planSwapFollowUpStep({ order: both, deps, exclude: ['followUpBridgeOut'] })).toMatchObject({ key: 'followUpSolDexSwap' });
  });

  it('读前准备是纯声明：SOL 步骤第二遍才追加实时 Gas（含 ATA 判定）', () => {
    const order = { followUpSolDexSwap: { outputMint: 'MintB', expectedSolRaw: '1', preSolLamports: '0' } };
    const first = planSwapFollowUpReads({ key: 'followUpSolDexSwap', order, wallet: {}, site, reads: {}, deps });
    expect(first).toEqual([{ kind: 'keys', label: 'keys' }, { kind: 'sol', label: 'sol' }]);

    const second = planSwapFollowUpReads({
      key: 'followUpSolDexSwap',
      order,
      wallet: {},
      site,
      reads: { sol: { nativeLamports: '10', ataMints: { MintA: true } } },
      deps
    });
    expect(second).toEqual([
      { kind: 'keys', label: 'keys' },
      { kind: 'sol', label: 'sol' },
      { kind: 'gas', label: 'gas', chain: 'sol', isNewSolAta: true }
    ]);
  });
});

describe('到账增量取额（expected / Gas 双封顶）', () => {
  it('增量优先、被 expected 封顶；没有基准余额时只用预期值', () => {
    expect(resolveSwapFollowUpArrivalDelta({ preRaw: '1000', postRaw: '5000', expectedRaw: '3000' })).toEqual({
      hasPre: true, unchanged: false, deltaRaw: '3000', amountRaw: '3000'
    });
    expect(resolveSwapFollowUpArrivalDelta({ preRaw: '1000', postRaw: '4000', expectedRaw: '' }).amountRaw).toBe('3000');
    expect(resolveSwapFollowUpArrivalDelta({ preRaw: null, postRaw: '999999', expectedRaw: '700' })).toEqual({
      hasPre: false, unchanged: false, deltaRaw: '700', amountRaw: '700'
    });
  });

  it('第一阶段余额没增加时金额归零且标记 unchanged（绝不拿旧余额继续下单）', () => {
    const same = resolveSwapFollowUpArrivalDelta({ preRaw: '1000', postRaw: '1000', expectedRaw: '900' });
    expect(same.unchanged).toBe(true);
    expect(same.amountRaw).toBe('0');
    const lower = resolveSwapFollowUpArrivalDelta({ preRaw: '1000', postRaw: '800', expectedRaw: '900' });
    expect(lower.unchanged).toBe(true);
    expect(lower.amountRaw).toBe('0');
  });

  it('DCL 步骤：增量被 expected 封顶后进入 quote/execute，参数与已知答案一致', () => {
    const order = {
      followUpDclSwap: {
        tokenIn: 'usdc.near', tokenOut: 'wrap.near', arrivalPreRaw: '2000000',
        arrivalExpectedRaw: '3000000', arrivalTxHash: '0xstage1', slippageBps: 120
      }
    };
    const act = resolveSwapFollowUpAction({
      key: 'followUpDclSwap', order, wallet: {}, site, reads: { in: nearRead('6000000') }, deps
    });
    expect(act.calls).toHaveLength(2);
    expect(act.calls[0]).toMatchObject({ source: 'contracts', method: 'quoteNearDclPoolSwap' });
    expect(act.calls[0].args).toEqual({ tokenIn: 'usdc.near', tokenOut: 'wrap.near', amountRaw: '3000000', slippageBps: 120 });
    const execArgs = act.calls[1].args({ prev: { poolIds: [1, 2], minAmountOut: '2900000' } });
    expect(execArgs).toMatchObject({
      poolIds: [1, 2], amountRaw: '3000000', minAmountOut: '2900000', tokenBalance: 3, inputDecimals: 6, tokenSymbol: 'USDC'
    });
    expect(act.toast).toEqual({ zh: '第二阶段已自动完成兑换', en: 'Stage 2 auto-swap completed' });
  });

  it('DCL 步骤：第一阶段未增余额时抛双语文案并带上阶段 1 的 tx（不发起任何调用）', () => {
    const order = {
      followUpDclSwap: {
        tokenIn: 'usdc.near', tokenOut: 'wrap.near', arrivalPreRaw: '2000000',
        arrivalExpectedRaw: '3000000', arrivalTxHash: '0xstage1'
      }
    };
    expect(() => resolveSwapFollowUpAction({
      key: 'followUpDclSwap', order, wallet: {}, site, reads: { in: nearRead('2000000') }, deps
    })).toThrow('Balance did not increase after Stage 1 swap; Stage 2 paused to protect existing balance (Tx: 0xstage1)');
  });

  it('EVM DEX 步骤：expected 与「可用 - Gas 预留」双重封顶', () => {
    const follow = {
      chainKey: 'base', destToken: OTHER_EVM, outputMint: '', toSymbol: 'ABC',
      preNativeWei: '0', expectedInRaw: '1000000000000000000'
    };
    // 可用 5 ETH，预期 1 ETH → 被 expected 封顶
    const plenty = resolveSwapFollowUpAction({
      key: 'followUpEvmDexSwap',
      order: { followUpEvmDexSwap: follow },
      wallet: { nativeBalances: {} },
      site,
      reads: { native: { nativeRaw: '5000000000000000000' }, gas: null },
      deps
    });
    expect(plenty.calls[0].args.amountRaw).toBe('1000000000000000000');
    expect(plenty.walletPatch.nativeBalances.base).toBe(5);

    // 可用 0.01 ETH，预期 1 ETH → 被 Gas 预留封顶（base 默认 0.0005 → 0.0095）
    const tight = resolveSwapFollowUpAction({
      key: 'followUpEvmDexSwap',
      order: { followUpEvmDexSwap: { ...follow, preNativeWei: null } },
      wallet: { nativeBalances: {} },
      site,
      reads: { native: { nativeRaw: '10000000000000000' }, gas: null },
      deps
    });
    expect(tight.calls[0].args.amountRaw).toBe('9500000000000000');

    // 实时 Gas 覆盖（estimate 优先于档位）
    const liveGas = resolveSwapFollowUpAction({
      key: 'followUpEvmDexSwap',
      order: { followUpEvmDexSwap: { ...follow, preNativeWei: null, expectedInRaw: '' } },
      wallet: { nativeBalances: {} },
      site,
      reads: { native: { nativeRaw: '50000000000000000' }, gas: { exactFeeBaseUnits: '7000000000000000' } },
      deps
    });
    expect(liveGas.calls[0].args.amountRaw).toBe('43000000000000000');
  });

  it('原生币取额失败即停手：Gas 都留不出时抛错而不是下单', () => {
    const error = (() => {
      try {
        resolveSwapFollowUpAction({
          key: 'followUpEvmDexSwap',
          order: { followUpEvmDexSwap: { chainKey: 'base', destToken: OTHER_EVM, preNativeWei: null, expectedInRaw: '' } },
          wallet: { nativeBalances: {} },
          site,
          reads: { native: { nativeRaw: '300000000000000' }, gas: null },
          deps
        });
        return null;
      } catch (err) {
        return err;
      }
    })();
    expect(error && error.message).toBe('Insufficient native balance after gas reserve');

    const stage1 = (() => {
      try {
        resolveSwapFollowUpAction({
          key: 'followUpSolDexSwap',
          order: { followUpSolDexSwap: { outputMint: 'Mint', preSolLamports: '1000000', expectedSolRaw: '400000' } },
          wallet: { nativeBalances: {} },
          site,
          reads: { sol: { nativeLamports: '1000000' }, gas: null },
          deps
        });
        return null;
      } catch (err) {
        return err;
      }
    })();
    expect(stage1 && stage1.message).toBe('Stage 1 SOL funds not yet arrived; please retry shortly');
  });
});

describe('跨链后续步骤参数', () => {
  it('Base 第三阶段：只花阶段 1 增量，跨链金额与转账金额用真实换算', () => {
    const act = resolveSwapFollowUpAction({
      key: 'followUpBaseOneClick',
      order: {
        followUpBaseOneClick: {
          destinationAsset: 'nep141:usdc.omft.near', recipient: 'bob.near',
          preBaseRaw: '5000000', expectedBaseRaw: '3000000'
        }
      },
      wallet: {},
      site,
      reads: { base: { tokenRaw: '6500000' } },
      deps
    });
    expect(act.calls[0].args).toMatchObject({
      originAsset: 'nep141:base-usdc.omft.near', amountRaw: '1500000', recipient: 'bob.near', refundTo: 'alice.near', dry: false
    });
    const transfer = act.calls[1].args({ prev: { depositAddress: '0xdep' } });
    expect(transfer).toMatchObject({ chainKey: 'base', toAddress: '0xdep', tokenContract: BASE_USDC, decimals: 6, tokenBalance: 6.5 });
    expect(transfer.amount).toBe('1.5');
    expect(act.startPolling).toBe(true);
    expect(act.remove).toEqual(['followUpBaseOneClick']);
    expect(act.patch({ results: [{ depositAddress: '0xdep' }, { txHash: '0xabc' }] })).toMatchObject({
      depositAddress: '0xdep', status: 'PENDING_DEPOSIT', originTxHash: '0xabc', followUpExecuted: false
    });
  });

  it('Arc → Base：预留 20000 USDC6 Gas 后再按请求额封顶，非 USDC 目标降级为第三阶段', () => {
    const act = resolveSwapFollowUpAction({
      key: 'followUpArcRelay',
      order: {
        followUpArcRelay: {
          direction: 'arc_to_base', destinationAsset: 'nep141:sol.omft.near', toSymbol: 'SOL',
          amountRaw: '90000', recipient: '0x3333333333333333333333333333333333333333'
        }
      },
      wallet: {},
      site,
      reads: { arc: { nativeRaw: '30000000000000000' }, basePre: { tokenRaw: '42' } },
      deps
    });
    // 可用 30000 USDC6，预留 20000 → 最多 10000；请求 90000 → 10000
    expect(act.calls[0].args).toMatchObject({
      amount: '10000', originChainId: 5042, destinationChainId: 8453, originCurrency: ARC_USDC, destinationCurrency: BASE_USDC
    });
    expect(act.calls[0].args.recipient).toBe(site.evmAddr);
    const patch = act.patch({ results: [{ amountOut: '79000' }, { txHash: '0xrelay' }] });
    expect(patch.status).toBe('PENDING_BASE_BRIDGE');
    expect(patch.followUpBaseOneClick).toMatchObject({ expectedBaseRaw: '79000', preBaseRaw: '42', toSymbol: 'SOL' });
    expect(act.startPolling).toBe(true);
  });

  it('缺地址的步骤返回 skip（由旧层排除后重选），不抛错也不下单', () => {
    const act = resolveSwapFollowUpAction({
      key: 'followUpEvmDexSwap',
      order: { followUpEvmDexSwap: { chainKey: 'base', destToken: OTHER_EVM } },
      wallet: {},
      site: { nearId: 'alice.near', evmAddr: '', solAddr: '' },
      reads: {},
      deps
    });
    expect(act).toEqual({ skip: 'FOLLOWUP_EVM_ADDRESS_MISSING' });
  });
});
