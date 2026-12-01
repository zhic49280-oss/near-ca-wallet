  const _solFeeAtaCache = {};

  function safeRequire(relPath) {
    if (typeof require !== 'function') return null;
    try {
      return require(relPath);
    } catch (_) {
      return null;
    }
  }

  function getInfra() {
    return (typeof globalThis !== 'undefined' && globalThis.NearCAInfra) || safeRequire('./infra.js');
  }

  let _solanaRpcPool = null;
  let _nearRpcPool = null;
  const _evmRpcPools = Object.create(null);

  function getSolanaRpcPool() {
    if (!_solanaRpcPool) {
      _solanaRpcPool = getInfra().createRpcPool({
        endpoints: SOLANA_RPC_ENDPOINTS,
        defaultCooldownMs: 90_000,
        shouldCooldown: shouldCooldownRpcError,
        cooldownStore: _solRpcCooldownUntil
      });
    }
    return _solanaRpcPool;
  }

  function getNearRpcPool() {
    if (!_nearRpcPool) {
      _nearRpcPool = getInfra().createRpcPool({
        endpoints: NEAR_RPC_ENDPOINTS,
        defaultCooldownMs: 90_000,
        shouldCooldown: shouldCooldownRpcError,
        cooldownStore: _nearRpc429Until
      });
    }
    return _nearRpcPool;
  }

  function getEvmRpcPool(chainKey) {
    const key = String(chainKey || '').toLowerCase();
    const cfg = EVM_CHAINS[key];
    if (!cfg) return null;
    const allRpcs = Array.isArray(cfg.rpcs) && cfg.rpcs.length > 0 ? cfg.rpcs : (cfg.rpc ? [cfg.rpc] : []);
    if (allRpcs.length === 0) return null;
    if (!_evmRpcPools[key]) {
      _evmRpcPools[key] = getInfra().createRpcPool({
        endpoints: () => (Array.isArray(cfg.rpcs) && cfg.rpcs.length > 0 ? cfg.rpcs : (cfg.rpc ? [cfg.rpc] : [])),
        defaultCooldownMs: 90_000,
        shouldCooldown: shouldCooldownRpcError,
        cooldownStore: _evmRpcCooldownUntil
      });
    }
    return _evmRpcPools[key];
  }

  // 把 infra 层的请求错误码翻译成用户可读文案（infra 本身不做国际化）
  function translateInfraRequestError(err, infra) {
    if (err && infra) {
      if (err.code === infra.ERR_TIMEOUT) {
        const e = new Error(t('网络请求超时', 'Request timeout'));
        e.name = 'AbortError';
        return e;
      }
      if (err.code === infra.ERR_ABORTED) {
        const e = new Error(t('请求已取消', 'Request aborted'));
        e.name = 'AbortError';
        return e;
      }
    }
    return err;
  }

  function getCryptoEngine() {
    return (
      (typeof globalThis !== 'undefined' && globalThis.NearCACrypto) ||
      (typeof window !== 'undefined' && window.NearCACrypto) ||
      (typeof globalThis !== 'undefined' && globalThis.NearCA && globalThis.NearCA.crypto) ||
      safeRequire('./crypto-engine.js')
    );
  }

  function getTokenRegistry() {
    return (
      (typeof globalThis !== 'undefined' && globalThis.NearCATokens) ||
      (typeof window !== 'undefined' && window.NearCATokens) ||
      (typeof globalThis !== 'undefined' && globalThis.NearCA && globalThis.NearCA.tokens) ||
      safeRequire('./token-registry.js')
    );
  }

  function getEthersLib() {
    return (
      (typeof window !== 'undefined' && window.ethers) ||
      (typeof globalThis !== 'undefined' && globalThis.ethers) ||
      safeRequire('../ethers.umd.min.js')
    );
  }

  function getConfiguredLang() {
    const lang =
      (typeof globalThis !== 'undefined' && globalThis.NearCAState && globalThis.NearCAState.lang) ||
      (typeof globalThis !== 'undefined' && globalThis.state && globalThis.state.currentLang) ||
      null;
    if (!lang) return null;
    return String(lang).toLowerCase().startsWith('zh') ? 'zh' : 'en';
  }

  function t(zh, en) {
    const lang = getConfiguredLang();
    return lang === 'en' ? en : zh;
  }

  function toUserFriendlyError(err, fallbackZh = '操作失败，请稍后重试', fallbackEn = 'Operation failed. Please try again.') {
    const fbZh = String(fallbackZh || '操作失败，请稍后重试');
    const fbEn = String(fallbackEn || 'Operation failed. Please try again.');
    const lang = getConfiguredLang();
    const fallbackMsg = lang === 'en' ? fbEn : fbZh;
    if (!err) return fallbackMsg;

    if (typeof err === 'object' && err.code === 'INSUFFICIENT_BALANCE') {
      const balMsg = lang === 'en' ? (err.enMessage || err.message) : (err.zhMessage || err.message);
      if (balMsg) return String(balMsg);
    }

    // C2-SOL-FIX-01：Solana 交易已在链上广播的错误必须给交易哈希，不能被下方网络启发式改写成“请重试”。
    if (typeof err === 'object' && err) {
      const solTx = err.txHash ? String(err.txHash) : '';
      const solTxTag = solTx ? ` (tx: ${solTx})` : '';
      if (err.code === 'SOLANA_CONFIRM_TIMEOUT') {
        return t(
          `Solana 交易确认超时，请到区块浏览器核对结果${solTxTag}`,
          `Solana transaction not confirmed yet; check the explorer${solTxTag}`
        );
      }
      if (err.code === 'SOLANA_TX_FAILED') {
        return t(`Solana 链上交易执行失败${solTxTag}`, `Solana transaction failed${solTxTag}`);
      }
      if (err.code === 'SOLANA_GAS_INSUFFICIENT') {
        const need = Number(err.requiredSol);
        const avail = Number(err.availableSol);
        const nums =
          Number.isFinite(need) && Number.isFinite(avail)
            ? t(` (需 ${need.toFixed(5)}, 当前 ${avail.toFixed(5)} SOL)`, ` (Need ${need.toFixed(5)}, Available: ${avail.toFixed(5)} SOL)`)
            : '';
        return t(`SOL 余额不足以支付交易费与 ATA 租金${nums}`, `Insufficient SOL for gas/ATA rent${nums}`);
      }
    }

    const names = [];
    const codes = [];
    const statuses = [];
    const messages = [];
    const seen = typeof Set === 'function' ? new Set() : null;

    function collectErrMeta(node, depth = 0) {
      if (!node || depth > 4) return;
      if (typeof node === 'string') {
        const s = node.trim();
        if (s) messages.push(s);
        return;
      }
      if (typeof node !== 'object') {
        const s = String(node).trim();
        if (s) messages.push(s);
        return;
      }
      if (seen) {
        if (seen.has(node)) return;
        seen.add(node);
      }
      if (node.name) names.push(String(node.name));
      if (node.code !== undefined && node.code !== null && node.code !== '') codes.push(String(node.code));
      if (node.status !== undefined && node.status !== null && Number.isFinite(Number(node.status))) {
        statuses.push(Number(node.status));
      }
      if (typeof node.message === 'string' && node.message.trim()) messages.push(node.message.trim());
      if (typeof node.shortMessage === 'string' && node.shortMessage.trim()) messages.push(node.shortMessage.trim());
      if (typeof node.reason === 'string' && node.reason.trim()) messages.push(node.reason.trim());
      if (typeof node.error === 'string' && node.error.trim()) {
        messages.push(node.error.trim());
      } else if (node.error && typeof node.error === 'object') {
        collectErrMeta(node.error, depth + 1);
      }
      if (typeof node.data === 'string' && node.data.trim()) {
        messages.push(node.data.trim());
      } else if (node.data && typeof node.data === 'object') {
        collectErrMeta(node.data, depth + 1);
      }
      if (node.cause !== undefined && node.cause !== null) {
        collectErrMeta(node.cause, depth + 1);
      }
    }

    collectErrMeta(err, 0);
    const rawMsg = messages[0] || '';
    const extraJsonParts = [];
    for (const m of messages) {
      if (m.startsWith('{') && m.includes('"')) {
        try {
          const parsed = JSON.parse(m);
          if (parsed && typeof parsed === 'object') {
            if (parsed.code !== undefined && parsed.code !== null) codes.push(String(parsed.code));
            if (parsed.error && typeof parsed.error === 'object') {
              if (parsed.error.code !== undefined && parsed.error.code !== null) codes.push(String(parsed.error.code));
              if (typeof parsed.error.message === 'string') extraJsonParts.push(parsed.error.message);
              if (parsed.error.data && typeof parsed.error.data.message === 'string') extraJsonParts.push(parsed.error.data.message);
            } else if (typeof parsed.error === 'string') {
              extraJsonParts.push(parsed.error);
            }
            if (typeof parsed.message === 'string') extraJsonParts.push(parsed.message);
            if (parsed.data && typeof parsed.data.message === 'string') extraJsonParts.push(parsed.data.message);
          }
        } catch (_) {}
      }
    }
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

    let cleaned = rawMsg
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

    if (!cleaned || /^[\p{P}\p{S}\s]+$/u.test(cleaned)) {
      return fallbackMsg;
    }
    if (
      lang !== 'en' &&
      !/[\u4e00-\u9fff]/.test(cleaned) &&
      /(?:\b(?:error|exception|failed|failure|unable to|cannot|unexpected|unauthorized|forbidden|rejected|reverted|timeout|expired|overflow|underflow|panic|stack|trace|lamports?|wei|gwei|nonce|pubkey|signer|program|instruction|simulation|blockhash|underpriced|serialized?|borsh|errno|syscall|socket|econn\w*|enotfound|status\s*\d{3})\b|0x[0-9a-fA-F]{6,}|\b[A-Za-z]+Error\b)/i.test(cleaned)
    ) {
      return fallbackMsg;
    }
    return cleaned;
  }

  function normalizeDecimalInput(value) {
    const str = String(value === undefined || value === null ? '' : value).trim();
    if (!str) return '';
    if (!/[eE]/.test(str)) return str;
    const match = str.match(/^([+-]?)(\d+)(?:\.(\d*))?[eE]([+-]?\d+)$/);
    if (!match) return str;
    const sign = match[1] === '-' ? '-' : '';
    const intPart = match[2];
    const fracPart = match[3] || '';
    const exp = parseInt(match[4], 10);
    const digits = intPart + fracPart;
    const pointPos = intPart.length + exp;
    if (pointPos <= 0) return sign + '0.' + '0'.repeat(-pointPos) + digits;
    if (pointPos >= digits.length) return sign + digits + '0'.repeat(pointPos - digits.length);
    return sign + digits.slice(0, pointPos) + '.' + digits.slice(pointPos);
  }

  function toBaseUnits(amountInput, decimals) {
    const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : (Number(decimals) || 0);
    const normalized = normalizeDecimalInput(amountInput);
    if (!normalized || normalized.startsWith('-')) return '0';
    const num = Number(normalized);
    if (!Number.isFinite(num) || num <= 0) return '0';
    const parts = normalized.replace(/^\+/, '').split('.');
    const whole = (parts[0] || '0').replace(/\D/g, '') || '0';
    const fracRaw = (parts[1] || '').replace(/\D/g, '');
    const frac = fracRaw.slice(0, dec).padEnd(dec, '0');
    const combined = (whole + frac).replace(/^0+/, '');
    return combined || '0';
  }

  function fromBaseUnits(baseStr, decimals) {
    const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : (Number(decimals) || 0);
    const raw = String(baseStr === undefined || baseStr === null ? '0' : baseStr).trim();
    if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) return '0';
    if (dec === 0) return raw.replace(/^0+/, '') || '0';
    const padded = raw.padStart(dec + 1, '0');
    const splitIdx = padded.length - dec;
    const whole = padded.slice(0, splitIdx).replace(/^0+/, '') || '0';
    const frac = padded.slice(splitIdx).replace(/0+$/, '');
    return frac ? `${whole}.${frac}` : whole;
  }

  // ==================== C2-UTILS-02：字节/编码工具已迁到 Chains（唯一实现） ====================
  // 唯一实现：src/chains/utils/bytes.mjs（复用 src/chains/utxo/bytes.mjs 的 concatBytes/u32/u64/hex）。
  // 旧分片是经典脚本、无法 import ESM：浏览器取 Domain 出口发布的 globalThis.NearCAExecution.bytes，
  // Node 旧测试用 safeRequire 直接加载真实模块。桥接缺失时 console.warn 一次并显式抛错（不静默降级、不伪造编码）。
  let _chainsBytesBridge = null;
  let _chainsBytesWarned = false;
  function getChainsBytes() {
    if (_chainsBytesBridge) return _chainsBytesBridge;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.bytes) || null;
    const mod = bridge || safeRequire('./chains/utils/bytes.mjs');
    if (!mod) {
      if (!_chainsBytesWarned) {
        _chainsBytesWarned = true;
        console.warn('[legacy] Chains bytes bridge unavailable; encoding helpers will throw');
      }
      return null;
    }
    _chainsBytesBridge = mod;
    return mod;
  }
  function chainsBytesCall(name, args) {
    const mod = getChainsBytes();
    const fn = mod && mod[name];
    if (typeof fn !== 'function') {
      const err = new Error(`Chains bytes bridge missing: ${name}`);
      err.code = 'CHAINS_BYTES_UNAVAILABLE';
      throw err;
    }
    return fn(...args);
  }
  const base58Encode = (bytes) => chainsBytesCall('base58Encode', [bytes]);
  const base58Decode = (str) => chainsBytesCall('base58Decode', [str]);
  const bytesToBase64 = (bytes) => chainsBytesCall('bytesToBase64', [bytes]);
  const base64ToBytes = (b64) => chainsBytesCall('base64ToBytes', [b64]);
  const bytesToHex = (bytes) => chainsBytesCall('bytesToHex', [bytes]);
  const hexToBytes = (hexStr) => chainsBytesCall('hexToBytes', [hexStr]);
  const concatUint8Arrays = (arrs) => chainsBytesCall('concatBytes', [arrs]);
  const decodeCompactU16 = (bytes, offset) => chainsBytesCall('decodeCompactU16', [bytes, offset]);
  const encodeCompactU16 = (n) => chainsBytesCall('encodeCompactU16', [n]);
  const encodeU32LE = (n) => chainsBytesCall('encodeU32LE', [n]);
  const encodeU64LE = (n) => chainsBytesCall('encodeU64LE', [n]);
  const encodeU128LE = (n) => chainsBytesCall('encodeU128LE', [n]);
  const encodeBorshString = (str) => chainsBytesCall('encodeBorshString', [str]);
  const sha256BytesAsync = (data) => chainsBytesCall('sha256BytesAsync', [data]);

  // ==================== C2-UTILS-03：MPC EVM 地址派生（唯一实现在 Crypto Engine） ====================
  // 旧分片曾内置整份 keccak256 / SHA3-256 / secp256k1 点运算 / EIP-55 实现，与 Crypto Engine
  // （NearCACrypto.deriveNearMpcEvmAddress，Additive Key Derivation）完全重复，已删除（AGENTS §7 禁止重复实现）。
  // 这里只做薄 delegate：engine 缺失或没有派生方法时显式抛错，绝不返回伪造地址。
  const MPC_EVM_DERIVE_METHODS = [
    'deriveNearMpcEvmAddress',
    'deriveMpcEvmAddressAsync',
    'deriveMpcAddressAsync',
    'deriveChainSignatureEvmAddressAsync'
  ];

  function requireMpcEvmDeriveFn() {
    const engine = getCryptoEngine();
    for (const name of MPC_EVM_DERIVE_METHODS) {
      const fn = engine && engine[name];
      if (typeof fn === 'function') return fn;
    }
    const err = new Error(t('MPC 地址派生模块不可用，请更新应用后重试', 'MPC address derivation module unavailable; please update the app'));
    err.code = 'MPC_DERIVE_UNAVAILABLE';
    throw err;
  }

  /**
   * Derives the NEAR MPC (v1.signer, domain_id 0) controlled EVM address for a NEAR account and path.
   * 派生公式的唯一实现在 Crypto Engine：tweak = sha3_256("near-mpc-recovery v0.1.0 epsilon derivation:" + accountId + "," + path)。
   */
  async function deriveMpcEvmAddressAsync(nearAccountId, path = 'ethereum-1') {
    const acct = String(nearAccountId || '').trim();
    if (!acct) return '';
    const derive = requireMpcEvmDeriveFn();
    const res = await derive(acct, path || 'ethereum-1');
    const addr = typeof res === 'string' ? res : (res && (res.mpcEvmAddress || res.address || res.evmAddress));
    if (!addr) {
      const err = new Error(t('MPC 地址派生模块不可用，请更新应用后重试', 'MPC address derivation module unavailable; please update the app'));
      err.code = 'MPC_DERIVE_UNAVAILABLE';
      throw err;
    }
    return addr;
  }
