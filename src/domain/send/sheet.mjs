// Domain 层 · Send 资产源条目与 sheet 初始状态（纯函数）。
// 依赖规则：不 import UI / Chains / Infra；链展示名、地址缩略由调用方注入。
// 目的：把「资产分组 → 可发送条目 → 币种下拉/默认来源链」的唯一规则从 DOM 事件里搬出来。

import { buildSendSymbolOptions, selectSendSourceEntry } from './send-asset.mjs';
import { checkSendRecipientAddress } from './input.mjs';

/**
 * 把 buildAllOnChainAssetGroups 的分组整形为发送来源条目，按 symbolKey|chain|contract 去重。
 * resolveChainMeta(blockchain) 返回 { name, shortName }；shortenAddress(addr, head, tail) 负责缩略。
 */
export function buildSendSourceEntries({ groups = [], resolveChainMeta = null, shortenAddress = null } = {}) {
  const metaOf = typeof resolveChainMeta === 'function' ? resolveChainMeta : () => ({});
  const shorten = typeof shortenAddress === 'function' ? shortenAddress : (a) => String(a || '');
  const entries = [];
  const seen = new Set();
  for (const group of Array.isArray(groups) ? groups : []) {
    if (!group) continue;
    for (const entry of Array.isArray(group.entries) ? group.entries : []) {
      if (!entry) continue;
      const contract = entry.contractAddress || '';
      const dedupeKey = `${String(group.symbolKey)}|${String(entry.blockchain)}|${String(contract)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const chainMeta = metaOf(entry.blockchain) || {};
      entries.push({
        key: `${entry.blockchain}|${entry.assetId}|${contract}`,
        symbolKey: group.symbolKey,
        symbol: group.symbol,
        blockchain: entry.blockchain,
        chainLabel: entry.kind === 'nep141'
          ? `${chainMeta.name} (${shorten(contract, 6, 4)})`
          : `${chainMeta.name}`,
        networkName: entry.networkName,
        assetId: entry.assetId,
        contractAddress: contract || null,
        decimals: entry.decimals,
        kind: entry.kind,
        balance: entry.balance
      });
    }
  }
  return entries;
}

/**
 * sheet 打开时的初始状态：币种选项、默认币种、默认来源链、目标 EVM 链。
 * 顺序与旧实现一致：显式 assetId → 显式 symbol → NEAR → 第一个可用币种。
 */
export function buildSendSheetPlan({
  entries = [],
  opts = {},
  defaultVisibleSymbols = [],
  evmChainKeys = []
} = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const keys = Array.isArray(evmChainKeys) ? evmChainKeys.map((k) => String(k).toLowerCase()) : [];
  const symbolOptions = buildSendSymbolOptions(list, { defaultVisibleSymbols });
  let initialSymbol = String(opts.symbol || '').toUpperCase();
  if (!initialSymbol && opts.assetId) {
    const assetId = String(opts.assetId).toLowerCase();
    const hit = list.find((e) => String(e.assetId || '').toLowerCase() === assetId);
    if (hit) initialSymbol = hit.symbolKey;
  }
  if (!initialSymbol || !symbolOptions.includes(initialSymbol)) {
    initialSymbol = symbolOptions.includes('NEAR') ? 'NEAR' : (symbolOptions[0] || '');
  }
  const { chosen } = selectSendSourceEntry(list, {
    symbolKey: initialSymbol,
    preferredAssetId: opts.assetId || '',
    preferredChainKey: opts.chainKey || ''
  });
  const initialChain = String(opts.chainKey || (chosen && chosen.blockchain) || 'eth').toLowerCase();
  return {
    symbolOptions,
    initialSymbol,
    initialChain,
    targetEvmChain: keys.includes(initialChain) ? initialChain : 'eth',
    chosenKey: chosen ? chosen.key : ''
  };
}

/** 切换币种后的固定清理动作（金额必清、Max/回执/旧报价必清）。 */
export function planSendAssetChange({ asset = null, evmChainKeys = [] } = {}) {
  const chain = String((asset && asset.blockchain) || '').toLowerCase();
  const keys = Array.isArray(evmChainKeys) ? evmChainKeys.map((k) => String(k).toLowerCase()) : [];
  return {
    clearAmount: true,
    clearMaxSweep: true,
    clearReceipt: true,
    clearCrossQuote: true,
    targetEvmChain: keys.includes(chain) ? chain : ''
  };
}

/**
 * 收款地址识别后的展示模型（EVM 需要额外显示目标链胶囊）。
 * valid=false 且 network 非空 → 校验和错误；network 为空 → 无法识别。
 */
export function buildSendRecipientDetection({
  network = '',
  valid = true,
  errorText = '',
  chainName = '',
  isEvm = false,
  t = (zh) => zh
} = {}) {
  const tr = typeof t === 'function' ? t : (zh) => zh;
  const net = String(network || '').toLowerCase();
  if (!net) {
    return {
      showEvmRow: false,
      tone: 'var(--rose-alert)',
      text: tr('无法识别地址格式，请核对', 'Unrecognized address format'),
      valid: false
    };
  }
  if (!valid) {
    return {
      showEvmRow: false,
      tone: 'var(--rose-alert)',
      text: errorText || tr('地址校验和无效，请仔细核对大小写或字符', 'Address checksum invalid, please verify'),
      valid: false
    };
  }
  return {
    showEvmRow: Boolean(isEvm),
    tone: 'var(--cyan-glow)',
    text: isEvm
      ? `${tr('已识别目标网络', 'Detected Network')}: ${chainName} (EVM)`
      : `${tr('已识别目标网络', 'Detected Network')}: ${chainName}`,
    valid: true
  };
}

/**
 * 收款地址输入的完整展示模型：识别网络 → 逐链校验 → 链名 → 「已识别目标网络」胶囊文案。
 * 空地址返回 empty=true（旧层据此隐藏 EVM 胶囊行并清空提示）。
 */
export function resolveSendRecipientUi({
  address = '',
  detectNetwork = null,
  validateAddress = null,
  chainMeta = null,
  targetEvmChain = '',
  t = (zh) => zh
} = {}) {
  const addr = String(address === undefined || address === null ? '' : address).trim();
  if (!addr) return { empty: true, network: '', valid: false, error: '', showEvmRow: false, text: '', tone: '' };
  const check = checkSendRecipientAddress({ address: addr, detectNetwork, validateAddress, t });
  const net = String(check.network || '');
  const chainKey = net === 'evm' ? String(targetEvmChain || '') : net;
  const meta = typeof chainMeta === 'function' && chainKey ? chainMeta(chainKey) : null;
  const view = buildSendRecipientDetection({
    network: net,
    valid: check.valid,
    errorText: check.error,
    chainName: meta ? meta.name : '',
    isEvm: net === 'evm',
    t
  });
  return { empty: false, network: net, valid: check.valid, error: check.error, showEvmRow: view.showEvmRow, text: view.text, tone: view.tone };
}
