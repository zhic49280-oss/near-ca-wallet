// Chains 层 · 跨链错误清洗与双语映射。
// 依赖规则：纯函数模块，不 import UI / Domain / 旧全局；语言由调用方传入。

/** 注入的双语翻译函数（只有 zh 必填）。 */
export type ChainErrorTranslate = (zh: string, en?: string) => string;

/** 注入的 Infra 错误码表（只读取两个取消/超时码）。 */
export interface InfraErrorCodesLike {
  ERR_TIMEOUT?: unknown;
  ERR_ABORTED?: unknown;
  [field: string]: unknown;
}

/** 任意抛出物（错误链）的最小可读形状。 */
interface ErrNodeLike {
  [field: string]: unknown;
}

export function translateInfraRequestError(
  err: unknown,
  infra: InfraErrorCodesLike | null | undefined,
  translate?: unknown
): unknown {
  const t: ChainErrorTranslate = typeof translate === 'function' ? (translate as ChainErrorTranslate) : (zh: string) => zh;
  if (err && infra) {
    const errCode = (err as ErrNodeLike).code;
    if (errCode === infra.ERR_TIMEOUT) {
      const e = new Error(t('网络请求超时', 'Request timeout'));
      e.name = 'AbortError';
      return e;
    }
    if (errCode === infra.ERR_ABORTED) {
      const e = new Error(t('请求已取消', 'Request aborted'));
      e.name = 'AbortError';
      return e;
    }
  }
  return err;
}

/** 错误链收集状态。 */
interface ErrMetaState {
  names: string[];
  codes: string[];
  statuses: number[];
  messages: string[];
  seen: Set<unknown> | null;
}

function collectErrMeta(node: unknown, state: ErrMetaState, depth = 0): void {
  if (!node || depth > 4) return;
  if (typeof node === 'string') {
    const s = node.trim();
    if (s) state.messages.push(s);
    return;
  }
  if (typeof node !== 'object') {
    const s = String(node).trim();
    if (s) state.messages.push(s);
    return;
  }
  if (state.seen) {
    if (state.seen.has(node)) return;
    state.seen.add(node);
  }
  const rec = node as ErrNodeLike;
  if (rec.name) state.names.push(String(rec.name));
  if (rec.code !== undefined && rec.code !== null && rec.code !== '') state.codes.push(String(rec.code));
  if (rec.status !== undefined && rec.status !== null && Number.isFinite(Number(rec.status))) {
    state.statuses.push(Number(rec.status));
  }
  if (typeof rec.message === 'string' && rec.message.trim()) state.messages.push(rec.message.trim());
  if (typeof rec.shortMessage === 'string' && rec.shortMessage.trim()) state.messages.push(rec.shortMessage.trim());
  if (typeof rec.reason === 'string' && rec.reason.trim()) state.messages.push(rec.reason.trim());
  if (typeof rec.error === 'string' && rec.error.trim()) {
    state.messages.push(rec.error.trim());
  } else if (rec.error && typeof rec.error === 'object') {
    collectErrMeta(rec.error, state, depth + 1);
  }
  if (typeof rec.data === 'string' && rec.data.trim()) {
    state.messages.push(rec.data.trim());
  } else if (rec.data && typeof rec.data === 'object') {
    collectErrMeta(rec.data, state, depth + 1);
  }
  if (rec.cause !== undefined && rec.cause !== null) {
    collectErrMeta(rec.cause, state, depth + 1);
  }
}

function extractExtraJsonMessages(messages: string[], codes: string[]): string[] {
  const extraJsonParts: string[] = [];
  for (const m of messages) {
    if (m.startsWith('{') && m.includes('"')) {
      try {
        const parsed = JSON.parse(m) as ErrNodeLike | null;
        if (parsed && typeof parsed === 'object') {
          if (parsed.code !== undefined && parsed.code !== null) codes.push(String(parsed.code));
          const parsedErr = parsed.error as ErrNodeLike | string | null | undefined;
          if (parsedErr && typeof parsedErr === 'object') {
            if (parsedErr.code !== undefined && parsedErr.code !== null) codes.push(String(parsedErr.code));
            if (typeof parsedErr.message === 'string') extraJsonParts.push(parsedErr.message);
            const parsedErrData = parsedErr.data as ErrNodeLike | null | undefined;
            if (parsedErrData && typeof parsedErrData.message === 'string') extraJsonParts.push(parsedErrData.message);
          } else if (typeof parsedErr === 'string') {
            extraJsonParts.push(parsedErr);
          }
          if (typeof parsed.message === 'string') extraJsonParts.push(parsed.message);
          const parsedData = parsed.data as ErrNodeLike | null | undefined;
          if (parsedData && typeof parsedData.message === 'string') extraJsonParts.push(parsedData.message);
        }
      } catch (_) {}
    }
  }
  return extraJsonParts;
}

function stripTechnicalErrorNoise(rawMsg: string): string {
  return rawMsg
    .replace(/\r?\n\s*at\s+(?:[^\r\n(]+\s*\([^\r\n)]*(?::\d+|<anonymous>|native|https?:|file:|capacitor:|webpack|node:|\/|\\)[^\r\n)]*\)|(?:https?:|file:|capacitor:|webpack(?:-internal)?:|node:|\/|[A-Za-z]:\\|<anonymous>|VM\d+:\d+|[^\s:]+\.(?:[cm]?[jt]sx?|html):\d+))[\s\S]*/g, '')
    .replace(/\r?\n[ \t]*[^\r\n]*@(?:https?:\/\/|file:\/\/|capacitor:\/\/|moz-extension:\/\/|resource:\/\/|webpack(?:-internal)?:\/\/|debugger eval code:\d+(?::\d+)?|\S+:\d+)[\s\S]*/g, '')
    .replace(/^[ \t]*(?:(?:(?:async\*)?(?:global code|anonymous(?:\s+function)?)|(?:get|set)\s+[^\r\n\s]+)\s*|[^\r\n\s]*)@(?:https?:\/\/|file:\/\/|capacitor:\/\/|moz-extension:\/\/|resource:\/\/|webpack(?:-internal)?:\/\/|debugger eval code:\d+(?::\d+)?|\S+:\d+)[\s\S]*/g, '')
    .replace(/\s+(?:(?:(?:async\*)?(?:global code|anonymous(?:\s+function)?)|(?:get|set)\s+[^\r\n\s]+)\s*|[^\r\n\s]*)@(?:https?:\/\/|file:\/\/|capacitor:\/\/|moz-extension:\/\/|resource:\/\/|webpack(?:-internal)?:\/\/|debugger eval code:\d+(?::\d+)?|\S+:\d+)[\s\S]*/g, '')
    .replace(/\r?\n\s*@[\s\S]*/g, '')
    .replace(/\{[\s\S]*"(?:code|jsonrpc|error|message|baseFeePerGas|number|hash|parentHash)"[\s\S]*\}/g, '')
    .replace(/\b(?:argument|code|version|operation|shortMessage|value|info|payload)=(?:"[^"]*"|\{[^}]*\}|\S+)/gi, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b(?:BTC API|Blockbook|BTC broadcast)\s+HTTP\s*\S*/gi, '')
    .replace(/\bHTTP\s*\d{3}(?:\s*:\s*[^,;]+)?/gi, '')
    .replace(/\b403\s+Forbidden\b|\bForbidden\b/gi, '')
    .replace(/\bJSON-?RPC\b/gi, '')
    .replace(/\bRPC\s*(?:error|failed|request\s*failed)\b|\bRPC\b/gi, '')
    .replace(/\berror\s*code\s*[:=]?\s*-?\d+\b/gi, '')
    .replace(/-32(?:6\d{2}|0\d{2})\b/g, '')
    .replace(/\b0x[0-9a-fA-F]{16,}\b/g, '')
    .replace(/\b(?:NearCACrypto(?:\.\w+)?|NearCA(?:State|Contracts|UI|Intents)|ethers(?:\.js)?|v1\.signer|MPC|Blockbook|1Click|Solver Relay|Ref Finance|Rhea(?:\s*CLMM)?|CoW(?:\s*API)?|VaultRelayer|Bridge2|Borsh|NEP-?141|NEP-?413|Ed25519|secp256k1|BIP-?(?:32|39|86|340|341)|WebView|CORS|DOMException|CapacitorHttp|HRP|Bech32m?|Base58(?:Check)?|EIP-?(?:55|712)|AddKey|DeleteKey|ft_transfer|storage_deposit|eth_call|sendtx|DCL|WebAuthn|UTXO)\b/gi, '')
    .replace(/[\s:：,，;；\-—|]+$/g, '')
    .replace(/^[\s:：,，;；\-—|]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function toUserFriendlyError(
  err: unknown,
  fallbackZh: string = '操作失败，请稍后重试',
  fallbackEn: string = 'Operation failed. Please try again.',
  { lang = 'zh' }: { lang?: string } = {}
): string {
  const fbZh = String(fallbackZh || '操作失败，请稍后重试');
  const fbEn = String(fallbackEn || 'Operation failed. Please try again.');
  const normLang = lang === 'en' ? 'en' : 'zh';
  const t: ChainErrorTranslate = (zh: string, en?: string) => (normLang === 'en' ? (en as string) : zh);
  const fallbackMsg = normLang === 'en' ? fbEn : fbZh;
  if (!err) return fallbackMsg;

  if (typeof err === 'object' && err && (err as ErrNodeLike).code === 'INSUFFICIENT_BALANCE') {
    const inc = err as ErrNodeLike;
    const balMsg = normLang === 'en' ? (inc.enMessage || inc.message) : (inc.zhMessage || inc.message);
    if (balMsg) return String(balMsg);
  }

  if (typeof err === 'object' && err) {
    const node = err as ErrNodeLike;
    const solTx = node.txHash ? String(node.txHash) : '';
    const solTxTag = solTx ? ` (tx: ${solTx})` : '';
    if (node.code === 'SOLANA_CONFIRM_TIMEOUT') {
      return t(
        `Solana 交易确认超时，请到区块浏览器核对结果${solTxTag}`,
        `Solana transaction not confirmed yet; check the explorer${solTxTag}`
      );
    }
    if (node.code === 'SOLANA_TX_FAILED') {
      return t(`Solana 链上交易执行失败${solTxTag}`, `Solana transaction failed${solTxTag}`);
    }
    if (node.code === 'SOLANA_GAS_INSUFFICIENT') {
      const need = Number(node.requiredSol);
      const avail = Number(node.availableSol);
      const nums = Number.isFinite(need) && Number.isFinite(avail)
        ? t(` (需 ${need.toFixed(5)}, 当前 ${avail.toFixed(5)} SOL)`, ` (Need ${need.toFixed(5)}, Available: ${avail.toFixed(5)} SOL)`)
        : '';
      return t(`SOL 余额不足以支付交易费与 ATA 租金${nums}`, `Insufficient SOL for gas/ATA rent${nums}`);
    }
  }

  const meta: ErrMetaState = {
    names: [],
    codes: [],
    statuses: [],
    messages: [],
    seen: typeof Set === 'function' ? new Set<unknown>() : null
  };
  collectErrMeta(err, meta, 0);
  const { names, codes, statuses, messages } = meta;
  const rawMsg = messages[0] || '';
  const extraJsonParts = extractExtraJsonMessages(messages, codes);
  const inspectMsg = [...messages, ...extraJsonParts].filter(Boolean).join(' ');

  if (
    names.includes('NotAllowedError') ||
    codes.includes('AUTH_CANCELLED') ||
    codes.includes('4001') ||
    codes.includes('ACTION_REJECTED') ||
    /\bNotAllowedError\b|user rejected|user denied|cancelled|canceled|已取消/i.test(inspectMsg)
  ) {
    return t('已取消验证或操作', 'Verification or action cancelled');
  }
  if (
    names.includes('AbortError') ||
    statuses.includes(408) ||
    statuses.includes(504) ||
    /timeout|timed out|failed to fetch|network\s*error|load failed|cors|跨域|webview|fetch api unavailable|econnreset|etimedout/i.test(inspectMsg)
  ) {
    return t('网络连接超时或不稳定，请检查网络后重试', 'Network connection timed out or unstable. Please check your connection and retry.');
  }
  if (
    names.includes('SecurityError') ||
    names.includes('NotSupportedError') ||
    names.includes('InvalidStateError') ||
    names.includes('OperationError') ||
    /webauthn|publickeycredential|relying party|unable to authenticate|passkey|biometric/i.test(inspectMsg)
  ) {
    return t('生物识别验证不可用或未通过，请重试', 'Biometric verification unavailable or failed. Please retry.');
  }
  if (
    statuses.includes(429) ||
    codes.includes('-32001') ||
    codes.includes('-32005') ||
    /\bHTTP\s*429\b|usage limit|rate limit|too many requests|exceeded.*capacity|请求繁忙/i.test(inspectMsg)
  ) {
    return t('当前网络请求繁忙，请稍后再试', 'Network service is busy. Please try again shortly.');
  }
  if (/insufficient funds|exceeds the balance|NotEnoughBalance|LackBalanceForState/i.test(inspectMsg)) {
    return t('余额或网络手续费不足，请充值后重试', 'Insufficient balance or network fee. Please top up and retry.');
  }
  if (/nonce too low|replacement transaction underpriced/i.test(inspectMsg)) {
    return t('交易序号已过期，请稍后重试', 'Transaction sequence outdated. Please retry shortly.');
  }
  if (/slippage|insufficient output|min.*return/i.test(inspectMsg)) {
    return t('价格波动超过滑点限制，请调高滑点或重试', 'Price moved beyond slippage limit. Adjust slippage or retry.');
  }
  if (/UNKNOWN_ACCOUNT|AccountDoesNotExist|recipient is not valid/i.test(inspectMsg)) {
    return t('目标账户不存在或尚未激活，请核对后重试', 'Target account not found or not activated. Please check and retry.');
  }
  if (codes.includes('NEAR_ACCESS_KEY_MISSING')) {
    return t('NEAR 账户未激活或缺少访问密钥，请确认该账户状态后重试', 'NEAR account is not activated or access key is missing; check the account and retry');
  }
  if (codes.includes('NEAR_RECEIPT_FAILURE') || codes.includes('NEAR_BROADCAST_FAILED')) {
    return t('NEAR 链上交易执行失败，请稍后重试', 'NEAR on-chain transaction failed. Please try again.');
  }
  if (/粉尘|dust\s*limit|546\s*sats/i.test(inspectMsg)) {
    return t('转账金额过小，请适当调高转账数量', 'Transfer amount is too small; please increase the amount.');
  }
  if (
    statuses.some((s) => s === 403 || s >= 500) ||
    codes.some((c) => c === '-32603' || /^-320\d{2}$/.test(c)) ||
    /<!doctype|<html|just a moment|cloudflare|bad gateway|internal server error|service unavailable|\bHTTP\s*(?:403|5\d{2})\b|\b403\s*forbidden\b|\binternal\s+(?:json-?rpc\s+)?error\b|-32603|-320\d{2}/i.test(inspectMsg)
  ) {
    return t('服务暂时不可用，请稍后重试', 'Service temporarily unavailable. Please try again later.');
  }
  if (
    names.includes('SyntaxError') ||
    names.includes('TypeError') ||
    names.includes('ReferenceError') ||
    codes.some((c) => /^(?:INVALID_ARGUMENT|BAD_DATA|CALL_EXCEPTION|NUMERIC_FAULT|UNPREDICTABLE_GAS_LIMIT|UNKNOWN_ERROR)$/i.test(c)) ||
    /cannot read propert|is not a function|unexpected token|is not defined|referenceerror|typeerror|\bsyntaxerror\b|unexpected .*json|is not valid json|json\.parse|json parse error|unterminated string in json|expected .* in json|bad control character in string literal|\bin JSON at position \d+|unable to parse json string|\bcode=(?:INVALID_ARGUMENT|BAD_DATA|CALL_EXCEPTION|NUMERIC_FAULT|UNPREDICTABLE_GAS_LIMIT|UNKNOWN_ERROR)\b|\bargument="[^"]*"|\bversion=\d+\.\d+\.\d+|\b(?:value|info|payload)=\{[\s\S]*\}/i.test(inspectMsg)
  ) {
    return fallbackMsg;
  }
  if (/insufficient lamports/i.test(inspectMsg)) {
    return t('SOL 余额不足以支付网络手续费或账户租金，请充值后重试', 'Insufficient SOL balance for network fee or account rent. Please top up and retry.');
  }
  if (/TransactionExpiredBlockheightExceededError|blockhash not found/i.test(inspectMsg)) {
    return t('交易已超时过期，请重试', 'Transaction expired. Please try again.');
  }
  if (/Transaction simulation failed/i.test(inspectMsg)) {
    return t('交易预校验失败，请检查余额或交易参数后重试', 'Transaction simulation failed. Please check your balance or parameters and retry.');
  }
  if (/custom program error/i.test(inspectMsg)) {
    return t('链上合约执行失败，请稍后重试', 'On-chain program execution failed. Please try again.');
  }
  if (/gas estimation failed/i.test(inspectMsg)) {
    return t('网络手续费估算失败，请检查余额或稍后重试', 'Network fee estimation failed. Please check your balance or try again.');
  }
  if (/execution reverted/i.test(inspectMsg)) {
    return t('合约执行失败，请检查交易参数或稍后重试', 'Transaction execution failed. Please check parameters or try again.');
  }
  if (statuses.includes(400) || /\bHTTP\s*400\b|\b400\s*Bad Request\b|\bBad Request\b/i.test(inspectMsg)) {
    return t('请求参数有误，请检查输入后重试', 'Invalid request parameters. Please check your input and retry.');
  }

  const cleaned = stripTechnicalErrorNoise(rawMsg);
  if (!cleaned || /^[\p{P}\p{S}\s]+$/u.test(cleaned)) {
    return fallbackMsg;
  }
  if (
    normLang !== 'en' &&
    !/[\u4e00-\u9fff]/.test(cleaned) &&
    /(?:\b(?:error|exception|failed|failure|unable to|cannot|unexpected|unauthorized|forbidden|rejected|reverted|timeout|expired|overflow|underflow|panic|stack|trace|lamports?|wei|gwei|nonce|pubkey|signer|program|instruction|simulation|blockhash|underpriced|serialized?|borsh|errno|syscall|socket|econn\w*|enotfound|status\s*\d{3})\b|0x[0-9a-fA-F]{6,}|\b[A-Za-z]+Error\b)/i.test(cleaned)
  ) {
    return fallbackMsg;
  }
  return cleaned;
}
