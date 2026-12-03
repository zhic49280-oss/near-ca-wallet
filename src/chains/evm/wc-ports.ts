// Chains · WalletConnect EVM 端口（Domain 计划对象 → 真实签名 / 广播）。
// 边界：私钥只在 chains.evm 签名器内被读取；本模块只转交计划对象与注入的旧层动作
// （余额预检 / 设备验证 / 盲签确认 / 活动记录），返回值只有签名 / 交易哈希。
// 依赖规则：不 import UI / Domain / 旧分片，全部能力由组合根注入。
import type { EvmSignerWallet } from './signer.ts';
import type { EvmWcSignatureResult } from './wc-signer.ts';

/** 注入的双语翻译函数。 */
export type WcTranslate = (zh: string, en?: string) => string;

/** Domain 下发的 WalletConnect 计划对象（字段按方法取用，未用到的保持缺省）。 */
export interface EvmWcPlan {
  chainKey?: string;
  symbol?: string;
  valueNative?: number | string;
  message?: unknown;
  domain?: Record<string, unknown>;
  types?: Record<string, unknown>;
  value?: Record<string, unknown>;
  to?: string | null;
  data?: string;
  valueWei?: string | number;
  gasLimit?: string | number | null;
  targetChainId?: unknown;
  targetChainIdNum?: number;
}

/** chains.evm 签名器表面（本模块只调用这两个方法）。 */
export interface EvmWcChainsLike {
  evm?: {
    signWcPersonalMessage?: (opts: Record<string, unknown>) => Promise<EvmWcSignatureResult>;
    signWcTypedData?: (opts: Record<string, unknown>) => Promise<EvmWcSignatureResult>;
  } | null;
}

/** 合约宿主端口（余额预检 / 广播 / 链表），全部由组合根注入。 */
export interface EvmWcContractsLike {
  validateSufficientChainBalance?: (opts: Record<string, unknown>) => unknown;
  sendEvmContractCall?: (opts: Record<string, unknown>) => Promise<{ txHash?: string } | null | undefined>;
  EVM_CHAINS?: Record<string, { chainId?: number } | null | undefined>;
}

/** 活动记录条目（发送成功后由旧层落库）。 */
export interface EvmWcActivityRecord {
  type: 'send';
  symbol: string;
  chain?: string;
  amount: number;
  to: string;
  txHash: string;
  title: string;
}

export interface EvmWcPortsDeps {
  wallet?: EvmSignerWallet | null;
  chains?: EvmWcChainsLike | null;
  contracts?: EvmWcContractsLike | null;
  loadEthers?: (() => Promise<unknown>) | null;
  ensureSigningKeys?: ((wallet: EvmSignerWallet) => Promise<unknown>) | null;
  confirmSecurity?: ((wallet: EvmSignerWallet | null | undefined, prompt: string) => Promise<boolean>) | null;
  confirmBlind?: ((text: string, opts: Record<string, unknown>) => boolean) | null;
  recordActivity?: ((wallet: EvmSignerWallet | null | undefined, record: EvmWcActivityRecord) => void) | null;
  requestMpc?: ((opts: Record<string, unknown>) => Promise<unknown>) | null;
  translate?: WcTranslate;
}

/** 带 code 的错误（旧层按 code 判 4902 / WC_* 分支）。 */
function codedError(message: string, code: number | string): Error & { code?: number | string } {
  const err: Error & { code?: number | string } = new Error(message);
  err.code = code;
  return err;
}

export function createEvmWcPorts({
  wallet,
  chains,
  contracts = null,
  loadEthers = null,
  ensureSigningKeys = null,
  confirmSecurity = null,
  confirmBlind = null,
  recordActivity = null,
  requestMpc = null,
  translate = (zh: string) => zh
}: EvmWcPortsDeps = {}) {
  const evm = chains && chains.evm;
  if (!evm || typeof evm.signWcPersonalMessage !== 'function') {
    throw codedError('WalletConnect EVM signer unavailable', 'WC_CHAINS_UNAVAILABLE');
  }
  const ethersLib = async (): Promise<unknown> => {
    const lib = typeof loadEthers === 'function' ? await loadEthers() : null;
    if (!lib) throw new Error(translate('EVM 签名库不可用', 'EVM signer unavailable'));
    return lib;
  };

  return {
    /** 转账前本地余额预检（含 Gas 预留），不足即抛错，不打网络。 */
    validateBalance: (plan: EvmWcPlan) => {
      if (!contracts || typeof contracts.validateSufficientChainBalance !== 'function') return undefined;
      return contracts.validateSufficientChainBalance({
        wallet,
        chain: plan.chainKey,
        tokenSymbol: plan.symbol || 'ETH',
        amount: Number(plan.valueNative),
        isNative: true,
        allowZeroAmount: true
      });
    },
    /** 设备原生验证门 + 派生私钥自愈；返回 false 表示用户取消（Domain 保持请求待处理）。 */
    confirmRequest: async (): Promise<boolean> => {
      if (typeof confirmSecurity !== 'function') {
        throw codedError('WalletConnect security gate unavailable', 'WC_SECURITY_PORT_MISSING');
      }
      if (!(await confirmSecurity(wallet, translate('批准 WalletConnect DApp 请求', 'Approve WalletConnect request')))) return false;
      if (typeof ensureSigningKeys === 'function') await ensureSigningKeys(wallet as EvmSignerWallet);
      return true;
    },
    /** eth_sign 盲签二次确认；缺确认端口时按拒绝处理（绝不放行）。 */
    confirm: (plan: EvmWcPlan): boolean => {
      if (typeof confirmBlind !== 'function') return false;
      return confirmBlind(
        translate(
          `此请求要求对原始十六进制摘要进行盲签（eth_sign），可能导致资产被盗：\n${String(plan.message || '')}\n\n仅在完全信任该应用时继续。`,
          `This request asks for raw blind signing (eth_sign), which can drain your assets:\n${String(plan.message || '')}\n\nContinue only if you fully trust this DApp.`
        ),
        {
          danger: true,
          title: translate('⚠️ 高危盲签确认', '⚠️ High-Risk Blind Sign'),
          confirmText: translate('确认盲签', 'Confirm Blind Sign'),
          cancelText: translate('拒绝', 'Reject')
        }
      );
    },
    signEvmMessage: async (plan: EvmWcPlan): Promise<string> => (await evm.signWcPersonalMessage!({
      ethers: await ethersLib(),
      wallet,
      message: plan.message,
      requestMpcSignature: requestMpc
    })).signature,
    signEvmTypedData: async (plan: EvmWcPlan): Promise<string> => (await evm.signWcTypedData!({
      ethers: await ethersLib(),
      wallet,
      domain: plan.domain,
      types: plan.types,
      value: plan.value,
      requestMpcSignature: requestMpc
    })).signature,
    sendEvmTransaction: async (plan: EvmWcPlan): Promise<string | undefined> => {
      if (!contracts || typeof contracts.sendEvmContractCall !== 'function') {
        throw codedError('EVM contract call port unavailable', 'WC_CONTRACTS_UNAVAILABLE');
      }
      const txRes = await contracts.sendEvmContractCall({
        wallet,
        mode: 'mpc',
        chainKey: plan.chainKey,
        to: plan.to,
        data: plan.data,
        value: plan.valueWei,
        gasLimit: plan.gasLimit
      });
      return txRes ? txRes.txHash : undefined;
    },
    recordActivity: (plan: EvmWcPlan, txHash?: string | null): void => {
      if (!txHash || typeof recordActivity !== 'function') return;
      const sym = plan.symbol || 'ETH';
      recordActivity(wallet, {
        type: 'send', symbol: sym, chain: plan.chainKey, amount: Number(plan.valueNative),
        to: plan.to || '', txHash, title: `WalletConnect · ${sym}`
      });
    },
    switchEvmChain: (plan: EvmWcPlan): null => {
      const supported = contracts && contracts.EVM_CHAINS
        ? Object.values(contracts.EVM_CHAINS).some((c) => c && c.chainId === plan.targetChainIdNum)
        : false;
      if (!supported) {
        throw codedError(translate(`不支持切换到网络 chainId: ${plan.targetChainId}`, `Unsupported target chainId: ${plan.targetChainId}`), 4902);
      }
      return null;
    }
  };
}
