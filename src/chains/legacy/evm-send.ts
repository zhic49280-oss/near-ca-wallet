// Chains 层 · 过渡期旧实现（迁移兜底）：仅在 Domain 桥接缺失时由旧分片显式调用。
// 本文件不属于新分层代码，行为与 C2-EVM-ADAPTER-01 之前的 `070-evm` 内实现逐行一致；
// 迁移完成后随旧分片一起删除，禁止在这里继续加新功能。
// 依赖全部注入：ethers / chain 配置 / MPC 回调 / RPC 故障转移 / 回执确认 / i18n。
import {
  EVM_NATIVE_TOKEN_SENTINEL,
  getEvmFallbackGasLimit,
  hexToBytes,
  isDeterministicEstimateError
} from '../evm/transfer.ts';
import { EVM_ALLOWANCE_ABI, EVM_APPROVE_ABI, EVM_ZERO_RESET_APPROVE_TOKENS } from '../evm/call.ts';

/** 双语翻译函数（zh/en 文案由调用方注入，缺省取 en 兜底）。 */
export type LegacyEvmTranslate = (zh: string, en: string) => string;

/** 注入的链配置（EVM 注册表子集：chainId 与区块浏览器前缀）。 */
export interface LegacyEvmChainConfig {
  chainId: number;
  explorer: string;
}

/** ethers getFeeData() 的金额口径：v6 全部返回 bigint。 */
export interface LegacyEvmFeeData {
  gasPrice?: bigint | null;
  maxFeePerGas?: bigint | null;
  maxPriorityFeePerGas?: bigint | null;
}

/** 注入的 provider（RPC 池执行器保证故障转移；本模块只调这四个方法）。 */
export interface LegacyEvmProvider {
  getTransactionCount(address: string, blockTag?: string): Promise<number>;
  getFeeData(): Promise<LegacyEvmFeeData>;
  estimateGas(tx: { from: string; to: string | null; data?: string; value: bigint }): Promise<bigint>;
  broadcastTransaction(rawSigned: string): Promise<LegacyEvmTxResponse>;
}

/** broadcastTransaction 的返回（只取 hash）。 */
export interface LegacyEvmTxResponse {
  hash?: string;
}

/** ethers.Transaction.from() 产出的未签名交易（哈希用于 MPC 签名摘要）。 */
export interface LegacyEvmUnsignedTx {
  unsignedHash: string;
  signature?: unknown;
  from?: string;
  serialized: string;
}

/** 注入的 ERC-20 读写原语。 */
export interface LegacyEvmErc20 {
  allowance(owner: string, spender: string): Promise<bigint>;
  approve(spender: string, amount: unknown): Promise<LegacyEvmTxResponse>;
}

/** 注入的 ethers 子集（只声明本模块实际用到的构造器）。 */
export interface LegacyEvmEthersLib {
  Contract: new (address: string, abi: ReadonlyArray<string>, runner: unknown) => LegacyEvmErc20;
  Interface: new (abi: ReadonlyArray<string>) => { encodeFunctionData(name: string, args: unknown[]): string };
  Wallet: new (privateKey: string, provider?: unknown) => {
    address: string;
    signTransaction(tx: Record<string, unknown>): Promise<string>;
  };
  Transaction: { from(tx: Record<string, unknown>): LegacyEvmUnsignedTx };
  Signature: { from(sig: { r: string; s: string; yParity: number }): unknown };
}

/** RPC 池 / 故障转移执行器。 */
export type LegacyEvmProviderRunner = <T>(
  chainKey: string,
  task: (provider: LegacyEvmProvider) => Promise<T>
) => Promise<T>;

/** MPC 签名返回（NEAR v1.signer 的 Secp256k1 形状）。 */
export interface LegacyEvmMpcSignatureResult {
  mpcSignature?: {
    big_r?: { affine_point?: string } | null;
    s?: { scalar?: string } | null;
    recovery_id?: unknown;
  } | null;
}

/** 注入的 MPC 签名回调。 */
export type LegacyEvmMpcRequestFn = (args: {
  wallet: unknown;
  payloadHash32Bytes: Uint8Array;
  path: string;
  domainId: number;
}) => Promise<LegacyEvmMpcSignatureResult | null | undefined>;

/** 注入的回执确认 / 授权回执等待回调。 */
export type LegacyEvmConfirmFn = (chainKey: string, txHash: string | undefined, timeoutMs: number) => Promise<unknown>;
export type LegacyEvmWaitApprovalFn = (chainKey: string, txResp: LegacyEvmTxResponse) => Promise<unknown>;

/** 发送方依赖（全部注入；缺关键能力时构造期即抛错）。 */
export interface LegacyEvmSenderDeps {
  ethers?: LegacyEvmEthersLib | null;
  t?: LegacyEvmTranslate | null;
  chains?: Record<string, LegacyEvmChainConfig>;
  requestMpcChainSignature?: LegacyEvmMpcRequestFn;
  withProvider?: LegacyEvmProviderRunner;
  confirmTx?: LegacyEvmConfirmFn;
  waitApprovalReceipt?: LegacyEvmWaitApprovalFn;
}

/** MPC 发送入参。 */
export interface LegacyEvmSendMpcArgs {
  wallet?: { mpcEvmAddress?: string; evmAddress?: string } | null;
  chainKey: string;
  to?: string | null;
  data?: string;
  value?: string;
  approvalToken?: string | null;
  spender?: string | null;
  amountRaw?: string | number | bigint | null;
  path?: string;
  gasPriceWei?: string | number | bigint | null;
  gasLimit?: string | number | bigint | null;
}

/** 本地私钥发送入参。 */
export interface LegacyEvmSendLocalArgs {
  chainKey: string;
  privateKey: string;
  to?: string | null;
  data?: string;
  value?: string;
  approvalToken?: string | null;
  spender?: string | null;
  amountRaw?: string | number | bigint | null;
  gasPriceWei?: string | number | bigint | null;
  gasLimit?: string | number | bigint | null;
}

/** 发送结果（哈希 + 浏览器链接 + 回执）。 */
export interface LegacyEvmSendResult {
  txHash?: string;
  explorerUrl: string;
  receipt: unknown;
}

export function createLegacyEvmSender({
  ethers,
  t = (zh: string, en: string) => en || zh,
  chains = {},
  requestMpcChainSignature,
  withProvider,
  confirmTx,
  waitApprovalReceipt
}: LegacyEvmSenderDeps = {}) {
  const tr = typeof t === 'function' ? t : (zh: string, en: string) => en || zh;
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
  }: LegacyEvmSendMpcArgs): Promise<LegacyEvmSendResult> {
    const ethersLib = ethers as LegacyEvmEthersLib;
    const cfg = chains[String(chainKey || '').toLowerCase()];
    if (!cfg) throw new Error(tr(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));
    const fromAddr = (wallet && (wallet.mpcEvmAddress || wallet.evmAddress)) as string;
    if (!fromAddr) throw new Error(tr('MPC EVM 地址不可用', 'MPC EVM address unavailable'));
    if (typeof requestMpcChainSignature !== 'function') {
      throw new Error(tr('NEAR MPC 签名不可用', 'NEAR MPC signing unavailable'));
    }

    const signAndBroadcastOne = async (txTo: string | null, txData: string, txVal: string, useOverrideFee = false) => {
      const valBig = BigInt(txVal || '0');
      const normalizedTxTo = txTo ? String(txTo).trim() : null;
      const txFields = await withProvider!(chainKey, async (provider) => {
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
      return withProvider!(chainKey, (provider) => provider.broadcastTransaction(serialized));
    };

    const waitAndVerifyApproval = async (txResp: LegacyEvmTxResponse, ownerAddr: string, checkAllowance: boolean) => {
      await waitApprovalReceipt!(chainKey, txResp);
      if (checkAllowance) {
        const postAllow = await withProvider!(chainKey, (provider) => {
          const erc20 = new ethersLib.Contract(approvalToken as string, [...EVM_ALLOWANCE_ABI], provider);
          return erc20.allowance(ownerAddr, spender as string);
        });
        if (BigInt(postAllow || 0) < BigInt(amountRaw as string | number | bigint)) {
          throw new Error(tr('授权额度尚未生效，请稍后重试', 'Approval allowance not yet confirmed; please retry'));
        }
      }
    };

    if (approvalToken && approvalToken.toLowerCase() !== EVM_NATIVE_TOKEN_SENTINEL && spender && amountRaw) {
      const curAllow = await withProvider!(chainKey, (provider) => {
        const erc20 = new ethersLib.Contract(approvalToken as string, [...EVM_ALLOWANCE_ABI], provider);
        return erc20.allowance(fromAddr, spender as string);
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

    const txResp = await signAndBroadcastOne(to as string | null, data, value, !approvalToken);
    const receipt = await confirmTx!(chainKey, txResp && txResp.hash, 45000);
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
  }: LegacyEvmSendLocalArgs): Promise<LegacyEvmSendResult> {
    const ethersLib = ethers as LegacyEvmEthersLib;
    const cfg = chains[String(chainKey || '').toLowerCase()];
    if (!cfg) throw new Error(tr(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));

    if (approvalToken && approvalToken.toLowerCase() !== EVM_NATIVE_TOKEN_SENTINEL && spender && amountRaw) {
      const signerAddr = new ethersLib.Wallet(privateKey).address;
      const curAllow = await withProvider!(chainKey, async (provider) => {
        const erc20 = new ethersLib.Contract(approvalToken as string, [...EVM_ALLOWANCE_ABI], provider);
        return erc20.allowance(signerAddr, spender as string);
      });
      if (curAllow < BigInt(amountRaw as string | number | bigint)) {
        if (curAllow > 0n && EVM_ZERO_RESET_APPROVE_TOKENS.includes(approvalToken.toLowerCase())) {
          const resetTx = await withProvider!(chainKey, async (provider) => {
            const signer = new ethersLib.Wallet(privateKey, provider);
            const erc20 = new ethersLib.Contract(approvalToken as string, [...EVM_APPROVE_ABI], signer);
            return erc20.approve(spender as string, '0');
          });
          await waitApprovalReceipt!(chainKey, resetTx);
        }
        const approveTx = await withProvider!(chainKey, async (provider) => {
          const signer = new ethersLib.Wallet(privateKey, provider);
          const erc20 = new ethersLib.Contract(approvalToken as string, [...EVM_APPROVE_ABI], signer);
          return erc20.approve(spender as string, amountRaw as string | number | bigint);
        });
        await waitApprovalReceipt!(chainKey, approveTx);
        const postAllow = await withProvider!(chainKey, (provider) => {
          const erc20 = new ethersLib.Contract(approvalToken as string, [...EVM_ALLOWANCE_ABI], provider);
          return erc20.allowance(signerAddr, spender as string);
        });
        if (BigInt(postAllow || 0) < BigInt(amountRaw as string | number | bigint)) {
          throw new Error(tr('授权额度尚未生效，请稍后重试', 'Approval allowance not yet confirmed; please retry'));
        }
      }
    }

    const signedRaw = await withProvider!(chainKey, async (provider) => {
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

      const txReq: Record<string, unknown> = {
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
        const maxFee = feeData.maxFeePerGas as bigint;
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

    const txResp = await withProvider!(chainKey, (provider) => provider.broadcastTransaction(signedRaw));
    const receipt = await confirmTx!(chainKey, txResp && txResp.hash, 45000);
    return {
      txHash: txResp.hash,
      explorerUrl: `${cfg.explorer}${txResp.hash}`,
      receipt
    };
  }

  return { sendMpc, sendLocal };
}
