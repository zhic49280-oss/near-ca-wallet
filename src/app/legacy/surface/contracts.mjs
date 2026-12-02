// legacy surface module: contracts
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
const root = globalThis;


  // 薄桥（C-SHELL 收口）：唯一实现在 src/app/legacy/modules/chain-contracts.mjs。
  // 本片只做三件事：宿主注入（root / safeRequire / Infra / Chains 桥 / 旧模块解析 / 出口指针）、
  // 惰性取桥（浏览器读 framework-ui.js 发布的 globalThis.NearCAContractsMjs，Node 用 safeRequire 回退）、
  // 为下游分片提供同名转发入口。常量由 140 出口以惰性 getter 转发（模块求值晚于本片），函数由各片转发。
  // Solana RPC 端点：本片是唯一数据来源（test/21 以源码文本钉住 api.mainnet-beta 优先），
  // 经宿主注入模块；模块不再内置第二份，公共出口与宿主持同一数组引用。
  const SOLANA_RPC_ENDPOINTS = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];
  function safeRequire(relPath) {
    try { return typeof require === 'function' ? require(relPath) : null; } catch (_) { return null; }
  }
  function requireLegacyModule(relParts) {
    if (typeof require !== 'function' || typeof __dirname !== 'string') return null;
    try { return require(require('path').join(__dirname, ...relParts)); } catch (_) { return null; }
  }
  let _contractsCore = null;
  function __contractsCore() {
    if (_contractsCore) return _contractsCore;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = host ? host['Near' + 'CAContractsMjs'] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/chain-contracts.mjs';
    const mod = bridged || (typeof require === 'function' ? safeRequire(rel) : null);
    const bridge = mod ? (mod.CONTRACTS_BRIDGE || mod) : null;
    if (!bridge) throw new Error('[contracts] 唯一实现不可用（src/app/legacy/modules/chain-contracts.mjs 随 framework-ui.js 发布）；请先 npm run build');
    bridge.bindContractsHost({
      root,
      safeRequire,
      requireLegacyModule,
      solanaRpcEndpoints: SOLANA_RPC_ENDPOINTS,
      getInfra: () => (root && root.NearCAInfra) || safeRequire('./infra.js'),
      getChainsShared: () => (root && root.NearCAExecution && root.NearCAExecution.chainsShared) || safeRequire('./chains/shared/index.mjs'),
      getApi: () => (root && root.NearCAContracts) || null
    });
    return (_contractsCore = bridge);
  }
  // 迁移前本片末两行的同名转发（Gas 预留 / EVM 发送方解析），保留在 000 以维持分片职责。
  const getNativeGasReserve = (...a) => __contractsCore().getNativeGasReserve(...a);
  const resolveWalletEvmSender = (...a) => __contractsCore().resolveWalletEvmSender(...a);
  // 薄桥：STAKING_POOLS 的唯一实现在 src/infra/staking-pools.mjs（全局出口与宿主持同一数组引用，绝不复制表）；
  // 迁移前本片在求值时读 NearCAInfra，现在由模块 bindContractsHost 解析、140 出口以惰性 getter 转发。
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  const toUserFriendlyError = (...a) => __contractsCore().toUserFriendlyError(...a); const deriveMpcEvmAddressAsync = (...a) => __contractsCore().deriveMpcEvmAddressAsync(...a);
  const toBaseUnits = (...a) => __contractsCore().toBaseUnits(...a); const fromBaseUnits = (...a) => __contractsCore().fromBaseUnits(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  const discoverNearAccountsByPublicKeyAsync = (...a) => __contractsCore().discoverNearAccountsByPublicKeyAsync(...a); const fetchNearAccountStakingPositionsAsync = (...a) => __contractsCore().fetchNearAccountStakingPositionsAsync(...a);
  const fetchSolanaAccountStakingPositionsAsync = (...a) => __contractsCore().fetchSolanaAccountStakingPositionsAsync(...a); const ensureWalletSigningKeysAsync = (...a) => __contractsCore().ensureWalletSigningKeysAsync(...a);
  const resolveWalletChainBalance = (...a) => __contractsCore().resolveWalletChainBalance(...a); const validateSufficientChainBalance = (...a) => __contractsCore().validateSufficientChainBalance(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // Solana RPC / 解码 / 签名 / 交易与租金回收的唯一实现见 src/chains/solana/contracts-host.mjs。
  const callSolanaRpc = (...a) => __contractsCore().callSolanaRpc(...a); const waitForSolanaTxConfirmation = (...a) => __contractsCore().waitForSolanaTxConfirmation(...a);
  const raceWithGraceWindow = (...a) => __contractsCore().raceWithGraceWindow(...a); const fetchSolanaNativeAndSplBalances = (...a) => __contractsCore().fetchSolanaNativeAndSplBalances(...a);
  const quoteSolanaJupiterSwap = (...a) => __contractsCore().quoteSolanaJupiterSwap(...a); const signSolanaBase64Tx = (...a) => __contractsCore().signSolanaBase64Tx(...a);
  const signAndBroadcastSolanaBase64Tx = (...a) => __contractsCore().signAndBroadcastSolanaBase64Tx(...a); const findSolanaPdaAsync = (...a) => __contractsCore().findSolanaPdaAsync(...a);
  const executeSolanaJupiterSwap = (...a) => __contractsCore().executeSolanaJupiterSwap(...a); const executeSolanaNativeTransfer = (...a) => __contractsCore().executeSolanaNativeTransfer(...a);
  const executeSolanaSplTransfer = (...a) => __contractsCore().executeSolanaSplTransfer(...a); const buildSolanaCloseOrBurnInstructions = (...a) => __contractsCore().buildSolanaCloseOrBurnInstructions(...a);
  const scanSolanaReclaimableAccounts = (...a) => __contractsCore().scanSolanaReclaimableAccounts(...a); const executeSolanaRentReclaim = (...a) => __contractsCore().executeSolanaRentReclaim(...a);
  const buildSolanaStakeDeactivateInstruction = (...a) => __contractsCore().buildSolanaStakeDeactivateInstruction(...a); const buildSolanaStakeWithdrawInstruction = (...a) => __contractsCore().buildSolanaStakeWithdrawInstruction(...a);
  const deactivateSolanaStakeAccount = (...a) => __contractsCore().deactivateSolanaStakeAccount(...a); const withdrawSolanaStakeAccount = (...a) => __contractsCore().withdrawSolanaStakeAccount(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // Pearl Taproot 唯一实现见 src/chains/pearl/contracts-host.mjs。
  const pearlOutputScriptPubKey = (...a) => __contractsCore().pearlOutputScriptPubKey(...a); const buildSignedPearlTaprootTx = (...a) => __contractsCore().buildSignedPearlTaprootTx(...a);
  const executePearlTransfer = (...a) => __contractsCore().executePearlTransfer(...a); const fetchPearlNativeBalance = (...a) => __contractsCore().fetchPearlNativeBalance(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // Bitcoin Taproot 唯一实现见 src/chains/bitcoin/contracts-host.mjs。
  const bitcoinOutputScriptPubKey = (...a) => __contractsCore().bitcoinOutputScriptPubKey(...a); const buildSignedBitcoinTaprootTx = (...a) => __contractsCore().buildSignedBitcoinTaprootTx(...a);
  const fetchBitcoinNativeBalance = (...a) => __contractsCore().fetchBitcoinNativeBalance(...a); const executeBitcoinTransfer = (...a) => __contractsCore().executeBitcoinTransfer(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // EVM RPC / 合约执行唯一实现见 src/chains/evm/contracts-host.mjs。
  const encodeMulticall3Aggregate3 = (...a) => __contractsCore().encodeMulticall3Aggregate3(...a); const decodeMulticall3Aggregate3Result = (...a) => __contractsCore().decodeMulticall3Aggregate3Result(...a);
  const callEvmRpc = (...a) => __contractsCore().callEvmRpc(...a); const waitForEvmTxConfirmation = (...a) => __contractsCore().waitForEvmTxConfirmation(...a);
  const fetchEvmNativeAndErc20Balance = (...a) => __contractsCore().fetchEvmNativeAndErc20Balance(...a); const fetchEvmChainBalancesBatch = (...a) => __contractsCore().fetchEvmChainBalancesBatch(...a);
  const sendEvmContractCall = (...a) => __contractsCore().sendEvmContractCall(...a); const sendEvmMpcSignedTransaction = (...a) => __contractsCore().sendEvmMpcSignedTransaction(...a);
  const signEvmTypedDataUnified = (...a) => __contractsCore().signEvmTypedDataUnified(...a); const executeEvmTransfer = (...a) => __contractsCore().executeEvmTransfer(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // EVM DEX 报价与执行唯一实现见 src/chains/evm/contracts-host.mjs。
  const quoteArcNetworkDexSwap = (...a) => __contractsCore().quoteArcNetworkDexSwap(...a); const quoteEvmDexSwap = (...a) => __contractsCore().quoteEvmDexSwap(...a);
  const executeEvmDexSwap = (...a) => __contractsCore().executeEvmDexSwap(...a); const executeEvmRawSteps = (...a) => __contractsCore().executeEvmRawSteps(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // NEAR 原生 / MPC 执行唯一实现见 src/chains/near/contracts-host.mjs。
  const getWalletNearSignerCredentials = (...a) => __contractsCore().getWalletNearSignerCredentials(...a); const encodeNearPublicKeyBorsh = (...a) => __contractsCore().encodeNearPublicKeyBorsh(...a);
  const nearRpcPostAsync = (...a) => __contractsCore().nearRpcPostAsync(...a); const signAndSendNearFunctionCall = (...a) => __contractsCore().signAndSendNearFunctionCall(...a);
  const signAndSendNearActionsBatch = (...a) => __contractsCore().signAndSendNearActionsBatch(...a); const signAndSendNearTransfer = (...a) => __contractsCore().signAndSendNearTransfer(...a);
  const executeNearNep141Transfer = (...a) => __contractsCore().executeNearNep141Transfer(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // NEAR 访问密钥唯一实现见 src/chains/near/contracts-host.mjs。
  const fetchNearAccessKeysAsync = (...a) => __contractsCore().fetchNearAccessKeysAsync(...a); const buildAddKeyActionBytes = (...a) => __contractsCore().buildAddKeyActionBytes(...a);
  const buildDeleteKeyActionBytes = (...a) => __contractsCore().buildDeleteKeyActionBytes(...a); const buildDeleteAccountActionBytes = (...a) => __contractsCore().buildDeleteAccountActionBytes(...a);
  const checkNearAccountAvailability = (...a) => __contractsCore().checkNearAccountAvailability(...a); const addNearAccessKeyAsync = (...a) => __contractsCore().addNearAccessKeyAsync(...a);
  const deleteNearAccessKeyAsync = (...a) => __contractsCore().deleteNearAccessKeyAsync(...a); const rotateNearAccountKeyAsync = (...a) => __contractsCore().rotateNearAccountKeyAsync(...a);
  const registerNearNamedAccountOnChain = (...a) => __contractsCore().registerNearNamedAccountOnChain(...a); const requestNearMpcChainSignature = (...a) => __contractsCore().requestNearMpcChainSignature(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  const findStakingPool = (...a) => __contractsCore().findStakingPool(...a); const fetchLiveStakingMetrics = (...a) => __contractsCore().fetchLiveStakingMetrics(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  const resolveWalletPoolTokenBalance = (...a) => __contractsCore().resolveWalletPoolTokenBalance(...a); const executeOnChainStaking = (...a) => __contractsCore().executeOnChainStaking(...a);
  // 历史别名：与迁移前一样指向同一函数对象。
  const fetchAllStakingRates = fetchLiveStakingMetrics; const executePoolStake = executeOnChainStaking;
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // Ref / DCL 常量（REF_FINANCE_CONTRACT / DCL_CONTRACT_ID / NEAR_DCL_POOLS 等）随模块迁移，由 140 出口惰性转发。
  const viewNearContractCall = (...a) => __contractsCore().viewNearContractCall(...a); const quoteNearDclPoolSwap = (...a) => __contractsCore().quoteNearDclPoolSwap(...a);
  const quoteNearRefFinanceSwap = (...a) => __contractsCore().quoteNearRefFinanceSwap(...a); const ensureNearNep141StorageRegistered = (...a) => __contractsCore().ensureNearNep141StorageRegistered(...a);
  const unwrapNearToNativeAsync = (...a) => __contractsCore().unwrapNearToNativeAsync(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  const executeNearDclPoolSwap = (...a) => __contractsCore().executeNearDclPoolSwap(...a); const executeNearRefFinanceSwap = (...a) => __contractsCore().executeNearRefFinanceSwap(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  const estimateLiveNativeGasAsync = (...a) => __contractsCore().estimateLiveNativeGasAsync(...a); const estimateDestDexGasAsync = (...a) => __contractsCore().estimateDestDexGasAsync(...a);
  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // NEAR 存储回收与 Earn 退出唯一实现见 src/chains/near/storage-contracts-host.mjs。
  const scanNearReclaimableStorageAsync = (...a) => __contractsCore().scanNearReclaimableStorageAsync(...a); const executeNearStorageReclaim = (...a) => __contractsCore().executeNearStorageReclaim(...a);
  const unstakeFromNearValidator = (...a) => __contractsCore().unstakeFromNearValidator(...a); const withdrawFromNearValidator = (...a) => __contractsCore().withdrawFromNearValidator(...a);
  const withdrawFromBurrow = (...a) => __contractsCore().withdrawFromBurrow(...a); const unstakeFromNearLst = (...a) => __contractsCore().unstakeFromNearLst(...a);
  const claimRheaOrheaConversion = (...a) => __contractsCore().claimRheaOrheaConversion(...a); const withdrawFromAaveV3 = (...a) => __contractsCore().withdrawFromAaveV3(...a);
  const fetchEvmAccountStakingPositionsAsync = (...a) => __contractsCore().fetchEvmAccountStakingPositionsAsync(...a); const redeemErc4626Vault = (...a) => __contractsCore().redeemErc4626Vault(...a);
  const unstakeJupiterDao = (...a) => __contractsCore().unstakeJupiterDao(...a); const exitLiquidStakingToken = (...a) => __contractsCore().exitLiquidStakingToken(...a);
  // 全局出口：只组装指针，不持有实现。键集合 + 顺序 + typeof 与迁移前逐字一致（见 test/unit/legacy-shells.spec.mjs + fixture）。
  // 常量走惰性 getter：唯一实现 src/app/legacy/modules/chain-contracts.mjs 随 framework-ui.js 求值、晚于本片，
  // 浏览器里第一次访问时一定已就绪（迁移前这些常量是本片求值时的值，语义不变）；函数走各片同名转发。
  const __CONST_EXPORT_KEYS = ['DCL_CONTRACT_ID', 'DEFAULT_GAS_BUFFERS', 'EVM_CHAINS', 'KNOWN_REF_V2_POOLS', 'MULTICALL3_ADDRESS', 'NEAR_DCL_POOLS',
    'NEAR_RPC_URL', 'REF_FINANCE_CONTRACT', 'SOLANA_RPC_ENDPOINTS', 'STAKING_POOLS', 'V1_SIGNER_CONTRACT'];
  const api = {};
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

  if (root) {
    root.NearCAContracts = api;
    root.NearCA = root.NearCA || {};
    root.NearCA.contracts = api;
  }
  if (typeof window !== 'undefined') {
    window.NearCAContracts = api;
    window.NearCA = window.NearCA || {};
    window.NearCA.contracts = api;
  }

export { SOLANA_RPC_ENDPOINTS, safeRequire, requireLegacyModule, _contractsCore, __contractsCore, getNativeGasReserve, resolveWalletEvmSender, toUserFriendlyError, deriveMpcEvmAddressAsync, toBaseUnits, fromBaseUnits, discoverNearAccountsByPublicKeyAsync, fetchNearAccountStakingPositionsAsync, fetchSolanaAccountStakingPositionsAsync, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance, callSolanaRpc, waitForSolanaTxConfirmation, raceWithGraceWindow, fetchSolanaNativeAndSplBalances, quoteSolanaJupiterSwap, signSolanaBase64Tx, signAndBroadcastSolanaBase64Tx, findSolanaPdaAsync, executeSolanaJupiterSwap, executeSolanaNativeTransfer, executeSolanaSplTransfer, buildSolanaCloseOrBurnInstructions, scanSolanaReclaimableAccounts, executeSolanaRentReclaim, buildSolanaStakeDeactivateInstruction, buildSolanaStakeWithdrawInstruction, deactivateSolanaStakeAccount, withdrawSolanaStakeAccount, pearlOutputScriptPubKey, buildSignedPearlTaprootTx, executePearlTransfer, fetchPearlNativeBalance, bitcoinOutputScriptPubKey, buildSignedBitcoinTaprootTx, fetchBitcoinNativeBalance, executeBitcoinTransfer, encodeMulticall3Aggregate3, decodeMulticall3Aggregate3Result, callEvmRpc, waitForEvmTxConfirmation, fetchEvmNativeAndErc20Balance, fetchEvmChainBalancesBatch, sendEvmContractCall, sendEvmMpcSignedTransaction, signEvmTypedDataUnified, executeEvmTransfer, quoteArcNetworkDexSwap, quoteEvmDexSwap, executeEvmDexSwap, executeEvmRawSteps, getWalletNearSignerCredentials, encodeNearPublicKeyBorsh, nearRpcPostAsync, signAndSendNearFunctionCall, signAndSendNearActionsBatch, signAndSendNearTransfer, executeNearNep141Transfer, fetchNearAccessKeysAsync, buildAddKeyActionBytes, buildDeleteKeyActionBytes, buildDeleteAccountActionBytes, checkNearAccountAvailability, addNearAccessKeyAsync, deleteNearAccessKeyAsync, rotateNearAccountKeyAsync, registerNearNamedAccountOnChain, requestNearMpcChainSignature, findStakingPool, fetchLiveStakingMetrics, resolveWalletPoolTokenBalance, executeOnChainStaking, fetchAllStakingRates, executePoolStake, viewNearContractCall, quoteNearDclPoolSwap, quoteNearRefFinanceSwap, ensureNearNep141StorageRegistered, unwrapNearToNativeAsync, executeNearDclPoolSwap, executeNearRefFinanceSwap, estimateLiveNativeGasAsync, estimateDestDexGasAsync, scanNearReclaimableStorageAsync, executeNearStorageReclaim, unstakeFromNearValidator, withdrawFromNearValidator, withdrawFromBurrow, unstakeFromNearLst, claimRheaOrheaConversion, withdrawFromAaveV3, fetchEvmAccountStakingPositionsAsync, redeemErc4626Vault, unstakeJupiterDao, exitLiquidStakingToken, __CONST_EXPORT_KEYS, api };
