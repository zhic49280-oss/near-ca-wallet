// Chains 层 · EVM 签名能力装配、发送桥接与旧路径兜底编排（私钥/钱包对象只停留在 Chains）。
// 依赖规则：不 import UI / Domain / 旧全局；Domain 用例通过注入的 framework 端口调用。
import { findEvmChainKeyById } from './registry.mjs';
import { assertPositiveBaseUnits, encodeErc20TransferCalldata, isNativeEvmToken } from './erc20.mjs';
import { isValidEvmAddress } from './transfer.mjs';
import { mapEvmTransferInputError } from './errors.mjs';

export function createEvmSendDeps({ chainKey, ethersLib, createReceiptGetter, withProviderFailover, callEvmRpc } = {}) {
  const key = String(chainKey || '').toLowerCase();
  const getReceipt = typeof createReceiptGetter === 'function' ? createReceiptGetter(key) : null;
  return {
    ethers: ethersLib,
    runWithProvider: (taskFn) => withProviderFailover(key, ethersLib, (provider) => taskFn(provider)),
    getReceipt: getReceipt || ((txHash) => callEvmRpc(key, { jsonrpc: '2.0', id: 'receipt', method: 'eth_getTransactionReceipt', params: [txHash] }, 5000).then((res) => (res && res.result) || null))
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
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  const factory = framework && framework.createEvmSignerCapability;
  if (typeof factory !== 'function') {
    throw new Error(t('EVM 签名能力桥接不可用', 'EVM signer capability bridge unavailable'));
  }
  const capability = factory({
    wallet,
    ethers: ethersLib,
    mode,
    mpcPath,
    requestMpcSignature: (req) => requestMpcSignature({ ...req, wallet })
  });
  const key = String(chainKey || '').toLowerCase();
  const cfg = (evmChains && evmChains[key]) || {};
  return framework.createEvmCallAdapter({
    ethers: ethersLib,
    capability,
    chainKey: key,
    chainId: chainId !== undefined && chainId !== null ? chainId : cfg.chainId,
    explorerBase: explorerBase || cfg.explorer || '',
    ...createEvmSendDeps({ chainKey: key, ethersLib, createReceiptGetter, withProviderFailover, callEvmRpc })
  });
}

function mapSendErrorWithFramework(err, framework, t) {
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
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  if (!framework || typeof framework.createLegacyEvmSender !== 'function' || !ethersLib) {
    throw new Error(t('EVM 发送桥接不可用', 'EVM send bridge unavailable'));
  }
  const key = String(chainKey || '').toLowerCase();
  console.warn('[evm] Chains bridge unavailable; falling back to legacy EVM sender', { chainKey: key, mode });
  const legacy = framework.createLegacyEvmSender({
    ethers: ethersLib,
    t,
    chains: evmChains,
    requestMpcChainSignature: (req) => requestMpcSignature(req),
    withProvider: (targetKey, taskFn) => withProviderFailover(targetKey, ethersLib, taskFn),
    confirmTx,
    waitApprovalReceipt
  });
  const useMpc = mode === 'mpc' || (mode !== 'local' && !(wallet && wallet.evmPrivateKey));
  return useMpc
    ? legacy.sendMpc({ wallet, chainKey: key, to, data, value, approvalToken, spender, amountRaw, path: mpcPath || 'ethereum-1', gasPriceWei, gasLimit })
    : legacy.sendLocal({ privateKey: wallet && wallet.evmPrivateKey, chainKey: key, to, data, value, approvalToken, spender, amountRaw, gasPriceWei, gasLimit });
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
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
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
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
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
        resolveChain: (cid) => {
          const found = findEvmChainKeyById(cid);
          return found ? { chainKey: found, chainId: evmChains[found].chainId, explorerBase: evmChains[found].explorer } : null;
        },
        createChainDeps: (chain) => createEvmSendDeps({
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
  let lastRes = null;
  for (const step of steps) {
    const stepChainId = Number(step.chainId || chainId);
    const targetKey = findEvmChainKeyById(stepChainId) || chainKey;
    lastRes = await executeSingleSend({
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
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
  const key = String(chainKey || '').toLowerCase();
  const cfg = evmChains && evmChains[key];
  if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));

  const dest = String(toAddress || '').trim();
  if (!isValidEvmAddress(dest)) throw new Error(t('EVM 收款地址无效', 'Invalid EVM recipient address'));

  await ensureWalletSigningKeys(wallet);
  const isNative = isNativeEvmToken(tokenContract);
  const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);

  const callTransferBridge =
    framework &&
    ethersLib &&
    typeof framework.executeEvmTransferOnChain === 'function' &&
    typeof framework.createEvmSignerCapability === 'function' &&
    typeof framework.createEvmCallAdapter === 'function'
      ? (tokenContractArg, amountRawTx) => {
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
          return framework.executeEvmTransferOnChain({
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
    validateBalance({ wallet, chain: key, tokenSymbol: cfg.symbol, amount, isNative: true, gasBuffer });
    if (!wallet.evmAddress || (!wallet.evmPrivateKey && !hasNearMpc)) {
      throw new Error(t('NEAR 主账户或 MPC EVM 地址不可用', 'NEAR Master Account or MPC EVM address unavailable'));
    }
    const weiStr = toBaseUnits(amount, 18);
    try {
      assertPositiveBaseUnits(weiStr);
    } catch (err) {
      throw mapEvmTransferInputError(err, t);
    }
    if (callTransferBridge) return callTransferBridge(null, weiStr);
    if (wallet.evmPrivateKey) {
      return sendLocalTx({ chainKey: key, privateKey: wallet.evmPrivateKey, to: dest, data: '0x', value: weiStr, gasPriceWei, gasLimit });
    }
    return sendMpcTx({ wallet, chainKey: key, to: dest, data: '0x', value: weiStr, path: 'ethereum-1', gasPriceWei, gasLimit });
  }

  let effectiveErc20 =
    tokenBalance !== null && tokenBalance !== undefined
      ? tokenBalance
      : (wallet.erc20Balances && wallet.erc20Balances[key] && wallet.erc20Balances[key][String(tokenContract).toLowerCase()] !== undefined
          ? wallet.erc20Balances[key][String(tokenContract).toLowerCase()]
          : null);
  if (effectiveErc20 === null && wallet.evmAddress) {
    const fetched = await fetchNativeAndErc20Balance(key, wallet.evmAddress, tokenContract, decimals).catch(() => null);
    if (fetched && fetched.tokenFormatted !== null && fetched.tokenFormatted !== undefined) {
      effectiveErc20 = fetched.tokenFormatted;
    }
  }
  if (effectiveErc20 !== null) {
    validateBalance({ wallet, chain: key, tokenSymbol: 'TOKEN', amount, isNative: false, tokenBalance: effectiveErc20 });
  }
  validateBalance({
    wallet,
    chain: key,
    tokenSymbol: cfg.symbol,
    amount: cfg.gasReserve,
    isNative: false,
    tokenBalance: resolveChainBalance(wallet, key)
  });

  if (!wallet.evmAddress || (!wallet.evmPrivateKey && !hasNearMpc)) {
    throw new Error(t('NEAR 主账户或 MPC EVM 地址不可用', 'NEAR Master Account or MPC EVM address unavailable'));
  }

  const rawUnits = toBaseUnits(amount, decimals);
  let data;
  try {
    data = encodeErc20TransferCalldata({ to: dest, amountRaw: rawUnits });
  } catch (err) {
    throw mapEvmTransferInputError(err, t);
  }

  if (callTransferBridge) return callTransferBridge(tokenContract, rawUnits);
  if (wallet.evmPrivateKey) {
    return sendLocalTx({ chainKey: key, privateKey: wallet.evmPrivateKey, to: tokenContract, data, value: '0' });
  }
  return sendMpcTx({ wallet, chainKey: key, to: tokenContract, data, value: '0', path: 'ethereum-1' });
}
