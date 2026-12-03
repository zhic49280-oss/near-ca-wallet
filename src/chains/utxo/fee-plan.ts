// Chains 层 · UTXO 链共享的选币与费率规划（纯函数，不触网、不依赖旧全局）。
// Pearl 与 Bitcoin 的费率单位不同（PRL/KB 与 sat/vB），由调用方注入 computeFee。

/** UTXO 面额 / 标识输入（字段值不做类型假设，解析失败即视为无效 UTXO）。 */
export interface UtxoLike {
  value?: unknown;
  txid?: unknown;
  vout?: unknown;
}

/** 选币 + 费率收敛结果（金额一律最小单位整数）。 */
export interface UtxoTransferFeePlan {
  feeRaw: bigint;
  sendRaw: bigint;
  hasChange: boolean;
  inputCount: number;
}

export class UtxoPlanError extends Error {
  declare code: string;
  constructor(code: string, message?: string, extra: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'UtxoPlanError';
    this.code = code;
    Object.assign(this, extra);
  }
}

/** 解析 UTXO 面额（grains/sats）。无法解析或非正数返回 null。 */
export function utxoValue(utxo: { value?: unknown } | null | undefined): bigint | null {
  if (!utxo || utxo.value === undefined || utxo.value === null) return null;
  try {
    const v = BigInt(String(utxo.value));
    return v > 0n ? v : null;
  } catch (_) {
    return null;
  }
}

/** 按面额从大到小排序（不修改入参）；无效 UTXO 先剔除。 */
export function sortUtxosByValueDesc(utxos: unknown = []) {
  return (Array.isArray(utxos) ? utxos : [])
    .filter((u) => {
      if (!u || !u.txid || u.vout === undefined) return false;
      return utxoValue(u) !== null;
    })
    .slice()
    .sort((a, b) => {
      // 过滤器已剔除无效项，这里的面额一定非空；断言只为通过类型检查（运行期原样比较）。
      const av = utxoValue(a) as bigint;
      const bv = utxoValue(b) as bigint;
      return bv > av ? 1 : -1;
    });
}

/** 交易体积估算：固定开销 12 vB + 每输入 58 vB + 每输出 43 vB（P2TR key-path）。 */
export function estimateUtxoTxVbytes({ inputCount, outputCount }: { inputCount?: unknown; outputCount?: unknown }): number {
  return 12 + Math.max(1, Number(inputCount) || 1) * 58 + Math.max(0, Number(outputCount) || 0) * 43;
}

/** 选币入参：utxos 必须已按面额降序；computeFee 由调用方按所在链的费率单位注入。 */
export interface PlanUtxoTransferFeesInput {
  utxos?: ReadonlyArray<UtxoLike> | null;
  amountRaw?: string | number | bigint;
  computeFee?: (vbytes: number) => bigint;
  feeDeductMode?: string;
  dust?: bigint;
  maxPasses?: number;
}

/**
 * 选币 + 费率收敛（复刻旧层 PRL/BTC 行为）：
 * - 初始按「支付金额所需最少输入 + 2 输出」估算手续费；
 * - 最多 8 轮收敛（体积随是否有找零变化）；
 * - 出现循环时取较大手续费，绝不因震荡而低估费率；
 * - feeDeductMode='internal' 时从转账金额里扣手续费。
 *
 * @param {object} args
 * @param {Array} args.utxos 已按面额降序排列的 UTXO（必须为正数）
 * @param {bigint} args.amountRaw 用户请求的转账金额（最小单位）
 * @param {(vbytes:number)=>bigint} args.computeFee 体积 -> 手续费
 * @param {'extra'|'internal'} [args.feeDeductMode]
 * @param {bigint} [args.dust] 找零粉尘阈值；低于该值不生成找零输出
 */
export function planUtxoTransferFees({
  utxos = [],
  amountRaw,
  computeFee,
  feeDeductMode = 'extra',
  dust = 546n,
  maxPasses = 8
}: PlanUtxoTransferFeesInput = {}): UtxoTransferFeePlan {
  if (typeof computeFee !== 'function') {
    throw new UtxoPlanError('UTXO_COMPUTE_FEE_REQUIRED', 'computeFee is required');
  }
  const list = Array.isArray(utxos) ? utxos : [];
  let amount;
  try {
    // amountRaw 缺省/非法时 BigInt() 抛错 → 归一成 UTXO_AMOUNT_INVALID（旧行为）。
    amount = BigInt(amountRaw as string | number | bigint);
  } catch (_) {
    throw new UtxoPlanError('UTXO_AMOUNT_INVALID', 'Invalid UTXO transfer amount');
  }
  if (amount <= 0n) throw new UtxoPlanError('UTXO_AMOUNT_INVALID', 'Invalid UTXO transfer amount');

  let initCount = 0;
  let initAcc = 0n;
  for (const u of list) {
    const v = utxoValue(u);
    if (v === null) continue;
    initAcc += v;
    initCount += 1;
    if (initAcc >= amount) break;
  }

  let fee = computeFee(estimateUtxoTxVbytes({ inputCount: Math.max(1, initCount), outputCount: 2 }));
  const seen = new Set([fee.toString()]);
  let inputCount = Math.max(1, initCount);
  let hasChange = false;

  for (let pass = 0; pass < maxPasses; pass += 1) {
    const targetSend = feeDeductMode === 'internal' ? (amount > fee ? amount - fee : 0n) : amount;
    let acc = 0n;
    let count = 0;
    for (const u of list) {
      const v = utxoValue(u);
      if (v === null) continue;
      acc += v;
      count += 1;
      if (acc >= targetSend + fee) break;
    }
    inputCount = Math.max(1, count);
    hasChange = acc > targetSend + fee && acc - targetSend - fee >= dust;
    const nextFee = computeFee(
      estimateUtxoTxVbytes({ inputCount, outputCount: hasChange ? 2 : 1 })
    );
    if (nextFee === fee) break;
    const key = nextFee.toString();
    if (seen.has(key)) {
      if (nextFee > fee) fee = nextFee;
      break;
    }
    seen.add(key);
    fee = nextFee;
  }

  const sendRaw = feeDeductMode === 'internal' ? (amount > fee ? amount - fee : 0n) : amount;
  // 用收敛后的手续费重算一次最终选币与找零：震荡场景下最后一轮的 hasChange 可能来自旧手续费。
  const finalTarget = sendRaw;
  let finalAcc = 0n;
  let finalCount = 0;
  for (const u of list) {
    const v = utxoValue(u);
    if (v === null) continue;
    finalAcc += v;
    finalCount += 1;
    if (finalAcc >= finalTarget + fee) break;
  }
  inputCount = Math.max(1, finalCount);
  hasChange = finalAcc > finalTarget + fee && finalAcc - finalTarget - fee >= dust;
  return { feeRaw: fee, sendRaw, hasChange, inputCount };
}
