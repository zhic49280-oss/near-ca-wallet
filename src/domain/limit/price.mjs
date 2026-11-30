// Domain 层 · Limit 价格显示方向（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；稳定币判断由调用方注入。

export function resolveLimitPriceOrientation({
  sellSymbol,
  buySymbol,
  priceInverted,
  isStablecoin = () => false
} = {}) {
  const sell = sellSymbol || '--';
  const buy = buySymbol || '--';
  if (!sellSymbol || !buySymbol) {
    return { inverted: false, baseSymbol: sell, quoteSymbol: buy };
  }
  const manual = priceInverted;
  const auto = isStablecoin(sellSymbol) && !isStablecoin(buySymbol);
  const inverted = (manual === true || manual === false) ? manual : auto;
  return {
    inverted,
    baseSymbol: inverted ? buy : sell,
    quoteSymbol: inverted ? sell : buy
  };
}

/** canonicalRateOutPerIn 是“1 个卖出币换多少买入币”；反转时取倒数。 */
export function toLimitDisplayPrice(canonicalRateOutPerIn, inverted) {
  const rate = Number(canonicalRateOutPerIn);
  if (!Number.isFinite(rate) || rate <= 0) return '';
  const display = inverted ? (1 / rate) : rate;
  return Number(display.toPrecision(6)).toString();
}
