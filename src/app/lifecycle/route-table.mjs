// UI 层 · 全局事件委派路由表（纯数据 + 纯解析，不碰 DOM、state、私钥）。
//
// 分工：本文件是 `data-action` → 处理函数 → 参数解码的唯一来源；
// `src/app/lifecycle/delegated-events.mjs` 负责 attach 监听器并按表分发；
// 旧分片 `240-lifecycle.part.js` 只把表交给 attach，自己不再出现 action 分支。
//
// 参数说明符（spec）：
//   { type: 'string', key, dflt }  → dataset[key] || dflt || ''
//   { type: 'number', key }        → Number(dataset[key])（缺值即 NaN，与旧实现一致）
//   { type: 'number', key, dflt, hasDefault: true } → Number(dataset[key]) || dflt
//   { type: 'checked' }            → Boolean(触发元素 .checked)
//   { type: 'dataset' }            → 整个 dataset（自定义解码的逃生口）
const str = (key, dflt = '') => ({ type: 'string', key, dflt });
const num = (key) => ({ type: 'number', key });
const numOr = (key, dflt) => ({ type: 'number', key, dflt, hasDefault: true });
const checked = () => ({ type: 'checked' });
const dataset = () => ({ type: 'dataset' });
const call = (fn, ...args) => ({ fn, args });
const route = (action, ...calls) => ({ action, calls });

/** click 委派路由（顺序与旧 switch 分支一致；键名即 DOM 的 data-action）。 */
export const CLICK_ROUTES = Object.freeze([
  route('switch-wallet', call('switchActiveWallet', str('walletId'))),
  route('delete-wallet', call('deleteWalletById', str('walletId'))),
  route('copy-text', call('copyTextValue', str('val'), str('label'))),
  route('open-token-detail', call('openTokenDetailSheet', str('symbol'))),
  route('toggle-home-dust', call('toggleHomeDustAssets')),
  route('set-token-detail-chain', call('setTokenDetailChain', str('chain', 'all'))),
  route('open-tx-detail', call('openTxDetailFromDataset', dataset())),
  route('detail-swap', call('closeAllSheets'), call('quickActionSwapFromEntry', str('assetId'), str('chain'), str('contract'))),
  route('detail-send', call('quickActionSendFromEntry', str('symbol'), str('chain'), str('assetId'), str('contract'))),
  route('open-token-detail-pool', call('openTokenDetailPool', str('poolId'))),
  route('set-send-evm-chain', call('setSendTargetEvmChain', str('chain', 'eth'))),
  route('select-receive-network', call('selectReceiveNetwork', str('net', 'near'))),
  route('select-swap-token', call('selectSwapToken', str('assetId'))),
  route('set-picker-chain', call('setTokenPickerChain', str('chain', 'all'))),
  route('toggle-picker-more-chains', call('toggleTokenPickerMoreChains')),
  route('toggle-fav-token', call('toggleFavoriteSwapToken', str('assetId'))),
  route('claim-limit-order', call('claimLimitOrderUI', str('orderId'), str('buyToken'))),
  route('cancel-limit-order', call('cancelLimitOrderUI', str('chain', 'near'), str('orderId'), str('remain'), str('sellToken'), str('buyToken'))),
  route('select-perp-market', call('selectPerpMarket', str('coin', 'BTC'))),
  route('fill-perp-ob-px', call('fillPerpLimitPrice', str('px'))),
  route('close-perp-pos', call('closePerpPositionUI', str('coin'))),
  route('cancel-perp-order', call('cancelPerpOrderUI', str('coin'), str('oid'))),
  route('set-perp-overview-cat', call('setPerpOverviewCategory', str('cat', 'crypto'))),
  route('sort-perp-overview', call('togglePerpOverviewSort', str('sort', 'vol'))),
  route('toggle-perp-fav', call('togglePerpFavorite', str('coin'))),
  route('open-perp-trade', call('openPerpTradeScreen', str('coin'))),
  route('inspect-perp-candle', call('inspectPerpCandle', num('candleIdx'))),
  route('reverse-perp-pos', call('reversePerpPositionUI', str('coin'))),
  route('open-perp-pos-tpsl', call('openPerpPositionTpSlSheet', str('coin'))),
  route('earn-pos-action', call('executeEarnPositionAction', str('type'), str('target'))),
  route('select-staking-pool', call('selectStakingPool', str('poolId'))),
  route('select-earn-lock', call('selectEarnLockTier', numOr('days', 181))),
  route('delete-near-key', call('deleteNearAccessKeyFromSheet', str('pk'))),
  route('select-miner', call('selectSavedMiner', str('addr'))),
  route('remove-miner', call('removeSavedMiner', str('addr'))),
  route('pick-contact', call('pickContactAddress', str('addr'))),
  route('delete-contact', call('deleteContactById', str('id'))),
  route('disconnect-wc', call('disconnectWcSession', str('topic'))),
  route('set-dapp-filter', call('setDAppCatalogFilter', str('chain', 'ALL'))),
  route('launch-dapp', call('launchDAppUrl', str('url'))),
  route('disconnect-dapp-origin', call('disconnectDAppOrigin', str('origin'))),
  route('disconnect-all-dapp-origins', call('disconnectAllDAppOrigins'))
]);

/** change 委派路由（复选框类控件走 change，不冒泡到 click）。 */
export const CHANGE_ROUTES = Object.freeze([
  route('toggle-sol-rent', call('toggleSolRentItem', str('ata'), checked())),
  route('toggle-near-storage', call('toggleNearStorageItem', str('contract'), checked()))
]);

/** 旧 switch 里保留、但已无 DOM 发射点的 action（只为行为等价保留，不新增发射点）。 */
export const LEGACY_ONLY_ACTIONS = Object.freeze(['delete-wallet', 'inspect-perp-candle']);

function indexByAction(routes) {
  const map = new Map();
  for (const entry of routes) map.set(entry.action, entry);
  return map;
}

export const CLICK_ROUTE_BY_ACTION = indexByAction(CLICK_ROUTES);
export const CHANGE_ROUTE_BY_ACTION = indexByAction(CHANGE_ROUTES);

/** 单参数解码：缺 dataset 一律按缺值处理（fail-closed，不使用 DOM 兜底伪造值）。 */
export function readArg(target, spec) {
  if (!spec) return undefined;
  const ds = target && target.dataset ? target.dataset : {};
  if (spec.type === 'dataset') return ds;
  if (spec.type === 'checked') return Boolean(target && target.checked);
  if (spec.type === 'number') {
    const value = Number(ds[spec.key]);
    return spec.hasDefault ? (value || spec.dflt) : value;
  }
  return ds[spec.key] || spec.dflt || '';
}

export function readArgs(target, specs) {
  return (specs || []).map((spec) => readArg(target, spec));
}

export function resolveRoute(routes, action) {
  const map = routes === CHANGE_ROUTES ? CHANGE_ROUTE_BY_ACTION : CLICK_ROUTE_BY_ACTION;
  return map.get(String(action || '')) || null;
}

export function routeActionNames(routes) {
  return routes.map((entry) => entry.action);
}
