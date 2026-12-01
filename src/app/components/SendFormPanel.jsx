import { h, Fragment } from 'preact';
import { PanelSlot } from './PanelSlot.jsx';
import { usePanelProps, useI18n } from '../store/useWalletStore.js';
import { resolveSendConfirmView } from './SendFormPanelModel.jsx';
import {
  SendDetectedNetPanel,
  SendAvailableBalPanel,
  SendGasFixTextPanel,
  SendEvmChainPillsPanel
} from './SendSheetPanel.jsx';

/**
 * 发送 sheet 的字段区（币种 / 扣款来源 / 收款人 / 数量 / 确认按钮）唯一渲染实现。
 *
 * 数据链路：旧分片 `080-send` 只把「原始输入」推进 `send-form` 这一个 props 槽
 * （币种选项、来源选项与选中项、当前可用余额、当前金额、发送中标记），本模块按 Domain
 * 规则算出确认按钮的可用性与文案（`resolveSendConfirmView`）。旧分片不再写 `innerHTML`
 * 拼 `<option>`、不再用 `textContent` / `disabled` 直接改按钮，避免双 owner 互相覆盖。
 *
 * 输入框值生命周期（表单双清红线，AGENTS.md §4）：
 * - `#send-amount-input` / `#send-recipient-input` 是**不受控**输入框，本组件不绑定 `value`，
 *   因此渲染不会把用户正在输入的内容覆盖回旧值；
 * - 值仍由旧分片的表单生命周期同步（`resetFormFields` / 逐字段写回），并且同时镜像到
 *   `NearCAState.send.amount|recipient`，切币种 / 切来源链 / 关闭弹窗时 State 与 DOM 一起清空；
 * - 本组件在渲染期间绝不读取任何 DOM 值。
 *
 * 布局约束：class 名、DOM 顺序、内联样式与迁移前逐字一致，`#send-detected-net` /
 * `#send-evm-chain-pills` / `#send-available-bal` / `#send-gas-fix-text` 仍是 PanelSlot，
 * 由各自的面板独占写文本（081/082 与旧分片推 props 的链路零改动）。
 */

export const SEND_FORM_SLOT = 'send-form';

const callWin = (fn, ...args) => {
  const f = typeof window !== 'undefined' ? window[fn] : null;
  if (typeof f === 'function') return f(...args);
  return undefined;
};

/**
 * 确认按钮态的唯一实现在 `SendFormPanelModel.jsx`（无 JSX，旧层/测试可直接引用）。
 * 渲染方只消费它的 { disabled, label }，不重复判定余额。
 */
export { resolveSendConfirmView } from './SendFormPanelModel.jsx';

/** 币种选择（选项文本来自旧层推来的 symbolOptions，渲染层只做 vdom）。 */
function SendAssetField({ symbol, symbolOptions, tr }) {
  return (
    <div class="flex flex-col gap-1">
      <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }} data-i18n="sheet.sendAssetLabel">{tr('sheet.sendAssetLabel', '选择资产')}</span>
      <select
        id="send-asset-select"
        class="input-field"
        value={symbol}
        onChange={(e) => callWin('handleSendAssetChange', e.currentTarget.value)}
      >
        {symbolOptions.map((sym) => <option key={sym} value={sym}>{sym}</option>)}
      </select>
    </div>
  );
}

/** 扣款来源链选择（切链必须清空金额：由旧层 updateSendAvailabilityUI 负责 State+DOM 双清）。 */
function SendSourceField({ sourceKey, sourceOptions, tr }) {
  return (
    <div class="flex flex-col gap-1">
      <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }} data-i18n="sheet.sendSourceLabel">{tr('sheet.sendSourceLabel', '扣除来源')}</span>
      <select
        id="send-source-select"
        class="input-field"
        value={sourceKey}
        onChange={(e) => callWin('updateSendAvailabilityUI', e.currentTarget.value)}
      >
        {sourceOptions.map((opt) => <option key={opt.key} value={opt.key}>{opt.label}</option>)}
      </select>
    </div>
  );
}

export function SendFormPanel() {
  const vm = usePanelProps(SEND_FORM_SLOT) || {};
  const { tr } = useI18n();
  const symbolOptions = Array.isArray(vm.symbolOptions) ? vm.symbolOptions : [];
  const sourceOptions = Array.isArray(vm.sourceOptions) ? vm.sourceOptions : [];
  const symbol = String(vm.symbol || '');
  const sourceKey = String(vm.sourceKey || '');

  return (
    <Fragment>
      <SendAssetField symbol={symbol} symbolOptions={symbolOptions} tr={tr} />
      <SendSourceField sourceKey={sourceKey} sourceOptions={sourceOptions} tr={tr} />

      <div class="flex flex-col gap-1">
        <div class="flex items-center justify-between">
          <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }} data-i18n="sheet.sendToLabel">{tr('sheet.sendToLabel', '收款地址（自动识别链类型）')}</span>
          <div class="flex gap-1">
            <button type="button" class="btn-ghost-sm" onClick={() => callWin('openQrScannerSheet', 'send')} data-i18n="common.scan">{tr('common.scan', '扫码')}</button>
            <button type="button" class="btn-ghost-sm" onClick={() => callWin('pasteToSendAddress')} data-i18n="common.paste">{tr('common.paste', '粘贴')}</button>
            <button type="button" class="btn-ghost-sm" onClick={() => callWin('openContactsPicker', 'send')} data-i18n="common.contacts">{tr('common.contacts', '地址簿')}</button>
          </div>
        </div>
        <input
          id="send-recipient-input"
          type="text"
          class="input-field mono"
          data-i18n-placeholder="sheet.sendToPlaceholder"
          placeholder={tr('sheet.sendToPlaceholder', '输入 .near / 0x / Solana / prl1p / bc1 地址')}
          onInput={(e) => callWin('handleSendRecipientInput', e.currentTarget.value)}
        />
        <div id="send-detected-net" style={{ fontSize: '11px', color: 'var(--cyan-glow)' }}><PanelSlot slotId="send-detected-net" component={SendDetectedNetPanel} /></div>
        <div id="send-evm-chain-row" class="flex flex-col gap-1 hidden" style={{ marginTop: '4px' }}>
          <span style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }} data-i18n="sheet.sendEvmChainLabel">{tr('sheet.sendEvmChainLabel', '目标 EVM 网络')}</span>
          <div id="send-evm-chain-pills" class="pill-scroll"><PanelSlot slotId="send-evm-chain-pills" component={SendEvmChainPillsPanel} /></div>
        </div>
      </div>

      <div class="flex flex-col gap-1">
        <div class="flex items-center justify-between">
          <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }} data-i18n="sheet.sendAmountLabel">{tr('sheet.sendAmountLabel', '转账数量')}</span>
          <div class="flex items-center gap-2">
            <span style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }}>
              <span data-i18n="swap.balanceLabel">{tr('swap.balanceLabel', '可用')}</span>: <span id="send-available-bal" class="mono"><PanelSlot slotId="send-available-bal" component={SendAvailableBalPanel} renderEmpty="--" /></span>
            </span>
            <button type="button" id="btn-send-max" class="mini-action-btn primary" onClick={() => callWin('setSendMaxAmount')} data-i18n="swap.maxBtn">{tr('swap.maxBtn', '全部')}</button>
          </div>
        </div>
        <input
          id="send-amount-input"
          type="number"
          step="any"
          min="0"
          class="input-field mono"
          placeholder="0.00"
          onInput={(e) => callWin('handleSendAmountInput', { value: e.currentTarget.value })}
        />
        <div id="send-gas-fix-banner" class="gas-fix-banner hidden">
          <span id="send-gas-fix-text" class="gas-fix-text"><PanelSlot slotId="send-gas-fix-text" component={SendGasFixTextPanel} /></span>
          <button type="button" id="btn-send-gas-fix" class="mini-action-btn primary" onClick={() => callWin('applySendMaxSpendableFix')} data-i18n="swap.useMaxBtn">{tr('swap.useMaxBtn', '设为最大可用')}</button>
        </div>
      </div>
    </Fragment>
  );
}

/**
 * 确认发送按钮：禁用态与文案由 `resolveSendConfirmView` 决定（Preact 独占）。
 *
 * `data-i18n-dynamic="1"`：文案随余额/金额变化，`applyLanguage()` 的静态扫描必须跳过它，
 * 由 `useI18n()` 的 lang 订阅在切语言时重绘（与 PerpDetailPanels 的动态节点同一约定）。
 * 可见性（发送成功后隐藏）仍由旧层切 `hidden` class，本组件不绑定 class 变化。
 */
export function SendConfirmButton() {
  const vm = usePanelProps(SEND_FORM_SLOT) || {};
  const { t } = useI18n();
  const view = resolveSendConfirmView(vm, t);
  return (
    <button
      type="button"
      id="btn-confirm-send"
      class="btn-primary"
      disabled={view.disabled ? true : undefined}
      data-i18n="sheet.sendConfirmBtn"
      data-i18n-dynamic="1"
      onClick={() => callWin('executeUnifiedSend')}
    >
      {view.label}
    </button>
  );
}

export default { SendFormPanel, SendConfirmButton, resolveSendConfirmView };
