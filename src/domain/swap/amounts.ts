// Domain 层 · 十进制金额 ↔ 最小单位换算（纯函数，无链/无 RPC/无 i18n）。
// 原 src/parts/near-intents/000-core-utils.part.js 的唯一实现；旧分片只保留薄 delegate。
// 红线：非法/负数/零一律返回 '0'；不引入浮点误差，按十进制字符串拆分。
//
// 类型口径：入参一律 unknown（调用方传 string / number / undefined 都有），内部只在 String()/Number() 之后运算；
// 出参保持原样（'0' 兜底、精度未知返回 null）。

/** 精度源资产的形状（字段只读，decimals 按 unknown 兜底后再判 number）。 */
interface DecimalTokenLike {
  assetId?: string | null;
  blockchain?: string | null;
  decimals?: unknown;
}

/** 把 JS 科学计数法字符串展开成普通十进制字符串（否则 toBaseUnits 会把 1e-7 当 1）。 */
export function normalizeDecimalInput(value: unknown): string {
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
  if (pointPos <= 0) {
    return sign + '0.' + '0'.repeat(-pointPos) + digits;
  }
  if (pointPos >= digits.length) {
    return sign + digits + '0'.repeat(pointPos - digits.length);
  }
  return sign + digits.slice(0, pointPos) + '.' + digits.slice(pointPos);
}

/** 十进制金额 → 最小单位整数字符串。非法/负数/零返回 '0'（绝不返回 NaN/undefined）。 */
export function toBaseUnits(amountInput: unknown, decimals: unknown): string {
  const decNum = Number(decimals);
  const dec = Number.isInteger(decNum) && decNum >= 0 ? decNum : (decNum || 0);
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

/** 最小单位整数字符串 → 十进制金额（去掉末尾 0，不做四舍五入）。非法输入返回 '0'。 */
export function fromBaseUnits(baseStr: unknown, decimals: unknown): string {
  const decNum = Number(decimals);
  const dec = Number.isInteger(decNum) && decNum >= 0 ? decNum : (decNum || 0);
  const raw = String(baseStr === undefined || baseStr === null ? '0' : baseStr).trim();
  if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) return '0';
  if (dec === 0) return raw.replace(/^0+/, '') || '0';
  const padded = raw.padStart(dec + 1, '0');
  const splitIdx = padded.length - dec;
  const whole = padded.slice(0, splitIdx).replace(/^0+/, '') || '0';
  const frac = padded.slice(splitIdx).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

const NEAR_USDC_DEFAULT_ASSET_ID = 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';

/**
 * 资产精度兜底表（已知答案，唯一实现；原 000-core-utils 的分散 if 链）：
 * wNEAR/NEAR 24、PRL 8、QTC 12、BTC 8、SOL 9、ETH 18、USDT/USDC 系 6；未知返回 null（由调用方给默认值）。
 * 顺序即优先级（先精确 ID，再社区代币后缀）。
 */
export function resolveKnownAssetDecimals(
  assetId: unknown,
  { nearUsdcAssetId = NEAR_USDC_DEFAULT_ASSET_ID }: { nearUsdcAssetId?: string } = {}
): number | null {
  const idLower = String(assetId || '').toLowerCase();
  const usdcId = String(nearUsdcAssetId || '').toLowerCase();
  if (idLower === 'nep141:wrap.near' || idLower === 'near') return 24;
  if (idLower.includes('prl.omft.near')) return 8;
  if (idLower.includes('qtc.omft.near')) return 12;
  if (idLower.includes('btc.omft.near')) return 8;
  if (idLower.includes('sol.omft.near')) return 9;
  if (idLower.includes('eth.omft.near') || idLower.includes('eth.bridge.near')) return 18;
  const nearUsdc = Boolean(usdcId) && idLower === usdcId;
  if (idLower.includes('tron-') || idLower === 'nep141:usdt.tether-token.near' || nearUsdc
    || (idLower.startsWith('nep141:') && (idLower.includes('usdt') || idLower.includes('usdc')))) {
    return 6;
  }
  return null;
}

/** 注册表查找端口：命中返回带 decimals 的记录（缺失返回 null/undefined，不抛出）。 */
export type AssetDecimalsLookup = (assetId: string, hint?: string) => { decimals?: unknown } | null | undefined;

/** 精度解析依赖（调用方注入，Domain 不直接读全局）。 */
export interface ResolveAssetDecimalsDeps {
  lookup?: AssetDecimalsLookup | null;
  collections?: ReadonlyArray<ReadonlyArray<DecimalTokenLike>>;
  cachedTokens?: DecimalTokenLike[];
  nearUsdcAssetId?: string;
  defaultDecimals?: number;
}

/**
 * 资产 ID → 精度（查表顺序 = 注册表查找函数 → 各注册表集合 → 已缓存目录 → 已知兜底表 → 默认值）。
 * deps 由调用方注入（token registry / 目录缓存都是外部数据源，Domain 不直接读全局）：
 * { lookup(assetId, hint?), collections[], cachedTokens[], nearUsdcAssetId, defaultDecimals }
 */
export function resolveAssetDecimals(
  assetId: unknown,
  blockchainHint = '',
  {
    lookup = null,
    collections = [],
    cachedTokens = [],
    nearUsdcAssetId = NEAR_USDC_DEFAULT_ASSET_ID,
    defaultDecimals = 18
  }: ResolveAssetDecimalsDeps = {}
): number {
  const idStr = String(assetId || '');
  const idLower = idStr.toLowerCase();
  const hint = String(blockchainHint || '').toLowerCase();

  if (typeof lookup === 'function') {
    const found = hint ? lookup(idStr, blockchainHint) : lookup(idStr);
    if (found && typeof found.decimals === 'number') return found.decimals;
  }
  for (const collection of Array.isArray(collections) ? collections : []) {
    if (!Array.isArray(collection)) continue;
    const hit = collection.find((item) => {
      if (!item || String(item.assetId || '').toLowerCase() !== idLower) return false;
      if (hint && item.blockchain) return String(item.blockchain).toLowerCase() === hint;
      return true;
    });
    if (hit && typeof hit.decimals === 'number') return hit.decimals;
  }
  const cachedHit = (Array.isArray(cachedTokens) ? cachedTokens : [])
    .find((item) => item && String(item.assetId || '').toLowerCase() === idLower);
  if (cachedHit && typeof cachedHit.decimals === 'number') return cachedHit.decimals;

  const known = resolveKnownAssetDecimals(idStr, { nearUsdcAssetId });
  return known === null ? defaultDecimals : known;
}

export const ARC_NATIVE_GAS_CONTRACT = '0x3600000000000000000000000000000000000000';
const ARC_GAS_UNIT_SCALE = 1000000000000n;

/** Arc 原生 USDC 代币形状（只读，用于判定 18→6 位 Gas 单位差异）。 */
interface ArcGasTokenLike {
  blockchain?: string | null;
  contractAddress?: string | null;
  decimals?: unknown;
}

/**
 * 实时 Gas 的最小单位修正：Arc 原生 USDC 报 18 位 Gas 单位但代币只有 6 位，
 * 余额向下取整、手续费向上取整，避免把 1e12 倍的费率当成真实值。
 * 非 Arc 代币原样透传；非法字符串不伪造数值（保持原值，交由调用方判定）。
 */
export function scaleLiveGasUnits(
  token: unknown,
  liveBalanceRaw?: unknown,
  feeRaw?: unknown
): { balanceUnits: string | null; feeUnits: string | null } {
  const tok = (token && typeof token === 'object' ? token : null) as ArcGasTokenLike | null;
  const isArc6Dec = Boolean(
    tok &&
    String(tok.blockchain || '').toLowerCase() === 'arc' &&
    String(tok.contractAddress || '').toLowerCase() === ARC_NATIVE_GAS_CONTRACT &&
    Number(tok.decimals) === 6
  );
  let balanceUnits: string | null = liveBalanceRaw ? String(liveBalanceRaw) : null;
  let feeUnits = feeRaw as string | null;
  if (isArc6Dec) {
    if (balanceUnits && /^\d+$/.test(balanceUnits)) {
      balanceUnits = (BigInt(balanceUnits) / ARC_GAS_UNIT_SCALE).toString();
    }
    if (feeUnits && /^\d+$/.test(String(feeUnits))) {
      feeUnits = ((BigInt(String(feeUnits)) + ARC_GAS_UNIT_SCALE - 1n) / ARC_GAS_UNIT_SCALE).toString();
    }
  }
  return { balanceUnits, feeUnits };
}

/** 实时余额取小的依赖（fromBaseUnits 由调用方注入，与金额换算同一实现）。 */
export interface ResolveEffectiveAvailableBalanceArgs {
  available?: unknown;
  rawBaseUnits?: unknown;
  decimals?: unknown;
  fromBaseUnits?: ((baseStr: string, decimals: unknown) => unknown) | null;
}

/**
 * 实时余额与钱包缓存余额取小：实时值只在「可信且在缓存范围内」时采用，
 * 否则丢弃原始单位（rawBaseUnits=null），保证后续校验退回缓存余额而不是凭空放大。
 * deps 的 fromBaseUnits 由调用方注入（与金额换算同一实现）。
 */
export function resolveEffectiveAvailableBalance({
  available = 0,
  rawBaseUnits = null,
  decimals = 6,
  fromBaseUnits: fromBase = null
}: ResolveEffectiveAvailableBalanceArgs = {}): { available: number; rawBaseUnits: string | null } {
  const availNum = Number(available);
  const avail = Number.isFinite(availNum) ? availNum : 0;
  if (!rawBaseUnits || typeof fromBase !== 'function') {
    return { available: avail, rawBaseUnits: null };
  }
  const liveNum = Number(fromBase(String(rawBaseUnits), decimals));
  if (Number.isFinite(liveNum) && liveNum > 0 && liveNum <= avail + 1e-12) {
    return { available: liveNum, rawBaseUnits: String(rawBaseUnits) };
  }
  return { available: avail, rawBaseUnits: null };
}
