// Chains 层 · 合约/常量出口与各链宿主装配（迁移自 legacy/modules/chain-contracts.mjs）。
// 宿主依赖（root / getInfra / getChainsShared / requireLegacyModule / getApi）
// 由 src/chains/shared/contracts-surface.mjs 在首次调用时注入；
// 模块本身不 import 任何上层（depcruise: Chains 不得依赖 UI/Domain），也不持有 IIFE 作用域。
//
// src/chains/shared/contracts-surface.mjs 静态 import 本模块并调用 bindContractsHost 注入宿主能力，
// 不再经 globalThis 全局桥分发；Node 单测直接 import 同一份 ESM。
//
// 数据表不复制：EVM_CHAINS / DEFAULT_GAS_BUFFERS / NEAR_DCL_POOLS 是只读 lazy 代理，
// STAKING_POOLS 直接指向 nearCAInfra.STAKING_POOLS 同一数组。

import * as evmRegistryModule from '../evm/registry.mjs';
import * as refDexModule from '../near/ref-dex-quotes.mjs';

let _host = null;
let _hosts = null;
let _consts = null;
let _chainsShared = null;
let _evmRegistry = null;
let _sharedNearIntents = null;
let _extraStakingPoolsModule = null;
let _pendingSubHosts = Object.create(null);

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindContractsHost(nextHost) {
  _host = nextHost && typeof nextHost === 'object' ? nextHost : null;
  _hosts = null;
  _consts = null;
  _chainsShared = null;
  _evmRegistry = null;
  _sharedNearIntents = null;
  _extraStakingPoolsModule = null;
  _pendingSubHosts = Object.create(null);
  STAKING_POOLS = null;
  SOLANA_RPC_ENDPOINTS = null;
  REF_FINANCE_CONTRACT = null;
  DCL_CONTRACT_ID = null;
  KNOWN_REF_V2_POOLS = null;
  NEAR_DCL_POOLS = null;
  if (_host) buildConsts();
}

function host() {
  if (!_host) throw new Error('CONTRACTS_HOST_MISSING');
  return _host;
}

const getInfra = () => (typeof host().getInfra === 'function' ? host().getInfra() : null);

function getChainsShared() {
  if (_chainsShared) return _chainsShared;
  const h = host();
  const bridged = (typeof h.getChainsShared === 'function' && h.getChainsShared()) || null;
  return (_chainsShared = bridged);
}

function getEvmRegistry() {
  if (_evmRegistry) return _evmRegistry;
  const mod = evmRegistryModule;
  return (mod && mod.EVM_CHAINS) ? (_evmRegistry = mod) : null;
}

const lazyTable = (read) => new Proxy(Object.create(null), {
  get: (_t, key) => { const table = read(); return table ? table[key] : undefined; },
  has: (_t, key) => Boolean(read() && key in read()),
  ownKeys: () => { const table = read(); return table ? Reflect.ownKeys(table) : []; },
  getOwnPropertyDescriptor: (_t, key) => {
    const table = read();
    if (!table || !Object.prototype.hasOwnProperty.call(table, key)) return undefined;
    return { value: table[key], enumerable: true, configurable: true, writable: false };
  },
  set: () => false, deleteProperty: () => false
});

export const NEAR_RPC_URL = 'https://rpc.mainnet.near.org';
/** Solana RPC 端点由旧分片 000 注入（迁移前就在那片，test/21 以源码文本钉住优先级），此处不内置第二份。 */
export let SOLANA_RPC_ENDPOINTS = null;
export const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11';
export const V1_SIGNER_CONTRACT = 'v1.signer';
export const EVM_CHAINS = lazyTable(() => { const registry = getEvmRegistry(); return registry ? registry.EVM_CHAINS : null; });

let _gasBufferTable = null;
export const DEFAULT_GAS_BUFFERS = lazyTable(() => {
  if (_gasBufferTable) return _gasBufferTable;
  const shared = getChainsShared();
  return (_gasBufferTable = shared && typeof shared.readMergedGasBuffers === 'function' ? shared.readMergedGasBuffers(getEvmRegistry) : null);
});

/** 质押池表：与 Infra 唯一实现（src/infra/staking-pools.mjs）同一数组，复制一份会让指标回填失效。 */
export let STAKING_POOLS = null;
/** Ref / DCL 常量（迁移前由 010/120 分片在求值时解析；现在由 bindContractsHost 解析同一份来源）。 */
export let REF_FINANCE_CONTRACT = null;
export let DCL_CONTRACT_ID = null;
export let KNOWN_REF_V2_POOLS = null;
export let NEAR_DCL_POOLS = null;

function readStakingPools() {
  const portInfra = typeof host().getDomainPort === 'function' ? host().getDomainPort('infra') : null;
  const hostInfra = getInfra() || null;
  const infra = (hostInfra && Array.isArray(hostInfra.STAKING_POOLS) ? hostInfra : null)
    || (portInfra && Array.isArray(portInfra.STAKING_POOLS) ? portInfra : null)
    || (_extraStakingPoolsModule && Array.isArray(_extraStakingPoolsModule.STAKING_POOLS) ? _extraStakingPoolsModule : null);
  if (infra) return infra.STAKING_POOLS;
  return [];
}

/** Ref / DCL 常量：先在 intents 端口取（同一份字面量），再回退 Chains 的 ref-dex 唯一实现。 */
function nearIntentsExports() {
  if (_sharedNearIntents) return _sharedNearIntents;
  const intentsPort = typeof host().getDomainPort === 'function' ? host().getDomainPort('intents') : null;
  if (intentsPort) return (_sharedNearIntents = intentsPort);
  const mod = refDexModule;
  return (_sharedNearIntents = mod || {}); // 两路都没有时保持 {}（与迁移前一致：常量为空回退字面量）
}

const refDexExports = () => refDexModule || null;

function buildConsts() {
  if (_consts) return _consts;
  const h = host();
  const root = h.root || null;
  const nexus = (root && root.NEXUS_ENDPOINTS) || (root ? (root.NEXUS_ENDPOINTS = {}) : {});
  const NEAR_RPC_ENDPOINTS = nexus.NEAR_RPC_ENDPOINTS || (nexus.NEAR_RPC_ENDPOINTS = ['https://free.rpc.fastnear.com', 'https://near.drpc.org', NEAR_RPC_URL]);
  const intentExports = nearIntentsExports();
  const refDex = refDexExports();
  const resolvedRefFinanceContract = (refDex && refDex.REF_FINANCE_CONTRACT) || 'v2.ref-finance.near';
  const resolvedRefSmartRouterUrl = intentExports.REF_SMART_ROUTER_URL || (refDex && refDex.REF_SMART_ROUTER_URL) || 'https://smartrouter.ref.finance/findPath';
  const resolvedDclContractId = intentExports.DCL_CONTRACT_ID || (refDex && refDex.DCL_CONTRACT_ID) || 'dclv2.ref-labs.near';
  const WRAP_NEAR_CONTRACT = (refDex && refDex.WRAP_NEAR_CONTRACT) || 'wrap.near';
  const NEAR_USDC_CONTRACT_REF = intentExports.NEAR_USDC_CONTRACT || (refDex && refDex.NEAR_USDC_CONTRACT) || '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
  const resolvedKnownRefPools = intentExports.KNOWN_REF_V2_POOLS || (refDex && refDex.KNOWN_REF_V2_POOLS) || {};
  const resolvedDclPools = intentExports.NEAR_DCL_POOLS || (refDex && refDex.NEAR_DCL_POOLS) || {};
  if (!Array.isArray(h.solanaRpcEndpoints)) throw new Error('CONTRACTS_SOLANA_ENDPOINTS_MISSING: 旧分片 000 必须注入 solanaRpcEndpoints');
  SOLANA_RPC_ENDPOINTS = h.solanaRpcEndpoints;
  STAKING_POOLS = readStakingPools();
  REF_FINANCE_CONTRACT = resolvedRefFinanceContract;
  DCL_CONTRACT_ID = resolvedDclContractId;
  KNOWN_REF_V2_POOLS = resolvedKnownRefPools;
  NEAR_DCL_POOLS = resolvedDclPools;
  return (_consts = {
    NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, SOLANA_RPC_ENDPOINTS, EVM_CHAINS, DEFAULT_GAS_BUFFERS,
    MULTICALL3_ADDRESS, V1_SIGNER_CONTRACT, STAKING_POOLS,
    REF_FINANCE_CONTRACT, REF_SMART_ROUTER_URL: resolvedRefSmartRouterUrl, DCL_CONTRACT_ID, WRAP_NEAR_CONTRACT,
    NEAR_USDC_CONTRACT_REF, KNOWN_REF_V2_POOLS, NEAR_DCL_POOLS
  });
}

function contractsHosts() {
  if (_hosts) return _hosts;
  const shared = getChainsShared();
  const createFn = shared && (typeof shared.createContractsHosts === 'function'
    ? shared.createContractsHosts
    : (typeof shared.createBootContractsHosts === 'function' ? shared.createBootContractsHosts : null));
  if (!createFn) {
    throw new Error('Chains shared bridge unavailable (src/chains/shared/index.mjs); run npm run build');
  }
  const h = host();
  _hosts = createFn({
    root: h.root,
    getInfra,
    getChainsShared,
    ports: h.ports || null,
    getDomainPort: typeof h.getDomainPort === 'function' ? h.getDomainPort : null,
    getEthers: typeof h.getEthers === 'function' ? h.getEthers : null,
    requireLegacyModule: h.requireLegacyModule,
    stakingPoolsModule: _extraStakingPoolsModule,
    consts: buildConsts(),
    getApi: () => (typeof h.getApi === 'function' ? h.getApi() : null)
  });
  if (_extraStakingPoolsModule) {
    STAKING_POOLS = readStakingPools();
    if (_consts) _consts.STAKING_POOLS = STAKING_POOLS;
    if (_hosts.rt && typeof _hosts.rt.setStakingPoolsModule === 'function') {
      _hosts.rt.setStakingPoolsModule(_extraStakingPoolsModule);
    }
  }
  if (shared && typeof shared.attachContractsSubHosts === 'function' && Object.keys(_pendingSubHosts).length > 0) {
    shared.attachContractsSubHosts(_hosts, _pendingSubHosts, { consts: _consts || buildConsts(), stakingPoolsModule: _extraStakingPoolsModule });
  }
  return _hosts;
}

export function attachSubHosts(subFactories = {}, extra = {}) {
  if (extra && extra.stakingPoolsModule && Array.isArray(extra.stakingPoolsModule.STAKING_POOLS)) {
    _extraStakingPoolsModule = extra.stakingPoolsModule;
    if (_host) {
      STAKING_POOLS = readStakingPools();
      if (_consts) _consts.STAKING_POOLS = STAKING_POOLS;
    }
    if (_hosts && _hosts.rt && typeof _hosts.rt.setStakingPoolsModule === 'function') {
      _hosts.rt.setStakingPoolsModule(_extraStakingPoolsModule);
    }
  }
  if (subFactories && typeof subFactories === 'object') {
    Object.assign(_pendingSubHosts, subFactories);
  }
  if (_hosts) {
    const shared = getChainsShared();
    if (shared && typeof shared.attachContractsSubHosts === 'function') {
      shared.attachContractsSubHosts(_hosts, subFactories, { consts: _consts || buildConsts(), ...(extra || {}) });
    }
  }
}

const rt = () => contractsHosts().rt;
const solana = () => contractsHosts().solana;
const pearl = () => contractsHosts().pearl;
const bitcoin = () => contractsHosts().bitcoin;
const evm = () => contractsHosts().evm;
const near = () => contractsHosts().near;
const staking = () => contractsHosts().staking;
const refdex = () => contractsHosts().refdex;
const gas = () => contractsHosts().gas;
const storage = () => contractsHosts().storage;

const forward = (ns, name) => (...args) => ns()[name](...args);

export const getNativeGasReserve = forward(rt, 'getNativeGasReserve'); export const resolveWalletEvmSender = forward(rt, 'resolveWalletEvmSender');
export const toUserFriendlyError = forward(rt, 'toUserFriendlyError'); export const deriveMpcEvmAddressAsync = forward(rt, 'deriveMpcEvmAddressAsync');
export const toBaseUnits = forward(rt, 'toBaseUnits'); export const fromBaseUnits = forward(rt, 'fromBaseUnits');
export const discoverNearAccountsByPublicKeyAsync = forward(rt, 'discoverNearAccountsByPublicKeyAsync'); export const fetchNearAccountStakingPositionsAsync = forward(rt, 'fetchNearAccountStakingPositionsAsync');
export const fetchSolanaAccountStakingPositionsAsync = forward(rt, 'fetchSolanaAccountStakingPositionsAsync'); export const ensureWalletSigningKeysAsync = forward(rt, 'ensureWalletSigningKeysAsync');
export const resolveWalletChainBalance = forward(rt, 'resolveWalletChainBalance'); export const validateSufficientChainBalance = forward(rt, 'validateSufficientChainBalance');

export const callSolanaRpc = forward(solana, 'callSolanaRpc'); export const waitForSolanaTxConfirmation = forward(solana, 'waitForSolanaTxConfirmation');
export const raceWithGraceWindow = forward(solana, 'raceWithGraceWindow'); export const fetchSolanaNativeAndSplBalances = forward(solana, 'fetchSolanaNativeAndSplBalances');
export const quoteSolanaJupiterSwap = forward(solana, 'quoteSolanaJupiterSwap'); export const signSolanaBase64Tx = forward(solana, 'signSolanaBase64Tx');
export const signAndBroadcastSolanaBase64Tx = forward(solana, 'signAndBroadcastSolanaBase64Tx'); export const findSolanaPdaAsync = forward(solana, 'findSolanaPdaAsync');
export const executeSolanaJupiterSwap = forward(solana, 'executeSolanaJupiterSwap'); export const executeSolanaNativeTransfer = forward(solana, 'executeSolanaNativeTransfer');
export const executeSolanaSplTransfer = forward(solana, 'executeSolanaSplTransfer'); export const buildSolanaCloseOrBurnInstructions = forward(solana, 'buildSolanaCloseOrBurnInstructions');
export const scanSolanaReclaimableAccounts = forward(solana, 'scanSolanaReclaimableAccounts'); export const executeSolanaRentReclaim = forward(solana, 'executeSolanaRentReclaim');
export const buildSolanaStakeDeactivateInstruction = forward(solana, 'buildSolanaStakeDeactivateInstruction'); export const buildSolanaStakeWithdrawInstruction = forward(solana, 'buildSolanaStakeWithdrawInstruction');
export const deactivateSolanaStakeAccount = forward(solana, 'deactivateSolanaStakeAccount'); export const withdrawSolanaStakeAccount = forward(solana, 'withdrawSolanaStakeAccount');

export const pearlOutputScriptPubKey = forward(pearl, 'pearlOutputScriptPubKey'); export const buildSignedPearlTaprootTx = forward(pearl, 'buildSignedPearlTaprootTx');
export const executePearlTransfer = forward(pearl, 'executePearlTransfer'); export const fetchPearlNativeBalance = forward(pearl, 'fetchPearlNativeBalance');

export const bitcoinOutputScriptPubKey = forward(bitcoin, 'bitcoinOutputScriptPubKey'); export const buildSignedBitcoinTaprootTx = forward(bitcoin, 'buildSignedBitcoinTaprootTx');
export const fetchBitcoinNativeBalance = forward(bitcoin, 'fetchBitcoinNativeBalance'); export const executeBitcoinTransfer = forward(bitcoin, 'executeBitcoinTransfer');

export const encodeMulticall3Aggregate3 = forward(evm, 'encodeMulticall3Aggregate3'); export const decodeMulticall3Aggregate3Result = forward(evm, 'decodeMulticall3Aggregate3Result');
export const callEvmRpc = forward(evm, 'callEvmRpc'); export const waitForEvmTxConfirmation = forward(evm, 'waitForEvmTxConfirmation');
export const fetchEvmNativeAndErc20Balance = forward(evm, 'fetchEvmNativeAndErc20Balance'); export const fetchEvmChainBalancesBatch = forward(evm, 'fetchEvmChainBalancesBatch');
export const sendEvmContractCall = forward(evm, 'sendEvmContractCall'); export const sendEvmMpcSignedTransaction = forward(evm, 'sendEvmMpcSignedTransaction');
export const signEvmTypedDataUnified = forward(evm, 'signEvmTypedDataUnified'); export const executeEvmTransfer = forward(evm, 'executeEvmTransfer');
export const quoteArcNetworkDexSwap = forward(evm, 'quoteArcNetworkDexSwap'); export const quoteEvmDexSwap = forward(evm, 'quoteEvmDexSwap');
export const executeEvmDexSwap = forward(evm, 'executeEvmDexSwap'); export const executeEvmRawSteps = forward(evm, 'executeEvmRawSteps');

export const getWalletNearSignerCredentials = forward(near, 'getWalletNearSignerCredentials'); export const encodeNearPublicKeyBorsh = forward(near, 'encodeNearPublicKeyBorsh');
export const nearRpcPostAsync = forward(near, 'nearRpcPostAsync'); export const signAndSendNearFunctionCall = forward(near, 'signAndSendNearFunctionCall');
export const signAndSendNearActionsBatch = forward(near, 'signAndSendNearActionsBatch'); export const signAndSendNearTransfer = forward(near, 'signAndSendNearTransfer');
export const executeNearNep141Transfer = forward(near, 'executeNearNep141Transfer'); export const fetchNearAccessKeysAsync = forward(near, 'fetchNearAccessKeysAsync');
export const buildAddKeyActionBytes = forward(near, 'buildAddKeyActionBytes'); export const buildDeleteKeyActionBytes = forward(near, 'buildDeleteKeyActionBytes');
export const buildDeleteAccountActionBytes = forward(near, 'buildDeleteAccountActionBytes'); export const checkNearAccountAvailability = forward(near, 'checkNearAccountAvailability');
export const addNearAccessKeyAsync = forward(near, 'addNearAccessKeyAsync'); export const deleteNearAccessKeyAsync = forward(near, 'deleteNearAccessKeyAsync');
export const rotateNearAccountKeyAsync = forward(near, 'rotateNearAccountKeyAsync'); export const registerNearNamedAccountOnChain = forward(near, 'registerNearNamedAccountOnChain');
export const requestNearMpcChainSignature = forward(near, 'requestNearMpcChainSignature');

export const findStakingPool = (...args) => {
  const host = staking();
  return host && typeof host.findStakingPool === 'function' ? host.findStakingPool(...args) : null;
};
export const fetchLiveStakingMetrics = forward(staking, 'fetchLiveStakingMetrics');
export const resolveWalletPoolTokenBalance = forward(staking, 'resolveWalletPoolTokenBalance'); export const executeOnChainStaking = forward(staking, 'executeOnChainStaking');
// 历史别名：与迁移前一样保持同一函数对象。
export const fetchAllStakingRates = fetchLiveStakingMetrics; export const executePoolStake = executeOnChainStaking;

export const viewNearContractCall = forward(near, 'viewNearContractCall'); export const quoteNearDclPoolSwap = forward(refdex, 'quoteNearDclPoolSwap');
export const quoteNearRefFinanceSwap = forward(refdex, 'quoteNearRefFinanceSwap'); export const ensureNearNep141StorageRegistered = forward(refdex, 'ensureNearNep141StorageRegistered');
export const unwrapNearToNativeAsync = forward(refdex, 'unwrapNearToNativeAsync'); export const executeNearDclPoolSwap = forward(refdex, 'executeNearDclPoolSwap');
export const executeNearRefFinanceSwap = forward(refdex, 'executeNearRefFinanceSwap');

export const estimateLiveNativeGasAsync = forward(gas, 'estimateLiveNativeGasAsync'); export const estimateDestDexGasAsync = forward(gas, 'estimateDestDexGasAsync');

export const scanNearReclaimableStorageAsync = forward(storage, 'scanNearReclaimableStorageAsync'); export const executeNearStorageReclaim = forward(storage, 'executeNearStorageReclaim');
export const unstakeFromNearValidator = forward(storage, 'unstakeFromNearValidator'); export const withdrawFromNearValidator = forward(storage, 'withdrawFromNearValidator');
export const withdrawFromBurrow = forward(storage, 'withdrawFromBurrow'); export const unstakeFromNearLst = forward(storage, 'unstakeFromNearLst');
export const claimRheaOrheaConversion = forward(storage, 'claimRheaOrheaConversion'); export const withdrawFromAaveV3 = forward(storage, 'withdrawFromAaveV3');
export const fetchEvmAccountStakingPositionsAsync = (...args) => {
  const host = storage();
  if (!host || typeof host.fetchEvmAccountStakingPositionsAsync !== 'function') return Promise.resolve(null);
  return host.fetchEvmAccountStakingPositionsAsync(...args);
};
export const redeemErc4626Vault = forward(storage, 'redeemErc4626Vault');
export const unstakeJupiterDao = forward(storage, 'unstakeJupiterDao'); export const exitLiquidStakingToken = forward(storage, 'exitLiquidStakingToken');

/**
 * 按名取用的桥（contracts-surface.mjs 静态 import 后按名转发；不再写 globalThis）。
 * 与模块命名空间同构；由 bindContractsHost 解析的常量用 getter 转发，避免求值时快照成 null。
 */
export const CONTRACTS_BRIDGE = {
  bindContractsHost,
  attachSubHosts,
  NEAR_RPC_URL, MULTICALL3_ADDRESS, V1_SIGNER_CONTRACT, EVM_CHAINS, DEFAULT_GAS_BUFFERS,
  get SOLANA_RPC_ENDPOINTS() { return SOLANA_RPC_ENDPOINTS; },
  get STAKING_POOLS() { return STAKING_POOLS; },
  get REF_FINANCE_CONTRACT() { return REF_FINANCE_CONTRACT; },
  get DCL_CONTRACT_ID() { return DCL_CONTRACT_ID; },
  get KNOWN_REF_V2_POOLS() { return KNOWN_REF_V2_POOLS; },
  get NEAR_DCL_POOLS() { return NEAR_DCL_POOLS; },
  getNativeGasReserve, resolveWalletEvmSender, toUserFriendlyError, deriveMpcEvmAddressAsync, toBaseUnits, fromBaseUnits,
  discoverNearAccountsByPublicKeyAsync, fetchNearAccountStakingPositionsAsync, fetchSolanaAccountStakingPositionsAsync, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance,
  callSolanaRpc, waitForSolanaTxConfirmation, raceWithGraceWindow, fetchSolanaNativeAndSplBalances, quoteSolanaJupiterSwap, signSolanaBase64Tx,
  signAndBroadcastSolanaBase64Tx, findSolanaPdaAsync, executeSolanaJupiterSwap, executeSolanaNativeTransfer, executeSolanaSplTransfer, buildSolanaCloseOrBurnInstructions,
  scanSolanaReclaimableAccounts, executeSolanaRentReclaim, buildSolanaStakeDeactivateInstruction, buildSolanaStakeWithdrawInstruction, deactivateSolanaStakeAccount, withdrawSolanaStakeAccount,
  pearlOutputScriptPubKey, buildSignedPearlTaprootTx, executePearlTransfer, fetchPearlNativeBalance,
  bitcoinOutputScriptPubKey, buildSignedBitcoinTaprootTx, fetchBitcoinNativeBalance, executeBitcoinTransfer,
  encodeMulticall3Aggregate3, decodeMulticall3Aggregate3Result, callEvmRpc, waitForEvmTxConfirmation, fetchEvmNativeAndErc20Balance, fetchEvmChainBalancesBatch,
  sendEvmContractCall, sendEvmMpcSignedTransaction, signEvmTypedDataUnified, executeEvmTransfer, quoteArcNetworkDexSwap, quoteEvmDexSwap,
  executeEvmDexSwap, executeEvmRawSteps, getWalletNearSignerCredentials, encodeNearPublicKeyBorsh, nearRpcPostAsync, signAndSendNearFunctionCall,
  signAndSendNearActionsBatch, signAndSendNearTransfer, executeNearNep141Transfer, fetchNearAccessKeysAsync, buildAddKeyActionBytes, buildDeleteKeyActionBytes,
  buildDeleteAccountActionBytes, checkNearAccountAvailability, addNearAccessKeyAsync, deleteNearAccessKeyAsync, rotateNearAccountKeyAsync, registerNearNamedAccountOnChain,
  requestNearMpcChainSignature, findStakingPool, fetchLiveStakingMetrics, resolveWalletPoolTokenBalance, executeOnChainStaking, fetchAllStakingRates,
  executePoolStake, viewNearContractCall, quoteNearDclPoolSwap, quoteNearRefFinanceSwap, ensureNearNep141StorageRegistered, unwrapNearToNativeAsync,
  executeNearDclPoolSwap, executeNearRefFinanceSwap, estimateLiveNativeGasAsync, estimateDestDexGasAsync, scanNearReclaimableStorageAsync, executeNearStorageReclaim,
  unstakeFromNearValidator, withdrawFromNearValidator, withdrawFromBurrow, unstakeFromNearLst, claimRheaOrheaConversion, withdrawFromAaveV3,
  fetchEvmAccountStakingPositionsAsync, redeemErc4626Vault, unstakeJupiterDao, exitLiquidStakingToken
};

// 迁移后不再向 globalThis 发布桥：唯一消费者是静态 import 本模块的 src/chains/shared/contracts-surface.mjs。

