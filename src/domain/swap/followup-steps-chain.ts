// Domain 层 · Swap 后续交付（Stage 2/3）跨链步骤（SOL / EVM DEX、Arc 中继与 Arc 兑换、Base 1Click）。
// 顺序即优先级；每条步骤只产出描述符（calls + patch + toast），链上调用由旧层执行。
//
// 类型口径：order.followUp* 是持久化计划（字段按真实读取面声明，未知扩展键透传）；金额一律 base units
// 十进制字符串，读取缺失即 fail-closed（fail() 抛出的文案就是用户看到的错误）。
import { planFollowUpNativeSpend as planFollowUpNativeSpendRaw, resolveFollowUpSpendAmount as resolveFollowUpSpendAmountRaw } from './order-followup.mjs';
import * as SHARED from './followup-shared.mjs';

type TrFn = (zh: string, en: string) => string;

/** 单条 follow-up 计划（SOL/EVM/Arc/Base 各自只填需要的字段）。 */
interface FollowUpPlan {
  outputMint?: string;
  slippageBps?: number;
  toSymbol?: string;
  expectedSolRaw?: string;
  preSolLamports?: string | number | null;
  chainKey?: string;
  destToken?: string;
  destDecimals?: number;
  expectedInRaw?: string;
  preNativeWei?: string | number | null;
  direction?: string;
  expectedArcUsdcRaw?: string;
  preArcUsdcRaw?: string;
  destContract?: string;
  destinationAsset?: string;
  recipient?: string;
  amountRaw?: string;
  expectedBaseRaw?: string;
  preBaseRaw?: string;
  [field: string]: unknown;
}

/** 订单（只声明 follow-up 步骤读取的字段）。 */
interface FollowUpOrder {
  toSymbol?: string;
  followUpSolDexSwap?: FollowUpPlan | null;
  followUpEvmDexSwap?: FollowUpPlan | null;
  followUpArcRelay?: FollowUpPlan | null;
  followUpArcDexSwap?: FollowUpPlan | null;
  followUpBaseOneClick?: FollowUpPlan | null;
  [field: string]: unknown;
}

/** 钱包面（只读原生余额缓存；私钥/助记词不进入本层）。 */
interface FollowUpWallet {
  nativeBalances?: Record<string, number>;
  [field: string]: unknown;
}

/** 地址面（收款人地址与 NEAR 账户）。 */
interface FollowUpSite {
  evmAddr?: string;
  solAddr?: string;
  nearId?: string;
  [field: string]: unknown;
}

/** Solana 余额读结果。 */
interface FollowUpSolRead {
  nativeLamports?: string | number;
  [field: string]: unknown;
}

/** EVM/Arc 原生余额读结果。 */
interface FollowUpEvmRead {
  nativeRaw?: string | number;
  [field: string]: unknown;
}

/** token 余额读结果（Base/Arc USDC 6 位）。 */
interface FollowUpTokenRead {
  tokenRaw?: string;
  [field: string]: unknown;
}

/** 步骤读取的余额快照集合（由旧层按 reads 规格注入）。 */
interface FollowUpReads {
  sol?: FollowUpSolRead | null;
  gas?: number | null;
  native?: FollowUpEvmRead | null;
  arc?: FollowUpEvmRead | null;
  base?: FollowUpTokenRead | null;
  basePre?: FollowUpTokenRead | null;
  arcPre?: FollowUpEvmRead | null;
}

/** 依赖注入面（链客户端命名空间 + base unit 换算）。 */
interface FollowUpDeps {
  contracts?: Record<string, unknown>;
  toBaseUnits: (amount: string | number, decimals?: number) => string;
  fromBaseUnits: (raw: string | number, decimals?: number) => string;
  [field: string]: unknown;
}

/** 步骤上下文。 */
interface FollowUpStepCtx {
  order: FollowUpOrder;
  wallet: FollowUpWallet;
  site: FollowUpSite;
  reads: FollowUpReads;
  deps: FollowUpDeps;
}

/** 单次调用结果（按方法不同取字段）。 */
interface FollowUpCallResult {
  ok?: boolean;
  error?: string;
  txHash?: string;
  amountOut?: string;
  depositAddress?: string;
  memo?: string | null;
  steps?: unknown[];
  [field: string]: unknown;
}

/** args 可以是静态对象，也可以基于前序结果构造。 */
type FollowUpCallArgs =
  | Record<string, unknown>
  | ((ctx: { prev: FollowUpCallResult | null | undefined; results: FollowUpCallResult[] }) => Record<string, unknown>);

/** 一条链上/接口调用描述符。 */
interface FollowUpCall {
  source: 'intents' | 'contracts';
  method: string;
  args: FollowUpCallArgs;
  validate?: (res: FollowUpCallResult | null | undefined) => string | null;
  ignoreErrors?: boolean;
}

/** 余额读取规格（旧层据此批量取余额）。 */
interface FollowUpReadSpec {
  kind: string;
  label: string;
  chain?: string;
  isNewSolAta?: boolean;
  token?: string;
  decimals?: number;
}

/** 步骤解析结果（skip / calls / patch / toast）。 */
interface FollowUpResolution {
  skip?: string;
  chain?: string;
  walletPatch?: Record<string, unknown>;
  syncWallet?: boolean;
  calls?: FollowUpCall[];
  remove?: string[];
  patch?: Record<string, unknown> | ((ctx: { results: FollowUpCallResult[] }) => Record<string, unknown>);
  toast?: { zh: string; en: string };
  toastTx?: (ctx: { results: FollowUpCallResult[] }) => unknown;
  startPolling?: boolean;
}

/** 步骤表条目。 */
interface FollowUpChainStep {
  key: string;
  chain: string;
  needsEthers: boolean;
  can: (ctx: { order: FollowUpOrder; deps: FollowUpDeps }) => boolean;
  reads: (ctx: FollowUpStepCtx) => FollowUpReadSpec[];
  resolve: (ctx: FollowUpStepCtx) => FollowUpResolution;
}

// 同层 .mjs 的 1:1 调用契约：默认值会让 tsc 把参数推成 null 窄类型，这里按真实调用形状重新声明。
const planFollowUpNativeSpend = planFollowUpNativeSpendRaw as unknown as (args: { availableRaw: bigint | string; preRaw: string | number | null | undefined; expectedRaw: string | undefined; reserveHuman?: number; reserveRaw?: string; liveDest?: number | null; decimals?: number; toBaseUnits?: (amount: string | number, decimals?: number) => string }) => { hasPre: boolean; deltaRaw: string; amountRaw: string; reserveRaw: string };
const resolveFollowUpSpendAmount = resolveFollowUpSpendAmountRaw as unknown as (args: { availableRaw: bigint | string; preRaw: string | number | null | undefined; expectedRaw: string | undefined }) => { hasPre: boolean; deltaRaw: string; amountRaw: string; reserveRaw?: string };

const {
  toBig, hasMethod, tr, fail, bridgeConsts, solIsNewAta, solGasMode, evmGasMode, arcNeedsSwap, assertNativeSpend,
  SOL_WSOL_MINT, EVM_NATIVE_SENTINEL, ARC_RELAY_RESERVE_USDC6, ARC_WEI_PER_USDC, EVM_ADDRESS_RE
} = SHARED;

const failStep = fail as unknown as (deps: FollowUpDeps, zh: string, en: string) => never;

function resolveArcToBase({ order, follow, site, reads, deps }: { order: FollowUpOrder; follow: FollowUpPlan; site: FollowUpSite; reads: FollowUpReads; deps: FollowUpDeps }): FollowUpResolution {
  const consts = bridgeConsts(deps);
  const availArcWei = toBig(reads.arc && reads.arc.nativeRaw);
  const availArc6 = availArcWei / ARC_WEI_PER_USDC;
  const maxSpendableArc6 = availArc6 > ARC_RELAY_RESERVE_USDC6 ? (availArc6 - ARC_RELAY_RESERVE_USDC6) : 0n;
  const reqRaw = toBig(follow.amountRaw);
  const bridgeArc6 = reqRaw > 0n
    ? (maxSpendableArc6 > 0n ? (reqRaw < maxSpendableArc6 ? reqRaw : maxSpendableArc6) : 0n)
    : maxSpendableArc6;
  if (bridgeArc6 <= 0n) {
    failStep(deps, 'Arc USDC 余额不足或不足预留 Gas 以发起跨链至 Base', 'Insufficient Arc USDC (after gas reserve) to bridge to Base');
  }
  const destLower = String(follow.destinationAsset || '').toLowerCase();
  const isBaseUsdcDest = Boolean(
    (consts.baseUsdc1click && destLower === consts.baseUsdc1click.toLowerCase()) ||
    (consts.baseUsdcEvm && destLower === consts.baseUsdcEvm.toLowerCase())
  );
  const needsBaseSwap = Boolean(!isBaseUsdcDest && follow.destinationAsset);
  const recipient = (isBaseUsdcDest && follow.recipient && EVM_ADDRESS_RE.test(follow.recipient)) ? follow.recipient : site.evmAddr;
  const preBaseRaw = String((reads.basePre && reads.basePre.tokenRaw) || '0');
  return {
    chain: 'arc',
    calls: [
      {
        source: 'intents',
        method: 'quoteRelayBridge',
        args: {
          user: site.evmAddr,
          recipient,
          originChainId: 5042,
          destinationChainId: 8453,
          originCurrency: consts.arcUsdc,
          destinationCurrency: consts.baseUsdcEvm,
          amount: bridgeArc6.toString()
        },
        validate: (res) => ((!res || !res.ok || !(Array.isArray(res.steps) && res.steps.length))
          ? ((res && res.error) || tr(deps, 'Relay Arc->Base 构建失败', 'Relay Arc->Base failed'))
          : null)
      },
      { source: 'contracts', method: 'executeEvmRawSteps', args: ({ prev }) => ({ chainKey: 'arc', steps: prev && prev.steps }) }
    ],
    remove: ['followUpArcRelay'],
    patch: ({ results }) => {
      if (!needsBaseSwap) return { followUpExecuted: true, followUpFailed: false };
      return {
        status: 'PENDING_BASE_BRIDGE',
        followUpExecuted: false,
        followUpFailed: false,
        followUpBaseOneClick: {
          destinationAsset: follow.destinationAsset,
          toSymbol: follow.toSymbol || (order && order.toSymbol) || follow.destinationAsset,
          recipient: follow.recipient || site.evmAddr,
          expectedBaseRaw: String((results[0] && results[0].amountOut) || bridgeArc6.toString()),
          preBaseRaw,
          slippageBps: follow.slippageBps || 100
        }
      };
    },
    startPolling: needsBaseSwap,
    toast: needsBaseSwap
      ? { zh: 'Arc -> Base 跨链已发送，到账后自动兑换目标资产', en: 'Arc -> Base bridge sent; will auto-swap on arrival' }
      : { zh: 'Arc -> Base 跨链已发送', en: 'Arc -> Base bridge sent' },
    toastTx: ({ results }) => results[1] && results[1].txHash
  };
}

function resolveBaseToArc({ follow, site, reads, deps }: { follow: FollowUpPlan; site: FollowUpSite; reads: FollowUpReads; deps: FollowUpDeps }): FollowUpResolution {
  const consts = bridgeConsts(deps);
  const availRaw = toBig(reads.base && reads.base.tokenRaw);
  const spend = resolveFollowUpSpendAmount({
    availableRaw: availRaw, preRaw: follow.preBaseRaw, expectedRaw: follow.expectedBaseRaw
  });
  if (spend.hasPre && toBig(spend.deltaRaw) <= 0n) {
    failStep(deps, '第一阶段 Base USDC 资金尚未到账，请稍后重试', 'Stage 1 Base USDC funds not yet arrived; please retry shortly');
  }
  const bridgeInRaw = toBig(spend.amountRaw);
  if (bridgeInRaw <= 0n) failStep(deps, 'Base USDC 余额不足以发起 Relay 跨链至 Arc', 'Insufficient Base USDC for Relay to Arc');
  const needsArcSwap = arcNeedsSwap(follow, deps);
  const relayRecipient = (!needsArcSwap && follow.recipient && EVM_ADDRESS_RE.test(follow.recipient)) ? follow.recipient : site.evmAddr;
  const preArcRes = reads.arcPre || null;
  if (needsArcSwap && (!preArcRes || preArcRes.nativeRaw === undefined || preArcRes.nativeRaw === null)) {
    failStep(deps, '无法读取 Arc 主网余额，请稍后重试', 'Failed to read Arc Mainnet balance, please retry');
  }
  return {
    chain: 'base',
    calls: [
      {
        source: 'intents',
        method: 'quoteRelayBridge',
        args: {
          user: site.evmAddr,
          recipient: relayRecipient,
          originChainId: 8453,
          destinationChainId: 5042,
          originCurrency: consts.baseUsdcEvm,
          destinationCurrency: consts.arcUsdc,
          amount: bridgeInRaw.toString()
        },
        validate: (res) => ((!res || !res.ok || !(Array.isArray(res.steps) && res.steps.length))
          ? ((res && res.error) || tr(deps, 'Relay Base->Arc 构建失败', 'Relay Base->Arc failed'))
          : null)
      },
      { source: 'contracts', method: 'executeEvmRawSteps', args: ({ prev }) => ({ chainKey: 'base', steps: prev && prev.steps }) }
    ],
    remove: ['followUpArcRelay'],
    patch: ({ results }) => {
      if (!needsArcSwap) return { followUpExecuted: true, followUpFailed: false };
      return {
        status: 'PENDING_ARC_BRIDGE',
        followUpExecuted: false,
        followUpFailed: false,
        followUpArcDexSwap: {
          destContract: follow.destContract,
          destDecimals: follow.destDecimals || 18,
          toSymbol: follow.toSymbol,
          expectedArcUsdcRaw: String((results[0] && results[0].amountOut) || bridgeInRaw.toString()),
          preArcUsdcRaw: String(preArcRes!.nativeRaw),
          slippageBps: follow.slippageBps || 100
        }
      };
    },
    startPolling: needsArcSwap,
    toast: needsArcSwap
      ? { zh: '第二阶段 Relay 已发送至 Arc 主网，到账后将自动兑换', en: 'Stage 2 Relay sent to Arc; will auto-swap on arrival' }
      : { zh: '第二阶段 Relay 已发送至 Arc 主网', en: 'Stage 2 Relay sent to Arc Mainnet' },
    toastTx: ({ results }) => results[1] && results[1].txHash
  };
}

/** 步骤表：顺序即优先级（与旧层 if-chain 一致），`can` 只做能力探测，不发起任何调用。 */

export const SWAP_FOLLOWUP_CHAIN_STEPS: FollowUpChainStep[] = [
  {
    key: 'followUpSolDexSwap',
    chain: 'sol',
    needsEthers: false,
    can: ({ deps }) => hasMethod(deps.contracts, 'executeSolanaJupiterSwap'),
    reads: ({ order, wallet, reads }) => {
      const follow = order.followUpSolDexSwap!;
      const specs: FollowUpReadSpec[] = [{ kind: 'keys', label: 'keys' }, { kind: 'sol', label: 'sol' }];
      if (reads.sol) {
        const gasMode = solGasMode(follow);
        if (!gasMode.isExtraMode) {
          specs.push({ kind: 'gas', label: 'gas', chain: 'sol', isNewSolAta: solIsNewAta(follow, wallet, reads.sol) });
        }
      }
      return specs;
    },
    resolve: ({ order, wallet, site, reads, deps }) => {
      const follow = order.followUpSolDexSwap!;
      if (!site.solAddr) return { skip: 'FOLLOWUP_SOL_ADDRESS_MISSING' };
      const balRes = reads.sol || null;
      const availLamports = toBig(balRes && balRes.nativeLamports);
      const gasMode = solGasMode(follow);
      const spend = planFollowUpNativeSpend({
        availableRaw: availLamports,
        preRaw: follow.preSolLamports,
        expectedRaw: follow.expectedSolRaw,
        reserveHuman: gasMode.reserveHuman,
        liveDest: gasMode.isExtraMode ? null : (reads.gas || null),
        decimals: 9,
        toBaseUnits: deps.toBaseUnits
      });
      const swapInLamports = assertNativeSpend({ spend, expectedRaw: follow.expectedSolRaw, kind: 'sol', deps });
      const reserveSolEffective = Number(deps.fromBaseUnits(spend.reserveRaw, 9));
      return {
        chain: 'sol',
        walletPatch: { nativeBalances: { ...(wallet.nativeBalances || {}), sol: Number(deps.fromBaseUnits(availLamports.toString(), 9)) } },
        syncWallet: true,
        calls: [
          {
            source: 'contracts',
            method: 'quoteSolanaJupiterSwap',
            args: {
              inputMint: SOL_WSOL_MINT,
              outputMint: follow.outputMint,
              amountRaw: swapInLamports.toString(),
              slippageBps: follow.slippageBps || 100,
              platformFeeBps: 0
            }
          },
          {
            source: 'contracts',
            method: 'executeSolanaJupiterSwap',
            args: ({ prev }) => ({
              quoteResponse: prev,
              wrapAndUnwrapSol: true,
              tokenBalance: Number(deps.fromBaseUnits(availLamports.toString(), 9)),
              inputDecimals: 9,
              gasBuffer: Number.isFinite(reserveSolEffective) ? reserveSolEffective : null
            })
          }
        ],
        patch: { followUpExecuted: true, followUpFailed: false },
        toast: {
          zh: `第二阶段已自动买入 ${follow.toSymbol || ''}`.trim(),
          en: `Stage 2 bought ${follow.toSymbol || ''}`.trim()
        },
        toastTx: ({ results }) => results[1] && results[1].txHash
      };
    }
  },
  {
    key: 'followUpEvmDexSwap',
    chain: 'evm',
    needsEthers: true,
    can: ({ deps }) => hasMethod(deps.contracts, 'executeEvmDexSwap'),
    reads: ({ order, reads, deps }) => {
      const follow = order.followUpEvmDexSwap!;
      const specs: FollowUpReadSpec[] = [{ kind: 'keys', label: 'keys' }, { kind: 'evm', label: 'native', chain: follow.chainKey }];
      if (reads.native) {
        const gasMode = evmGasMode(follow, deps);
        if (!gasMode.isExtraMode) specs.push({ kind: 'gas', label: 'gas', chain: follow.chainKey });
      }
      return specs;
    },
    resolve: ({ order, wallet, site, reads, deps }) => {
      const follow = order.followUpEvmDexSwap!;
      if (!site.evmAddr) return { skip: 'FOLLOWUP_EVM_ADDRESS_MISSING' };
      const balRes = reads.native || null;
      const availWei = toBig(balRes && balRes.nativeRaw);
      const gasMode = evmGasMode(follow, deps);
      const spend = planFollowUpNativeSpend({
        availableRaw: availWei,
        preRaw: follow.preNativeWei,
        expectedRaw: follow.expectedInRaw,
        reserveHuman: gasMode.reserveHuman,
        liveDest: gasMode.isExtraMode ? null : (reads.gas || null),
        decimals: 18,
        toBaseUnits: deps.toBaseUnits
      });
      const swapInWei = assertNativeSpend({ spend, expectedRaw: follow.expectedInRaw, kind: 'evm', deps });
      const reserveEffective = Number(deps.fromBaseUnits(spend.reserveRaw, 18));
      return {
        chain: 'evm',
        walletPatch: { nativeBalances: { ...(wallet.nativeBalances || {}), [follow.chainKey!]: Number(deps.fromBaseUnits(availWei.toString(), 18)) } },
        syncWallet: true,
        calls: [
          {
            source: 'contracts',
            method: 'quoteEvmDexSwap',
            args: {
              chainKey: follow.chainKey,
              srcToken: EVM_NATIVE_SENTINEL,
              destToken: follow.destToken,
              amountRaw: swapInWei.toString(),
              srcDecimals: 18,
              destDecimals: follow.destDecimals || 18,
              slippageBps: follow.slippageBps || 100,
              feeBps: 0,
              fromAddress: site.evmAddr
            },
            validate: (res) => ((!res || !res.ok || !res.routeData)
              ? ((res && res.error) || tr(deps, '获取第二阶段 DEX 路由失败', 'Stage 2 EVM DEX quote failed'))
              : null)
          },
          {
            source: 'contracts',
            method: 'executeEvmDexSwap',
            args: ({ prev }) => ({
              chainKey: follow.chainKey,
              routeSource: prev && prev.routeSource,
              routeData: prev && prev.routeData,
              srcToken: EVM_NATIVE_SENTINEL,
              destToken: follow.destToken,
              amountRaw: swapInWei.toString(),
              srcDecimals: 18,
              slippageBps: follow.slippageBps || 100,
              tokenBalance: Number(deps.fromBaseUnits(availWei.toString(), 18)),
              gasBuffer: Number.isFinite(reserveEffective) ? reserveEffective : null,
              feeBps: 0
            })
          }
        ],
        patch: { followUpExecuted: true, followUpFailed: false },
        toast: {
          zh: `第二阶段已自动兑换为 ${follow.toSymbol || ''}`.trim(),
          en: `Stage 2 swapped to ${follow.toSymbol || ''}`.trim()
        },
        toastTx: ({ results }) => results[1] && results[1].txHash
      };
    }
  },
  {
    key: 'followUpArcRelay',
    chain: 'arc',
    needsEthers: true,
    can: ({ deps }) => hasMethod(deps.contracts, 'executeEvmRawSteps'),
    reads: ({ order, deps }) => {
      const follow = order.followUpArcRelay!;
      const consts = bridgeConsts(deps);
      const specs: FollowUpReadSpec[] = [{ kind: 'keys', label: 'keys' }];
      if (follow.direction === 'arc_to_base') {
        specs.push({ kind: 'evm', label: 'arc', chain: 'arc' });
        specs.push({ kind: 'evm', label: 'basePre', chain: 'base', token: consts.baseUsdcEvm, decimals: 6 });
        return specs;
      }
      specs.push({ kind: 'evm', label: 'base', chain: 'base', token: consts.baseUsdcEvm, decimals: 6 });
      if (arcNeedsSwap(follow, deps)) specs.push({ kind: 'evm', label: 'arcPre', chain: 'arc' });
      return specs;
    },
    resolve: (ctx) => {
      const follow = ctx.order.followUpArcRelay!;
      if (!ctx.site.evmAddr) return { skip: 'FOLLOWUP_EVM_ADDRESS_MISSING' };
      return follow.direction === 'arc_to_base' ? resolveArcToBase({ ...ctx, follow }) : resolveBaseToArc({ ...ctx, follow });
    }
  },
  {
    key: 'followUpArcDexSwap',
    chain: 'arc',
    needsEthers: true,
    can: ({ deps }) => hasMethod(deps.contracts, 'executeEvmDexSwap'),
    reads: () => [{ kind: 'keys', label: 'keys' }, { kind: 'evm', label: 'arc', chain: 'arc' }],
    resolve: ({ order, wallet, site, reads, deps }) => {
      const follow = order.followUpArcDexSwap!;
      if (!site.evmAddr) return { skip: 'FOLLOWUP_EVM_ADDRESS_MISSING' };
      const consts = bridgeConsts(deps);
      const availWei = toBig(reads.arc && reads.arc.nativeRaw);
      const expected6 = toBig(follow.expectedArcUsdcRaw);
      const spend = planFollowUpNativeSpend({
        availableRaw: availWei,
        preRaw: follow.preArcUsdcRaw,
        expectedRaw: (expected6 > 0n ? expected6 * ARC_WEI_PER_USDC : 0n).toString(),
        reserveRaw: deps.toBaseUnits('0.02', 18)
      });
      if (spend.hasPre && toBig(spend.deltaRaw) <= 0n) {
        failStep(deps, 'Arc 主网 USDC 尚未到账，请稍后重试', 'Arc Mainnet USDC has not arrived yet, please retry shortly');
      }
      const swapInWei = toBig(spend.amountRaw);
      const swapIn6 = swapInWei / ARC_WEI_PER_USDC;
      if (swapIn6 <= 0n) failStep(deps, 'Arc 主网 USDC 尚未到账或不足预留 Gas', 'Arc Mainnet USDC not yet arrived or below gas reserve');
      return {
        chain: 'arc',
        walletPatch: { nativeBalances: { ...(wallet.nativeBalances || {}), arc: Number(deps.fromBaseUnits(availWei.toString(), 18)) } },
        syncWallet: true,
        calls: [
          {
            source: 'contracts',
            method: 'quoteEvmDexSwap',
            args: {
              chainKey: 'arc',
              srcToken: consts.arcUsdc,
              destToken: follow.destContract,
              amountRaw: swapIn6.toString(),
              srcDecimals: 6,
              destDecimals: follow.destDecimals || 18,
              slippageBps: follow.slippageBps || 100,
              feeBps: 0,
              fromAddress: site.evmAddr
            },
            validate: (res) => ((!res || !res.ok || !res.routeData)
              ? ((res && res.error) || tr(deps, '获取 Arc DEX 路由失败', 'Arc DEX quote failed'))
              : null)
          },
          {
            source: 'contracts',
            method: 'executeEvmDexSwap',
            args: ({ prev }) => ({
              chainKey: 'arc',
              routeSource: prev && prev.routeSource,
              routeData: prev && prev.routeData,
              srcToken: consts.arcUsdc,
              destToken: follow.destContract,
              amountRaw: swapIn6.toString(),
              srcDecimals: 6,
              slippageBps: follow.slippageBps || 100,
              tokenBalance: Number(deps.fromBaseUnits(availWei.toString(), 18)),
              feeBps: 0
            })
          }
        ],
        patch: { status: 'COMPLETED', followUpExecuted: true, followUpFailed: false },
        toast: {
          zh: `Arc 主网已自动兑换为 ${follow.toSymbol || ''}`.trim(),
          en: `Arc Mainnet swapped to ${follow.toSymbol || ''}`.trim()
        },
        toastTx: ({ results }) => results[1] && results[1].txHash
      };
    }
  },
  {
    key: 'followUpBaseOneClick',
    chain: 'base',
    needsEthers: true,
    can: ({ order, deps }) => Boolean(order.followUpBaseOneClick && order.followUpBaseOneClick.destinationAsset) && hasMethod(deps.contracts, 'executeEvmTransfer'),
    reads: ({ deps }) => {
      const consts = bridgeConsts(deps);
      return [
        { kind: 'keys', label: 'keys' },
        { kind: 'evm', label: 'base', chain: 'base', token: consts.baseUsdcEvm, decimals: 6 }
      ];
    },
    resolve: ({ order, site, reads, deps }) => {
      const follow = order.followUpBaseOneClick!;
      if (!site.evmAddr) return { skip: 'FOLLOWUP_EVM_ADDRESS_MISSING' };
      const consts = bridgeConsts(deps);
      const availRaw = toBig(reads.base && reads.base.tokenRaw);
      const spend = resolveFollowUpSpendAmount({
        availableRaw: availRaw, preRaw: follow.preBaseRaw, expectedRaw: follow.expectedBaseRaw
      });
      if (spend.hasPre && toBig(spend.deltaRaw) <= 0n) {
        failStep(deps, '第一阶段 Base USDC 资金尚未到账，请稍后重试', 'Stage 1 Base USDC funds not yet arrived; please retry shortly');
      }
      const bridgeInRaw = toBig(spend.amountRaw);
      if (bridgeInRaw <= 0n) failStep(deps, 'Base USDC 尚未到账，无法发起第三阶段跨链', 'Base USDC not yet arrived for stage 3 swap');
      return {
        chain: 'base',
        startPolling: true,
        calls: [
          {
            source: 'intents',
            method: 'quoteIntentSwapOrWithdraw',
            args: {
              originAsset: consts.baseUsdc1click,
              destinationAsset: follow.destinationAsset,
              amountRaw: bridgeInRaw.toString(),
              slippageBps: follow.slippageBps || 100,
              recipient: follow.recipient,
              refundTo: site.nearId || site.evmAddr,
              nearAccountId: site.nearId,
              depositType: 'ORIGIN_CHAIN',
              recipientType: 'DESTINATION_CHAIN',
              dry: false
            },
            validate: (res) => ((!res || !res.ok || !res.depositAddress)
              ? ((res && res.error) || tr(deps, '获取第三阶段跨链路由失败', 'Failed to get stage 3 cross-chain route'))
              : null)
          },
          {
            source: 'contracts',
            method: 'executeEvmTransfer',
            args: ({ prev }) => ({
              chainKey: 'base',
              toAddress: prev && prev.depositAddress,
              amount: deps.fromBaseUnits(bridgeInRaw.toString(), 6),
              tokenContract: consts.baseUsdcEvm,
              decimals: 6,
              tokenBalance: Number(deps.fromBaseUnits(availRaw.toString(), 6))
            })
          },
          {
            source: 'intents',
            method: 'submitExternalDepositTxHash',
            args: ({ results }) => ({
              depositAddress: results[0] && results[0].depositAddress,
              txHash: results[1] && results[1].txHash,
              nearSenderAccount: site.nearId
            }),
            ignoreErrors: true
          }
        ],
        remove: ['followUpBaseOneClick'],
        patch: ({ results }) => ({
          depositAddress: results[0] && results[0].depositAddress,
          memo: (results[0] && results[0].memo) || null,
          status: 'PENDING_DEPOSIT',
          originTxHash: results[1] && results[1].txHash,
          followUpExecuted: false,
          followUpFailed: false
        }),
        toast: { zh: '第三阶段 Base USDC -> 目标链跨链已发起', en: 'Stage 3 Base USDC bridge sent' },
        toastTx: ({ results }) => results[1] && results[1].txHash
      };
    }
  }
];
