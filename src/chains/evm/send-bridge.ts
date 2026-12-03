// Chains 层 · EVM 签名能力装配、发送桥接与旧路径兜底编排（私钥/钱包对象只停留在 Chains）。
// 依赖规则：不 import UI / Domain / 旧全局；Domain 用例通过注入的 framework 端口调用。
import { findEvmChainKeyById } from './registry.ts';
import { assertPositiveBaseUnits, encodeErc20TransferCalldata, isNativeEvmToken } from './erc20.ts';
import { isValidEvmAddress, type EthersLib, type EvmProviderLike, type EvmProviderRunner, type EvmReceiptLike } from './transfer.ts';
import { mapEvmTransferInputError, type EvmTranslate } from './errors.ts';
import type { EvmSignerCapabilityLike } from './adapter.ts';

/** 注入的钱包对象（本模块读取的字段；私钥只在 Chains 内使用）。 */
export interface EvmSendWallet {
  evmPrivateKey?: string | null;
  evmAddress?: string | null;
  mpcEvmAddress?: string | null;
  nearNamedAccount?: string | null;
  nearAddress?: string | null;
  nearPublicKey?: string | null;
  nearPrivateKey?: string | null;
  erc20Balances?: Record<string, Record<string, number>> | null;
}

/** 组合根注入的 EVM 链配置表。 */
export type EvmChainsTable = Record<string, { chainId?: number; symbol?: string; explorer?: string; gasReserve?: number } | undefined>;

/** 旧层 EVM 发送器（兜底路径，正常路径走 Chains 适配器）。 */
export interface EvmLegacySenderLike {
  sendMpc?: (opts: Record<string, unknown>) => Promise<unknown>;
  sendLocal?: (opts: Record<string, unknown>) => Promise<unknown>;
}

/** 组合根注入的 framework 端口（全部可选：缺哪个就走对应的兜底分支）。 */
export interface EvmSendFrameworkLike {
  createEvmSignerCapability?: (opts: Record<string, unknown>) => EvmSignerCapabilityLike;
  createEvmCallAdapter?: (opts: Record<string, unknown>) => unknown;
  createLegacyEvmSender?: (opts: Record<string, unknown>) => EvmLegacySenderLike;
  executeEvmContractCallOnChain?: (opts: Record<string, unknown>) => Promise<unknown>;
  executeEvmStepsOnChain?: (opts: Record<string, unknown>) => Promise<unknown>;
  executeEvmTransferOnChain?: (opts: Record<string, unknown>) => Promise<unknown>;
  mapEvmSendError?: (err: unknown, translate: EvmTranslate) => unknown;
}

/** 节点级故障转移执行器（组合根注入）。 */
export type EvmWithProviderFailover = <T>(
  chainKey: string,
  ethersLib: EthersLib | null | undefined,
  task: (provider: EvmProviderLike) => Promise<T>
) => Promise<T>;

/** RPC 直连执行器（回执兜底用）。 */
export type EvmCallRpcPort = (chainKey: string, payload: unknown, timeoutMs: number) => Promise<unknown>;

/** 链级回执查询器工厂。 */
export type EvmReceiptGetterFactory = (chainKey: string) => ((txHash: string) => Promise<EvmReceiptLike | null>) | null;

/** 发送依赖：ethers + provider 执行器 + 回执查询。 */
export interface EvmSendDeps {
  ethers: EthersLib | null | undefined;
  runWithProvider: EvmProviderRunner;
  getReceipt: (txHash: string) => Promise<EvmReceiptLike | null>;
}

export function createEvmSendDeps({
  chainKey,
  ethersLib,
  createReceiptGetter,
  withProviderFailover,
  callEvmRpc
}: {
  chainKey?: string;
  ethersLib?: EthersLib | null;
  createReceiptGetter?: EvmReceiptGetterFactory | null;
  withProviderFailover?: EvmWithProviderFailover | null;
  callEvmRpc?: EvmCallRpcPort | null;
} = {}): EvmSendDeps {
  const key = String(chainKey || '').toLowerCase();
  const getReceipt = typeof createReceiptGetter === 'function' ? createReceiptGetter(key) : null;
  const failover = withProviderFailover as EvmWithProviderFailover;
  const rpcCall = callEvmRpc;
  return {
    ethers: ethersLib,
    runWithProvider: ((taskFn) => failover(key, ethersLib, (provider) => taskFn(provider))) as EvmProviderRunner,
    getReceipt: getReceipt || ((txHash: string) => {
      if (typeof rpcCall !== 'function') return Promise.resolve(null);
      return rpcCall(key, { jsonrpc: '2.0', id: 'receipt', method: 'eth_getTransactionReceipt', params: [txHash] }, 5000)
        .then((res) => ((res && (res as { result?: unknown }).result) || null) as EvmReceiptLike | null);
    })
  };
}

export function createEvmSendAdapter({
  framework,
  ethersLib,
  wallet,
  mode = 'auto',
  mpcPath = 'ethereum-1',
  chainKey,
  chainId,
  explorerBase,
  evmChains,
  createReceiptGetter,
  withProviderFailover,
  callEvmRpc,
  requestMpcSignature,
  translate
}: {
  framework?: EvmSendFrameworkLike | null;
  ethersLib?: EthersLib | null;
  wallet?: EvmSendWallet | null;
  mode?: 'auto' | 'local' | 'mpc' | string;
  mpcPath?: string;
  chainKey?: string;
  chainId?: number | string | null;
  explorerBase?: string;
  evmChains?: EvmChainsTable | null;
  createReceiptGetter?: EvmReceiptGetterFactory | null;
  withProviderFailover?: EvmWithProviderFailover | null;
  callEvmRpc?: EvmCallRpcPort | null;
  requestMpcSignature?: (request: Record<string, unknown>) => Promise<unknown>;
  translate?: EvmTranslate;
} = {}): unknown {
  const t: EvmTranslate = typeof translate === 'function' ? translate : (zh: string) => zh;
  const factory = framework && framework.createEvmSignerCapability;
  if (typeof factory !== 'function') {
    throw new Error(t('EVM 签名能力桥接不可用', 'EVM signer capability bridge unavailable'));
  }
  const capability = factory({
    wallet,
    ethers: ethersLib,
    mode,
    mpcPath,
    requestMpcSignature: (req: Record<string, unknown>) => (requestMpcSignature as (request: Record<string, unknown>) => Promise<unknown>)({ ...req, wallet })
  });
  const key = String(chainKey || '').toLowerCase();
  const cfg = (evmChains && evmChains[key]) || {};
  if (!framework || typeof framework.createEvmCallAdapter !== 'function') {
    throw new Error(t('EVM 签名能力桥接不可用', 'EVM signer capability bridge unavailable'));
  }
  const deps = createEvmSendDeps({ chainKey: key, ethersLib, createReceiptGetter, withProviderFailover, callEvmRpc });
  return framework.createEvmCallAdapter({
    ethers: ethersLib,
    capability,
    chainKey: key,
    chainId: chainId !== undefined && chainId !== null ? chainId : cfg.chainId,
    explorerBase: explorerBase || cfg.explorer || '',
    runWithProvider: deps.runWithProvider,
    getReceipt: deps.getReceipt
  });
}

function mapSendErrorWithFramework(err: unknown, framework: EvmSendFrameworkLike | null | undefined, t: EvmTranslate): unknown {
  if (err && framework && typeof framework.mapEvmSendError === 'function') {
    return framework.mapEvmSendError(err, t);
  }
  return err;
}

export function sendEvmViaLegacySender({
  framework,
  ethersLib,
  mode,
  wallet,
  chainKey,
  to,
  data,
  value,
  approvalToken,
  spender,
  amountRaw,
  mpcPath,
  gasPriceWei,
  gasLimit,
  evmChains,
  requestMpcSignature,
  withProviderFailover,
  confirmTx,
  waitApprovalReceipt,
  translate
}: {
  framework?: EvmSendFrameworkLike | null;
  ethersLib?: EthersLib | null;
  mode?: 'auto' | 'local' | 'mpc' | string;
  wallet?: EvmSendWallet | null;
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
  evmChains?: EvmChainsTable | null;
  requestMpcSignature?: (request: Record<string, unknown>) => Promise<unknown>;
  withProviderFailover?: EvmWithProviderFailover | null;
  confirmTx?: ((opts: Record<string, unknown>) => unknown) | null;
  waitApprovalReceipt?: ((opts: Record<string, unknown>) => Promise<unknown>) | null;
  translate?: EvmTranslate;
} = {}): Promise<unknown> {
  const t: EvmTranslate = typeof translate === 'function' ? translate : (zh: string) => zh;
  if (!framework || typeof framework.createLegacyEvmSender !== 'function' || !ethersLib) {
    throw new Error(t('EVM 发送桥接不可用', 'EVM send bridge unavailable'));
  }
  const key = String(chainKey || '').toLowerCase();
  console.warn('[evm] Chains bridge unavailable; falling back to legacy EVM sender', { chainKey: key, mode });
  const legacy = framework.createLegacyEvmSender({
    ethers: ethersLib,
    t,
    chains: evmChains,
    requestMpcChainSignature: (req: Record<string, unknown>) => (requestMpcSignature as (request: Record<string, unknown>) => Promise<unknown>)(req),
    withProvider: (targetKey: string, taskFn: (provider: EvmProviderLike) => Promise<unknown>) => (withProviderFailover as EvmWithProviderFailover)(targetKey, ethersLib, taskFn),
    confirmTx,
    waitApprovalReceipt
  });
  const useMpc = mode === 'mpc' || (mode !== 'local' && !(wallet && wallet.evmPrivateKey));
  const sendMpc = legacy.sendMpc as (opts: Record<string, unknown>) => Promise<unknown>;
  const sendLocal = legacy.sendLocal as (opts: Record<string, unknown>) => Promise<unknown>;
  return useMpc
    ? sendMpc({ wallet, chainKey: key, to, data, value, approvalToken, spender, amountRaw, path: mpcPath || 'ethereum-1', gasPriceWei, gasLimit })
    : sendLocal({ privateKey: wallet && wallet.evmPrivateKey, chainKey: key, to, data, value, approvalToken, spender, amountRaw, gasPriceWei, gasLimit });
}

export async function executeEvmSendFlow({
  mode = 'auto',
  wallet,
  chainKey,
  to,
  data = '0x',
  value = '0',
  approvalToken = null,
  spender = null,
  amountRaw = null,
  mpcPath,
  gasPriceWei = null,
  gasLimit = null,
  framework,
  ethersLib,
  evmChains,
  createReceiptGetter,
  withProviderFailover,
  callEvmRpc,
  requestMpcSignature,
  confirmTx,
  waitApprovalReceipt,
  translate
}: {
  mode?: 'auto' | 'local' | 'mpc' | string;
  wallet?: EvmSendWallet | null;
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
  framework?: EvmSendFrameworkLike | null;
  ethersLib?: EthersLib | null;
  evmChains?: EvmChainsTable | null;
  createReceiptGetter?: EvmReceiptGetterFactory | null;
  withProviderFailover?: EvmWithProviderFailover | null;
  callEvmRpc?: EvmCallRpcPort | null;
  requestMpcSignature?: (request: Record<string, unknown>) => Promise<unknown>;
  confirmTx?: ((opts: Record<string, unknown>) => unknown) | null;
  waitApprovalReceipt?: ((opts: Record<string, unknown>) => Promise<unknown>) | null;
  translate?: EvmTranslate;
} = {}): Promise<unknown> {
  const t: EvmTranslate = typeof translate === 'function' ? translate : (zh: string) => zh;
  if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
  const key = String(chainKey || '').toLowerCase();
  const cfg = evmChains && evmChains[key];
  if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));
  if (
    framework &&
    ethersLib &&
    typeof framework.executeEvmContractCallOnChain === 'function' &&
    typeof framework.createEvmSignerCapability === 'function' &&
    typeof framework.createEvmCallAdapter === 'function'
  ) {
    try {
      const adapter = createEvmSendAdapter({
        framework,
        ethersLib,
        wallet,
        mode,
        mpcPath: mpcPath || 'ethereum-1',
        chainKey: key,
        chainId: cfg.chainId,
        explorerBase: cfg.explorer,
        evmChains,
        createReceiptGetter,
        withProviderFailover,
        callEvmRpc,
        requestMpcSignature,
        translate: t
      });
      return await framework.executeEvmContractCallOnChain({
        adapter,
        to,
        data,
        value,
        approvalToken,
        spender,
        approvalAmount: amountRaw,
        gasPriceWei,
        gasLimit
      });
    } catch (err) {
      throw mapSendErrorWithFramework(err, framework, t);
    }
  }
  return sendEvmViaLegacySender({
    framework,
    ethersLib,
    mode,
    wallet,
    chainKey: key,
    to,
    data,
    value,
    approvalToken,
    spender,
    amountRaw,
    mpcPath,
    gasPriceWei,
    gasLimit,
    evmChains,
    requestMpcSignature,
    withProviderFailover,
    confirmTx,
    waitApprovalReceipt,
    translate: t
  });
}

export async function sendEvmStepsFlow({
  wallet,
  chainKey,
  chainId,
  steps = [],
  mode = 'auto',
  framework,
  ethersLib,
  evmChains,
  createReceiptGetter,
  withProviderFailover,
  callEvmRpc,
  requestMpcSignature,
  executeSingleSend,
  translate
}: {
  wallet?: EvmSendWallet | null;
  chainKey?: string;
  chainId?: number | string | null;
  steps?: Array<Record<string, unknown>>;
  mode?: 'auto' | 'local' | 'mpc' | string;
  framework?: EvmSendFrameworkLike | null;
  ethersLib?: EthersLib | null;
  evmChains?: EvmChainsTable | null;
  createReceiptGetter?: EvmReceiptGetterFactory | null;
  withProviderFailover?: EvmWithProviderFailover | null;
  callEvmRpc?: EvmCallRpcPort | null;
  requestMpcSignature?: (request: Record<string, unknown>) => Promise<unknown>;
  executeSingleSend?: (opts: Record<string, unknown>) => Promise<unknown>;
  translate?: EvmTranslate;
} = {}): Promise<unknown> {
  const t: EvmTranslate = typeof translate === 'function' ? translate : (zh: string) => zh;
  if (
    framework &&
    ethersLib &&
    typeof framework.executeEvmStepsOnChain === 'function' &&
    typeof framework.createEvmSignerCapability === 'function' &&
    typeof framework.createEvmCallAdapter === 'function'
  ) {
    try {
      const adapter = createEvmSendAdapter({
        framework,
        ethersLib,
        wallet,
        mode,
        mpcPath: 'ethereum-1',
        chainKey,
        chainId,
        evmChains,
        createReceiptGetter,
        withProviderFailover,
        callEvmRpc,
        requestMpcSignature,
        translate: t
      });
      return await framework.executeEvmStepsOnChain({
        adapter,
        steps,
        resolveChain: (cid: unknown) => {
          const found = findEvmChainKeyById(cid);
          const table = evmChains as EvmChainsTable;
          return found && table[found] ? { chainKey: found, chainId: table[found]!.chainId, explorerBase: table[found]!.explorer } : null;
        },
        createChainDeps: (chain: { chainKey: string }) => createEvmSendDeps({
          chainKey: chain.chainKey,
          ethersLib,
          createReceiptGetter,
          withProviderFailover,
          callEvmRpc
        })
      });
    } catch (err) {
      throw mapSendErrorWithFramework(err, framework, t);
    }
  }
  console.warn('[evm] Chains batch bridge unavailable; executing steps sequentially via legacy EVM sender', { chainKey });
  const single = executeSingleSend as (opts: Record<string, unknown>) => Promise<unknown>;
  let lastRes: unknown = null;
  for (const step of steps) {
    const stepChainId = Number(step.chainId || chainId);
    const targetKey = findEvmChainKeyById(stepChainId) || chainKey;
    lastRes = await single({
      mode: 'auto',
      wallet,
      chainKey: targetKey,
      to: step.to,
      data: step.data,
      value: step.value !== undefined ? String(step.value) : '0',
      gasLimit: step.gasLimit || step.gas || null
    });
  }
  return lastRes;
}

export async function executeEvmTransferFlow({
  wallet,
  chainKey,
  toAddress,
  amount,
  tokenContract = null,
  decimals = 18,
  tokenBalance = null,
  gasBuffer = null,
  gasPriceWei = null,
  gasLimit = null,
  framework,
  ethersLib,
  evmChains,
  createReceiptGetter,
  withProviderFailover,
  callEvmRpc,
  requestMpcSignature,
  ensureWalletSigningKeys,
  validateBalance,
  resolveChainBalance,
  fetchNativeAndErc20Balance,
  toBaseUnits,
  sendLocalTx,
  sendMpcTx,
  translate
}: {
  wallet?: EvmSendWallet | null;
  chainKey?: string;
  toAddress?: string | null;
  amount?: string | number;
  tokenContract?: string | null;
  decimals?: number;
  tokenBalance?: number | null;
  gasBuffer?: number | null;
  gasPriceWei?: string | number | bigint | null;
  gasLimit?: string | number | bigint | null;
  framework?: EvmSendFrameworkLike | null;
  ethersLib?: EthersLib | null;
  evmChains?: EvmChainsTable | null;
  createReceiptGetter?: EvmReceiptGetterFactory | null;
  withProviderFailover?: EvmWithProviderFailover | null;
  callEvmRpc?: EvmCallRpcPort | null;
  requestMpcSignature?: (request: Record<string, unknown>) => Promise<unknown>;
  ensureWalletSigningKeys?: ((wallet: EvmSendWallet) => Promise<unknown>) | null;
  validateBalance?: ((opts: Record<string, unknown>) => unknown) | null;
  resolveChainBalance?: ((wallet: EvmSendWallet, chainKey: string) => unknown) | null;
  fetchNativeAndErc20Balance?: ((chainKey: string, address: string, tokenContract: string | null, decimals: number) => Promise<{ tokenFormatted?: number | null } | null>) | null;
  toBaseUnits?: ((amount: string | number | undefined, decimals: number) => string) | null;
  sendLocalTx?: ((opts: Record<string, unknown>) => Promise<unknown>) | null;
  sendMpcTx?: ((opts: Record<string, unknown>) => Promise<unknown>) | null;
  translate?: EvmTranslate;
} = {}): Promise<unknown> {
  const t: EvmTranslate = typeof translate === 'function' ? translate : (zh: string) => zh;
  if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
  const key = String(chainKey || '').toLowerCase();
  const cfg = evmChains && evmChains[key];
  if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));

  const dest = String(toAddress || '').trim();
  if (!isValidEvmAddress(dest)) throw new Error(t('EVM 收款地址无效', 'Invalid EVM recipient address'));

  await (ensureWalletSigningKeys as (wallet: EvmSendWallet) => Promise<unknown>)(wallet);
  const isNative = isNativeEvmToken(tokenContract);
  const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);
  const checkBalance = validateBalance as (opts: Record<string, unknown>) => unknown;
  const units = toBaseUnits as (amount: string | number | undefined, decimals: number) => string;

  const callTransferBridge =
    framework &&
    ethersLib &&
    typeof framework.executeEvmTransferOnChain === 'function' &&
    typeof framework.createEvmSignerCapability === 'function' &&
    typeof framework.createEvmCallAdapter === 'function'
      ? (tokenContractArg: string | null, amountRawTx: string) => {
          const adapter = createEvmSendAdapter({
            framework,
            ethersLib,
            wallet,
            mode: 'auto',
            mpcPath: 'ethereum-1',
            chainKey: key,
            chainId: cfg.chainId,
            explorerBase: cfg.explorer,
            evmChains,
            createReceiptGetter,
            withProviderFailover,
            callEvmRpc,
            requestMpcSignature,
            translate: t
          });
          return (framework.executeEvmTransferOnChain as (opts: Record<string, unknown>) => Promise<unknown>)({
            adapter,
            toAddress: dest,
            tokenContract: tokenContractArg,
            amountRaw: amountRawTx,
            gasPriceWei,
            gasLimit
          });
        }
      : null;

  if (isNative) {
    checkBalance({ wallet, chain: key, tokenSymbol: cfg.symbol, amount, isNative: true, gasBuffer });
    if (!wallet.evmAddress || (!wallet.evmPrivateKey && !hasNearMpc)) {
      throw new Error(t('NEAR 主账户或 MPC EVM 地址不可用', 'NEAR Master Account or MPC EVM address unavailable'));
    }
    const weiStr = units(amount, 18);
    try {
      assertPositiveBaseUnits(weiStr);
    } catch (err) {
      throw mapEvmTransferInputError(err, t);
    }
    if (callTransferBridge) return callTransferBridge(null, weiStr);
    if (wallet.evmPrivateKey) {
      return (sendLocalTx as (opts: Record<string, unknown>) => Promise<unknown>)({ chainKey: key, privateKey: wallet.evmPrivateKey, to: dest, data: '0x', value: weiStr, gasPriceWei, gasLimit });
    }
    return (sendMpcTx as (opts: Record<string, unknown>) => Promise<unknown>)({ wallet, chainKey: key, to: dest, data: '0x', value: weiStr, path: 'ethereum-1', gasPriceWei, gasLimit });
  }

  let effectiveErc20: number | null =
    tokenBalance !== null && tokenBalance !== undefined
      ? tokenBalance
      : (wallet.erc20Balances && wallet.erc20Balances[key] && wallet.erc20Balances[key][String(tokenContract).toLowerCase()] !== undefined
          ? wallet.erc20Balances[key][String(tokenContract).toLowerCase()]
          : null);
  if (effectiveErc20 === null && wallet.evmAddress) {
    const fetched = await (fetchNativeAndErc20Balance as (chainKey: string, address: string, tokenContract: string | null, decimals: number) => Promise<{ tokenFormatted?: number | null } | null>)(key, wallet.evmAddress, tokenContract, decimals).catch(() => null);
    if (fetched && fetched.tokenFormatted !== null && fetched.tokenFormatted !== undefined) {
      effectiveErc20 = fetched.tokenFormatted;
    }
  }
  if (effectiveErc20 !== null) {
    checkBalance({ wallet, chain: key, tokenSymbol: 'TOKEN', amount, isNative: false, tokenBalance: effectiveErc20 });
  }
  checkBalance({
    wallet,
    chain: key,
    tokenSymbol: cfg.symbol,
    amount: cfg.gasReserve,
    isNative: false,
    tokenBalance: (resolveChainBalance as (wallet: EvmSendWallet, chainKey: string) => unknown)(wallet, key)
  });

  if (!wallet.evmAddress || (!wallet.evmPrivateKey && !hasNearMpc)) {
    throw new Error(t('NEAR 主账户或 MPC EVM 地址不可用', 'NEAR Master Account or MPC EVM address unavailable'));
  }

  const rawUnits = units(amount, decimals);
  let data: string;
  try {
    data = encodeErc20TransferCalldata({ to: dest, amountRaw: rawUnits });
  } catch (err) {
    throw mapEvmTransferInputError(err, t);
  }

  if (callTransferBridge) return callTransferBridge(tokenContract, rawUnits);
  if (wallet.evmPrivateKey) {
    return (sendLocalTx as (opts: Record<string, unknown>) => Promise<unknown>)({ chainKey: key, privateKey: wallet.evmPrivateKey, to: tokenContract, data, value: '0' });
  }
  return (sendMpcTx as (opts: Record<string, unknown>) => Promise<unknown>)({ wallet, chainKey: key, to: tokenContract, data, value: '0', path: 'ethereum-1' });
}
