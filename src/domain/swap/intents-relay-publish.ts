// Domain 层 · NEP-413 意图签名发布与 1Click 订单状态/凭证客户端。
// 纯编排：签名、链上执行、HTTP、Domain 决策与本地化端口由调用方注入。

import * as relayDefault from './relay.ts';
import {
  INTENTS_CONTRACT_ID,
  INTENTS_SOLVER_RELAY_URL,
  bytesToBase64
} from './intents-constants.ts';
import type { HostFn } from './intents-host-types.ts';

/** i18n 端口。 */
type TrFn = (zh: string, en: string) => string;

/** 签名器输出（nonce 可能是 string / 字节数组）。 */
interface Nep413SignedLike {
  nonce?: unknown;
  nonceBase64?: unknown;
  signature?: unknown;
  [field: string]: unknown;
}

/** relay HTTP 信封。 */
interface RelayHttpEnvelope {
  ok?: unknown;
  status?: unknown;
  statusText?: string;
  data?: { error?: { message?: string; [field: string]: unknown } | null; result?: unknown; [field: string]: unknown } | null;
  [field: string]: unknown;
}

/** relay Domain 端口（决策与载荷构造）。 */
interface RelayPublishDomainPort {
  buildIntentMessage(args: Record<string, unknown>): unknown;
  buildNep413SignedData(args: Record<string, unknown>): unknown;
  publishIntentWithFallback?(args: Record<string, unknown>): Promise<{ ok?: unknown; error?: unknown; relayResult?: unknown; cooldownUntil?: unknown }>;
  decideRelayOrderPoll(args: Record<string, unknown>): { status?: unknown; [field: string]: unknown };
  createRelayDeduper?(): { shouldProcess(key: string): unknown; remember(key: string): unknown };
  buildRelayIdempotencyKey?(args: Record<string, unknown>): string;
  [field: string]: unknown;
}

/** 1Click 服务端口。 */
interface OneClickServicePort {
  fetchStatus(addr: string): Promise<{ ok?: unknown; status?: unknown; errorCode?: unknown; [field: string]: unknown }>;
  submitDeposit(args: Record<string, unknown>): Promise<{ ok?: unknown; errorCode?: unknown; [field: string]: unknown }>;
  [field: string]: unknown;
}

/** HTTP 端口。 */
type FetchJsonFn = (url: string, opts: Record<string, unknown>, timeoutMs: number) => Promise<RelayHttpEnvelope>;

export async function signAndPublishNep413IntentClient(params: Record<string, unknown> = {}, ports: Record<string, unknown> = {}) {
  const {
    nearAccountId,
    nearPrivateSeedHex,
    nearPublicKey,
    nearPrivateKey,
    intentActions,
    deadlineIso,
    quoteHashes = [],
    executionMode = nearPrivateKey ? 'onchain' : 'relay',
    fallbackOnChain = Boolean(nearPrivateKey)
  } = params;
  const {
    relayDomain,
    warnFallback,
    getCryptoEngine,
    getContractsEngine,
    fetchJson,
    solverRelayUrl = INTENTS_SOLVER_RELAY_URL,
    intentsContractId = INTENTS_CONTRACT_ID,
    cooldownState = { until: 0 },
    translate
  } = ports;
  const t: TrFn = (translate || ((_zh: string, en: string) => en)) as TrFn;

  if (!nearAccountId || !nearPrivateSeedHex || !nearPublicKey) {
    throw new Error(t('缺少 NEAR 账户或签名私钥', 'Missing NEAR account credentials for NEP-413 signing'));
  }
  if (!Array.isArray(intentActions) || intentActions.length === 0) {
    throw new Error(t('缺少 intents 操作列表', 'intentActions must be a non-empty array'));
  }
  const cryptoEngine = (getCryptoEngine as () => Record<string, HostFn> | null)();
  if (!cryptoEngine || typeof cryptoEngine.signNep413IntentMessageAsync !== 'function') {
    throw new Error(t('NEP-413 签名引擎不可用', 'NearCACrypto.signNep413IntentMessageAsync unavailable'));
  }

  const domain = (relayDomain || null) as RelayPublishDomainPort | null;
  if (!domain && typeof warnFallback === 'function') (warnFallback as (key: string) => void)('publishIntentWithFallback');
  const message = domain
    ? domain.buildIntentMessage({ nearAccountId, intentActions, deadlineIso, now: Date.now() })
    : JSON.stringify({
        signer_id: nearAccountId,
        deadline: deadlineIso || new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        intents: intentActions
      });

  const signed = await (cryptoEngine.signNep413IntentMessageAsync as HostFn)({
    message,
    recipient: intentsContractId,
    nearPrivateSeedHex,
    nearPublicKey
  }) as Nep413SignedLike;

  const signedData = domain
    ? domain.buildNep413SignedData({ message, signed, publicKey: nearPublicKey, recipient: intentsContractId, toBase64: bytesToBase64 })
    : {
        payload: {
          message,
          nonce: signed.nonceBase64 || (typeof signed.nonce === 'string' ? signed.nonce : (signed.nonce ? bytesToBase64(signed.nonce as Uint8Array) : '')),
          recipient: intentsContractId
        },
        standard: 'nep413',
        signature: typeof signed.signature === 'string' && signed.signature.startsWith('ed25519:') ? signed.signature : `ed25519:${signed.signature}`,
        public_key: nearPublicKey
      };

  const executeOnChain = async () => {
    const contracts = (getContractsEngine as () => Record<string, HostFn> | null)();
    if (!contracts || typeof contracts.signAndSendNearFunctionCall !== 'function') {
      throw new Error(t('链上合约引擎不可用', 'NearCAContracts.signAndSendNearFunctionCall unavailable'));
    }
    if (!nearPrivateKey) {
      throw new Error(t('链上执行需要 nearPrivateKey', 'nearPrivateKey required for on-chain execute_intents'));
    }
    const txHash = await contracts.signAndSendNearFunctionCall({
      accountId: nearAccountId,
      publicKeyStr: nearPublicKey,
      privateKeyStr: nearPrivateKey,
      receiverId: intentsContractId,
      methodName: 'execute_intents',
      argsJson: JSON.stringify({ signed: [signedData] }),
      gas: '100000000000000',
      depositYocto: '0'
    });
    return { status: 'ONCHAIN_EXECUTED', txHash };
  };

  const publishIntent = ({ signedData: payload, quoteHashes: hashes }: { signedData: unknown; quoteHashes: unknown }) => (fetchJson as FetchJsonFn)(
    solverRelayUrl as string,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `publish_intent_${Date.now()}`,
        method: 'publish_intent',
        params: [{ signed_data: payload, quote_hashes: hashes }]
      })
    },
    12000
  );

  if (domain && typeof domain.publishIntentWithFallback === 'function') {
    const outcome = await domain.publishIntentWithFallback({
      signedData,
      quoteHashes,
      executionMode,
      hasPrivateKey: Boolean(nearPrivateKey),
      fallbackOnChain,
      cooldownUntil: (cooldownState as { until: number }).until,
      now: () => Date.now(),
      ports: { publishIntent, executeOnChain }
    });
    (cooldownState as { until: number }).until = Number(outcome.cooldownUntil) || 0;
    if (!outcome.ok) throw new Error((outcome.error || 'Solver relay failed') as string);
    return { signedPayload: signed, relayResult: outcome.relayResult };
  }

  if (executionMode === 'onchain') {
    return { signedPayload: signed, relayResult: await executeOnChain() };
  }
  const resp = await publishIntent({ signedData, quoteHashes: Array.isArray(quoteHashes) ? quoteHashes : [] });
  if (resp.status === 403) (cooldownState as { until: number }).until = Date.now() + 10 * 60 * 1000;
  if (!resp.ok || !resp.data) throw new Error(`HTTP ${resp.status}: ${resp.statusText || 'Solver relay failed'}`);
  if (resp.data.error) throw new Error(resp.data.error.message || JSON.stringify(resp.data.error));
  return { signedPayload: signed, relayResult: resp.data.result !== undefined ? resp.data.result : resp.data };
}

export async function fetchSwapOrderStatusClient(depositAddress: unknown, {
  getOneClickService,
  warnUnavailable,
  relayDomain = relayDefault,
  translate
}: Record<string, unknown> = {}) {
  const t: TrFn = (translate || ((_zh: string, en: string) => en)) as TrFn;
  const addr = String(depositAddress || '').trim();
  const service = (typeof getOneClickService === 'function' ? (getOneClickService as () => OneClickServicePort | null)() : null) as OneClickServicePort | null;
  if (!service) {
    if (typeof warnUnavailable === 'function') (warnUnavailable as () => void)();
    return { ok: false, status: null, depositAddress: addr, data: null, error: t('状态查询服务不可用', 'Status service unavailable') };
  }
  const result = await service.fetchStatus(addr);
  if (!result.ok) {
    if (result.errorCode === 'ONECLICK_MISSING_PARAM') return { ...result, error: t('缺少充值地址', 'Missing depositAddress') };
    return result;
  }
  const domain = (relayDomain as RelayPublishDomainPort | null) || null;
  const poll = domain
    ? domain.decideRelayOrderPoll({ status: result.status, elapsedMs: 0 })
    : { status: result.status, terminal: false, shouldPoll: true, nextDelayMs: 3000, reason: 'legacy' };
  return { ...result, status: poll.status, poll };
}

export async function submitExternalDepositTxHashClient({ depositAddress, txHash, nearSenderAccount }: Record<string, unknown> = {}, {
  getOneClickService,
  warnUnavailable,
  relayDomain = relayDefault,
  deduperState = { deduper: null },
  translate
}: Record<string, unknown> = {}) {
  const t: TrFn = (translate || ((_zh: string, en: string) => en)) as TrFn;
  const depAddr = String(depositAddress || '').trim();
  const hash = String(txHash || '').trim();
  if (!depAddr || !hash) {
    return { ok: false, data: null, error: t('缺少充值地址或交易哈希', 'Missing depositAddress or txHash') };
  }

  const domain = (relayDomain as RelayPublishDomainPort | null) || null;
  const deduperBox = deduperState as { deduper: { shouldProcess(key: string): unknown; remember(key: string): unknown } };
  let dedupeKey = '';
  if (domain && typeof domain.createRelayDeduper === 'function' && typeof domain.buildRelayIdempotencyKey === 'function') {
    if (!deduperBox.deduper) deduperBox.deduper = domain.createRelayDeduper();
    dedupeKey = (domain.buildRelayIdempotencyKey as (args: Record<string, unknown>) => string)({ depositAddress: depAddr, txHash: hash, stage: 'DEPOSIT_SUBMIT' });
    if (dedupeKey && !deduperBox.deduper.shouldProcess(dedupeKey)) {
      return { ok: true, data: null, error: null, deduped: true };
    }
  }

  const service = (typeof getOneClickService === 'function' ? (getOneClickService as () => OneClickServicePort | null)() : null) as OneClickServicePort | null;
  if (!service) {
    if (typeof warnUnavailable === 'function') (warnUnavailable as () => void)();
    return { ok: false, data: null, error: t('充值凭证提交服务不可用', 'Deposit submit service unavailable') };
  }
  const result = await service.submitDeposit({ depositAddress: depAddr, txHash: hash, nearSenderAccount });
  if (result.ok && dedupeKey && deduperBox.deduper) deduperBox.deduper.remember(dedupeKey);
  if (!result.ok && result.errorCode === 'ONECLICK_MISSING_PARAM') {
    return { ...result, error: t('缺少充值地址或交易哈希', 'Missing depositAddress or txHash') };
  }
  return result;
}
