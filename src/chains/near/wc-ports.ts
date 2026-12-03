// Chains · WalletConnect NEAR 端口（Domain 计划对象 → 真实签名 / 广播）。
// 安全边界：钱包记录的私钥只在 chains/near/account.ts 的 shapeNearSignerCredentials 与本文件内
// 交给 sendNearActions（同层）消费；返回给调用方的只有签名 / FinalExecutionOutcome，不含任何密钥字段。
// 这样旧分片 230 不再需要 getWalletNearSignerCredentials().privateKeyStr 透传给旧 contracts 层。
import {
  encodeActionList,
  sendNearActions,
  shapeNearBatchOutcome,
  shapeNearSignerCredentials
} from './account.ts';
import type { NearAction, NearBatchOutcome } from './actions.ts';
import type { NearSignerCredentials, NearWalletLike } from './account.ts';
import type { NearRpcPost, NearTranslate } from './transfer.ts';

/** WC 请求计划里的单笔交易（只读取 receiverId / actions）。 */
export interface NearWcTxItem {
  receiverId?: unknown;
  actions?: unknown[] | null;
}

/** WC 请求计划（near_signMessage / near_signAndSendTransaction*）。 */
export interface NearWcSignPlan {
  message?: unknown;
  recipient?: unknown;
  nonce?: unknown;
  callbackUrl?: unknown;
  txs?: NearWcTxItem[] | null;
  single?: boolean;
}

/** 注入的 Chains NEAR 出口面（只要求 signWcNearMessage）。 */
export interface NearWcChainsPort {
  near?: { signWcNearMessage?: (plan: unknown) => Promise<unknown> } | null;
}

/** `createNearWcPorts` 入参。 */
export interface NearWcPortsParams {
  wallet?: NearWalletLike | null;
  chains?: NearWcChainsPort | null;
  rpcPost?: NearRpcPost | null;
  translate?: NearTranslate;
}

/** 交给 WC 签名器的凭据视图：只含账户名与公钥（私钥由签名器直接从 wallet 取）。 */
function publicCredentials(view: NearSignerCredentials): { accountId: string; publicKeyStr: string } {
  return { accountId: view.accountId, publicKeyStr: view.publicKeyStr };
}

export function createNearWcPorts({ wallet, chains, rpcPost = null, translate = (zh) => zh }: NearWcPortsParams = {}) {
  const near = chains && chains.near;
  if (!near || typeof near.signWcNearMessage !== 'function') {
    const err = new Error('WalletConnect NEAR signer unavailable') as Error & { code?: string };
    err.code = 'WC_CHAINS_UNAVAILABLE';
    throw err;
  }
  const credentials = () => shapeNearSignerCredentials(wallet);

  return {
    signNearMessage: (plan: NearWcSignPlan) => (near.signWcNearMessage as (plan: unknown) => Promise<unknown>)({
      wallet,
      message: plan.message,
      recipient: plan.recipient,
      nonce: plan.nonce,
      callbackUrl: plan.callbackUrl,
      signerCredentials: publicCredentials(credentials())
    }),

    /** near_signAndSendTransaction(s)：逐笔 action 编码 → 签名 → 广播，返回完整 FinalExecutionOutcome。 */
    sendNearTransactions: async (plan: NearWcSignPlan): Promise<NearBatchOutcome | NearBatchOutcome[]> => {
      if (typeof rpcPost !== 'function') {
        const err = new Error('NEAR RPC port unavailable') as Error & { code?: string };
        err.code = 'NEAR_RPC_REQUIRED';
        throw err;
      }
      const creds = credentials();
      if (!creds.accountId || !creds.publicKeyStr || !creds.privateKeyStr) {
        const err = new Error(translate('缺少 NEAR 交易签名参数', 'Missing NEAR transaction signing parameters')) as Error & { code?: string };
        err.code = 'NEAR_TX_PARAMS_MISSING';
        throw err;
      }
      const outcomes: NearBatchOutcome[] = [];
      for (const txItem of Array.isArray(plan.txs) ? plan.txs : []) {
        const receiverId = String((txItem && txItem.receiverId) || '');
        const encoded = encodeActionList(Array.isArray(txItem && txItem.actions) ? txItem.actions as NearAction[] : [], {
          receiverId,
          defaultPublicKeyStr: creds.publicKeyStr,
          translate
        });
        const sent = await sendNearActions({
          rpcPost,
          accountId: creds.accountId,
          publicKeyStr: creds.publicKeyStr,
          privateKeyStr: creds.privateKeyStr,
          receiverId,
          actionsBytes: encoded.bytes,
          actionCount: encoded.count,
          translate
        });
        outcomes.push(shapeNearBatchOutcome({
          result: sent && sent.result,
          txHash: sent && sent.txHash,
          successValueB64: sent && sent.successValueB64,
          signerId: creds.accountId,
          receiverId
        }));
      }
      return plan.single ? outcomes[0] : outcomes;
    }
  };
}
