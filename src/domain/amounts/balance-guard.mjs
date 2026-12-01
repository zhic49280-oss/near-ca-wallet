// Domain 层 · 钱包链余额解析与发送/兑换前置余额校验（纯函数，零网络、零 DOM、零 i18n 依赖）。
// 旧分片（src/parts/chain-contracts/030-rpc-balances.part.js）只做依赖注入（链别名表、Gas 预留表、
// 当前语言与 t() 文案），本模块负责唯一实现。
//
// 契约：
// - 余额解析只读钱包快照（nearBalance / balance / multiBalances / nativeBalances），
//   缺失或非法值一律按 0 处理——这是给「前置校验」用的数值口径，不代表链上真实余额；
//   链上余额缺失时 UI 必须显示 `--`（由取数层返回 null，绝不在取数失败时写入 0）。
// - 别名归一使用 Object.prototype.hasOwnProperty，杜绝 `__proto__`/`constructor` 原型键穿透。

const BALANCE_DISPLAY_DECIMALS = 4;

export function resolveCanonicalChainKey(chain, aliases = {}) {
  const raw = String(chain || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(aliases, raw) ? aliases[raw] : raw;
}

export function hasOwnProp(obj, key) {
  return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

function toFiniteNumberOrZero(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

/**
 * 解析钱包快照里某条链的原生余额（数值口径，供前置校验；缺失按 0）。
 * @param {object|null} wallet
 * @param {string} chain
 * @param {{ aliases?: Record<string,string> }} [deps]
 */
export function resolveWalletChainBalance(wallet, chain, { aliases = {} } = {}) {
  if (!wallet) return 0;
  const c = resolveCanonicalChainKey(chain, aliases);
  const nb = wallet.nativeBalances && typeof wallet.nativeBalances === 'object' ? wallet.nativeBalances : {};
  if (c === 'near') {
    const rawNear = wallet.nearBalance !== undefined && wallet.nearBalance !== null
      ? wallet.nearBalance
      : (hasOwnProp(nb, 'near') ? nb.near : undefined);
    return toFiniteNumberOrZero(rawNear);
  }
  if (c === 'prl') {
    const rawPrl = wallet.balance !== undefined && wallet.balance !== null
      ? wallet.balance
      : (hasOwnProp(nb, 'prl') ? nb.prl : undefined);
    return toFiniteNumberOrZero(rawPrl);
  }
  const mb = wallet.multiBalances && typeof wallet.multiBalances === 'object' ? wallet.multiBalances : {};
  if (c === 'bsc') {
    const rawBsc =
      hasOwnProp(mb, 'bnb') && mb.bnb !== undefined && mb.bnb !== null
        ? mb.bnb
        : hasOwnProp(mb, 'bsc') && mb.bsc !== undefined && mb.bsc !== null
          ? mb.bsc
          : hasOwnProp(nb, 'bsc') && nb.bsc !== undefined && nb.bsc !== null
            ? nb.bsc
            : hasOwnProp(nb, 'bnb')
              ? nb.bnb
              : undefined;
    return toFiniteNumberOrZero(rawBsc);
  }
  const rawMb = hasOwnProp(mb, c) ? mb[c] : undefined;
  const rawNb = hasOwnProp(nb, c) ? nb[c] : undefined;
  const rawVal = rawMb !== undefined && rawMb !== null ? rawMb : rawNb;
  return toFiniteNumberOrZero(rawVal);
}

/**
 * 严格本地余额前置校验：在发任何 RPC / 聚合器请求之前判定余额（含 Gas 预留）是否够用。
 * 不足时抛带 `code='INSUFFICIENT_BALANCE'`、`zhMessage`/`enMessage`/`available`/`required` 的错误。
 *
 * @param {object} params
 * @param {object} [deps]
 * @param {Record<string,string>} [deps.aliases] 链别名表（由旧层 GAS_CHAIN_ALIASES 注入）
 * @param {(chainKey: string) => number} [deps.gasReserve] 原生 Gas 预留查询（由旧层注入）
 * @param {(zh: string, en: string) => string} [deps.translate] 文案函数（由旧层注入）
 * @param {'zh'|'en'|null} [deps.lang] 当前语言（决定裸 message，zhMessage/enMessage 始终齐全）
 */
export function validateSufficientChainBalance({
  wallet,
  chain,
  tokenSymbol,
  amount,
  isNative = false,
  tokenBalance = null,
  gasBuffer = null,
  allowZeroAmount = false
} = {}, deps = {}) {
  const {
    aliases = {},
    gasReserve = () => 0,
    translate = (zh) => zh,
    lang = 'zh'
  } = deps || {};

  const reqAmt = Number(amount);
  if (!Number.isFinite(reqAmt) || (allowZeroAmount ? reqAmt < 0 : reqAmt <= 0)) {
    throw new Error(translate('请输入有效金额', 'Enter a valid positive amount'));
  }

  const chainKey = resolveCanonicalChainKey(chain, aliases);
  const sym = tokenSymbol || chainKey.toUpperCase() || 'TOKEN';
  const available = tokenBalance !== null && tokenBalance !== undefined
    ? toFiniteNumberOrZero(tokenBalance)
    : resolveWalletChainBalance(wallet, chainKey, { aliases });

  let effectiveBuffer = 0;
  if (isNative) {
    if (gasBuffer !== null && gasBuffer !== undefined && Number.isFinite(Number(gasBuffer))) {
      effectiveBuffer = Math.max(0, Number(gasBuffer));
    } else {
      effectiveBuffer = Number(gasReserve(chainKey)) || 0;
    }
  }

  const requiredTotal = reqAmt + effectiveBuffer;
  if (available + 1e-12 < reqAmt || available + 1e-12 < requiredTotal) {
    const availFormatted = available.toFixed(BALANCE_DISPLAY_DECIMALS);
    const zhMsg = `${sym} 余额不足 (当前可用: ${availFormatted} ${sym})`;
    const enMsg = `Insufficient ${sym} (Available: ${availFormatted} ${sym})`;
    const message = lang === 'en' ? enMsg : zhMsg;
    const err = new Error(message);
    err.code = 'INSUFFICIENT_BALANCE';
    err.zhMessage = zhMsg;
    err.enMessage = enMsg;
    err.available = available;
    err.required = requiredTotal;
    throw err;
  }

  return {
    ok: true,
    available,
    required: requiredTotal,
    gasBuffer: effectiveBuffer
  };
}
