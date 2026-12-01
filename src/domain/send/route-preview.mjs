// Domain 层 · Send 跨链路由预览的判定与视图模型（纯函数）。
// 依赖规则：不 import UI / Chains / Infra；目标资产解析与 i18n 由调用方注入。
// 本模块只决定“显示什么”，DOM class 切换与报价防抖仍留在旧层。

import { classifySendRoute } from './input.mjs';

export const SEND_ROUTE_WARNING = Object.freeze({
  NETWORK_UNSUPPORTED: 'SEND_ROUTE_NETWORK_UNSUPPORTED',
  ASSET_UNSUPPORTED: 'SEND_ROUTE_ASSET_UNSUPPORTED'
});

/**
 * 跨链预览前置判定：同链 → 隐藏；Arc/Hype 或不支持 1Click → 明确警告；
 * 目标资产缺失 → 明确警告（不猜资产、不伪造报价）。
 */
export function planSendRoutePreview({
  asset = null,
  network = '',
  evmChainKeys = [],
  targetEvmChain = 'eth',
  oneClickSupported = true,
  resolveDestAsset = null
} = {}) {
  const route = classifySendRoute({ asset, network, evmChainKeys, targetEvmChain });
  if (route.isSameChain) return { hidden: true, route, warningCode: '', destAsset: null };
  const sourceChain = String((asset && asset.blockchain) || '').toLowerCase();
  if (sourceChain === 'arc' || sourceChain === 'hype' || !oneClickSupported) {
    return { hidden: false, route, warningCode: SEND_ROUTE_WARNING.NETWORK_UNSUPPORTED, destAsset: null };
  }
  const destAsset = typeof resolveDestAsset === 'function'
    ? resolveDestAsset({
      symbol: asset && asset.symbol,
      network,
      assetId: asset && asset.assetId,
      targetChain: route.targetChain
    })
    : null;
  if (!destAsset) {
    return { hidden: false, route, warningCode: SEND_ROUTE_WARNING.ASSET_UNSUPPORTED, destAsset: null };
  }
  return { hidden: false, route, warningCode: '', destAsset };
}

function warningText(code, t) {
  if (code === SEND_ROUTE_WARNING.NETWORK_UNSUPPORTED) {
    return t('该网络或代币暂不支持跨链直转，请使用闪兑', 'Cross-chain send is unavailable for this network/token; please use Swap');
  }
  if (code === SEND_ROUTE_WARNING.ASSET_UNSUPPORTED) {
    return t('该代币暂不支持跨链直转到目标网络，请使用闪兑', 'This token cannot be sent directly to the target network; please use Swap');
  }
  return '';
}

/**
 * 生成发送路由预览的 Panel props 与无框架宿主的纯文本兜底。
 * 金额缺失时预估到账为空（不写假数字）；有报价失败文案则原样带出。
 */
export function buildSendRoutePreviewProps({
  warningCode = '',
  fromChain = '',
  toChain = '',
  feeBps = 0,
  estOutNum = null,
  destSymbol = '',
  symbol = '',
  warnText = '',
  isEn = false,
  t = (zh) => zh,
  formatAmount = (v) => String(v)
} = {}) {
  const tr = typeof t === 'function' ? t : (zh) => zh;
  if (warningCode) {
    const msg = warningText(warningCode, tr);
    return {
      props: { visible: true, errorText: msg, isEn: Boolean(isEn) },
      fallbackText: msg,
      warningCode
    };
  }
  const feePct = (Number(feeBps) || 0) / 100;
  const feeText = `${Number.isFinite(feePct) ? feePct.toFixed(2) : '0.00'}%`;
  const out = Number(estOutNum);
  const estOutLabel = Number.isFinite(out) && out > 0
    ? `${tr('预估到账', 'Est. Receive')}: ~${formatAmount(out, 6)} ${destSymbol || symbol}`
    : '';
  const warn = String(warnText || '').replace(/^ · /, '');
  const estText = estOutLabel ? ` · ${estOutLabel}` : (warn ? ` · ${warn}` : '');
  const from = String(fromChain || '').toUpperCase();
  const to = String(toChain || '').toUpperCase();
  return {
    props: {
      visible: true,
      fromChain: from,
      toChain: to,
      feePctText: feeText,
      estOutText: estOutLabel,
      warnText: warn,
      isEn: Boolean(isEn)
    },
    fallbackText: `${from} ➔ ${to} · ${tr('跨链服务费', 'Cross-Chain Fee')}: ${feeText}${estText}`,
    warningCode: ''
  };
}
