// Domain 层 · 通用格式化纯函数（原 legacy/modules/core-helpers.mjs 的纯函数部分）。
//
// 只放无副作用、无 DOM、无全局依赖的展示层格式化：金额/价格/地址/HTML 转义/https 校验。
// 所有函数对空值/非法值一律返回 `--` 或空串，绝不伪造 0 或占位地址（AGENTS §1）。

/** HTML 五实体转义；null/undefined -> ''。 */
export function escapeHtml(str: unknown): string {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 地址缩略：空 -> `--`，短地址原样，长地址 `head...tail`。 */
export function shortenAddr(addr: unknown, head = 6, tail = 4): string {
  const s = String(addr || '').trim();
  if (!s) return '--';
  if (s.length <= head + tail + 3) return s;
  return `${s.slice(0, head)}...${s.slice(-tail)}`;
}

/** 余额显示：非法 -> `--`，0 -> `0`，极小值科学计数，其余按 maxDec 截断。 */
export function formatBal(val: unknown, maxDec = 6): string {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '--';
  const num = Number(val);
  if (num === 0) return '0';
  if (Math.abs(num) < 0.000001) return num.toExponential(2);
  return Number(num.toFixed(maxDec)).toString();
}

/** 美元金额：两位小数 + 千分位；非法 -> `--`。 */
export function formatUsd(val: unknown): string {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '--';
  return `$${Number(val).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** 代币单价：按量级切换精度；非正数/非法 -> `--`。 */
export function formatTokenPrice(val: unknown): string {
  if (val === null || val === undefined || !Number.isFinite(Number(val)) || Number(val) <= 0) {
    return '--';
  }
  const num = Number(val);
  if (num >= 1) return formatUsd(num);
  if (num >= 0.01) return `$${num.toFixed(4)}`;
  if (num >= 0.0001) return `$${num.toFixed(6)}`;
  return `$${num.toFixed(8).replace(/0+$/, '').replace(/\.$/, '')}`;
}

/** 只接受可解析的 https 绝对地址。 */
export function isValidHttpsUrl(urlStr: unknown): boolean {
  if (!urlStr || typeof urlStr !== 'string') return false;
  try {
    const u = new URL(urlStr.trim());
    return u.protocol === 'https:';
  } catch (_) {
    return false;
  }
}
