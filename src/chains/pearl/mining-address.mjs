// Chains 层 · Pearl 矿工地址清洗与校验（唯一实现）。
// 原 src/mining-pro.js 内联的 bech32m 兜底解码已删除：它等价于 Infra crypto 的
// decodeBech32m/validatePearlAddress，唯一差异只是英文错误文案（浏览器里永远走 crypto）。
// 地址是链语义，因此留在 Chains；UI / Domain 只拿到 { valid, error } 结果。

import { validatePearlAddress as cryptoValidatePearlAddress } from '../../infra/crypto/encoding.mjs';

/**
 * 清洗矿工输入：去掉可选的 `solo:` 前缀与 `:worker` / `/worker` 后缀，保留原始大小写。
 * 先清洗再校验，避免把带 worker 名的合法地址误判为混合大小写。
 */
export function cleanMinerAddress(rawAddress) {
  if (typeof rawAddress !== 'string') return '';
  let trimmed = rawAddress.trim();
  if (/^solo:/i.test(trimmed)) {
    trimmed = trimmed.slice(5);
  }
  return trimmed.split(/[:/]/)[0].trim();
}

function resolveValidator() {
  const host = typeof globalThis !== 'undefined' ? globalThis : null;
  const ext = host && host.NearCACrypto && typeof host.NearCACrypto.validatePearlAddress === 'function'
    ? host.NearCACrypto.validatePearlAddress
    : null;
  return ext || cryptoValidatePearlAddress;
}

/**
 * 校验 Pearl（prl1p…）Taproot Bech32m 地址。
 * 返回 `{ valid:true, decoded }` 或 `{ valid:false, error }`；空输入保持旧文案。
 */
export function validatePearlAddress(address) {
  const clean = cleanMinerAddress(address);
  if (!clean) {
    return { valid: false, error: 'Pearl address is empty' };
  }
  return resolveValidator()(clean);
}
