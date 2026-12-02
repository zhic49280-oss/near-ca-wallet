import { h, Fragment, render } from 'preact';
import { ActionButton } from './ui/ActionButton.jsx';
import { EmptyState } from './ui/EmptyState.jsx';
import { useLang } from '../store/useWalletStore.js';
import {
  WC_TEXT,
  buildWcDappLabel,
  buildWcRequestText
} from './WalletConnectPanelText.jsx';
import { hasRealDocument } from './realDom.js';

export function WcSessionsPanel({
  sessions = [],
  isEn: isEnProp
}) {
  const { isEn: ctxIsEn } = useLang();
  const isEn = (typeof window !== 'undefined' && window.NearCAState)
    ? ctxIsEn
    : (typeof isEnProp === 'boolean' ? isEnProp : ctxIsEn);
  const list = Array.isArray(sessions) ? sessions : [];
  if (list.length === 0) {
    return (
      <EmptyState
        title={isEn ? 'No active sessions' : '暂无已连接 DApp'}
        className="py-2"
      />
    );
  }

  return (
    <Fragment>
      {list.map((s, idx) => {
        const meta = (s && s.peer && s.peer.metadata) || {};
        const nsKeys = Object.keys((s && s.namespaces) || {});
        const nsLabel = nsKeys
          .map((k) => (k === 'eip155' ? 'EVM' : (k === 'solana' ? 'SOL' : k.toUpperCase())))
          .join(' · ');
        return (
          <div key={s.topic || idx} class="meta-list">
            <div class="meta-row" style={{ gap: '8px', alignItems: 'center' }}>
              <span style={{ fontWeight: 700, color: '#fff', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {meta.name || 'DApp'}
              </span>
              <button
                type="button"
                class="btn-danger"
                style={{ padding: '4px 8px', fontSize: '10.5px', flexShrink: 0, whiteSpace: 'nowrap' }}
                data-action="disconnect-wc"
                data-topic={s.topic || ''}
              >
                {isEn ? 'Disconnect' : '断开'}
              </button>
            </div>
            <div class="flex items-center justify-between gap-2" style={{ minWidth: 0 }}>
              <span class="text-muted" style={{ fontSize: '11px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {meta.url || s.topic || '--'}
              </span>
              {nsLabel ? (
                <span class="badge badge-cyan" style={{ flexShrink: 0, fontSize: '10px', whiteSpace: 'nowrap' }}>{nsLabel}</span>
              ) : null}
            </div>
          </div>
        );
      })}
    </Fragment>
  );
}

function extractNamespaceChains(nsMap, nsKey) {
  if (!nsMap || typeof nsMap !== 'object') return [];
  const out = [];
  if (nsMap[nsKey] && Array.isArray(nsMap[nsKey].chains)) {
    out.push(...nsMap[nsKey].chains);
  }
  for (const k of Object.keys(nsMap)) {
    if (k.startsWith(`${nsKey}:`)) out.push(k);
  }
  return out;
}

function resolveProposalInfo(proposal) {
  if (!proposal) return null;
  if (proposal.name !== undefined || proposal.chainsText !== undefined) {
    return {
      name: proposal.name || 'DApp',
      url: proposal.url || '--',
      namespaces: Array.isArray(proposal.namespaces) ? proposal.namespaces : [],
      chainsText: proposal.chainsText || 'eip155:1, eip155:8453, eip155:56, eip155:42161'
    };
  }
  const params = proposal.params || {};
  const meta = (params.proposer && params.proposer.metadata) || {};
  const reqNs = params.requiredNamespaces || {};
  const optNs = params.optionalNamespaces || {};
  const evmChains = [...extractNamespaceChains(reqNs, 'eip155'), ...extractNamespaceChains(optNs, 'eip155')];
  const solChains = [...extractNamespaceChains(reqNs, 'solana'), ...extractNamespaceChains(optNs, 'solana')];
  const nearChains = [...extractNamespaceChains(reqNs, 'near'), ...extractNamespaceChains(optNs, 'near')];
  const namespaces = [];
  if (evmChains.length || reqNs.eip155 || optNs.eip155) namespaces.push('EVM');
  if (solChains.length || reqNs.solana || optNs.solana) namespaces.push('Solana');
  if (nearChains.length || reqNs.near || optNs.near) namespaces.push('NEAR');
  const merged = Array.from(new Set([
    ...evmChains,
    ...solChains.map((c) => (c.startsWith('solana:') ? 'solana:mainnet' : c)),
    ...nearChains
  ]));
  return {
    name: meta.name || 'DApp',
    url: meta.url || '--',
    namespaces,
    chainsText: merged.length ? merged.join(', ') : 'eip155:1, eip155:8453, eip155:56, eip155:42161'
  };
}

export function WcProposalPanel({
  proposal = null,
  approving = false,
  isEn: isEnProp,
  onApprove,
  onReject
}) {
  const { isEn: ctxIsEn } = useLang();
  const isEn = (typeof window !== 'undefined' && window.NearCAState)
    ? ctxIsEn
    : (typeof isEnProp === 'boolean' ? isEnProp : ctxIsEn);
  const info = resolveProposalInfo(proposal);
  if (!info) return null;

  return (
    <Fragment>
      <div class="flex items-center justify-between gap-2" style={{ minWidth: 0 }}>
        <div id="wc-proposal-name" style={{ fontWeight: 700, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{info.name}</div>
        {info.namespaces.length > 0 ? (
          <div class="flex items-center gap-1" style={{ flexShrink: 0 }}>
            {info.namespaces.map((ns) => (
              <span key={ns} class="badge badge-cyan" style={{ fontSize: '10px', whiteSpace: 'nowrap' }}>{ns}</span>
            ))}
          </div>
        ) : null}
      </div>
      <div style={{ fontSize: '11px', color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>{info.url}</div>
      <div class="mono" style={{ fontSize: '11px', color: 'var(--cyan-glow)', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>{info.chainsText}</div>
      <div class="flex gap-2">
        <ActionButton
          className="btn-secondary flex-1"
          disabled={approving}
          dataAction="reject-wc-proposal"
          onClick={onReject}
        >
          {isEn ? 'Reject' : '拒绝'}
        </ActionButton>
        <ActionButton
          className="btn-primary flex-1"
          loading={approving}
          loadingText={isEn ? 'Approving...' : '授权中...'}
          dataAction="approve-wc-proposal"
          onClick={onApprove}
        >
          {isEn ? 'Approve' : '批准'}
        </ActionButton>
      </div>
    </Fragment>
  );
}

// ==================== 请求审批卡（`#wc-request-card` 的唯一写入者） ====================
//
// 迁移说明：以前由 `229/230` 直接 `textContent` / `appendChild` / `classList` 逐节点写这张卡，
// 现在旧分片只把「方法 + 原始参数 + 会话链 + 由 contracts 算好的原生币金额」整形后推进来
// （`applyWcRequestCard`），文案与 calldata 高危解码全部在 `WalletConnectPanelText.jsx`。
// 因为卡片静态 markup 也由本组件渲染，卡片内只存在一棵 Preact 子树（零 innerHTML）。

const callWin = (fn, ...args) => {
  if (typeof window === 'undefined') return undefined;
  const f = window[fn];
  return typeof f === 'function' ? f(...args) : undefined;
};

const _ownedHosts = new WeakSet();

/** 首次接管时清掉外壳自带的占位文本（`--`），之后一律交给 Preact diff。 */
function ownHost(el) {
  if (!el || _ownedHosts.has(el)) return el;
  _ownedHosts.add(el);
  if (typeof el.replaceChildren === 'function') el.replaceChildren();
  else el.textContent = '';
  return el;
}

function WcRequestCard({ vm = {} }) {
  const { isEn, t } = useLang();
  if (vm.empty) return null;
  const text = buildWcRequestText(vm, isEn ? 'en' : 'zh');
  const approving = Boolean(vm.approving);
  return (
    <Fragment>
      <div
        id="wc-request-method"
        class={`mono ${text.highRisk ? 'text-rose' : 'text-emerald'}`}
        style={{ fontWeight: 700 }}
      >{text.methodLabel || '--'}</div>
      <div id="wc-request-dapp" style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
        {buildWcDappLabel(vm.dappName, vm.chainId) || '--'}
      </div>
      <div id="wc-request-risk-banner" class={`wc-risk-banner${text.highRisk ? '' : ' hidden'}`} role="alert">
        {text.risk || ''}
      </div>
      <pre
        id="wc-request-payload"
        class="mono"
        style={{
          margin: 0,
          fontSize: '10.5px',
          maxHeight: '120px',
          overflow: 'auto',
          background: 'rgba(0,0,0,0.35)',
          padding: '8px',
          borderRadius: '8px'
        }}
      >{text.payload || '--'}</pre>
      <div class="flex gap-2">
        <ActionButton
          id="btn-wc-request-reject"
          className="btn-secondary flex-1"
          disabled={approving}
          onClick={() => callWin('rejectWcRequest')}
        >{t('拒绝', 'Reject')}</ActionButton>
        <ActionButton
          id="btn-wc-request-approve"
          className="btn-primary flex-1"
          loading={approving}
          loadingText={t('处理中...', 'Signing...')}
          onClick={() => callWin('approveWcRequest')}
        >{t('批准', 'Approve')}</ActionButton>
      </div>
    </Fragment>
  );
}

function WcHintText({ zh = '', en = '' }) {
  const { isEn } = useLang();
  return isEn ? en : zh;
}

function WcPillText({ zh = '', en = '' }) {
  const { isEn } = useLang();
  return isEn ? en : zh;
}

/**
 * 落笔 `#wc-request-card`（唯一写入者）。
 *
 * @param {object} vm
 * @param {boolean} vm.empty           没有待处理请求（卡片隐藏）
 * @param {string}  vm.method          JSON-RPC 方法名
 * @param {*}       vm.params          原始参数
 * @param {string}  vm.chainId         会话链（`eip155:1`）
 * @param {string}  vm.dappName        对端 DApp 名（可空，空则只显示链）
 * @param {string}  vm.valueText       原生币金额文本（旧层 fromBaseUnits）
 * @param {string}  vm.symbol          原生币符号
 * @param {boolean} vm.approving       审批在途（两个按钮立即禁用）
 */
export function applyWcRequestCard(vm = {}) {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function' || !hasRealDocument()) return false;
  const card = document.getElementById('wc-request-card');
  if (!card) return false;
  ownHost(card);
  const empty = Boolean(vm.empty);
  const highRisk = !empty && Boolean(vm.highRisk);
  render(h(WcRequestCard, { vm: empty ? { empty: true } : { ...vm, highRisk } }), card);
  card.classList.toggle('hidden', empty);
  card.classList.toggle('is-high-risk', highRisk);
  return true;
}

/** 配对提示条（`#wc-pair-hint`）：hidden / text-rose / text-emerald 三态。 */
export function applyWcPairHint(vm = {}) {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function' || !hasRealDocument()) return false;
  const el = document.getElementById('wc-pair-hint');
  if (!el) return false;
  ownHost(el);
  const zh = String(vm.zh || '').trim();
  const en = String(vm.en || '').trim();
  const has = Boolean(zh || en);
  if (el.dataset) el.dataset.tone = vm.tone || '';
  el.classList.toggle('hidden', !has);
  el.classList.toggle('text-rose', vm.tone === 'error');
  el.classList.toggle('text-emerald', vm.tone === 'ok');
  render(has ? h(WcHintText, { zh, en }) : null, el);
  return true;
}

/** 连接状态胶囊（`#wc-status-pill`）。 */
export function applyWcStatusPill(vm = {}) {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function' || !hasRealDocument()) return false;
  const el = document.getElementById('wc-status-pill');
  if (!el) return false;
  ownHost(el);
  el.classList.toggle('active', Boolean(vm.ok));
  render(h(WcPillText, { zh: String(vm.zh || '--'), en: String(vm.en || '--') }), el);
  return true;
}

// 旧分片（经典脚本）无法 import ES 模块：用一个独立全局键拿到落笔入口与文案表。
export const WC_SHEET_KEY = '__NEARCA_WC_SHEET__';

if (typeof globalThis !== 'undefined') {
  globalThis[WC_SHEET_KEY] = {
    request: applyWcRequestCard,
    hint: applyWcPairHint,
    status: applyWcStatusPill,
    text: WC_TEXT
  };
}

