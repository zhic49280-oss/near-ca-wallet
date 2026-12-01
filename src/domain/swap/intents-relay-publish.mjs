// Domain 层 · NEP-413 意图签名发布与 1Click 订单状态/凭证客户端。
// 纯编排：签名、链上执行、HTTP、Domain 决策与本地化端口由调用方注入。

import * as relayDefault from './relay.mjs';
import {
  INTENTS_CONTRACT_ID,
  INTENTS_SOLVER_RELAY_URL,
  bytesToBase64
} from './intents-constants.mjs';

export async function signAndPublishNep413IntentClient(params = {}, ports = {}) {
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
  const t = translate || ((_zh, en) => en);

  if (!nearAccountId || !nearPrivateSeedHex || !nearPublicKey) {
    throw new Error(t('缺少 NEAR 账户或签名私钥', 'Missing NEAR account credentials for NEP-413 signing'));
  }
  if (!Array.isArray(intentActions) || intentActions.length === 0) {
    throw new Error(t('缺少 intents 操作列表', 'intentActions must be a non-empty array'));
  }
  const cryptoEngine = getCryptoEngine();
  if (!cryptoEngine || typeof cryptoEngine.signNep413IntentMessageAsync !== 'function') {
    throw new Error(t('NEP-413 签名引擎不可用', 'NearCACrypto.signNep413IntentMessageAsync unavailable'));
  }

  const domain = relayDomain || null;
  if (!domain && typeof warnFallback === 'function') warnFallback('publishIntentWithFallback');
  const message = domain
    ? domain.buildIntentMessage({ nearAccountId, intentActions, deadlineIso, now: Date.now() })
    : JSON.stringify({
        signer_id: nearAccountId,
        deadline: deadlineIso || new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        intents: intentActions
      });

  const signed = await cryptoEngine.signNep413IntentMessageAsync({
    message,
    recipient: intentsContractId,
    nearPrivateSeedHex,
    nearPublicKey
  });

  const signedData = domain
    ? domain.buildNep413SignedData({ message, signed, publicKey: nearPublicKey, recipient: intentsContractId, toBase64: bytesToBase64 })
    : {
        payload: {
          message,
          nonce: signed.nonceBase64 || (typeof signed.nonce === 'string' ? signed.nonce : (signed.nonce ? bytesToBase64(signed.nonce) : '')),
          recipient: intentsContractId
        },
        standard: 'nep413',
        signature: typeof signed.signature === 'string' && signed.signature.startsWith('ed25519:') ? signed.signature : `ed25519:${signed.signature}`,
        public_key: nearPublicKey
      };

  const executeOnChain = async () => {
    const contracts = getContractsEngine();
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

  const publishIntent = ({ signedData: payload, quoteHashes: hashes }) => fetchJson(
    solverRelayUrl,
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
      cooldownUntil: cooldownState.until,
      now: () => Date.now(),
      ports: { publishIntent, executeOnChain }
    });
    cooldownState.until = Number(outcome.cooldownUntil) || 0;
    if (!outcome.ok) throw new Error(outcome.error || 'Solver relay failed');
    return { signedPayload: signed, relayResult: outcome.relayResult };
  }

  if (executionMode === 'onchain') {
    return { signedPayload: signed, relayResult: await executeOnChain() };
  }
  const resp = await publishIntent({ signedData, quoteHashes: Array.isArray(quoteHashes) ? quoteHashes : [] });
  if (resp.status === 403) cooldownState.until = Date.now() + 10 * 60 * 1000;
  if (!resp.ok || !resp.data) throw new Error(`HTTP ${resp.status}: ${resp.statusText || 'Solver relay failed'}`);
  if (resp.data.error) throw new Error(resp.data.error.message || JSON.stringify(resp.data.error));
  return { signedPayload: signed, relayResult: resp.data.result !== undefined ? resp.data.result : resp.data };
}

export async function fetchSwapOrderStatusClient(depositAddress, {
  getOneClickService,
  warnUnavailable,
  relayDomain = relayDefault,
  translate
} = {}) {
  const t = translate || ((_zh, en) => en);
  const addr = String(depositAddress || '').trim();
  const service = typeof getOneClickService === 'function' ? getOneClickService() : null;
  if (!service) {
    if (typeof warnUnavailable === 'function') warnUnavailable();
    return { ok: false, status: null, depositAddress: addr, data: null, error: t('状态查询服务不可用', 'Status service unavailable') };
  }
  const result = await service.fetchStatus(addr);
  if (!result.ok) {
    if (result.errorCode === 'ONECLICK_MISSING_PARAM') return { ...result, error: t('缺少充值地址', 'Missing depositAddress') };
    return result;
  }
  const domain = relayDomain || null;
  const poll = domain
    ? domain.decideRelayOrderPoll({ status: result.status, elapsedMs: 0 })
    : { status: result.status, terminal: false, shouldPoll: true, nextDelayMs: 3000, reason: 'legacy' };
  return { ...result, status: poll.status, poll };
}

export async function submitExternalDepositTxHashClient({ depositAddress, txHash, nearSenderAccount } = {}, {
  getOneClickService,
  warnUnavailable,
  relayDomain = relayDefault,
  deduperState = { deduper: null },
  translate
} = {}) {
  const t = translate || ((_zh, en) => en);
  const depAddr = String(depositAddress || '').trim();
  const hash = String(txHash || '').trim();
  if (!depAddr || !hash) {
    return { ok: false, data: null, error: t('缺少充值地址或交易哈希', 'Missing depositAddress or txHash') };
  }

  const domain = relayDomain || null;
  let dedupeKey = '';
  if (domain && typeof domain.createRelayDeduper === 'function' && typeof domain.buildRelayIdempotencyKey === 'function') {
    if (!deduperState.deduper) deduperState.deduper = domain.createRelayDeduper();
    dedupeKey = domain.buildRelayIdempotencyKey({ depositAddress: depAddr, txHash: hash, stage: 'DEPOSIT_SUBMIT' });
    if (dedupeKey && !deduperState.deduper.shouldProcess(dedupeKey)) {
      return { ok: true, data: null, error: null, deduped: true };
    }
  }

  const service = typeof getOneClickService === 'function' ? getOneClickService() : null;
  if (!service) {
    if (typeof warnUnavailable === 'function') warnUnavailable();
    return { ok: false, data: null, error: t('充值凭证提交服务不可用', 'Deposit submit service unavailable') };
  }
  const result = await service.submitDeposit({ depositAddress: depAddr, txHash: hash, nearSenderAccount });
  if (result.ok && dedupeKey && deduperState.deduper) deduperState.deduper.remember(dedupeKey);
  if (!result.ok && result.errorCode === 'ONECLICK_MISSING_PARAM') {
    return { ...result, error: t('缺少充值地址或交易哈希', 'Missing depositAddress or txHash') };
  }
  return result;
}
