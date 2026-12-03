// Domain 层 · Swap 多段订单（Stage 2/3）后续交付执行引擎（迁自 legacy/modules/swap-orders.mjs）。
//
// 职责边界：
// - 判断「该做什么、金额多少、到账没到账」全部在 followup-*.mjs / order-followup.mjs（纯函数）；
// - 本模块只按描述符执行「读链 → 调子 → 落盘 → 重启轮询」，链上命名空间、状态写入、面板刷新、
//   Toast 与定时器一律由调用方端口注入（与 order-controller.ts 同一约定），因此零 DOM、零全局。
// - 订单轮询/状态机在 ./order-controller.ts；视图模型在 ./order-view.mjs。
import * as followupActions from './followup-actions.mjs';
import * as orderFollowup from './order-followup.ts';

/** i18n 端口。 */
type TrFn = (zh: string, en: string) => string;

/** 链上/状态命名空间（方法名动态，签名由调用方保证）。 */
type HostNamespace = Record<string, unknown>;

/** 后续交付订单的持久化形状（字段由描述符补丁写入，未知字段原样透传）。 */
export interface SwapFollowUpOrder {
  walletId?: string;
  _followUpInFlight?: boolean;
  followUpFailed?: boolean;
  followUpExecuted?: boolean;
  followUpError?: string;
  followUpConfidentialSwap?: Record<string, unknown>;
  [field: string]: unknown;
}

/** 钱包视图里本模块读取的字段。 */
interface SwapFollowUpWallet {
  id?: string;
  nearNamedAccount?: string;
  nearAddress?: string;
  solAddress?: string;
  [field: string]: unknown;
}

/** 全局状态端口里本模块读取的字段。 */
export interface SwapFollowUpState {
  wallets?: unknown;
  swap: { activeOrder?: SwapFollowUpOrder | null; [field: string]: unknown };
  getActiveWallet(): SwapFollowUpWallet | null;
  saveActiveSwapOrder?(order: SwapFollowUpOrder, ownerId?: string): void;
  syncWalletCompatBalances?(wallet: SwapFollowUpWallet): void;
  [field: string]: unknown;
}

/** 读前声明（planSwapFollowUpReads 的输出）。 */
export interface SwapFollowUpReadSpec {
  kind?: string;
  label: string;
  token?: string;
  chain?: string;
  decimals?: number;
  isNewSolAta?: unknown;
  [field: string]: unknown;
}

/** 描述符里的单次调用（contracts / intents / legacy 三选一）。 */
export interface SwapFollowUpCall {
  source?: string;
  method: string;
  args?: Record<string, unknown> | ((ctx: Record<string, unknown>) => Record<string, unknown>);
  legacyArgs?: (ctx: Record<string, unknown>) => unknown[];
  writeBack?: { path: string; fields: string[] };
  ignoreErrors?: unknown;
  validate?: (res: unknown) => string | null | undefined;
  [field: string]: unknown;
}

/** 动作描述符（resolveSwapFollowUpAction 的输出）。 */
export interface SwapFollowUpAction {
  key?: string;
  skip?: unknown;
  next?: unknown;
  startPolling?: unknown;
  skipPersist?: unknown;
  needsEthers?: unknown;
  syncWallet?: unknown;
  walletPatch?: Record<string, unknown>;
  patch?: Record<string, unknown> | ((ctx: Record<string, unknown>) => Record<string, unknown>);
  remove?: string[];
  toast?: { zh: string; en: string };
  toastTx?: (ctx: Record<string, unknown>) => string;
  calls?: SwapFollowUpCall[];
  [field: string]: unknown;
}

/** 订单站点信息（解析后的地址）。 */
export interface SwapFollowUpSite {
  nearId?: string | null;
  evmAddr?: string;
  solAddr?: string | null;
}

/** 执行上下文（steps/读取/动作共用）。 */
export interface SwapFollowUpCtx {
  order: SwapFollowUpOrder;
  wallet: SwapFollowUpWallet;
  contracts: HostNamespace;
  intents: HostNamespace;
  site: SwapFollowUpSite | null;
  legacy: Record<string, (...args: unknown[]) => unknown>;
  deps: Record<string, unknown>;
  save: () => void;
}

/** 宿主注入面（运行期缺项按既有分支跳过或抛既有错误）。 */
export interface SwapFollowUpRunnerDeps {
  getState(): SwapFollowUpState;
  getIntents(): HostNamespace;
  getContracts(): HostNamespace;
  t(zh: string, en: string): string;
  shortenAddr(addr: unknown): string;
  toUserFriendlyError?(err: unknown, zh: string, en: string): string;
  showToast?(msg: string): void;
  ensureEthersLoaded?(): Promise<unknown>;
  renderOrderCard?(): void;
  startOrderStatusPolling?(): void;
  resolveWalletEvmAddress?(wallet: unknown): string;
  executeFollowUpBridgeOut?(...args: unknown[]): unknown;
  domain?: Record<string, unknown>;
  [field: string]: unknown;
}

/** 后续交付 Domain 命名空间（步骤优先级 / 读前声明 / 动作描述符 / 取额规则）。 */
export const SWAP_FOLLOWUP_DOMAIN = Object.freeze(Object.assign({}, orderFollowup, followupActions));

/** 一轮最多 4 跳：Ref→DCL / Ref→BridgeOut 这类嵌套步骤先落盘「已晋升」，再由下一跳执行。 */
export const SWAP_FOLLOWUP_MAX_HOPS = 4;
/** 读前准备最多 3 遍：第二遍拿到的 reads 会让 Domain 追加条件读（实时 Gas / ATA）。 */
export const SWAP_FOLLOWUP_MAX_READ_PASSES = 3;

/**
 * 创建后续交付执行器。
 *
 * @param {object} deps 端口集合：
 *   getState / getContracts / getIntents（链与状态）、t / shortenAddr / showToast / toUserFriendlyError（文案）、
 *   ensureEthersLoaded、renderOrderCard、startOrderStatusPolling、resolveWalletEvmAddress、
 *   executeFollowUpBridgeOut（二段跨链，走订单控制器同一实现）、domain（可选，测试注入）
 */
export function createSwapFollowUpRunner(deps: Partial<SwapFollowUpRunnerDeps> | null = {}) {
  const _deps = deps && typeof deps === 'object' ? deps : null;

  function host(): SwapFollowUpRunnerDeps {
    if (!_deps) throw new Error('SWAP_ORDERS_HOST_MISSING');
    return _deps as unknown as SwapFollowUpRunnerDeps;
  }

  function getDomain(): Record<string, unknown> {
    const custom = _deps && _deps.domain;
    return custom && typeof custom === 'object' ? custom : SWAP_FOLLOWUP_DOMAIN;
  }

  // 读前准备：Domain 只声明「读什么」（kind/label/token/decimals），抓数方式与容错留在这里。
  async function collectSwapFollowUpReads(specs: SwapFollowUpReadSpec[], ctx: SwapFollowUpCtx): Promise<Record<string, unknown>> {
    const reads: Record<string, unknown> = {};
    for (const spec of specs) {
      if (spec.kind === 'keys') {
        await (ctx.contracts.ensureWalletSigningKeysAsync as unknown as (wallet: SwapFollowUpWallet) => Promise<unknown>)(ctx.wallet).catch(() => {});
        reads[spec.label] = true;
      } else if (spec.kind === 'near') {
        const map = await (ctx.intents.fetchNearNep141Balances as unknown as (nearId: unknown, spec: Record<string, unknown>) => Promise<Record<string, { raw?: unknown; formatted?: unknown }> | null>)((ctx.site as SwapFollowUpSite).nearId, { [spec.token as string]: spec.decimals }).catch(() => null);
        const row = map ? map[spec.token as string] : null;
        reads[spec.label] = {
          map,
          raw: row && row.raw != null ? String(row.raw) : null,
          formatted: row && row.formatted !== undefined ? row.formatted : null
        };
      } else if (spec.kind === 'sol') {
        reads[spec.label] = await (ctx.contracts.fetchSolanaNativeAndSplBalances as unknown as (addr: unknown, mints: unknown[]) => Promise<unknown>)((ctx.site as SwapFollowUpSite).solAddr, []).catch(() => null);
      } else if (spec.kind === 'evm') {
        reads[spec.label] = await (ctx.contracts.fetchEvmNativeAndErc20Balance as unknown as (chain: unknown, addr: unknown, token: unknown, decimals: unknown) => Promise<unknown>)(spec.chain, (ctx.site as SwapFollowUpSite).evmAddr, spec.token, spec.decimals).catch(() => null);
      } else if (spec.kind === 'gas') {
        reads[spec.label] = await (ctx.contracts.estimateDestDexGasAsync as unknown as (args: Record<string, unknown>) => Promise<unknown>)({
          chainKey: spec.chain, wallet: ctx.wallet, isNewSolAta: Boolean(spec.isNewSolAta)
        }).catch(() => null);
      }
    }
    return reads;
  }

  // 描述符里的 calls 只有「调谁、传什么」：contracts/intents 是链上实现，legacy 是同簇回调。
  async function runSwapFollowUpCalls(act: SwapFollowUpAction, ctx: SwapFollowUpCtx): Promise<unknown[]> {
    const results: unknown[] = [];
    for (const call of act.calls || []) {
      const prev = results[results.length - 1];
      let res;
      if (call.source === 'legacy') {
        res = await (ctx.legacy[call.method] as unknown as (...args: unknown[]) => unknown)(...(call.legacyArgs ? call.legacyArgs({ ...ctx, results, prev }) : []));
      } else {
        const ns = call.source === 'intents' ? ctx.intents : ctx.contracts;
        const args: Record<string, unknown> = typeof call.args === 'function' ? call.args({ ...ctx, results, prev }) : (call.args || {});
        if (call.writeBack) {
          const target = ctx.order[call.writeBack.path] as Record<string, unknown>;
          args.onStepASettled = (payload: Record<string, unknown>) => {
            for (const field of call.writeBack!.fields) target[field] = payload[field];
            ctx.save();
          };
        }
        try {
          res = await (ns[call.method] as unknown as (args: Record<string, unknown>) => Promise<unknown>)({ wallet: ctx.wallet, ...args });
        } catch (err) {
          if (!call.ignoreErrors) throw err;
          res = null;
        }
      }
      if (typeof call.validate === 'function') {
        const message = call.validate(res);
        if (message) throw new Error(message);
      }
      results.push(res);
    }
    return results;
  }

  function buildSwapFollowUpToast(act: SwapFollowUpAction, ctx: SwapFollowUpCtx, results: unknown[]): string {
    if (!act.toast) return '';
    const h = host();
    const tx = typeof act.toastTx === 'function' ? act.toastTx({ ...ctx, results }) : '';
    return `✅ ${h.t(act.toast.zh, act.toast.en)}${tx ? `: ${h.shortenAddr(tx)}` : ''}`;
  }

  /**
   * 执行当前订单的下一步后续交付（可多跳直到没有下一步）。
   * 失败即落 `followUpFailed` + 用户可读原因，并把后续步骤留给「继续」按钮重试（fail-closed）。
   */
  async function runActiveSwapFollowUp(order: SwapFollowUpOrder): Promise<void> {
    const h = host();
    const domain = getDomain();
    const state = h.getState();
    const intents = h.getIntents();
    const contracts = h.getContracts();
    const planSwapFollowUpSteps = domain.planSwapFollowUpSteps as unknown as (order: SwapFollowUpOrder) => { hasFollowUp?: boolean };
    if (!order || order._followUpInFlight || !planSwapFollowUpSteps(order).hasFollowUp) return;

    const wallet = order.walletId
      ? (Array.isArray(state.wallets) ? (state.wallets as SwapFollowUpWallet[]).find((w) => w.id === order.walletId) : null)
      : state.getActiveWallet();
    if (!wallet) return;
    const ownerId = order.walletId || wallet.id;
    if (ownerId && !order.walletId) order.walletId = ownerId;
    const isOwnerWalletActive = (): boolean => {
      const activeW = state.getActiveWallet();
      return Boolean(activeW && activeW.id === wallet.id && (!ownerId || activeW.id === ownerId));
    };
    const persistFollowUpOrder = ({ startPolling = false, toastMsg = '' }: { startPolling?: unknown; toastMsg?: string } = {}): void => {
      if (typeof state.saveActiveSwapOrder === 'function') state.saveActiveSwapOrder(order, ownerId);
      if (!isOwnerWalletActive()) return;
      if (state.swap.activeOrder !== order) state.swap.activeOrder = order;
      if (typeof h.renderOrderCard === 'function') h.renderOrderCard();
      if (startPolling && typeof h.startOrderStatusPolling === 'function') h.startOrderStatusPolling();
      if (toastMsg && typeof h.showToast === 'function') h.showToast(toastMsg);
    };

    const ctx: SwapFollowUpCtx = {
      order,
      wallet,
      contracts,
      intents,
      site: null,
      legacy: {
        executeFollowUpBridgeOut: (...args: unknown[]) => (
          typeof h.executeFollowUpBridgeOut === 'function' ? h.executeFollowUpBridgeOut(...args) : undefined
        )
      },
      deps: {
        contracts,
        intents,
        t: h.t,
        fromBaseUnits: intents.fromBaseUnits,
        toBaseUnits: intents.toBaseUnits,
        chainMinGasReserves: contracts && contracts.CHAIN_MIN_GAS_RESERVES
      } as Record<string, unknown>,
      save: () => { if (typeof state.saveActiveSwapOrder === 'function') state.saveActiveSwapOrder(order, ownerId); }
    };
    const exclude: string[] = [];

    order._followUpInFlight = true;
    order.followUpFailed = false;
    try {
      for (let hop = 0; hop < SWAP_FOLLOWUP_MAX_HOPS; hop += 1) {
        const step = (domain.planSwapFollowUpStep as unknown as (args: Record<string, unknown>) => { key: string; needsEthers?: unknown } | null | undefined)({ order, deps: ctx.deps, exclude });
        if (!step) return;
        if (step.needsEthers && typeof h.ensureEthersLoaded === 'function') await h.ensureEthersLoaded();
        if (!ctx.site) {
          ctx.site = {
            nearId: wallet.nearNamedAccount || wallet.nearAddress,
            evmAddr: typeof h.resolveWalletEvmAddress === 'function' ? h.resolveWalletEvmAddress(wallet) : '',
            solAddr: wallet.solAddress
          };
        }
        const reads: Record<string, unknown> = {};
        for (let pass = 0; pass < SWAP_FOLLOWUP_MAX_READ_PASSES; pass += 1) {
          const pending = (domain
            .planSwapFollowUpReads as unknown as (args: Record<string, unknown>) => SwapFollowUpReadSpec[])({ key: step.key, order, wallet, site: ctx.site, reads, deps: ctx.deps })
            .filter((spec) => !(spec.label in reads));
          if (!pending.length) break;
          Object.assign(reads, await collectSwapFollowUpReads(pending, ctx));
        }
        const act = (domain.resolveSwapFollowUpAction as unknown as (args: Record<string, unknown>) => SwapFollowUpAction | null | undefined)({ key: step.key, order, wallet, site: ctx.site, reads, deps: ctx.deps });
        if (!act) return;
        if (act.skip) {
          exclude.push(step.key);
          continue;
        }
        if (act.walletPatch) {
          Object.assign(wallet, act.walletPatch);
          if (act.syncWallet && typeof state.syncWalletCompatBalances === 'function') state.syncWalletCompatBalances(wallet);
        }
        const results = await runSwapFollowUpCalls(act, ctx);
        const patch = typeof act.patch === 'function' ? act.patch({ ...ctx, reads, results }) : act.patch;
        if (patch) Object.assign(order, patch);
        for (const key of act.remove || []) delete order[key];
        // executeFollowUpBridgeOut 自己落盘新订单并重启轮询，不能再由这里二次覆盖。
        if (act.skipPersist) return;
        persistFollowUpOrder({ startPolling: Boolean(act.startPolling), toastMsg: buildSwapFollowUpToast(act, ctx, results) });
        if (!act.next) return;
      }
    } catch (err) {
      if (err && (err as { code?: string }).code === 'CONFIDENTIAL_SWAP_PENDING' && order.followUpConfidentialSwap) {
        if ((err as { swapDepositAddress?: unknown }).swapDepositAddress) order.followUpConfidentialSwap.swapDepositAddress = (err as { swapDepositAddress?: unknown }).swapDepositAddress;
        if ((err as { swapIntentHash?: unknown }).swapIntentHash) order.followUpConfidentialSwap.swapIntentHash = (err as { swapIntentHash?: unknown }).swapIntentHash;
      }
      order.followUpExecuted = false;
      order.followUpFailed = true;
      order.followUpError = typeof h.toUserFriendlyError === 'function'
        ? h.toUserFriendlyError(err, '后续自动兑换执行失败，请稍后重试', 'Follow-up swap execution failed. Please try again.')
        : String(err && (err as { message?: unknown }).message ? (err as { message?: unknown }).message : err);
      persistFollowUpOrder({ toastMsg: order.followUpError });
    } finally {
      delete order._followUpInFlight;
    }
  }

  return {
    runActiveSwapFollowUp,
    getSwapFollowUpDomain: getDomain,
    collectSwapFollowUpReads,
    runSwapFollowUpCalls,
    buildSwapFollowUpToast
  };
}
