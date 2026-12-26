import { LIFI_API_URL } from '../../shared/endpoints.ts';
// Chains 层 · EVM 合约/发送/报价宿主编排（旧分片 chain-contracts 070/071 的收口点）。
// 依赖规则：只依赖注入的 rt / peers、同层 evm 模块与注入端口，不 import UI/Domain/旧全局。
//
// 类型说明：rt / peers 是「按名调用」的注入面（ContractsRuntime / HostNamespace），
// 这里用 EvmContractsHostRt 精确声明本宿主真正读取的成员，再在入口用 as unknown as 收窄一次；
// 对外的宿主对象用 EvmContractsHost 描述，未接通的聚合器/发送流程一律以 unknown 返回，
// 由捕获到具体类型的调用点决定如何消费（不伪造 txHash / 回执）。
import * as evmChainsModule from './index.ts';
import type { HostNamespace, Translate } from '../shared/contracts.ts';
import type {
  EvmAggCooldownStore,
  EvmChainTable,
  EvmDexQuoteResult,
  EvmDexRouteData,
  EvmDexRouteSource,
  FetchJson,
  FromBaseUnits
} from './dex-quote.ts';
import type { EvmCallStep, EvmDexWallet, EvmTxResponse, ToFriendlyError } from './dex-exec.ts';
import type { EthersLib, EvmProviderLike, EvmReceiptLike } from './transfer.ts';

/** EVM 链 USDC/USDT 手续费收款地址（注入值，不是硬编码兜底）。 */
type FeeReceiver = string;

/** JSON-RPC 传输函数（pool / send / timeout 由调用方注入）。 */
export type EvmRpcTransport = (payload: unknown, timeoutMs?: number) => Promise<unknown>;

/** 单笔交易回执查询（按 txHash）。 */
export type EvmReceiptGetter = (txHash: string) => Promise<EvmReceiptLike | null>;

/** RPC 池（只读取 allCooling，用于 Multicall3 降级判断）。 */
export interface EvmRpcPoolLike {
  allCooling?: () => boolean;
}

/** MPC / 本地签名能力端口（Domain 注入；只判断方法是否存在）。 */
export interface EvmSignerCapabilityPort {
  createEvmSignerCapability?: unknown;
  [key: string]: unknown;
}

/** 注入的运行时（ContractsRuntime 的实际读取面）。 */
export interface EvmContractsHostRt {
  EVM_CHAINS: EvmChainTable;
  _aggCooldownUntil: EvmAggCooldownStore;
  withQuoteCacheAndDedup: (cacheKey: string, ttlMs: number, fn: () => Promise<EvmDexQuoteResult>) => Promise<EvmDexQuoteResult>;
  OPENOCEAN_API_URL: string;
  DEFAULT_EVM_FEE_RECEIVER: FeeReceiver;
  getEvmRpcPool: (chainKey: string) => EvmRpcPoolLike | null;
  getEthersLib: () => EthersLib | null;
  t: Translate;
  toUserFriendlyError: (err: unknown, fallbackZh: string, fallbackEn: string) => unknown;
  toBaseUnits: (amount: unknown, decimals: number) => string;
  fromBaseUnits: FromBaseUnits;
  fetchJsonWithTimeout: FetchJson;
  ensureWalletSigningKeysAsync: (wallet: unknown) => Promise<unknown>;
  resolveWalletChainBalance: (wallet: unknown, chain: unknown) => unknown;
  validateSufficientChainBalance: (opts: Record<string, unknown>) => unknown;
  getDomainPort: (name: string) => EvmSignerCapabilityPort | null;
  api: { requestNearMpcChainSignature(req: Record<string, unknown>): Promise<unknown> };
}

/** 注入运行时里被播报的多个宿主能力集合（executeEvmTransfer 传给 Domain 的依赖）。 */
export interface EvmSendBaseDeps {
  framework: EvmSignerCapabilityPort | null;
  ethersLib: EthersLib | null;
  evmChains: EvmChainTable;
  createReceiptGetter: (chainKey: string) => EvmReceiptGetter | null;
  withProviderFailover: WithEvmProviderFailover;
  callEvmRpc: (chainKey: string, payload: unknown, timeoutMs?: number) => Promise<unknown>;
  requestMpcSignature: (req: Record<string, unknown>) => Promise<unknown>;
  confirmTx: (chainKey: string, txHash: string, timeoutMs?: number) => Promise<unknown>;
  waitApprovalReceipt: (chainKey: string, txResp: EvmTxResponse | null | undefined) => Promise<unknown>;
  translate: Translate;
}

/** RPC 故障转移执行器（provider 由池注入，task 必须返回真实结果）。 */
export type WithEvmProviderFailover = (
  chainKey: string,
  ethersLib: EthersLib | null,
  taskFn: (provider: EvmProviderLike) => Promise<unknown>
) => Promise<unknown>;

/** 单笔发送入口参数（mode 决定本地私钥 / MPC 路径）。 */
export interface EvmSendOptions {
  mode?: string;
  wallet?: EvmDexWallet | null;
  chainKey?: string;
  to?: string | null;
  data?: string;
  value?: string | number | bigint;
  approvalToken?: string | null;
  spender?: string | null;
  amountRaw?: string | number | bigint | null;
  mpcPath?: string;
  gasPriceWei?: string | number | bigint | null;
  gasLimit?: string | number | bigint | null;
  [key: string]: unknown;
}

export interface SendEvmContractCallArgs {
  wallet: EvmDexWallet;
  chainKey: string;
  to: string;
  data?: string;
  value?: string | number | bigint;
  approvalToken?: string | null;
  spender?: string | null;
  approvalAmount?: string | number | bigint | null;
  mode?: string;
  gasPriceWei?: string | number | bigint | null;
  gasLimit?: string | number | bigint | null;
}

export interface SendEvmSignedTransactionArgs {
  chainKey: string;
  privateKey: string;
  to: string;
  data?: string;
  value?: string | number | bigint;
  approvalToken?: string | null;
  spender?: string | null;
  amountRaw?: string | number | bigint | null;
  gasPriceWei?: string | number | bigint | null;
  gasLimit?: string | number | bigint | null;
}

export interface SendEvmMpcSignedTransactionArgs {
  wallet: EvmDexWallet;
  chainKey: string;
  to: string;
  data?: string;
  value?: string | number | bigint;
  approvalToken?: string | null;
  spender?: string | null;
  amountRaw?: string | number | bigint | null;
  path?: string;
  gasPriceWei?: string | number | bigint | null;
  gasLimit?: string | number | bigint | null;
}

export interface SignEvmTypedDataParams {
  wallet?: EvmDexWallet | null;
  domain?: Record<string, unknown>;
  types?: Record<string, unknown>;
  value?: Record<string, unknown>;
  path?: string;
}

/** DEX 报价入口参数（链表 / 缓存 / 抓取等注入由宿主补齐）。 */
export type EvmDexQuoteArgs = Partial<{
  chainKey: string;
  srcToken: string;
  destToken: string;
  amountRaw: string | number | bigint;
  srcDecimals: number;
  destDecimals: number;
  slippageBps: number;
  feeBps: number | string | null;
  feeReceiver: string;
  fromAddress: string;
  signal: AbortSignal | null;
  openOceanApiUrl: string;
  lifiApiUrl: string;
  now: () => number;
}> &
  Record<string, unknown>;

/** DEX 执行入口参数（链表 / 余额校验 / 发送等注入由宿主补齐）。 */
export type EvmDexExecArgs = Partial<{
  wallet: EvmDexWallet;
  chainKey: string;
  routeSource: EvmDexRouteSource;
  routeData: EvmDexRouteData;
  srcToken: string;
  destToken: string;
  amountRaw: string | number | bigint;
  srcDecimals: number;
  slippageBps: number;
  tokenBalance: number | string | null;
  feeBps: number | string | null;
  feeReceiver: string;
  gasBuffer: unknown;
  now: () => number;
}> &
  Record<string, unknown>;

/** 原生/ERC-20 转账入口参数（生命周期由 Domain 注入的 send 流程决定）。 */
export type EvmTransferArgs = Partial<{
  wallet: EvmDexWallet;
  chainKey: string;
  to: string;
  amountRaw: string | number | bigint;
  tokenContract: string | null;
  decimals: number;
  gasPriceWei: string | number | bigint | null;
  gasLimit: string | number | bigint | null;
  mode: string;
  message: string;
}> &
  Record<string, unknown>;

/** 批量 raw steps 入口参数。 */
export type EvmRawStepsArgs = Partial<{
  wallet: EvmDexWallet;
  chainKey: string;
  steps: EvmCallStep[];
}> &
  Record<string, unknown>;

/** EVM 链模块桥（./index.mjs 的命名空间按名调用）。 */
export type EvmChainsBridgeFn = (...args: unknown[]) => unknown;

interface EvmChainsBridge {
  callEvmJsonRpc(opts: {
    pool: EvmRpcPoolLike | null;
    payload: unknown;
    send: FetchJson;
    timeoutMs?: number;
  }): Promise<unknown>;
  createEvmReceiptFetcher(opts: { pool: EvmRpcPoolLike | null; send: FetchJson }): EvmReceiptGetter;
  sliceUint256Word(hexResult: string, wordIndex?: number): string;
  encodeMulticall3Aggregate3(calls?: unknown[]): string;
  decodeMulticall3Aggregate3Result(hexResult: string): unknown;
  mapEvmReceiptError(
    err: unknown,
    txHash?: string | null,
    t?: Translate,
    zhOverride?: string | null,
    enOverride?: string | null
  ): unknown;
  waitForEvmTxConfirmation(opts: {
    getReceipt: EvmReceiptGetter;
    txHash: string;
    timeoutMs?: number;
  }): Promise<EvmReceiptLike | null>;
  confirmEvmTxOrThrow(opts: { getReceipt: EvmReceiptGetter; txHash: string; timeoutMs?: number }): Promise<EvmReceiptLike>;
  settleEvmTxResponse(opts: {
    txResponse: EvmTxResponse | null | undefined;
    getReceipt: EvmReceiptGetter;
    timeoutMs?: number;
  }): Promise<EvmReceiptLike>;
  fetchEvmNativeAndErc20Balance(opts: Record<string, unknown>): Promise<Record<string, unknown>>;
  fetchEvmChainBalancesBatch(opts: Record<string, unknown>): Promise<unknown>;
  runEvmWithProviderFailover(opts: Record<string, unknown>): Promise<unknown>;
  signEvmTypedData(opts: {
    ethers: EthersLib;
    wallet: unknown;
    domain?: Record<string, unknown>;
    types?: Record<string, unknown>;
    value?: Record<string, unknown>;
    path?: string;
    requestMpcSignature: (req: Record<string, unknown>) => Promise<unknown>;
  }): Promise<unknown>;
  mapEvmTypedDataError(err: unknown, t: Translate): Error;
}

/** EVM 宿主对外面（contracts-host-boot 只按名取值）。 */
export interface EvmContractsHost {
  _evmChainsBridge: EvmChainsBridge | null;
  _evmChainsWarned: boolean;
  getEvmChains: () => EvmChainsBridge | null;
  evmChainsCall: (name: string, args: unknown[]) => unknown;
  createEvmRpcTransport: (chainKey: string) => EvmRpcTransport;
  createEvmChainReceiptGetter: (chainKey: string) => EvmReceiptGetter | null;
  sliceEvmUint256WordHex: (hexResult: string, wordIndex?: number) => string;
  encodeMulticall3Aggregate3: (calls?: unknown[]) => string;
  decodeMulticall3Aggregate3Result: (hexResult: string) => unknown;
  callEvmRpc: (chainKey: string, payload: unknown, timeoutMs?: number) => Promise<unknown>;
  mapEvmReceiptError: (
    err: unknown,
    txHash?: string | null,
    zhOverride?: string | null,
    enOverride?: string | null
  ) => unknown;
  waitForEvmTxConfirmation: (
    chainKey: string,
    txHash: string | null | undefined,
    timeoutMs?: number
  ) => Promise<EvmReceiptLike | null>;
  confirmEvmTxOrThrow: (chainKey: string, txHash: string, timeoutMs?: number) => Promise<EvmReceiptLike | null>;
  waitForApprovalReceipt: (
    chainKey: string,
    txResp: EvmTxResponse | null | undefined
  ) => Promise<EvmReceiptLike | null>;
  fetchEvmNativeAndErc20Balance: (
    chainKey: string,
    evmAddress: string,
    tokenContract?: string | null,
    decimals?: number
  ) => Promise<Record<string, unknown> | null>;
  fetchEvmChainBalancesBatch: (
    chainKey: string,
    evmAddress: string,
    tokenQueries?: unknown[]
  ) => Promise<unknown>;
  LIFI_API_URL: string;
  withEvmProviderFailover: WithEvmProviderFailover;
  evmSendBaseDeps: () => EvmSendBaseDeps;
  executeEvmSend: (opts?: EvmSendOptions) => Promise<EvmTxResponse>;
  sendEvmContractCall: (args: SendEvmContractCallArgs) => Promise<EvmTxResponse>;
  sendEvmStepsOnChains: (opts?: EvmSendOptions) => Promise<EvmTxResponse>;
  sendEvmSignedTransaction: (args: SendEvmSignedTransactionArgs) => Promise<EvmTxResponse>;
  sendEvmMpcSignedTransaction: (args: SendEvmMpcSignedTransactionArgs) => Promise<EvmTxResponse>;
  signEvmTypedDataUnified: (args?: SignEvmTypedDataParams) => Promise<unknown>;
  executeEvmTransfer: (opts?: EvmTransferArgs) => Promise<EvmTxResponse>;
  normalizeArcUsdcParams: (params?: Record<string, unknown>) => unknown;
  quoteArcNetworkDexSwap: (params?: EvmDexQuoteArgs) => Promise<EvmDexQuoteResult>;
  quoteEvmDexSwap: (params?: EvmDexQuoteArgs) => Promise<EvmDexQuoteResult>;
  executeEvmDexSwap: (params?: EvmDexExecArgs) => Promise<EvmTxResponse>;
  executeEvmRawSteps: (params?: EvmRawStepsArgs) => Promise<EvmTxResponse>;
}

export interface CreateEvmContractsHostEnv {
  rt?: unknown;
  consts?: unknown;
}

export function createEvmContractsHost(opts: CreateEvmContractsHostEnv, peers: HostNamespace): EvmContractsHost {
  const { rt } = (opts || {}) as { rt?: unknown };
  const rtPorts = rt as unknown as EvmContractsHostRt;
  const {
    EVM_CHAINS,
    _aggCooldownUntil,
    withQuoteCacheAndDedup,
    OPENOCEAN_API_URL,
    DEFAULT_EVM_FEE_RECEIVER,
    getEvmRpcPool,
    getEthersLib,
    t,
    toUserFriendlyError,
    toBaseUnits,
    fromBaseUnits,
    fetchJsonWithTimeout,
    ensureWalletSigningKeysAsync,
    resolveWalletChainBalance,
    validateSufficientChainBalance
  } = rtPorts;
  const raceWithGraceWindow = (...args: unknown[]): Promise<unknown[]> =>
    peers.raceWithGraceWindow(...args) as Promise<unknown[]>;
  // ==================== EVM RPC & Smart Contract Execution（薄 delegate） ====================
  let _evmChainsBridge: EvmChainsBridge | null = evmChainsModule as unknown as EvmChainsBridge;
  let _evmChainsWarned = false;
  function getEvmChains(): EvmChainsBridge | null {
    if (_evmChainsBridge) return _evmChainsBridge;
    _evmChainsBridge = evmChainsModule as unknown as EvmChainsBridge;
    if (!_evmChainsBridge && !_evmChainsWarned) {
      _evmChainsWarned = true;
      console.warn('[chains] EVM Chains module unavailable (src/chains/evm/index.mjs); EVM reads degrade to null');
    }
    return _evmChainsBridge;
  }

  function evmChainsCall(name: string, args: unknown[]): unknown {
    const evm = getEvmChains();
    const lookup = evm as unknown as Record<string, EvmChainsBridgeFn | undefined> | null;
    const fn = lookup ? lookup[name] : undefined;
    if (typeof fn !== 'function') {
      const err = new Error(`EVM Chains bridge missing: ${name}`) as Error & { code?: string };
      err.code = 'EVM_CHAINS_UNAVAILABLE';
      throw err;
    }
    return fn(...args);
  }

  function createEvmRpcTransport(chainKey: string): EvmRpcTransport {
    return (payload, timeoutMs) => {
      const evm = getEvmChains();
      if (!evm) return Promise.resolve(null);
      return evm
        .callEvmJsonRpc({ pool: getEvmRpcPool(chainKey), payload, send: fetchJsonWithTimeout, timeoutMs })
        .catch(() => null);
    };
  }

  function createEvmChainReceiptGetter(chainKey: string): EvmReceiptGetter | null {
    const evm = getEvmChains();
    return evm ? evm.createEvmReceiptFetcher({ pool: getEvmRpcPool(chainKey), send: fetchJsonWithTimeout }) : null;
  }

  const sliceEvmUint256WordHex = (hexResult: string, wordIndex = 0): string =>
    evmChainsCall('sliceUint256Word', [hexResult, wordIndex]) as string;
  const encodeMulticall3Aggregate3 = (calls: unknown[] = []): string =>
    evmChainsCall('encodeMulticall3Aggregate3', [calls]) as string;
  const decodeMulticall3Aggregate3Result = (hexResult: string): unknown =>
    evmChainsCall('decodeMulticall3Aggregate3Result', [hexResult]);
  const callEvmRpc = async (chainKey: string, payload: unknown, timeoutMs = 6000): Promise<unknown> =>
    createEvmRpcTransport(String(chainKey || '').toLowerCase())(payload, timeoutMs);

  function mapEvmReceiptError(
    err: unknown,
    txHash?: string | null,
    zhOverride?: string | null,
    enOverride?: string | null
  ): unknown {
    const evm = getEvmChains();
    return evm && typeof evm.mapEvmReceiptError === 'function'
      ? evm.mapEvmReceiptError(err, txHash, t, zhOverride, enOverride)
      : err;
  }

  async function waitForEvmTxConfirmation(
    chainKey: string,
    txHash: string | null | undefined,
    timeoutMs = 45000
  ): Promise<EvmReceiptLike | null> {
    if (!txHash) return null;
    const getReceipt = createEvmChainReceiptGetter(chainKey);
    const evm = getEvmChains();
    if (!getReceipt || !evm) return null;
    try {
      return await evm.waitForEvmTxConfirmation({ getReceipt, txHash, timeoutMs });
    } catch (err) {
      throw mapEvmReceiptError(err, txHash);
    }
  }

  async function confirmEvmTxOrThrow(chainKey: string, txHash: string, timeoutMs = 45000): Promise<EvmReceiptLike | null> {
    const getReceipt = createEvmChainReceiptGetter(chainKey);
    const evm = getEvmChains();
    if (!evm || !getReceipt) throw mapEvmReceiptError({ code: 'EVM_CHAINS_UNAVAILABLE' }, txHash);
    try {
      return await evm.confirmEvmTxOrThrow({ getReceipt, txHash, timeoutMs });
    } catch (err) {
      throw mapEvmReceiptError(err, txHash);
    }
  }

  async function waitForApprovalReceipt(
    chainKey: string,
    txResp: EvmTxResponse | null | undefined
  ): Promise<EvmReceiptLike | null> {
    const getReceipt = createEvmChainReceiptGetter(chainKey);
    const evm = getEvmChains();
    if (!evm || !getReceipt)
      throw mapEvmReceiptError({ code: 'EVM_CHAINS_UNAVAILABLE' }, txResp && txResp.hash);
    try {
      return await evm.settleEvmTxResponse({ txResponse: txResp, getReceipt, timeoutMs: 45000 });
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      const hash = txResp && txResp.hash;
      if (code === 'EVM_RECEIPT_TIMEOUT')
        throw new Error(t('授权交易确认超时，请稍后重试', 'Approval confirmation timed out; please retry'));
      throw mapEvmReceiptError(
        err,
        hash,
        code === 'EVM_TX_REVERTED' ? t(`授权交易执行失败 (tx: ${hash})`, `Approval transaction reverted (tx: ${hash})`) : null
      );
    }
  }

  async function fetchEvmNativeAndErc20Balance(
    chainKey: string,
    evmAddress: string,
    tokenContract: string | null = null,
    decimals = 18
  ): Promise<Record<string, unknown> | null> {
    const key = String(chainKey || '').toLowerCase();
    const cfg = EVM_CHAINS[key];
    const evm = getEvmChains();
    if (!cfg || !evm) return null;
    try {
      return await evm.fetchEvmNativeAndErc20Balance({
        rpc: createEvmRpcTransport(key),
        toUnits: fromBaseUnits,
        chainKey: key,
        chainId: cfg.chainId,
        address: evmAddress,
        tokenContract,
        decimals
      });
    } catch (_) {
      return null;
    }
  }

  async function fetchEvmChainBalancesBatch(
    chainKey: string,
    evmAddress: string,
    tokenQueries: unknown[] = []
  ): Promise<unknown> {
    const key = String(chainKey || '').toLowerCase();
    const cfg = EVM_CHAINS[key];
    const evm = getEvmChains();
    if (!cfg || !evm) return null;
    try {
      const pool = getEvmRpcPool(key);
      return await evm.fetchEvmChainBalancesBatch({
        rpc: createEvmRpcTransport(key),
        toUnits: fromBaseUnits,
        chainKey: key,
        chainId: cfg.chainId,
        address: evmAddress,
        tokenQueries,
        supportsMulticall3: cfg.supportsMulticall3 !== false,
        allCooling: () => Boolean(pool && (pool.allCooling as () => boolean)())
      });
    } catch (_) {
      return null;
    }
  }

  function withEvmProviderFailover(
    chainKey: string,
    ethersLib: EthersLib | null,
    taskFn: (provider: EvmProviderLike) => Promise<unknown>
  ): Promise<unknown> {
    const key = String(chainKey || '').toLowerCase();
    const cfg = EVM_CHAINS[key];
    const evm = getEvmChains();
    if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));
    if (!evm) throw mapEvmReceiptError({ code: 'EVM_CHAINS_UNAVAILABLE' });
    return evm.runEvmWithProviderFailover({
      pool: getEvmRpcPool(key),
      ethers: ethersLib,
      chainId: cfg.chainId,
      name: cfg.name || key,
      task: (provider: EvmProviderLike) => taskFn(provider)
    });
  }

  function getEvmSendDomain(): EvmSignerCapabilityPort | null {
    const sendPort = typeof rtPorts.getDomainPort === 'function' ? rtPorts.getDomainPort('send') : null;
    if (sendPort && typeof sendPort.createEvmSignerCapability === 'function') return sendPort;
    const uiPort = typeof rtPorts.getDomainPort === 'function' ? rtPorts.getDomainPort('ui') : null;
    return uiPort && typeof uiPort.createEvmSignerCapability === 'function' ? uiPort : null;
  }

  function evmSendBaseDeps(): EvmSendBaseDeps {
    return {
      framework: getEvmSendDomain(),
      ethersLib: getEthersLib(),
      evmChains: EVM_CHAINS,
      createReceiptGetter: createEvmChainReceiptGetter,
      withProviderFailover: withEvmProviderFailover,
      callEvmRpc,
      requestMpcSignature: (req) => rtPorts.api.requestNearMpcChainSignature(req),
      confirmTx: confirmEvmTxOrThrow,
      waitApprovalReceipt: waitForApprovalReceipt,
      translate: t
    };
  }

  async function executeEvmSend(opts: EvmSendOptions = {}): Promise<EvmTxResponse> {
    return evmChainsCall('executeEvmSendFlow', [{ ...opts, ...evmSendBaseDeps() }]) as Promise<EvmTxResponse>;
  }

  async function sendEvmContractCall({
    wallet,
    chainKey,
    to,
    data = '0x',
    value = '0',
    approvalToken = null,
    spender = null,
    approvalAmount = null,
    mode = 'auto',
    gasPriceWei = null,
    gasLimit = null
  }: SendEvmContractCallArgs): Promise<EvmTxResponse> {
    return executeEvmSend({
      mode,
      wallet,
      chainKey,
      to,
      data,
      value,
      approvalToken,
      spender,
      amountRaw: approvalAmount,
      gasPriceWei,
      gasLimit
    });
  }

  async function sendEvmStepsOnChains(opts: EvmSendOptions = {}): Promise<EvmTxResponse> {
    return evmChainsCall('sendEvmStepsFlow', [
      { ...opts, ...evmSendBaseDeps(), executeSingleSend: executeEvmSend }
    ]) as Promise<EvmTxResponse>;
  }

  async function sendEvmSignedTransaction({
    chainKey,
    privateKey,
    to,
    data = '0x',
    value = '0',
    approvalToken = null,
    spender = null,
    amountRaw = null,
    gasPriceWei = null,
    gasLimit = null
  }: SendEvmSignedTransactionArgs): Promise<EvmTxResponse> {
    return executeEvmSend({
      mode: 'local',
      wallet: { evmPrivateKey: privateKey },
      chainKey,
      to,
      data,
      value,
      approvalToken,
      spender,
      amountRaw,
      gasPriceWei,
      gasLimit
    });
  }

  async function sendEvmMpcSignedTransaction({
    wallet,
    chainKey,
    to,
    data = '0x',
    value = '0',
    approvalToken = null,
    spender = null,
    amountRaw = null,
    path = 'ethereum-1',
    gasPriceWei = null,
    gasLimit = null
  }: SendEvmMpcSignedTransactionArgs): Promise<EvmTxResponse> {
    return executeEvmSend({
      mode: 'mpc',
      wallet,
      chainKey,
      to,
      data,
      value,
      approvalToken,
      spender,
      amountRaw,
      mpcPath: path,
      gasPriceWei,
      gasLimit
    });
  }

  async function signEvmTypedDataUnified({
    wallet,
    domain,
    types,
    value,
    path = 'ethereum-1'
  }: SignEvmTypedDataParams = {}): Promise<unknown> {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const ethersLib = getEthersLib();
    if (!ethersLib) throw new Error(t('EVM 签名库 ethers 不可用', 'EVM signer library ethers unavailable'));
    const evm = getEvmChains();
    if (!evm) throw evmChainsCall('mapEvmTypedDataError', [{ code: 'EVM_CHAINS_UNAVAILABLE' }, t]);
    const resolvedWallet = await ensureWalletSigningKeysAsync(wallet);
    try {
      return await evm.signEvmTypedData({
        ethers: ethersLib,
        wallet: resolvedWallet,
        domain,
        types,
        value,
        path,
        requestMpcSignature: (req) => rtPorts.api.requestNearMpcChainSignature({ ...req, wallet: resolvedWallet })
      });
    } catch (err) {
      throw evm.mapEvmTypedDataError(err, t);
    }
  }

  async function executeEvmTransfer(opts: EvmTransferArgs = {}): Promise<EvmTxResponse> {
    return evmChainsCall('executeEvmTransferFlow', [
      {
        ...opts,
        ...evmSendBaseDeps(),
        ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
        validateBalance: validateSufficientChainBalance,
        resolveChainBalance: resolveWalletChainBalance,
        fetchNativeAndErc20Balance: fetchEvmNativeAndErc20Balance,
        toBaseUnits,
        sendLocalTx: sendEvmSignedTransaction,
        sendMpcTx: sendEvmMpcSignedTransaction
      }
    ]) as Promise<EvmTxResponse>;
  }
  // ==================== EVM DEX 报价与执行（薄 delegate） ====================
  function normalizeArcUsdcParams(params: Record<string, unknown> = {}): unknown {
    return evmChainsCall('normalizeArcUsdcParams', [params]);
  }

  async function quoteArcNetworkDexSwap(params: EvmDexQuoteArgs = {}): Promise<EvmDexQuoteResult> {
    return quoteEvmDexSwap({ ...params, chainKey: 'arc' });
  }

  async function quoteEvmDexSwap(params: EvmDexQuoteArgs = {}): Promise<EvmDexQuoteResult> {
    return evmChainsCall('quoteEvmDexSwapFlow', [
      {
        feeReceiver: DEFAULT_EVM_FEE_RECEIVER,
        ...params,
        evmChains: EVM_CHAINS,
        aggCooldownStore: _aggCooldownUntil,
        withQuoteCacheAndDedup,
        fetchJson: fetchJsonWithTimeout,
        raceWithGraceWindow,
        fromBaseUnits,
        openOceanApiUrl: OPENOCEAN_API_URL,
        lifiApiUrl: LIFI_API_URL,
        translate: t
      }
    ]) as Promise<EvmDexQuoteResult>;
  }

  async function executeEvmDexSwap(params: EvmDexExecArgs = {}): Promise<EvmTxResponse> {
    return evmChainsCall('executeEvmDexSwapFlow', [
      {
        feeReceiver: DEFAULT_EVM_FEE_RECEIVER,
        ...params,
        evmChains: EVM_CHAINS,
        aggCooldownStore: _aggCooldownUntil,
        fetchJson: fetchJsonWithTimeout,
        fromBaseUnits,
        validateBalance: validateSufficientChainBalance,
        resolveChainBalance: resolveWalletChainBalance,
        fetchNativeAndErc20Balance: fetchEvmNativeAndErc20Balance,
        ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
        sendContractCall: sendEvmContractCall,
        toFriendlyError: toUserFriendlyError as unknown as ToFriendlyError,
        openOceanApiUrl: OPENOCEAN_API_URL,
        lifiApiUrl: LIFI_API_URL,
        translate: t
      }
    ]) as Promise<EvmTxResponse>;
  }

  async function executeEvmRawSteps(params: EvmRawStepsArgs = {}): Promise<EvmTxResponse> {
    return evmChainsCall('executeEvmRawStepsFlow', [
      {
        ...params,
        evmChains: EVM_CHAINS,
        ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
        sendEvmSteps: sendEvmStepsOnChains,
        translate: t
      }
    ]) as Promise<EvmTxResponse>;
  }
  return {
    _evmChainsBridge,
    _evmChainsWarned,
    getEvmChains,
    evmChainsCall,
    createEvmRpcTransport,
    createEvmChainReceiptGetter,
    sliceEvmUint256WordHex,
    encodeMulticall3Aggregate3,
    decodeMulticall3Aggregate3Result,
    callEvmRpc,
    mapEvmReceiptError,
    waitForEvmTxConfirmation,
    confirmEvmTxOrThrow,
    waitForApprovalReceipt,
    fetchEvmNativeAndErc20Balance,
    fetchEvmChainBalancesBatch,
    LIFI_API_URL,
    withEvmProviderFailover,
    evmSendBaseDeps,
    executeEvmSend,
    sendEvmContractCall,
    sendEvmStepsOnChains,
    sendEvmSignedTransaction,
    sendEvmMpcSignedTransaction,
    signEvmTypedDataUnified,
    executeEvmTransfer,
    normalizeArcUsdcParams,
    quoteArcNetworkDexSwap,
    quoteEvmDexSwap,
    executeEvmDexSwap,
    executeEvmRawSteps
  };
}
