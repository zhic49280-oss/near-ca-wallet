import { SOLANA_RPC_MAINNET, SOLANA_RPC_PUBLICNODE } from '../../shared/endpoints.ts';
// Chains 层 · NearCAContracts 旧出口装配（原 src/app/legacy/surface/contracts.mjs）。
// UI 层（含组合根 src/app/main.jsx 与 src/app/store/*）按依赖红线禁止 import Chains，
// 所以这一份「宿主注入 + 107 键出口面」的装配留在 Chains 层，由 legacy/ui-surface.mjs 组合根 import 触发。
// 唯一实现仍是 src/chains/shared/contracts.ts；本文件只绑定宿主、转发同名函数并发布旧全局。

import { CONTRACTS_BRIDGE } from './contracts.ts';
import * as chainsSharedModule from './index-boot.ts';
import * as infraNamespace from '../../infra/boot.ts';
import type { ChainsSharedBridge, ContractsBridge, ContractsHostFactory, ContractsPorts, ContractsRoot, InjectedBag, SubHostExtra } from './contracts.ts';

// 旧出口需要在 Node/CJS 下探测 require：ESM 里这个标识符不存在，只能用 typeof 守卫。
declare const require: ((id: string) => unknown) | undefined;
declare const __dirname: string | undefined;
interface NodePathModule { join(...parts: string[]): string }

const root = globalThis as unknown as ContractsRoot;


  // Chains 层唯一实现：src/chains/shared/contracts.ts（本片静态 import，不再经 globalThis 全局桥）。
  // 本片只做三件事：宿主注入（root / Infra / Chains 桥 / 旧模块解析 / 出口指针）、
  // 首次调用时绑定宿主、为下游分片提供同名转发入口。常量由 140 出口以惰性 getter 转发（模块求值晚于本片），函数由各片转发。
  // Solana RPC 端点：本片是唯一数据来源（test/21 以源码文本钉住 api.mainnet-beta 优先），
  // 经宿主注入模块；模块不再内置第二份，公共出口与宿主持同一数组引用。
  const SOLANA_RPC_ENDPOINTS = [SOLANA_RPC_MAINNET, SOLANA_RPC_PUBLICNODE];
  function requireLegacyModule(relParts: string[]): unknown {
    if (typeof require !== 'function' || typeof __dirname !== 'string') return null;
    try { return require((require('path') as NodePathModule).join(__dirname, ...relParts)); } catch (_) { return null; }
  }
  let _domainPorts: ContractsPorts | null = null;
  function registerContractsDomainPorts(ports: ContractsPorts | null): ContractsPorts | null {
    _domainPorts = ports && typeof ports === 'object' ? ports : null;
    return _domainPorts;
  }
  function getContractsDomainPorts(): ContractsPorts | null {
    return _domainPorts;
  }
  let _contractsCore: ContractsBridge | null = null;
  function __contractsCore(): ContractsBridge {
    if (_contractsCore) return _contractsCore;
    CONTRACTS_BRIDGE.bindContractsHost({
      root,
      requireLegacyModule,
      solanaRpcEndpoints: SOLANA_RPC_ENDPOINTS,
      getInfra: () => (_domainPorts && _domainPorts.infra) || (infraNamespace as unknown as InjectedBag),
      getChainsShared: () => chainsSharedModule as unknown as ChainsSharedBridge,
      getDomainPort: (name) => ((_domainPorts && _domainPorts[name]) as InjectedBag | null) || null,
      getApi: () => api
    });
    return (_contractsCore = CONTRACTS_BRIDGE);
  }
  // 迁移前本片末两行的同名转发（Gas 预留 / EVM 发送方解析），保留在 000 以维持分片职责。
  const getNativeGasReserve = (...a: unknown[]) => __contractsCore().getNativeGasReserve(...a);
  const resolveWalletEvmSender = (...a: unknown[]) => __contractsCore().resolveWalletEvmSender(...a);
  // 薄桥：STAKING_POOLS 的唯一实现在 src/infra/staking-pools.mjs（全局出口与宿主持同一数组引用，绝不复制表）；
  // 迁移前本片在求值时读 NearCAInfra，现在由模块 bindContractsHost 解析、140 出口以惰性 getter 转发。
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  const toUserFriendlyError = (...a: unknown[]) => __contractsCore().toUserFriendlyError(...a); const deriveMpcEvmAddressAsync = (...a: unknown[]) => __contractsCore().deriveMpcEvmAddressAsync(...a);
  const toBaseUnits = (...a: unknown[]) => __contractsCore().toBaseUnits(...a); const fromBaseUnits = (...a: unknown[]) => __contractsCore().fromBaseUnits(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  const discoverNearAccountsByPublicKeyAsync = (...a: unknown[]) => __contractsCore().discoverNearAccountsByPublicKeyAsync(...a); const fetchNearAccountStakingPositionsAsync = (...a: unknown[]) => __contractsCore().fetchNearAccountStakingPositionsAsync(...a);
  const fetchSolanaAccountStakingPositionsAsync = (...a: unknown[]) => __contractsCore().fetchSolanaAccountStakingPositionsAsync(...a); const ensureWalletSigningKeysAsync = (...a: unknown[]) => __contractsCore().ensureWalletSigningKeysAsync(...a);
  const resolveWalletChainBalance = (...a: unknown[]) => __contractsCore().resolveWalletChainBalance(...a); const validateSufficientChainBalance = (...a: unknown[]) => __contractsCore().validateSufficientChainBalance(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  // Solana RPC / 解码 / 签名 / 交易与租金回收的唯一实现见 src/chains/solana/contracts-host.ts。
  const callSolanaRpc = (...a: unknown[]) => __contractsCore().callSolanaRpc(...a); const waitForSolanaTxConfirmation = (...a: unknown[]) => __contractsCore().waitForSolanaTxConfirmation(...a);
  const raceWithGraceWindow = (...a: unknown[]) => __contractsCore().raceWithGraceWindow(...a); const fetchSolanaNativeAndSplBalances = (...a: unknown[]) => __contractsCore().fetchSolanaNativeAndSplBalances(...a);
  const quoteSolanaJupiterSwap = (...a: unknown[]) => __contractsCore().quoteSolanaJupiterSwap(...a); const signSolanaBase64Tx = (...a: unknown[]) => __contractsCore().signSolanaBase64Tx(...a);
  const signAndBroadcastSolanaBase64Tx = (...a: unknown[]) => __contractsCore().signAndBroadcastSolanaBase64Tx(...a); const findSolanaPdaAsync = (...a: unknown[]) => __contractsCore().findSolanaPdaAsync(...a);
  const executeSolanaJupiterSwap = (...a: unknown[]) => __contractsCore().executeSolanaJupiterSwap(...a); const executeSolanaNativeTransfer = (...a: unknown[]) => __contractsCore().executeSolanaNativeTransfer(...a);
  const executeSolanaSplTransfer = (...a: unknown[]) => __contractsCore().executeSolanaSplTransfer(...a); const buildSolanaCloseOrBurnInstructions = (...a: unknown[]) => __contractsCore().buildSolanaCloseOrBurnInstructions(...a);
  const scanSolanaReclaimableAccounts = (...a: unknown[]) => __contractsCore().scanSolanaReclaimableAccounts(...a); const executeSolanaRentReclaim = (...a: unknown[]) => __contractsCore().executeSolanaRentReclaim(...a);
  const buildSolanaStakeDeactivateInstruction = (...a: unknown[]) => __contractsCore().buildSolanaStakeDeactivateInstruction(...a); const buildSolanaStakeWithdrawInstruction = (...a: unknown[]) => __contractsCore().buildSolanaStakeWithdrawInstruction(...a);
  const deactivateSolanaStakeAccount = (...a: unknown[]) => __contractsCore().deactivateSolanaStakeAccount(...a); const withdrawSolanaStakeAccount = (...a: unknown[]) => __contractsCore().withdrawSolanaStakeAccount(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  // Pearl Taproot 唯一实现见 src/chains/pearl/contracts-host.ts。
  const pearlOutputScriptPubKey = (...a: unknown[]) => __contractsCore().pearlOutputScriptPubKey(...a); const buildSignedPearlTaprootTx = (...a: unknown[]) => __contractsCore().buildSignedPearlTaprootTx(...a);
  const executePearlTransfer = (...a: unknown[]) => __contractsCore().executePearlTransfer(...a); const fetchPearlNativeBalance = (...a: unknown[]) => __contractsCore().fetchPearlNativeBalance(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  // Bitcoin Taproot 唯一实现见 src/chains/bitcoin/contracts-host.ts。
  const bitcoinOutputScriptPubKey = (...a: unknown[]) => __contractsCore().bitcoinOutputScriptPubKey(...a); const buildSignedBitcoinTaprootTx = (...a: unknown[]) => __contractsCore().buildSignedBitcoinTaprootTx(...a);
  const fetchBitcoinNativeBalance = (...a: unknown[]) => __contractsCore().fetchBitcoinNativeBalance(...a); const executeBitcoinTransfer = (...a: unknown[]) => __contractsCore().executeBitcoinTransfer(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  // EVM RPC / 合约执行唯一实现见 src/chains/evm/contracts-host.ts。
  const encodeMulticall3Aggregate3 = (...a: unknown[]) => __contractsCore().encodeMulticall3Aggregate3(...a); const decodeMulticall3Aggregate3Result = (...a: unknown[]) => __contractsCore().decodeMulticall3Aggregate3Result(...a);
  const callEvmRpc = (...a: unknown[]) => __contractsCore().callEvmRpc(...a); const waitForEvmTxConfirmation = (...a: unknown[]) => __contractsCore().waitForEvmTxConfirmation(...a);
  const fetchEvmNativeAndErc20Balance = (...a: unknown[]) => __contractsCore().fetchEvmNativeAndErc20Balance(...a); const fetchEvmChainBalancesBatch = (...a: unknown[]) => __contractsCore().fetchEvmChainBalancesBatch(...a);
  const sendEvmContractCall = (...a: unknown[]) => __contractsCore().sendEvmContractCall(...a); const sendEvmMpcSignedTransaction = (...a: unknown[]) => __contractsCore().sendEvmMpcSignedTransaction(...a);
  const signEvmTypedDataUnified = (...a: unknown[]) => __contractsCore().signEvmTypedDataUnified(...a); const executeEvmTransfer = (...a: unknown[]) => __contractsCore().executeEvmTransfer(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  // EVM DEX 报价与执行唯一实现见 src/chains/evm/contracts-host.ts。
  const quoteArcNetworkDexSwap = (...a: unknown[]) => __contractsCore().quoteArcNetworkDexSwap(...a); const quoteEvmDexSwap = (...a: unknown[]) => __contractsCore().quoteEvmDexSwap(...a);
  const executeEvmDexSwap = (...a: unknown[]) => __contractsCore().executeEvmDexSwap(...a); const executeEvmRawSteps = (...a: unknown[]) => __contractsCore().executeEvmRawSteps(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  // NEAR 原生 / MPC 执行唯一实现见 src/chains/near/contracts-host.mjs。
  const getWalletNearSignerCredentials = (...a: unknown[]) => __contractsCore().getWalletNearSignerCredentials(...a); const encodeNearPublicKeyBorsh = (...a: unknown[]) => __contractsCore().encodeNearPublicKeyBorsh(...a);
  const nearRpcPostAsync = (...a: unknown[]) => __contractsCore().nearRpcPostAsync(...a); const signAndSendNearFunctionCall = (...a: unknown[]) => __contractsCore().signAndSendNearFunctionCall(...a);
  const signAndSendNearActionsBatch = (...a: unknown[]) => __contractsCore().signAndSendNearActionsBatch(...a); const signAndSendNearTransfer = (...a: unknown[]) => __contractsCore().signAndSendNearTransfer(...a);
  const executeNearNep141Transfer = (...a: unknown[]) => __contractsCore().executeNearNep141Transfer(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  // NEAR 访问密钥唯一实现见 src/chains/near/contracts-host.mjs。
  const fetchNearAccessKeysAsync = (...a: unknown[]) => __contractsCore().fetchNearAccessKeysAsync(...a); const buildAddKeyActionBytes = (...a: unknown[]) => __contractsCore().buildAddKeyActionBytes(...a);
  const buildDeleteKeyActionBytes = (...a: unknown[]) => __contractsCore().buildDeleteKeyActionBytes(...a); const buildDeleteAccountActionBytes = (...a: unknown[]) => __contractsCore().buildDeleteAccountActionBytes(...a);
  const checkNearAccountAvailability = (...a: unknown[]) => __contractsCore().checkNearAccountAvailability(...a); const addNearAccessKeyAsync = (...a: unknown[]) => __contractsCore().addNearAccessKeyAsync(...a);
  const deleteNearAccessKeyAsync = (...a: unknown[]) => __contractsCore().deleteNearAccessKeyAsync(...a); const rotateNearAccountKeyAsync = (...a: unknown[]) => __contractsCore().rotateNearAccountKeyAsync(...a);
  const registerNearNamedAccountOnChain = (...a: unknown[]) => __contractsCore().registerNearNamedAccountOnChain(...a); const requestNearMpcChainSignature = (...a: unknown[]) => __contractsCore().requestNearMpcChainSignature(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  const findStakingPool = (...a: unknown[]) => __contractsCore().findStakingPool(...a); const fetchLiveStakingMetrics = (...a: unknown[]) => __contractsCore().fetchLiveStakingMetrics(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  const resolveWalletPoolTokenBalance = (...a: unknown[]) => __contractsCore().resolveWalletPoolTokenBalance(...a); const executeOnChainStaking = (...a: unknown[]) => __contractsCore().executeOnChainStaking(...a);
  // 历史别名：与迁移前一样指向同一函数对象。
  const fetchAllStakingRates = fetchLiveStakingMetrics; const executePoolStake = executeOnChainStaking;
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  // Ref / DCL 常量（REF_FINANCE_CONTRACT / DCL_CONTRACT_ID / NEAR_DCL_POOLS 等）随模块迁移，由 140 出口惰性转发。
  const viewNearContractCall = (...a: unknown[]) => __contractsCore().viewNearContractCall(...a); const quoteNearDclPoolSwap = (...a: unknown[]) => __contractsCore().quoteNearDclPoolSwap(...a);
  const quoteNearRefFinanceSwap = (...a: unknown[]) => __contractsCore().quoteNearRefFinanceSwap(...a); const ensureNearNep141StorageRegistered = (...a: unknown[]) => __contractsCore().ensureNearNep141StorageRegistered(...a);
  const unwrapNearToNativeAsync = (...a: unknown[]) => __contractsCore().unwrapNearToNativeAsync(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  const executeNearDclPoolSwap = (...a: unknown[]) => __contractsCore().executeNearDclPoolSwap(...a); const executeNearRefFinanceSwap = (...a: unknown[]) => __contractsCore().executeNearRefFinanceSwap(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  const estimateLiveNativeGasAsync = (...a: unknown[]) => __contractsCore().estimateLiveNativeGasAsync(...a); const estimateDestDexGasAsync = (...a: unknown[]) => __contractsCore().estimateDestDexGasAsync(...a);
  // 薄桥：转发 src/chains/shared/contracts.ts（取桥与宿主注入见 000-config-evm-chains）。
  // NEAR 存储回收与 Earn 退出唯一实现见 src/chains/near/storage-contracts-host.mjs。
  const scanNearReclaimableStorageAsync = (...a: unknown[]) => __contractsCore().scanNearReclaimableStorageAsync(...a); const executeNearStorageReclaim = (...a: unknown[]) => __contractsCore().executeNearStorageReclaim(...a);
  const unstakeFromNearValidator = (...a: unknown[]) => __contractsCore().unstakeFromNearValidator(...a); const withdrawFromNearValidator = (...a: unknown[]) => __contractsCore().withdrawFromNearValidator(...a);
  const withdrawFromBurrow = (...a: unknown[]) => __contractsCore().withdrawFromBurrow(...a); const unstakeFromNearLst = (...a: unknown[]) => __contractsCore().unstakeFromNearLst(...a);
  const claimRheaOrheaConversion = (...a: unknown[]) => __contractsCore().claimRheaOrheaConversion(...a); const withdrawFromAaveV3 = (...a: unknown[]) => __contractsCore().withdrawFromAaveV3(...a);
  const fetchEvmAccountStakingPositionsAsync = (...a: unknown[]) => __contractsCore().fetchEvmAccountStakingPositionsAsync(...a); const redeemErc4626Vault = (...a: unknown[]) => __contractsCore().redeemErc4626Vault(...a);
  const unstakeJupiterDao = (...a: unknown[]) => __contractsCore().unstakeJupiterDao(...a); const exitLiquidStakingToken = (...a: unknown[]) => __contractsCore().exitLiquidStakingToken(...a);
  // 全局出口：只组装指针，不持有实现。键集合 + 顺序 + typeof 与迁移前逐字一致（见 test/unit/legacy-shells.spec.mjs + fixture）。
  // 常量走惰性 getter：唯一实现 src/chains/shared/contracts.ts 随 framework-ui.js 求值、晚于本片，
  // 浏览器里第一次访问时一定已就绪（迁移前这些常量是本片求值时的值，语义不变）；函数走各片同名转发。
  const __CONST_EXPORT_KEYS = ['DCL_CONTRACT_ID', 'DEFAULT_GAS_BUFFERS', 'EVM_CHAINS', 'KNOWN_REF_V2_POOLS', 'MULTICALL3_ADDRESS', 'NEAR_DCL_POOLS',
    'NEAR_RPC_URL', 'REF_FINANCE_CONTRACT', 'SOLANA_RPC_ENDPOINTS', 'STAKING_POOLS', 'V1_SIGNER_CONTRACT'] as const;
  const api: Record<string, unknown> = {};
  for (const key of __CONST_EXPORT_KEYS) Object.defineProperty(api, key, { enumerable: true, configurable: true, get: () => __contractsCore()[key] });
  Object.assign(api, {
    addNearAccessKeyAsync, bitcoinOutputScriptPubKey, buildAddKeyActionBytes, buildDeleteAccountActionBytes, buildDeleteKeyActionBytes, buildSignedBitcoinTaprootTx, buildSignedPearlTaprootTx, buildSolanaCloseOrBurnInstructions,
    buildSolanaStakeDeactivateInstruction, buildSolanaStakeWithdrawInstruction, callEvmRpc, callSolanaRpc, checkNearAccountAvailability, claimRheaOrheaConversion, deactivateSolanaStakeAccount, decodeMulticall3Aggregate3Result,
    deleteNearAccessKeyAsync, deriveMpcEvmAddressAsync, discoverNearAccountsByPublicKeyAsync, encodeMulticall3Aggregate3, encodeNearPublicKeyBorsh, ensureNearNep141StorageRegistered, ensureWalletSigningKeysAsync, estimateDestDexGasAsync,
    estimateLiveNativeGasAsync, executeBitcoinTransfer, executeEvmDexSwap, executeEvmRawSteps, executeEvmTransfer, executeNearDclPoolSwap, executeNearNep141Transfer, executeNearRefFinanceSwap,
    executeNearStorageReclaim, executeOnChainStaking, executePearlTransfer, executePoolStake, executeSolanaJupiterSwap, executeSolanaNativeTransfer, executeSolanaRentReclaim, executeSolanaSplTransfer,
    exitLiquidStakingToken, fetchAllStakingRates, fetchBitcoinNativeBalance, fetchEvmAccountStakingPositionsAsync, fetchEvmChainBalancesBatch, fetchEvmNativeAndErc20Balance, fetchLiveStakingMetrics, fetchNearAccessKeysAsync,
    fetchNearAccountStakingPositionsAsync, fetchPearlNativeBalance, fetchSolanaAccountStakingPositionsAsync, fetchSolanaNativeAndSplBalances, findSolanaPdaAsync, findStakingPool, fromBaseUnits, getNativeGasReserve,
    getWalletNearSignerCredentials, nearRpcPostAsync, pearlOutputScriptPubKey, quoteArcNetworkDexSwap, quoteEvmDexSwap, quoteNearDclPoolSwap, quoteNearRefFinanceSwap, quoteSolanaJupiterSwap,
    raceWithGraceWindow, redeemErc4626Vault, registerNearNamedAccountOnChain, requestNearMpcChainSignature, resolveWalletChainBalance, resolveWalletEvmSender, resolveWalletPoolTokenBalance, rotateNearAccountKeyAsync,
    scanNearReclaimableStorageAsync, scanSolanaReclaimableAccounts, sendEvmContractCall, sendEvmMpcSignedTransaction, signAndBroadcastSolanaBase64Tx, signAndSendNearActionsBatch, signAndSendNearFunctionCall, signAndSendNearTransfer,
    signEvmTypedDataUnified, signSolanaBase64Tx, toBaseUnits, toUserFriendlyError, unstakeFromNearLst, unstakeFromNearValidator, unstakeJupiterDao, unwrapNearToNativeAsync,
    validateSufficientChainBalance, viewNearContractCall, waitForEvmTxConfirmation, waitForSolanaTxConfirmation, withdrawFromAaveV3, withdrawFromBurrow, withdrawFromNearValidator, withdrawSolanaStakeAccount
  });

  function attachContractsSubHosts(subFactories: Record<string, ContractsHostFactory> = {}, extra: SubHostExtra = {}): void {
    __contractsCore();
    return CONTRACTS_BRIDGE.attachSubHosts(subFactories, extra);
  }

export { attachContractsSubHosts, SOLANA_RPC_ENDPOINTS, requireLegacyModule, _contractsCore, __contractsCore, registerContractsDomainPorts, getContractsDomainPorts, getNativeGasReserve, resolveWalletEvmSender, toUserFriendlyError, deriveMpcEvmAddressAsync, toBaseUnits, fromBaseUnits, discoverNearAccountsByPublicKeyAsync, fetchNearAccountStakingPositionsAsync, fetchSolanaAccountStakingPositionsAsync, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance, callSolanaRpc, waitForSolanaTxConfirmation, raceWithGraceWindow, fetchSolanaNativeAndSplBalances, quoteSolanaJupiterSwap, signSolanaBase64Tx, signAndBroadcastSolanaBase64Tx, findSolanaPdaAsync, executeSolanaJupiterSwap, executeSolanaNativeTransfer, executeSolanaSplTransfer, buildSolanaCloseOrBurnInstructions, scanSolanaReclaimableAccounts, executeSolanaRentReclaim, buildSolanaStakeDeactivateInstruction, buildSolanaStakeWithdrawInstruction, deactivateSolanaStakeAccount, withdrawSolanaStakeAccount, pearlOutputScriptPubKey, buildSignedPearlTaprootTx, executePearlTransfer, fetchPearlNativeBalance, bitcoinOutputScriptPubKey, buildSignedBitcoinTaprootTx, fetchBitcoinNativeBalance, executeBitcoinTransfer, encodeMulticall3Aggregate3, decodeMulticall3Aggregate3Result, callEvmRpc, waitForEvmTxConfirmation, fetchEvmNativeAndErc20Balance, fetchEvmChainBalancesBatch, sendEvmContractCall, sendEvmMpcSignedTransaction, signEvmTypedDataUnified, executeEvmTransfer, quoteArcNetworkDexSwap, quoteEvmDexSwap, executeEvmDexSwap, executeEvmRawSteps, getWalletNearSignerCredentials, encodeNearPublicKeyBorsh, nearRpcPostAsync, signAndSendNearFunctionCall, signAndSendNearActionsBatch, signAndSendNearTransfer, executeNearNep141Transfer, fetchNearAccessKeysAsync, buildAddKeyActionBytes, buildDeleteKeyActionBytes, buildDeleteAccountActionBytes, checkNearAccountAvailability, addNearAccessKeyAsync, deleteNearAccessKeyAsync, rotateNearAccountKeyAsync, registerNearNamedAccountOnChain, requestNearMpcChainSignature, findStakingPool, fetchLiveStakingMetrics, resolveWalletPoolTokenBalance, executeOnChainStaking, fetchAllStakingRates, executePoolStake, viewNearContractCall, quoteNearDclPoolSwap, quoteNearRefFinanceSwap, ensureNearNep141StorageRegistered, unwrapNearToNativeAsync, executeNearDclPoolSwap, executeNearRefFinanceSwap, estimateLiveNativeGasAsync, estimateDestDexGasAsync, scanNearReclaimableStorageAsync, executeNearStorageReclaim, unstakeFromNearValidator, withdrawFromNearValidator, withdrawFromBurrow, unstakeFromNearLst, claimRheaOrheaConversion, withdrawFromAaveV3, fetchEvmAccountStakingPositionsAsync, redeemErc4626Vault, unstakeJupiterDao, exitLiquidStakingToken, __CONST_EXPORT_KEYS, api };
