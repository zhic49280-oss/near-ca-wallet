// Domain 层 · Send 资产源条目与 sheet 初始状态（纯函数）。
// 依赖规则：不 import UI / Chains / Infra；链展示名、地址缩略由调用方注入。
// 目的：把「资产分组 → 可发送条目 → 币种下拉/默认来源链」的唯一规则从 DOM 事件里搬出来。
//
// 类型口径：groups 来自链上资产聚合（外部注入边界），这里只声明实际读取的字段；
// 输出条目形状与迁移前逐键一致（symbolKey/symbol 由资产分组保证为字符串）。

import { buildSendSymbolOptions, selectSendSourceEntry } from './send-asset.ts';
import { checkSendRecipientAddress } from './input.ts';
import type { SendValidateAddress } from './input.ts';
import type { Translate } from './errors.ts';

/** 链展示元数据（tokens.getChainMeta 的展示子集）。 */
export interface SendChainMeta {
  name?: string;
  shortName?: string;
}

/** 链上资产聚合条目（buildAllOnChainAssetGroups().entries 的元素）。 */
export interface SendAssetGroupEntry {
  assetId?: string | null;
  blockchain?: string | null;
  contractAddress?: string | null;
  networkName?: string | null;
  decimals?: number | null;
  kind?: string | null;
  balance?: number | null;
  [field: string]: unknown;
}

/** 一个币种分组（同 symbolKey 的多链条目）。 */
export interface SendAssetGroup {
  symbolKey: string;
  symbol: string;
  entries?: Array<SendAssetGroupEntry | null> | null;
  [field: string]: unknown;
}

/** 可发送来源条目（币种下拉 + 来源链下拉的一行）。 */
export interface SendSourceEntry {
  key: string;
  symbolKey: string;
  symbol: string;
  blockchain: string | null;
  chainLabel: string;
  networkName?: string | null;
  assetId?: string | null;
  contractAddress: string | null;
  decimals?: number | null;
  kind?: string | null;
  balance?: number | null;
}

/** buildSendSourceEntries 入参（展示名与缩略由调用方注入）。 */
export interface BuildSendSourceEntriesArgs {
  groups?: Array<SendAssetGroup | null> | null;
  resolveChainMeta?: ((blockchain: string) => SendChainMeta) | null;
  shortenAddress?: ((address: string, head: number, tail: number) => string) | null;
}

/**
 * 把 buildAllOnChainAssetGroups 的分组整形为发送来源条目，按 symbolKey|chain|contract 去重。
 * resolveChainMeta(blockchain) 返回 { name, shortName }；shortenAddress(addr, head, tail) 负责缩略。
 */
export function buildSendSourceEntries({
  groups = [],
  resolveChainMeta = null,
  shortenAddress = null
}: BuildSendSourceEntriesArgs = {}): SendSourceEntry[] {
  const metaOf: (blockchain: string) => SendChainMeta = typeof resolveChainMeta === 'function' ? resolveChainMeta : () => ({});
  const shorten = typeof shortenAddress === 'function' ? shortenAddress : (a: string) => String(a || '');
  const entries: SendSourceEntry[] = [];
  const seen = new Set<string>();
  for (const group of Array.isArray(groups) ? groups : []) {
    if (!group) continue;
    for (const entry of Array.isArray(group.entries) ? group.entries : []) {
      if (!entry) continue;
      const contract = entry.contractAddress || '';
      const dedupeKey = `${String(group.symbolKey)}|${String(entry.blockchain)}|${String(contract)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const chainMeta = metaOf(entry.blockchain as string) || {};
      entries.push({
        key: `${entry.blockchain}|${entry.assetId}|${contract}`,
        symbolKey: group.symbolKey,
        symbol: group.symbol,
        blockchain: entry.blockchain ?? null,
        chainLabel: entry.kind === 'nep141'
          ? `${chainMeta.name} (${shorten(contract, 6, 4)})`
          : `${chainMeta.name}`,
        networkName: entry.networkName,
        assetId: entry.assetId,
        contractAddress: contract || null,
        decimals: entry.decimals ?? undefined,
        kind: entry.kind ?? undefined,
        balance: entry.balance
      });
    }
  }
  return entries;
}

/** sheet 打开参数（来自 UI 入口：显式币种/资产/链）。 */
export interface SendSheetOpenOptions {
  recipient?: string;
  chain?: string;
  chainKey?: string;
  assetId?: string;
  symbol?: string;
}

/** sheet 打开时的初始状态计划。 */
export interface SendSheetPlan {
  symbolOptions: string[];
  initialSymbol: string;
  initialChain: string;
  targetEvmChain: string;
  chosenKey: string;
}

/** buildSendSheetPlan 入参。 */
export interface BuildSendSheetPlanArgs {
  entries?: SendSourceEntry[] | null;
  opts?: SendSheetOpenOptions;
  defaultVisibleSymbols?: string[];
  evmChainKeys?: string[];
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
}: BuildSendSheetPlanArgs = {}): SendSheetPlan {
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

/** 切换币种后的清理计划（金额必清、Max/回执/旧报价必清）。 */
export interface SendAssetChangePlan {
  clearAmount: boolean;
  clearMaxSweep: boolean;
  clearReceipt: boolean;
  clearCrossQuote: boolean;
  targetEvmChain: string;
}

/** 切换币种后的固定清理动作（金额必清、Max/回执/旧报价必清）。 */
export function planSendAssetChange({
  asset = null,
  evmChainKeys = []
}: { asset?: { blockchain?: string | null } | null; evmChainKeys?: string[] } = {}): SendAssetChangePlan {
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

/** 地址识别后的展示模型。 */
export interface SendRecipientDetection {
  showEvmRow: boolean;
  tone: string;
  text: string;
  valid: boolean;
}

/** buildSendRecipientDetection 入参。 */
export interface BuildSendRecipientDetectionArgs {
  network?: string | null;
  valid?: boolean;
  errorText?: string;
  chainName?: string;
  isEvm?: boolean;
  t?: Translate;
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
}: BuildSendRecipientDetectionArgs = {}): SendRecipientDetection {
  const tr: Translate = typeof t === 'function' ? t : (zh) => zh;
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

/** 收款地址输入视图（空地址时 empty=true）。 */
export interface SendRecipientUiView {
  empty: boolean;
  network: string;
  valid: boolean;
  error: string;
  showEvmRow: boolean;
  text: string;
  tone: string;
}

/** resolveSendRecipientUi 入参。 */
export interface ResolveSendRecipientUiArgs {
  address?: string | null;
  detectNetwork?: ((address: string) => string) | null;
  validateAddress?: SendValidateAddress | null;
  chainMeta?: ((chainKey: string) => SendChainMeta | null) | null;
  targetEvmChain?: string;
  t?: Translate;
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
}: ResolveSendRecipientUiArgs = {}): SendRecipientUiView {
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
