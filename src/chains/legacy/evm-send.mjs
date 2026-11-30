// Chains 层 · 过渡期旧实现（迁移兜底）：仅在 Domain 桥接缺失时由旧分片显式调用。
// 本文件不属于新分层代码，行为与 C2-EVM-ADAPTER-01 之前的 `070-evm` 内实现逐行一致；
// 迁移完成后随旧分片一起删除，禁止在这里继续加新功能。
// 依赖全部注入：ethers / chain 配置 / MPC 回调 / RPC 故障转移 / 回执确认 / i18n。
import {
  EVM_NATIVE_TOKEN_SENTINEL,
  getEvmFallbackGasLimit,
  hexToBytes,
  isDeterministicEstimateError
} from '../evm/transfer.mjs';
import { EVM_ALLOWANCE_ABI, EVM_APPROVE_ABI, EVM_ZERO_RESET_APPROVE_TOKENS } from '../evm/call.mjs';

export function createLegacyEvmSender({
  ethers,
  t = (zh, en) => en || zh,
  chains = {},
  requestMpcChainSignature,
  withProvider,
  confirmTx,
  waitApprovalReceipt
} = {}) {
  const tr = typeof t === 'function' ? t : (zh, en) => en || zh;
  if (!ethers) throw new Error(tr('EVM 签名库 ethers 不可用', 'EVM signer library ethers unavailable'));
  if (typeof withProvider !== 'function') throw new Error('legacy EVM sender requires withProvider');
  if (typeof confirmTx !== 'function') throw new Error('legacy EVM sender requires confirmTx');


  async function sendMpc({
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
  }) {
    const ethersLib = ethers;
    const cfg = chains[String(chainKey || '').toLowerCase()];
    if (!cfg) throw new Error(tr(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));
    const fromAddr = wallet && (wallet.mpcEvmAddress || wallet.evmAddress);
    if (!fromAddr) throw new Error(tr('MPC EVM 地址不可用', 'MPC EVM address unavailable'));
    if (typeof requestMpcChainSignature !== 'function') {
      throw new Error(tr('NEAR MPC 签名不可用', 'NEAR MPC signing unavailable'));
    }

    const signAndBroadcastOne = async (txTo, txData, txVal, useOverrideFee = false) => {
      const valBig = BigInt(txVal || '0');
      const normalizedTxTo = txTo ? String(txTo).trim() : null;
      const txFields = await withProvider(chainKey, async (provider) => {
        const nonce = await provider.getTransactionCount(fromAddr, 'pending');
        if (useOverrideFee && gasPriceWei !== null && gasPriceWei !== undefined) {
          const explicitTransferGas = Boolean(gasLimit && (!txData || txData === '0x'));
          let resolvedOverrideGas = BigInt(gasLimit || 21000);
          if (!explicitTransferGas) {
            const estOverride = await provider
              .estimateGas({ from: fromAddr, to: normalizedTxTo, data: txData || '0x', value: valBig })
              .catch((err) => {
                if (isDeterministicEstimateError(err)) throw err;
                return null;
              });
            const safeGasLimit = estOverride !== null ? ((estOverride * 120n) / 100n) : resolvedOverrideGas;
            if (safeGasLimit > resolvedOverrideGas) resolvedOverrideGas = safeGasLimit;
          }
          return {
            type: 0,
            chainId: cfg.chainId,
            nonce,
            to: normalizedTxTo,
            data: txData || '0x',
            value: valBig,
            gasLimit: resolvedOverrideGas,
            gasPrice: BigInt(gasPriceWei)
          };
        }
        const [feeData, est] = await Promise.all([
          provider.getFeeData(),
          provider.estimateGas({ from: fromAddr, to: normalizedTxTo, data: txData, value: valBig }).catch((err) => {
            if (isDeterministicEstimateError(err)) throw err;
            return null;
          })
        ]);
        const resolvedGasLimit = est !== null
          ? ((est * 125n) / 100n)
          : getEvmFallbackGasLimit(chainKey, Boolean(txData && txData !== '0x'));
        const useEip1559 = Boolean(feeData.maxFeePerGas);
        const maxFee = feeData.maxFeePerGas || 1000000000n;
        const prioFeeRaw = (feeData.maxPriorityFeePerGas !== null && feeData.maxPriorityFeePerGas !== undefined)
          ? BigInt(feeData.maxPriorityFeePerGas)
          : ((maxFee / 4n) || 1000000n);
        const prioFee = prioFeeRaw > maxFee ? maxFee : prioFeeRaw;
        return useEip1559
          ? {
              type: 2,
              chainId: cfg.chainId,
              nonce,
              to: normalizedTxTo,
              data: txData || '0x',
              value: valBig,
              gasLimit: resolvedGasLimit,
              maxFeePerGas: maxFee,
              maxPriorityFeePerGas: prioFee
            }
          : {
              type: 0,
              chainId: cfg.chainId,
              nonce,
              to: normalizedTxTo,
              data: txData || '0x',
              value: valBig,
              gasLimit: resolvedGasLimit,
              gasPrice: feeData.gasPrice || 1000000000n
            };
      });

      const uTx = ethersLib.Transaction.from(txFields);
      const digestBytes = hexToBytes(uTx.unsignedHash.replace(/^0x/i, ''));
      const mpcRes = await requestMpcChainSignature({
        wallet,
        payloadHash32Bytes: digestBytes,
        path,
        domainId: 0
      });
      const sigObj = mpcRes && mpcRes.mpcSignature;
      if (!sigObj || !sigObj.big_r || !sigObj.big_r.affine_point || !sigObj.s || !sigObj.s.scalar) {
        throw new Error(tr('NEAR MPC 未返回有效的 Secp256k1 签名', 'NEAR MPC did not return a valid Secp256k1 signature'));
      }
      const rHex = sigObj.big_r.affine_point.slice(2, 66);
      const sHex = sigObj.s.scalar.padStart(64, '0');
      const baseParity = Number(sigObj.recovery_id || 0) & 1;
      let matched = false;
      for (const yParity of [baseParity, baseParity ^ 1]) {
        uTx.signature = ethersLib.Signature.from({ r: `0x${rHex}`, s: `0x${sHex}`, yParity });
        if (!uTx.from || uTx.from.toLowerCase() === fromAddr.toLowerCase()) {
          matched = true;
          break;
        }
      }
      if (!matched) {
        throw new Error(tr('MPC 签名恢复地址与发送地址不匹配', 'MPC signature recovered address mismatch'));
      }
      const serialized = uTx.serialized;
      return withProvider(chainKey, (provider) => provider.broadcastTransaction(serialized));
    };

    const waitAndVerifyApproval = async (txResp, ownerAddr, checkAllowance) => {
      await waitApprovalReceipt(chainKey, txResp);
      if (checkAllowance) {
        const postAllow = await withProvider(chainKey, (provider) => {
          const erc20 = new ethersLib.Contract(approvalToken, [...EVM_ALLOWANCE_ABI], provider);
          return erc20.allowance(ownerAddr, spender);
        });
        if (BigInt(postAllow || 0) < BigInt(amountRaw)) {
          throw new Error(tr('授权额度尚未生效，请稍后重试', 'Approval allowance not yet confirmed; please retry'));
        }
      }
    };

    if (approvalToken && approvalToken.toLowerCase() !== EVM_NATIVE_TOKEN_SENTINEL && spender && amountRaw) {
      const curAllow = await withProvider(chainKey, (provider) => {
        const erc20 = new ethersLib.Contract(approvalToken, [...EVM_ALLOWANCE_ABI], provider);
        return erc20.allowance(fromAddr, spender);
      });
      if (curAllow < BigInt(amountRaw)) {
        const approveIface = new ethersLib.Interface([...EVM_APPROVE_ABI]);
        if (curAllow > 0n && EVM_ZERO_RESET_APPROVE_TOKENS.includes(approvalToken.toLowerCase())) {
          const resetData = approveIface.encodeFunctionData('approve', [spender, '0']);
          const resetResp = await signAndBroadcastOne(approvalToken, resetData, '0');
          await waitAndVerifyApproval(resetResp, fromAddr, false);
        }
        const approveData = approveIface.encodeFunctionData('approve', [spender, amountRaw]);
        const appResp = await signAndBroadcastOne(approvalToken, approveData, '0');
        await waitAndVerifyApproval(appResp, fromAddr, true);
      }
    }

    const txResp = await signAndBroadcastOne(to, data, value, !approvalToken);
    const receipt = await confirmTx(chainKey, txResp && txResp.hash, 45000);
    return {
      txHash: txResp.hash,
      explorerUrl: `${cfg.explorer}${txResp.hash}`,
      receipt
    };
  }

  async function sendLocal({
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
  }) {
    const ethersLib = ethers;
    const cfg = chains[String(chainKey || '').toLowerCase()];
    if (!cfg) throw new Error(tr(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));

    if (approvalToken && approvalToken.toLowerCase() !== EVM_NATIVE_TOKEN_SENTINEL && spender && amountRaw) {
      const signerAddr = new ethersLib.Wallet(privateKey).address;
      const curAllow = await withProvider(chainKey, async (provider) => {
        const erc20 = new ethersLib.Contract(approvalToken, [...EVM_ALLOWANCE_ABI], provider);
        return erc20.allowance(signerAddr, spender);
      });
      if (curAllow < BigInt(amountRaw)) {
        if (curAllow > 0n && EVM_ZERO_RESET_APPROVE_TOKENS.includes(approvalToken.toLowerCase())) {
          const resetTx = await withProvider(chainKey, async (provider) => {
            const signer = new ethersLib.Wallet(privateKey, provider);
            const erc20 = new ethersLib.Contract(approvalToken, [...EVM_APPROVE_ABI], signer);
            return erc20.approve(spender, '0');
          });
          await waitApprovalReceipt(chainKey, resetTx);
        }
        const approveTx = await withProvider(chainKey, async (provider) => {
          const signer = new ethersLib.Wallet(privateKey, provider);
          const erc20 = new ethersLib.Contract(approvalToken, [...EVM_APPROVE_ABI], signer);
          return erc20.approve(spender, amountRaw);
        });
        await waitApprovalReceipt(chainKey, approveTx);
        const postAllow = await withProvider(chainKey, (provider) => {
          const erc20 = new ethersLib.Contract(approvalToken, [...EVM_ALLOWANCE_ABI], provider);
          return erc20.allowance(signerAddr, spender);
        });
        if (BigInt(postAllow || 0) < BigInt(amountRaw)) {
          throw new Error(tr('授权额度尚未生效，请稍后重试', 'Approval allowance not yet confirmed; please retry'));
        }
      }
    }

    const signedRaw = await withProvider(chainKey, async (provider) => {
      const signer = new ethersLib.Wallet(privateKey, provider);
      const valBig = BigInt(value || '0');
      const normTo = to ? String(to).trim() : null;
      const explicitTransferGas = Boolean(!approvalToken && gasLimit && (!data || data === '0x'));
      const [nonce, feeData, est] = await Promise.all([
        provider.getTransactionCount(signer.address, 'pending'),
        provider.getFeeData(),
        explicitTransferGas
          ? Promise.resolve(null)
          : provider.estimateGas({ from: signer.address, to: normTo, data, value: valBig }).catch((err) => {
              if (isDeterministicEstimateError(err)) throw err;
              return null;
            })
      ]);
      const baseGasLimit = (!approvalToken && gasLimit)
        ? BigInt(gasLimit)
        : getEvmFallbackGasLimit(chainKey, Boolean(data && data !== '0x'));
      const estLimit = est !== null ? ((est * 120n) / 100n) : baseGasLimit;
      const callerFloor = (!approvalToken && gasLimit) ? BigInt(gasLimit) : 0n;
      const resolvedGasLimit = explicitTransferGas
        ? baseGasLimit
        : (est !== null ? (estLimit > callerFloor ? estLimit : callerFloor) : baseGasLimit);

      const txReq = {
        chainId: cfg.chainId,
        nonce,
        to: normTo,
        data,
        value: valBig,
        gasLimit: resolvedGasLimit
      };
      if (!approvalToken && gasPriceWei !== null && gasPriceWei !== undefined) {
        txReq.type = 0;
        txReq.gasPrice = BigInt(gasPriceWei);
      } else if (feeData.maxFeePerGas) {
        const maxFee = feeData.maxFeePerGas;
        const prioRaw = (feeData.maxPriorityFeePerGas !== null && feeData.maxPriorityFeePerGas !== undefined)
          ? BigInt(feeData.maxPriorityFeePerGas)
          : ((maxFee / 4n) || 1000000n);
        txReq.type = 2;
        txReq.maxFeePerGas = maxFee;
        txReq.maxPriorityFeePerGas = prioRaw > maxFee ? maxFee : prioRaw;
      } else {
        txReq.type = 0;
        txReq.gasPrice = feeData.gasPrice || 1000000000n;
      }
      return signer.signTransaction(txReq);
    });

    const txResp = await withProvider(chainKey, (provider) => provider.broadcastTransaction(signedRaw));
    const receipt = await confirmTx(chainKey, txResp && txResp.hash, 45000);
    return {
      txHash: txResp.hash,
      explorerUrl: `${cfg.explorer}${txResp.hash}`,
      receipt
    };
  }

  return { sendMpc, sendLocal };
}
