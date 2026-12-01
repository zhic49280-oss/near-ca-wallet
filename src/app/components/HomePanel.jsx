/**
 * 首页 Hero（`#hero-near-id` / `#hero-total-usd` / `#btn-hero-register-near` /
 * `#header-wc-dot` / `#hub-wc-count-badge`）—— 这批固定节点的唯一写入者。
 *
 * 数据链路：旧分片 `070-home` 只把旧层已算好的视图模型推进来
 * （账户短地址、组合总 USD 文案、注册卡显隐、WalletConnect 连接态与数量）；
 * 本模块不重算地址缩短、不做金额格式化、不判断是否有 .near 域名。
 *
 * 外壳说明：这些节点由 `AppShellViews.jsx` / `HubView.jsx` 持有（本轮不在改动白名单），
 * 无法改成 PanelSlot；因此本模块以「同步落笔」方式成为唯一写入者
 * （与 `NearKeysPanel` 对 `#near-keys-account-id` 等固定节点的既有约定一致）。
 * `#header-account-label` 与 `.ca-badge` 由 AppHeader 直接按 state 渲染，本模块不再重复写，
 * 避免两棵树抢同一个文本节点。
 *
 * 红线：只用 textContent / classList，不写 innerHTML；未知值显示 `--`。
 */
export const HOME_PANEL_KEY = '__NEARCA_HOME_PANEL__';

const NODE = Object.freeze({
  heroUsd: 'hero-total-usd',
  heroId: 'hero-near-id',
  registerBtn: 'btn-hero-register-near',
  wcDot: 'header-wc-dot',
  hubWcBadge: 'hub-wc-count-badge'
});

function node(key) {
  if (typeof document === 'undefined' || !document || typeof document.getElementById !== 'function') return null;
  return document.getElementById(NODE[key]);
}

function setText(el, text) {
  if (!el) return;
  const next = String(text === undefined || text === null || text === '' ? '--' : text);
  if (el.textContent !== next) el.textContent = next;
}

/**
 * 把首页视图模型落到固定节点。
 *
 * @param {object} vm
 * @param {string} vm.heroIdText            账户短地址（旧层已缩短；缺省 `--`）
 * @param {string} vm.portfolioUsdText      组合总 USD 文案（无价格时为 `--`）
 * @param {boolean} vm.registerVisible      是否显示「注册 .near」按钮
 * @param {boolean} vm.wcConnected          WalletConnect 是否已连接（wc-dot 高亮）
 * @param {number}  vm.wcCount              活跃 WC 会话数（0 → 角标隐藏）
 * @returns {boolean} 是否已落笔
 */
export function applyHomePanel(vm = {}) {
  if (typeof document === 'undefined' || !document) return false;
  const view = vm || {};

  // 局部视图模型：只写本次推来的字段（050 推总额、070 推账户与连接态时互不覆盖）。
  if (view.heroIdText !== undefined) setText(node('heroId'), view.heroIdText);
  if (view.portfolioUsdText !== undefined) setText(node('heroUsd'), view.portfolioUsdText);

  const regEl = node('registerBtn');
  if (regEl && typeof view.registerVisible === 'boolean') {
    regEl.classList.toggle('hidden', !view.registerVisible);
  }

  const wcDot = node('wcDot');
  if (wcDot && typeof view.wcConnected === 'boolean') {
    wcDot.classList.toggle('connected', view.wcConnected);
  }

  const hubBadge = node('hubWcBadge');
  if (hubBadge && Number.isFinite(Number(view.wcCount))) {
    const count = Number(view.wcCount);
    setText(hubBadge, String(count));
    hubBadge.classList.toggle('hidden', count === 0);
  }

  return true;
}

/**
 * 清空 Hero（无钱包 / 锁定时使用）：只回到 `--` 占位，不写假数据。
 */
export function resetHomePanel() {
  if (typeof document === 'undefined' || !document) return false;
  setText(node('heroUsd'), '--');
  setText(node('heroId'), '--');
  return true;
}

if (typeof globalThis !== 'undefined') {
  globalThis[HOME_PANEL_KEY] = {
    apply: applyHomePanel,
    reset: resetHomePanel,
    nodes: NODE
  };
}

export default applyHomePanel;
