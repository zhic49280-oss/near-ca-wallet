// Domain 层 · WalletConnect 配对与扫码载荷归一（链无关纯函数）。
// 边界：本模块只做字符串解析，不触网、不读 DOM、不持有钱包/私钥/会话状态；
// 旧分片 229/231 保留 DOM 与相机生命周期，解析统一走这里（唯一实现）。
// 行为由旧测试向量钉住：wc:// 包装、metamask app link、URI scheme、ETC 地址 scheme 前缀。

/** 从任意输入（二维码原文 / 深链 / 粘贴文本）里提取 wc: 配对 URI；提取不到返回 ''。 */
export function extractPairingUri(rawInput: unknown): string {
  let cur = String(rawInput || '').trim();
  if (!cur) return '';
  for (let pass = 0; pass < 3; pass++) {
    if (/^wc:[^/]/i.test(cur) || /^wc:[0-9a-f]+@/i.test(cur)) return cur;
    const unencMatch = cur.match(/[?&](?:uri|wc)=(wc:[^#]+)/i);
    if (unencMatch && unencMatch[1]) {
      cur = unencMatch[1].trim();
      continue;
    }
    const qIdx = cur.indexOf('?');
    if (qIdx >= 0) {
      try {
        const sp = new URLSearchParams(cur.slice(qIdx + 1));
        const inner = sp.get('uri') || sp.get('wc');
        if (inner) {
          cur = decodeURIComponent(inner).trim();
          continue;
        }
      } catch (_) {}
    }
    if (/^[a-z0-9+.-]+:\/\/wc:/i.test(cur)) {
      cur = cur.replace(/^[a-z0-9+.-]+:\/\//i, '');
      continue;
    }
    if (/^wc:\/\//i.test(cur) && !cur.includes('uri=')) {
      const stripped = `wc:${cur.slice(5)}`;
      if (/^wc:[^/]/i.test(stripped) && stripped.includes('@')) return stripped;
      return '';
    }
    try {
      const dec = decodeURIComponent(cur);
      if (dec !== cur) {
        cur = dec.trim();
        continue;
      }
    } catch (_) {}
    break;
  }
  return /^wc:[^/]/i.test(cur) ? cur : '';
}

/** 旧版 WalletConnect v1 配对链接（wc:xxx@1）不被支持。 */
export function isLegacyPairingUri(uri: unknown): boolean {
  return /^wc:[^?]+@1(?:\?|$)/i.test(String(uri || '').trim());
}

/** 扫码原文 → { type: 'empty' | 'wc' | 'address', value }。 */
export function parseScannedPayload(rawText: unknown): { type: 'empty' | 'wc' | 'address'; value: string } {
  const text = String(rawText || '').trim();
  if (!text) return { type: 'empty', value: '' };
  const wcUri = extractPairingUri(text);
  if (wcUri) return { type: 'wc', value: wcUri };
  let addr = text;
  const schemeMatch = addr.match(/^(?:ethereum|solana|bitcoin|pearl|near):(?:pay-)?([^?@]+)/i);
  if (schemeMatch && schemeMatch[1]) {
    addr = schemeMatch[1].trim();
  } else if (addr.includes('?')) {
    addr = addr.split('?')[0].trim();
  }
  return { type: 'address', value: addr };
}
