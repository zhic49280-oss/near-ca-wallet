// Domain 层 · 新用户创建 / 导入钱包的纯流程状态与恢复短语校验分类（唯一实现）。
//
// 依赖规则：不 import UI / Chains / Infra，不碰 DOM、不读写存储、不读全局。
//
// 安全边界（红线）：助记词与私钥**不进入**本模块的任何返回值、错误对象或模块级状态。
// 这里只回答「这串输入的结构是什么」（词数 / 无效词个数 / 校验和结论）与「下一步该显示哪一面板」；
// 恢复短语原文始终留在调用方作用域，由调用方原样透传给 Chains（crypto 引擎派生）。

/** 导入/创建流程状态（只含步骤与来源标记，绝不含任何输入原文）。 */
export interface OnboardingFlowState {
  step: string;
  isAddingAdditionalWallet: boolean;
}

/** 助记词校验结论（只含码/词数/无效词个数，不回传原文）。 */
export interface OnboardingMnemonicCheck {
  code: string;
  wordCount: number;
  invalidCount: number;
  tone: string;
}

/** 导入提交落点计划。 */
export interface OnboardingImportSubmitPlan {
  action: string;
  dedupe: string;
  clearInputIds: string[];
  toastKey: string;
}

/** 导入/创建流程的三个面板步骤（顺序即用户路径）。 */
export const ONBOARDING_STEPS = Object.freeze({
  CHOICE: 'choice',
  CREATE: 'create',
  IMPORT: 'import'
});

/** 三块面板 + 两个输入 + 预算网格的固定 DOM id（外壳在 src/app，本层只给出 id，不写 DOM）。 */
export const ONBOARDING_IDS = Object.freeze({
  choicePanel: 'onboard-choice-panel',
  createPanel: 'onboard-create-panel',
  importPanel: 'onboard-import-panel',
  createName: 'onboard-create-name',
  importPhrase: 'onboard-import-phrase',
  importName: 'onboard-import-name'
});

/**
 * 导入面板的两个输入框：切换钱包成功、切换到已存在钱包、导入失败重试前都必须清空（AGENTS §4 双清）。
 * 只列 DOM id，清空动作由调用方执行。
 */
export const ONBOARDING_IMPORT_CLEAR_IDS: readonly string[] = Object.freeze([
  ONBOARDING_IDS.importPhrase,
  ONBOARDING_IDS.importName
]);

/** BIP-39 允许的词数（12 / 15 / 18 / 21 / 24）；数量不在此列一律判为「词数不正确」。 */
export const ONBOARDING_WORD_COUNTS: readonly number[] = Object.freeze([12, 15, 18, 21, 24]);

/** 应用主 Tab（隐藏/显示与导航高亮共用；不在列表里的一律回落 wallet）。 */
export const APP_TAB_VIEWS: readonly string[] = Object.freeze(['wallet', 'swap', 'perp', 'earn', 'hub']);

/** 当前 Tab 归一。 */
export function resolveAppTab(tab: unknown): string {
  return APP_TAB_VIEWS.includes(tab as string) ? tab as string : 'wallet';
}

/** 助记词校验结论码：调用方用它选择双语文案，Domain 不产出任何中文/英文句子。 */
export const ONBOARDING_MNEMONIC_CODES = Object.freeze({
  EMPTY: 'ONBOARDING_MNEMONIC_EMPTY',
  VALID: 'ONBOARDING_MNEMONIC_VALID',
  WORD_COUNT: 'ONBOARDING_MNEMONIC_WORD_COUNT',
  UNKNOWN_WORD: 'ONBOARDING_MNEMONIC_UNKNOWN_WORD',
  CHECKSUM: 'ONBOARDING_MNEMONIC_CHECKSUM'
});

/** 导入提交后的落点：切到已存在的钱包 / 新增钱包。 */
export const ONBOARDING_IMPORT_ACTIONS = Object.freeze({
  SWITCH_EXISTING: 'switch_existing',
  ADD: 'add'
});

const CHOICE: string = ONBOARDING_STEPS.CHOICE;
const CREATE: string = ONBOARDING_STEPS.CREATE;
const IMPORT: string = ONBOARDING_STEPS.IMPORT;

// 合法转换表：`<当前步骤>:<动作>`。表里没有的组合一律拒绝（抛 ONBOARDING_ILLEGAL_TRANSITION）。
const TRANSITIONS: Readonly<Record<string, { step: string; isAdding?: boolean }>> = Object.freeze({
  [`${CHOICE}:open_create`]: { step: CREATE },
  [`${CHOICE}:open_import`]: { step: IMPORT },
  // 重复打开同一面板（双击 / 追加钱包入口先置步骤）是幂等的，不视为非法。
  [`${CREATE}:open_create`]: { step: CREATE },
  [`${IMPORT}:open_import`]: { step: IMPORT },
  [`${CREATE}:back`]: { step: CHOICE },
  [`${IMPORT}:back`]: { step: CHOICE },
  [`${CREATE}:complete`]: { step: CHOICE, isAdding: false },
  [`${IMPORT}:complete`]: { step: CHOICE, isAdding: false }
});

/** 从外的动作可任意步骤进入（钱包页「添加钱包」两个入口），并显式标记「正在追加钱包」。 */
const START_ADDITIONAL: Readonly<Record<string, string>> = Object.freeze({
  start_additional_create: CREATE,
  start_additional_import: IMPORT
});

/** 新建流程状态（不包含任何助记词/私钥字段）。 */
export function createOnboardingFlowState(): OnboardingFlowState {
  return { step: CHOICE, isAddingAdditionalWallet: false };
}

function onboardingTransitionError(from: unknown, action: unknown): Error {
  const err = new Error(`Illegal onboarding transition: ${from} -> ${action}`) as Error & { code?: string; from?: unknown; action?: unknown };
  err.code = 'ONBOARDING_ILLEGAL_TRANSITION';
  err.from = from;
  err.action = action;
  return err;
}

/**
 * 纯状态机：返回**新的**状态对象，不修改入参。
 * 非法组合（例如已完成创建又收到 back、在 choice 收到 complete）直接抛错，绝不静默放行。
 */
export function transitionOnboardingFlow(state: unknown, action: unknown): OnboardingFlowState {
  const current = (state && typeof state === 'object' ? state : null) as OnboardingFlowState | null;
  const from = current ? current.step : '';
  if (![CHOICE, CREATE, IMPORT].includes(from)) throw onboardingTransitionError(String(from), String(action));
  const act = String(action || '');
  if (act === 'cancel') {
    return { step: CHOICE, isAddingAdditionalWallet: false };
  }
  if (Object.prototype.hasOwnProperty.call(START_ADDITIONAL, act)) {
    return { step: START_ADDITIONAL[act], isAddingAdditionalWallet: true };
  }
  const rule = TRANSITIONS[`${from}:${act}`];
  if (!rule) throw onboardingTransitionError(from, act);
  const isAdding = rule.isAdding === undefined ? Boolean(current!.isAddingAdditionalWallet) : rule.isAdding;
  return { step: rule.step, isAddingAdditionalWallet: isAdding };
}

/**
 * 强制复位（不是用户动作）：提交成功/失败收尾、或流程被外部关闭后回到选择面板。
 * 与 transitionOnboardingFlow 分开，避免「提交过程中用户已取消」时再走一次非法转换。
 */
export function resetOnboardingFlowState(): OnboardingFlowState {
  return createOnboardingFlowState();
}

/**
 * 流程控制器：把「当前步骤 + 是否追加钱包」封在闭包内，只暴露用户动作方法。
 * 非法动作抛 ONBOARDING_ILLEGAL_TRANSITION（是否吞掉由调用方决定）。不保存任何输入。
 */
export function createOnboardingFlow(): {
  readonly step: string;
  readonly isAddingAdditionalWallet: boolean;
  openCreate(): OnboardingFlowState;
  openImport(): OnboardingFlowState;
  back(): OnboardingFlowState;
  cancel(): OnboardingFlowState;
  startAdditional(mode: string): OnboardingFlowState;
  reset(): OnboardingFlowState;
} {
  let state = createOnboardingFlowState();
  const apply = (action: string) => { state = transitionOnboardingFlow(state, action); return state; };
  return {
    get step() { return state.step; },
    get isAddingAdditionalWallet() { return state.isAddingAdditionalWallet; },
    openCreate() { return apply('open_create'); },
    openImport() { return apply('open_import'); },
    back() { return apply('back'); },
    cancel() { return apply('cancel'); },
    startAdditional(mode: string) { return apply(mode === 'create' ? 'start_additional_create' : 'start_additional_import'); },
    reset() { state = resetOnboardingFlowState(); return state; }
  };
}

/**
 * 面板显隐计划：true = 加 `hidden`。三块面板永远互斥，避免导入面板和创建面板同时可见。
 */
export function buildOnboardingPanelPlan(step: unknown): { choiceHidden: boolean; createHidden: boolean; importHidden: boolean } {
  const s = [CHOICE, CREATE, IMPORT].includes(step as string) ? step as string : CHOICE;
  return {
    choiceHidden: s !== CHOICE,
    createHidden: s !== CREATE,
    importHidden: s !== IMPORT
  };
}

/**
 * 首屏可见性计划（对应旧 renderOnboardingVisibility 的三条分支）：
 * - 有钱包 + 正在追加：显示 onboarding、隐藏底部导航，但不重排主视图（进入前已隐藏）；
 * - 有钱包：隐藏 onboarding、显示导航，主视图按 activeTab 重排；
 * - 无钱包：显示 onboarding、隐藏导航、隐藏全部主视图并复位子面板。
 */
export function buildOnboardingVisibilityPlan({
  hasWallet = false,
  isAddingAdditionalWallet = false
}: { hasWallet?: boolean; isAddingAdditionalWallet?: boolean } = {}): {
  showOnboarding: boolean;
  showNav: boolean;
  hideAppViews: boolean;
  resetSubPanel: boolean;
  syncActiveTab: boolean;
} {
  if (hasWallet && isAddingAdditionalWallet) {
    return { showOnboarding: true, showNav: false, hideAppViews: false, resetSubPanel: false, syncActiveTab: false };
  }
  if (hasWallet) {
    return { showOnboarding: false, showNav: true, hideAppViews: false, resetSubPanel: false, syncActiveTab: true };
  }
  return { showOnboarding: true, showNav: false, hideAppViews: true, resetSubPanel: true, syncActiveTab: false };
}

/**
 * 助记词词数（不返回任何单词）：与 crypto 引擎的归一规则一致（逗号/句号/分号/换行都算分隔符）。
 */
export function countMnemonicWords(raw: unknown): number {
  if (Array.isArray(raw)) {
    return raw.map((w) => String(w === undefined || w === null ? '' : w).trim()).filter(Boolean).length;
  }
  const cleaned = String(raw === undefined || raw === null ? '' : raw)
    .replace(/[,，.。;；\n\r\t]/g, ' ')
    .trim();
  return cleaned ? cleaned.split(/\s+/).filter(Boolean).length : 0;
}

function mnemonicResultError(): Error {
  const err = new Error('ONBOARDING_MNEMONIC_RESULT_INVALID') as Error & { code?: string };
  err.code = 'ONBOARDING_MNEMONIC_RESULT_INVALID';
  return err;
}

/**
 * 把 crypto 引擎的 validateMnemonic 结果收敛成稳定结论码。
 * 只读取 `valid` / `invalidWords.length`，**不回传** `words` 或 `invalidWords` 原文（原文可能含用户输入）。
 * 优先级与引擎一致：空 → 词数 → 无效词 → 校验和。
 */
export function classifyMnemonicValidation(
  result: { valid?: unknown; words?: unknown; invalidWords?: unknown } | null,
  { wordCount = 0 }: { wordCount?: number } = {}
): OnboardingMnemonicCheck {
  if (!result || typeof result !== 'object' || typeof result.valid !== 'boolean') throw mnemonicResultError();
  let count = Number.isFinite(wordCount) ? Math.trunc(wordCount) : 0;
  if (count <= 0) count = countMnemonicWords(Array.isArray(result.words) ? result.words : '');
  if (result.valid) return { code: ONBOARDING_MNEMONIC_CODES.VALID, wordCount: count, invalidCount: 0, tone: 'ok' };
  if (count === 0) return { code: ONBOARDING_MNEMONIC_CODES.EMPTY, wordCount: 0, invalidCount: 0, tone: 'error' };
  if (!ONBOARDING_WORD_COUNTS.includes(count)) {
    return { code: ONBOARDING_MNEMONIC_CODES.WORD_COUNT, wordCount: count, invalidCount: 0, tone: 'error' };
  }
  const invalid = Array.isArray(result.invalidWords) ? result.invalidWords.length : 0;
  if (invalid > 0) {
    return { code: ONBOARDING_MNEMONIC_CODES.UNKNOWN_WORD, wordCount: count, invalidCount: invalid, tone: 'error' };
  }
  return { code: ONBOARDING_MNEMONIC_CODES.CHECKSUM, wordCount: count, invalidCount: 0, tone: 'error' };
}

/**
 * 导入提交落点计划：同助记词 → 切换到旧钱包；同地址（不同助记词派生到同一 NEAR 账户）→ 切换；
 * 都不命中 → 新增钱包。三种情况都要清空导入面板的输入框。
 * `toastKey` 是调用方文案表的键，Domain 不写句子。
 */
export function buildImportSubmitPlan({
  existingByMnemonic = false,
  existingByAddress = false
}: { existingByMnemonic?: boolean; existingByAddress?: boolean } = {}): OnboardingImportSubmitPlan {
  const clearInputIds = ONBOARDING_IMPORT_CLEAR_IDS.slice();
  if (existingByMnemonic) {
    return { action: ONBOARDING_IMPORT_ACTIONS.SWITCH_EXISTING, dedupe: 'mnemonic', clearInputIds, toastKey: 'switched_existing' };
  }
  if (existingByAddress) {
    return { action: ONBOARDING_IMPORT_ACTIONS.SWITCH_EXISTING, dedupe: 'address', clearInputIds, toastKey: 'switched_existing' };
  }
  return { action: ONBOARDING_IMPORT_ACTIONS.ADD, dedupe: '', clearInputIds, toastKey: 'imported' };
}

/**
 * 钱包移除计划：最后一个钱包禁止移除；删的是当前钱包时把 activeWalletId 交给剩余第一个。
 * 只返回 id 与判定，**不返回钱包对象**（钱包里含助记词/私钥）。
 */
export function planWalletRemoval({
  wallets = [],
  activeWalletId = null,
  walletId = ''
}: {
  wallets?: readonly Record<string, unknown>[] | null;
  activeWalletId?: unknown;
  walletId?: string;
} = {}): { allowed: boolean; reason: string; deletedActive?: boolean; nextActiveWalletId?: unknown } {
  const list = Array.isArray(wallets) ? wallets : [];
  if (list.length <= 1) return { allowed: false, reason: 'last_wallet' };
  const target = list.find((w) => w && w.id === walletId);
  if (!target) return { allowed: false, reason: 'not_found' };
  const deletedActive = activeWalletId === walletId;
  const remaining = list.filter((w) => w && w.id !== walletId);
  return {
    allowed: true,
    reason: '',
    deletedActive,
    nextActiveWalletId: deletedActive ? (remaining[0] ? remaining[0].id : null) : activeWalletId
  };
}

/**
 * 进入/切换钱包后的「表单双清」计划（AGENTS §4）：把每一块瞬时表单要清空成什么收敛成数据，
 * 只含空值/默认值，绝不含任何账户或密钥。调用方按键写回 state 与 DOM。
 */
export function buildWalletSwitchResetPlan({
  hasWallet = false,
  walletId = '',
  walletAddress = ''
}: { hasWallet?: boolean; walletId?: string; walletAddress?: string } = {}): Record<string, unknown> {
  const address = hasWallet ? String(walletAddress || '') : '';
  return {
    expandedSymbol: null,
    swap: { quoteData: null, recipientAddress: '', amountIn: '', activeOrder: null },
    resumeSwapOrder: true,
    mining: { minerAddress: address, telemetry: null, sweepQuote: null, _boundWalletId: hasWallet ? String(walletId || '') : '' },
    domValues: { 'mining-address-input': address, 'swap-recipient-input': '', 'swap-amount-in': '' },
    limit: {
      ordersActive: [],
      ordersHistory: [],
      evmAllowanceRaw: null,
      dclStorageRegistered: null,
      amountIn: '',
      targetRate: '',
      errorMsg: ''
    },
    limitFormIds: ['limit-amount-in', 'limit-target-rate'],
    limitFormDefaults: { amountIn: '', targetRate: '', errorMsg: '' },
    perp: {
      account: null,
      lastAccountSyncTs: 0,
      oneClickDepositStatus: null,
      fundingQuote: null,
      fundingQuoteError: '',
      fundingQuoting: false
    },
    perpOrderFormReset: { clearPrice: true, clearMargin: true, clearTpSl: true },
    resumePerpSnapshot: hasWallet,
    wc: { pendingProposal: null, pendingRequest: null }
  };
}

/**
 * 助记词结论码 → 双语提示（唯一一份；`t` 由调用方注入，Domain 不自己决定语言）。
 * 空/未知码返回空串，调用方自行回退到引擎错误文案。
 */
export function describeMnemonicCheck(check: { code?: unknown; wordCount?: unknown } | null, t: unknown): string {
  const tr: (zh: string, en: string) => string = typeof t === 'function' ? t as (zh: string, en: string) => string : (zh) => zh;
  const n = check ? check.wordCount : 0;
  if (!check) return '';
  if (check.code === ONBOARDING_MNEMONIC_CODES.VALID) return tr(`✓ 有效 ${n} 词助记词`, `✓ Valid ${n}-word phrase`);
  if (check.code === ONBOARDING_MNEMONIC_CODES.WORD_COUNT) {
    return tr(
      `助记词数量不正确：检测到 ${n} 个单词，应为 12 / 15 / 18 / 21 / 24 个英文单词`,
      `Invalid word count: expected 12, 15, 18, 21, or 24 words, got ${n}`
    );
  }
  if (check.code === ONBOARDING_MNEMONIC_CODES.UNKNOWN_WORD) {
    return tr('助记词包含无效单词，请核对拼写', 'Invalid recovery words found; check spelling');
  }
  if (check.code === ONBOARDING_MNEMONIC_CODES.CHECKSUM) {
    return tr('助记词校验未通过，请检查单词拼写或顺序', 'Invalid recovery phrase; check word spelling or order');
  }
  return '';
}

/**
 * 提交按钮态：提交中必须禁用并换成进行中文案；其余情况恢复原按钮文本（由调用方保存/恢复）。
 * `phase` ∈ 'create' | 'import'。
 */
export function buildOnboardingSubmitButtonPlan(phase: unknown): { disabled: boolean; labelKey: string } {
  if (phase === 'create') return { disabled: true, labelKey: 'creating' };
  if (phase === 'import') return { disabled: true, labelKey: 'importing' };
  return { disabled: false, labelKey: '' };
}

/** 提交中按钮文案（`t` 注入）；非提交态返回空串，调用方恢复原按钮文本。 */
export function describeOnboardingSubmitLabel(plan: { labelKey?: unknown } | null, t: unknown): string {
  const tr: (zh: string, en: string) => string = typeof t === 'function' ? t as (zh: string, en: string) => string : (zh) => zh;
  if (!plan || !plan.labelKey) return '';
  if (plan.labelKey === 'creating') return tr('正在创建钱包...', 'Creating wallet...');
  if (plan.labelKey === 'importing') return tr('正在导入...', 'Importing...');
  return '';
}
