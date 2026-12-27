// Domain 层 · 兑换执行编排（迁移自 legacy/modules/swap-exec-core.mjs）。
//
// 执行序列/订单状态/执行编排器/入口守卫/端口装配唯一实现在 ./exec-*.mjs；本模块只做入口编排与链端口装配，
// 纯编排模块通过 `SWAP_EXEC_DOMAIN`（exec-registry.ts 同一份对象）静态取用，不再经 `NearCAExecution.swapExec`
// 全局桥或 运行期 require 拼第二份实现。
//
// 依赖方向：Domain 不 import UI。DOM/State/钱包端口由 UI 侧 `createSwapExecCore(deps)` 注入；
// 链上调用只经注入的 contracts（Chains 适配器），Domain 不持有私钥、不直接发 RPC。
//
// 与 121/122 共享同一作用域：`getSwapExecDomain` 由旧分片以 `function` 声明转发（先于执行器适配器求值也要可见）。

import { SWAP_EXEC_DOMAIN } from './exec-registry.ts';
import {
  describeUnsupportedOriginDeposit,
  planOriginDeposit,
  planOriginDepositDispatch
} from './origin-deposit.ts';
import type { SwapExecPorts, SwapToken } from './exec-runner-types.ts';
import type { RunnerCtx, RunnerPorts, RunnerQuote } from './exec-runner-shared.ts';
import type { SwapCoreInput, SwapCorePorts, SwapTxFlowPlan, SwapTxStepper } from './exec-runner-core.ts';
import { resolveEffectiveSwapGasPlan as resolveEffectiveSwapGasPlanRaw } from './execution.ts';
import type { SwapGasPlan } from './execution.ts';
import type { SwapEntryPlan } from './exec-guard.ts';
import { toBaseUnits } from '../amounts/base-units.ts';

/** 动态宿主方法的统一签名（返回值在此处按调用点收窄）。 */
type AnyFn = (...args: unknown[]) => unknown;

/** 钱包面（本模块只读地址/余额缓存）。 */
interface CoreWallet {
  id?: string;
  name?: string;
  nearNamedAccount?: string;
  nearAddress?: string;
  solAddress?: string;
  evmAddress?: string;
  nativeBalances?: Record<string, number>;
  [field: string]: unknown;
}

/** 兑换状态面（st.swap 的读写口径不变）。 */
interface CoreSwapState {
  _executing?: boolean;
  amountIn?: string | number;
  fromAssetId?: string;
  toAssetId?: string;
  gasReserveMode?: string;
  quoteData?: RunnerQuote | null;
  slippageBps?: number;
  recipientAddress?: string;
  panelMode?: string;
  _liveGas?: unknown;
  activeOrder?: unknown;
  _usdInVal?: number;
  _usdOutVal?: number;
  [field: string]: unknown;
}

/** 钱包状态（st）。 */
interface CoreState {
  swap: CoreSwapState;
  lang?: string;
  getActiveWallet: () => CoreWallet | null;
  saveActiveSwapOrder?: (order: unknown, ownerId?: string) => void;
  syncWalletCompatBalances?: (wallet: CoreWallet) => void;
  [field: string]: unknown;
}

/** 链客户端命名空间（能力按 typeof 探测，真实调用点在链适配层）。 */
interface CoreContracts {
  EVM_CHAINS?: Record<string, { chainId?: number }>;
  DEFAULT_GAS_BUFFERS?: Record<string, number>;
  fromBaseUnits?: (raw: string | number, decimals?: number) => string;
  getNativeGasReserve?: (chain: string) => number;
  executeNearDclPoolSwap?: AnyFn;
  ensureWalletSigningKeysAsync?: AnyFn;
  viewNearContractCall?: AnyFn;
  ensureNearNep141StorageRegistered?: AnyFn;
  signAndSendNearFunctionCall?: AnyFn;
  getWalletNearSignerCredentials?: AnyFn;
  executeNearNep141Transfer?: AnyFn;
  executePearlTransfer?: AnyFn;
  executeBitcoinTransfer?: AnyFn;
  signAndSendNearTransfer?: AnyFn;
  executeSolanaNativeTransfer?: AnyFn;
  executeSolanaSplTransfer?: AnyFn;
  executeEvmTransfer?: AnyFn;
  [field: string]: unknown;
}

/** 报价/Intent 客户端命名空间。 */
interface CoreIntents {
  [field: string]: unknown;
}

/** 执行核心依赖注入面（UI 组合根）。 */
export interface SwapExecCoreDeps {
  [field: string]: unknown;
}

const resolveEffectiveSwapGasPlan = resolveEffectiveSwapGasPlanRaw as unknown as (wallet: CoreWallet, fromToken: SwapToken | null, toToken: SwapToken | null, mode: string, quoteData: RunnerQuote | null, deps?: Record<string, unknown>) => SwapGasPlan;

/**
 * 创建兑换执行核心。
 */
export function createSwapExecCore(deps: SwapExecCoreDeps | null | undefined) {
  const _deps = deps && typeof deps === 'object' ? deps : null;

  function host(): SwapExecCoreDeps {
    if (!_deps) throw new Error('SWAP_EXEC_HOST_MISSING');
    return _deps;
  }

  const dep = (name: string): AnyFn | null => {
    const fn = host()[name];
    return typeof fn === 'function' ? (fn as AnyFn) : null;
  };
  const call = <T = unknown>(name: string, ...args: unknown[]): T => {
    const fn = dep(name);
    return fn ? (fn(...args) as T) : (undefined as T);
  };

  /** 纯编排模块（静态同一份，永远可用）。 */
  function getSwapExecDomain() {
    return SWAP_EXEC_DOMAIN;
  }

  function warnSwapDomainFallback(feature: string): unknown {
    const fn = dep('warnSwapDomainFallback');
    if (fn) return fn(feature);
    return undefined;
  }

  function startSwapPolling(order: unknown): void {
    const domain = getSwapExecDomain();
    if (domain && typeof domain.decideSwapOrderPolling === 'function') {
      if (domain.decideSwapOrderPolling(order as { depositAddress?: string }).poll) call<void>('startOrderStatusPolling');
      return;
    }
    warnSwapDomainFallback('decideSwapOrderPolling');
    if (order && (order as { depositAddress?: string }).depositAddress) call<void>('startOrderStatusPolling');
  }

  // 源链充值发送：只做链上调用（Chains），路径选择与端口可用性判定在 Domain（origin-deposit.mjs）。
  async function broadcastOriginDepositTx({ wallet, fromToken, amt, avail, depositAddress, gasOverride = null }: { wallet: CoreWallet; fromToken: SwapToken; amt: number | string; avail: number; depositAddress: string; gasOverride?: { gasBuffer?: number; meta?: Record<string, unknown> } | null }): Promise<unknown> {
    const contracts = call<CoreContracts>('getContracts');
    const t = (zh: string, en: string) => call<string>('t', zh, en);
    const bc = String(fromToken.blockchain || '').toLowerCase();
    const gasBuffer = gasOverride && gasOverride.gasBuffer !== undefined ? gasOverride.gasBuffer : null;
    const gasMeta = (gasOverride && gasOverride.meta) || {};
    const plan = planOriginDeposit({ fromToken, evmChainKeys: contracts && contracts.EVM_CHAINS ? Object.keys(contracts.EVM_CHAINS) : undefined });
    if (plan.kind === 'prl' || plan.kind === 'btc') {
      const res = (plan.kind === 'prl'
        ? await contracts.executePearlTransfer!({ wallet, toAddress: depositAddress, amountPrl: amt, feeDeductMode: 'extra', feePerKbPrl: gasMeta.feePerKbPrl ?? null, gasBuffer })
        : await contracts.executeBitcoinTransfer!({ wallet, toAddress: depositAddress, amountBtc: amt, feeDeductMode: 'extra', feeRateSatVb: gasMeta.feeRateSatVb ?? null, gasBuffer })) as Record<string, unknown> | null;
      call<void>('applyOptimisticChainSpend', wallet, plan.kind, amt, Number(res && (res.feePrl || res.feeBtc)) || 0, res && res.txHash);
      return res;
    }
    // NEAR 原生兑换充值时，1Click/Intents 报价的 originAsset 是 wNEAR（wrap.near），
    // 必须先把原生 NEAR 包成 wNEAR 再 ft_transfer 到 depositAddress；直接原生转账不会被 1Click 识别。
    async function depositNearNativeAsWnear({ wallet, amt, depositAddress }: { wallet: CoreWallet; amt: number | string; depositAddress: string }): Promise<unknown> {
      const t = (zh: string, en: string) => call<string>('t', zh, en);
      const resolveKeys = contracts.ensureWalletSigningKeysAsync;
      const signCall = contracts.signAndSendNearFunctionCall;
      const transferWnear = contracts.executeNearNep141Transfer;
      if (!resolveKeys || !signCall || !transferWnear) {
        throw new Error(t('NEAR 包装充值端口不可用，请更新应用后重试', 'NEAR wrap deposit ports unavailable; please update the app'));
      }
      const resolved = (await resolveKeys(wallet)) as (CoreWallet & { nearPublicKey?: string; nearPrivateKey?: string; discoveredNearAccounts?: string[] }) | null;
      const shapeCreds = contracts.getWalletNearSignerCredentials;
      const creds = resolved && typeof shapeCreds === 'function'
        ? (shapeCreds(resolved) as { accountId?: string; publicKeyStr?: string; privateKeyStr?: string } | null)
        : null;
      const sender = (creds && creds.accountId) || (resolved && (resolved.nearNamedAccount || resolved.nearAddress));
      const pub = (creds && creds.publicKeyStr) || (resolved && resolved.nearPublicKey);
      const priv = (creds && creds.privateKeyStr) || (resolved && resolved.nearPrivateKey);
      if (!sender || !pub || !priv) {
        throw new Error(t('缺少 NEAR 账户签名凭据', 'Missing NEAR account signing credentials'));
      }
      const rawAmount = toBaseUnits(amt, 24);
      if (!rawAmount || BigInt(rawAmount) <= 0n) {
        throw new Error(t('转账数量过小', 'Transfer amount too small'));
      }
      let wrapBalanceRaw = 0n;
      if (typeof contracts.viewNearContractCall === 'function') {
        const liveWrap = await Promise.resolve(contracts.viewNearContractCall('wrap.near', 'ft_balance_of', { account_id: sender })).catch(() => null);
        if (liveWrap !== null && liveWrap !== undefined && /^\d+$/.test(String(liveWrap).trim())) {
          wrapBalanceRaw = BigInt(String(liveWrap).trim());
        }
      }
      const needed = BigInt(rawAmount);
      const shortfall = needed > wrapBalanceRaw ? needed - wrapBalanceRaw : 0n;
      if (shortfall > 0n) {
        if (typeof contracts.ensureNearNep141StorageRegistered === 'function') {
          await contracts.ensureNearNep141StorageRegistered({ resolvedWallet: resolved, accountId: sender, tokenContract: 'wrap.near' });
        }
        await signCall({
          accountId: sender,
          publicKeyStr: pub,
          privateKeyStr: priv,
          receiverId: 'wrap.near',
          methodName: 'near_deposit',
          argsJson: '{}',
          gas: '30000000000000',
          depositYocto: shortfall.toString()
        });
      }
      return transferWnear({
        wallet: resolved,
        tokenContract: 'wrap.near',
        receiverId: depositAddress,
        amount: amt,
        decimals: 24,
        tokenSymbol: 'NEAR',
        tokenBalance: Number(amt)
      });
    }

    const callers: Record<string, () => Promise<unknown>> = {
      near_native: () => depositNearNativeAsWnear({ wallet, amt, depositAddress }),
      near_nep141: () => contracts.executeNearNep141Transfer!({ wallet, tokenContract: fromToken.contractAddress, receiverId: depositAddress, amount: amt, decimals: fromToken.decimals, tokenSymbol: fromToken.symbol, tokenBalance: avail }) as Promise<unknown>,
      sol_native: () => contracts.executeSolanaNativeTransfer!({ wallet, toAddress: depositAddress, amountSol: amt, gasBuffer }) as Promise<unknown>,
      sol_spl: () => contracts.executeSolanaSplTransfer!({ wallet, mintAddress: fromToken.contractAddress, toAddress: depositAddress, amount: amt, decimals: fromToken.decimals || 6, tokenBalance: avail }) as Promise<unknown>,
      evm: () => contracts.executeEvmTransfer!({ wallet, chainKey: bc, toAddress: depositAddress, amount: amt, tokenContract: fromToken.contractAddress, decimals: fromToken.decimals, tokenBalance: avail, gasBuffer, gasPriceWei: gasMeta.gasPriceWei ?? null, gasLimit: gasMeta.gasLimit ?? null }) as Promise<unknown>
    };
    const runner = callers[plan.kind];
    const ports = { kind: plan.kind, chain: bc, hasRunner: Boolean(runner), hasNearNep141Transfer: typeof contracts.executeNearNep141Transfer === 'function', evmChainKeys: contracts.EVM_CHAINS ? Object.keys(contracts.EVM_CHAINS) : [] };
    const dispatch = planOriginDepositDispatch(ports);
    if (!runner || !dispatch.available) {
      throw new Error(describeUnsupportedOriginDeposit({ chain: bc }, t));
    }
    if (plan.kind === 'evm') await call('ensureEthersLoaded');
    return runner();
  }

  function setSwapControlsDisabled(disabled: boolean): void {
    const flag = Boolean(disabled);
    ['swap-amount-in', 'swap-from-token-btn', 'swap-to-token-btn', 'swap-flip-btn', 'swap-recipient-input'].forEach((id) => {
      const el = call<{ disabled?: boolean } | null>('$', id);
      if (el) el.disabled = flag;
    });
  }

  async function executeActiveSwap(): Promise<unknown> {
    const st = call<CoreState>('getState');
    if (st.swap._executing) return;
    const intents = call<CoreIntents>('getIntents');
    const contracts = call<CoreContracts>('getContracts');
    const wallet = st.getActiveWallet();
    if (!wallet) return;
    const t = (zh: string, en: string) => call<string>('t', zh, en);

    const execDomain = getSwapExecDomain();
    if (!execDomain || typeof execDomain.runSwapExecutionCore !== 'function' || typeof execDomain.planSwapExecutionEntry !== 'function') {
      throw new Error(t('兑换执行模块未加载，请刷新页面后重试', 'Swap execution module unavailable; please reload'));
    }
    const amountNum = Number(st.swap.amountIn);
    // 金额非法时不再碰目录：与旧顺序一致（先判金额，再解析币对）。
    const fromToken = Number.isFinite(amountNum) && amountNum > 0 ? call<SwapToken | null>('resolveSwapToken', st.swap.fromAssetId, 0) : null;
    const toToken = fromToken ? call<SwapToken | null>('resolveSwapToken', st.swap.toAssetId, 1) : null;
    // 入口准入（多段在途 → 金额为空 → 币对无效 → 源链不支持）唯一实现在 Domain，命中即本地中止、零网络。
    const fw = call<{ shouldBlockNewSwap?: (args: Record<string, unknown>) => boolean } | null>('getFramework');
    const blockNewSwap = fw && typeof fw.shouldBlockNewSwap === 'function' ? fw.shouldBlockNewSwap : execDomain.shouldBlockNewSwap;
    const entry: SwapEntryPlan = execDomain.planSwapExecutionEntry({
      activeOrder: (st.swap.activeOrder || null) as Record<string, unknown> | null,
      walletId: wallet.id || '',
      amountIn: amountNum,
      fromToken,
      toToken,
      isOriginSupported: fromToken ? call<boolean>('isSwapOriginSupported', fromToken) : false,
      blockNewSwap: typeof blockNewSwap === 'function' ? (blockNewSwap as unknown as (args: { activeOrder: Record<string, unknown> | null; walletId: string }) => boolean) : null
    });
    if (entry.blocked) {
      const msg = execDomain.describeSwapEntryError(entry, t);
      if (entry.code === 'SWAP_ENTRY_ORIGIN_UNSUPPORTED') call<void>('resetSwapQuoteDisplay');
      if (msg) {
        call<void>('setSwapError', msg);
        call<void>('showToast', msg);
      }
      return;
    }

    const avail = call<number>('getSwapTokenAvailableBalance', fromToken);
    const isNative = call<boolean>('isSwapTokenNative', fromToken);
    const gasPlan = call<SwapGasPlan>('resolveEffectiveSwapGasPlan', wallet, fromToken, toToken, st.swap.gasReserveMode || 'auto', st.swap.quoteData || null);
    const chainKey = String(fromToken!.blockchain || '').toLowerCase();
    const sameChainDex = call<boolean>('isSameChainContractSwap', fromToken, toToken);
    const isThirdParty = call<boolean>('isCustomThirdPartySwapRecipient', wallet, toToken);
    // 「何时推迟过期 Gas 检查 / 主链 Gas 预留多少」在 Domain（planSwapEntryGas）。
    const gasGate = execDomain.planSwapEntryGas({
      isNative,
      isMaxSweep: call<boolean>('isSwapMaxSweepActive', st, fromToken, String(st.swap.amountIn)),
      liveGas: (st.swap._liveGas || null) as { data?: unknown; key?: string } | null,
      expectedLiveGasKey: call<string>('buildSwapLiveGasCacheKey', wallet, fromToken!.blockchain, sameChainDex ? 'dex_swap' : 'transfer', fromToken, toToken, st.swap.quoteData || null),
      chain: chainKey,
      getNativeGasReserve: (ck: string) => (typeof contracts.getNativeGasReserve === 'function'
        ? contracts.getNativeGasReserve(ck)
        : Number((contracts.DEFAULT_GAS_BUFFERS && contracts.DEFAULT_GAS_BUFFERS[ck]) || 0))
    });
    // 可用余额口径（原生币实时链上余额与缓存取小，Arc 18→6 换算）在 Domain（resolveSwapEntryAvailability）。
    const availability = execDomain.resolveSwapEntryAvailability({
      avail,
      isNative,
      liveGas: gasPlan.liveGas,
      token: fromToken,
      fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (raw: string | number, dec?: number) => contracts.fromBaseUnits!(raw, dec) : null,
      scaleLiveGasUnits: (units: unknown, dec: unknown) => call<{ balanceUnits?: unknown } | null>('scaleSwapLiveGasUnits', units, dec)
    });

    const basePorts = execDomain.buildSwapExecBasePorts({
      wallet, st, contracts, intents, fromToken: fromToken as SwapToken, toToken: toToken as SwapToken, isThirdParty,
      fx: {
        t, shortenAddr: (a: string) => call<string>('shortenAddr', a), toUserFriendlyError: (e: unknown, zh: string, en: string) => call<string>('toUserFriendlyError', e, zh, en),
        setSwapError: (m: string) => call<void>('setSwapError', m), showToast: (m: string) => call<void>('showToast', m),
        updatePrimaryButtonState: () => call<void>('updateSwapPrimaryButtonState'),
        clearSwapAmountAndQuote: () => call<void>('clearSwapAmountAndQuote'),
        fetchLiveSwapQuoteAsync: (...a: unknown[]) => call('fetchLiveSwapQuoteAsync', ...a),
        computeSwapPriceImpact: (...a: unknown[]) => call('computeSwapPriceImpact', ...a),
        doesSwapRouteRequireSelfRecipient: (...a: unknown[]) => call('doesSwapRouteRequireSelfRecipient', ...a),
        reconcileSwapLiveGasBeforeSignAsync: dep('reconcileSwapLiveGasBeforeSignAsync'),
        buildSwapTxFlowPlan: (...a: unknown[]) => call('buildSwapTxFlowPlan', ...a),
        openTxPreviewModalAsync: (...a: unknown[]) => call('openTxPreviewModalAsync', ...a),
        showConfirmDialogAsync: (...a: unknown[]) => call('showConfirmDialogAsync', ...a),
        closeTxFlowModal: () => call<void>('closeTxFlowModal'),
        verifySecurityAuthAsync: (...a: unknown[]) => call('verifySecurityAuthAsync', ...a),
        createTxStepperController: (...a: unknown[]) => call('createTxStepperController', ...a),
        validateSwapNearGasRequirement: (...a: unknown[]) => call('validateSwapNearGasRequirement', ...a),
        ensureEthersLoaded: () => call('ensureEthersLoaded'),
        getTargetChainGasReserveInfo: (...a: unknown[]) => call('getTargetChainGasReserveInfo', ...a),
        recordWalletActivity: (...a: unknown[]) => call('recordWalletActivity', ...a),
        renderSwapOrderCard: (...a: unknown[]) => call('renderSwapOrderCard', ...a),
        startSwapPolling: (o: unknown) => startSwapPolling(o),
        refreshAllBalancesAsync: (...a: unknown[]) => call('refreshAllBalancesAsync', ...a),
        resolveWalletEvmAddress: (w: CoreWallet) => call<string>('resolveWalletEvmAddress', w),
        broadcastOriginDepositTx: (a: { wallet: CoreWallet; fromToken: SwapToken; amt: number | string; avail: number; depositAddress: string; gasOverride?: { gasBuffer?: number; meta?: Record<string, unknown> } | null }) => broadcastOriginDepositTx(a),
        setControlsDisabled: (d: boolean) => setSwapControlsDisabled(d)
      }
    });
    const input: SwapCoreInput = {
      wallet: {
        id: wallet.id, name: wallet.name || '', nearNamedAccount: wallet.nearNamedAccount || '',
        nearAddress: wallet.nearAddress || '', solAddress: wallet.solAddress || '', evmAddress: call<string>('resolveWalletEvmAddress', wallet) || ''
      },
      fromToken: fromToken as SwapToken,
      toToken: toToken as SwapToken,
      amt: Number(st.swap.amountIn),
      amtStr: String(st.swap.amountIn),
      avail,
      effectiveAvail: availability.available,
      isNative,
      gasBuf: isNative ? gasPlan.gasBuffer : null,
      originGasOverride: isNative ? { gasBuffer: gasPlan.gasBuffer as number, meta: (gasPlan.liveGas && gasPlan.liveGas.meta) || {} } : null,
      deferExpiredLiveGasCheck: gasGate.deferExpiredLiveGasCheck,
      minNativeGas: gasGate.minNativeGas,
      nativeGasBal: Number((wallet.nativeBalances && wallet.nativeBalances[chainKey]) ?? 0),
      baseEthBal: Number((wallet.nativeBalances && wallet.nativeBalances.base) ?? 0),
      slippageBps: st.swap.slippageBps as number,
      gasReserveMode: st.swap.gasReserveMode || 'auto',
      recipientInput: st.swap.recipientAddress || '',
      defaultToRecipient: call<string>('getWalletDefaultRecipientForChain', wallet, toToken!.blockchain),
      defaultFromRecipient: call<string>('getWalletDefaultRecipientForChain', wallet, fromToken!.blockchain),
      isThirdParty,
      sameChainDex,
      originIsPrl: call<boolean>('isPrlSwapToken', fromToken),
      destIsPrl: call<boolean>('isPrlSwapToken', toToken),
      constants: Object.fromEntries(['DEFAULT_REFERRAL_ACCOUNT', 'PRL_NEAR_ASSET_ID', 'PRL_NEAR_CONTRACT', 'PRL_PEARL_ASSET_ID',
        'NEAR_USDC_ASSET_ID', 'NEAR_USDC_CONTRACT', 'QTC_NEAR_ASSET_ID', 'QTC_NEAR_CONTRACT',
        'ARC_USDC_CONTRACT', 'BASE_USDC_EVM', 'BASE_USDC_1CLICK_ID'].map((k) => [k, intents[k]])) as unknown as SwapCoreInput['constants']
    };

    const ports = {
      ...basePorts,
      runPrlRoutes: (ctx: RunnerCtx) => call('runPrlSwapRoutesViaDomain', ctx, call('buildSwapPrlPorts', { wallet, contracts, basePorts })),
      runRelayRoutes: (ctx: RunnerCtx) => call('runRelaySwapRoutesViaDomain', ctx, call('buildSwapRelayPorts', { wallet, intents, contracts, basePorts }))
    } as unknown as SwapCorePorts;

    return execDomain.runSwapExecutionCore({
      input,
      ports
    });
  }

  return {
    getSwapExecDomain,
    warnSwapDomainFallback,
    startSwapPolling,
    broadcastOriginDepositTx,
    setSwapControlsDisabled,
    executeActiveSwap
  };
}
