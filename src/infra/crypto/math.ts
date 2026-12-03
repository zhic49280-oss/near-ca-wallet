// Infra 层 · 大整数字段运算（secp256k1 与 edwards25519 共用）。
// 依赖规则：纯数学，无任何依赖。
//
// 类型口径：参数与返回值都是 bigint（原实现只做 bigint 运算，类型与运行期取值域一致）。

/** 非负模：JS 的 % 对负数返回负值，这里统一归一到 [0, m)。 */
export function modNormalize(a: bigint, m: bigint): bigint {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

/** 快速幂取模（平方-乘）。 */
export function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let res = 1n;
  let b = modNormalize(base, mod);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) res = modNormalize(res * b, mod);
    b = modNormalize(b * b, mod);
    e >>= 1n;
  }
  return res;
}
