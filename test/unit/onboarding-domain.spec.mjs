// Domain · onboarding 纯流程与助记词结构分类（真调用断言）。
// 关键红线：助记词 / 私钥不得出现在 Domain 的任何返回值、错误对象或模块级状态里。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { findSecretLeaks } from '../../src/domain/wallet/secret-scan.mjs';
import * as onboarding from '../../src/domain/wallet/onboarding.mjs';

// 用构建后的 infra 包（与浏览器同一份 crypto 引擎 + 完整 BIP-39 词库），
// 直接 import ESM 源时 Node 端词库可能未加载，会把合法助记词误判为校验和失败。
const require = createRequire(import.meta.url);
const validateMnemonic = require('../../src/app-bundle.js').infra.crypto.validateMnemonic;

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const BAD_CHECKSUM = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon';
const UNKNOWN_WORD = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon zzzzone';

const CODES = onboarding.ONBOARDING_MNEMONIC_CODES;
const zh = (z) => z;
const en = (_z, e) => e;

function classify(raw) {
  return onboarding.classifyMnemonicValidation(validateMnemonic(raw), { wordCount: onboarding.countMnemonicWords(raw) });
}

describe('onboarding · 助记词校验分类（真实 crypto 引擎）', () => {
  it('合法 12 词 → VALID，词数 12', () => {
    const check = classify(MNEMONIC);
    expect(check.code).toBe(CODES.VALID);
    expect(check.wordCount).toBe(12);
    expect(check.tone).toBe('ok');
  });

  it('少词（3 词）→ WORD_COUNT，且带检测到的词数', () => {
    const check = classify('abandon abandon about');
    expect(check.code).toBe(CODES.WORD_COUNT);
    expect(check.wordCount).toBe(3);
    expect(check.tone).toBe('error');
  });

  it('12 个 abandon（校验和错误）→ CHECKSUM', () => {
    const check = classify(BAD_CHECKSUM);
    expect(check.code).toBe(CODES.CHECKSUM);
    expect(check.wordCount).toBe(12);
  });

  it('含词表外单词 → UNKNOWN_WORD（只给个数，不回传原词）', () => {
    const check = classify(UNKNOWN_WORD);
    expect(check.code).toBe(CODES.UNKNOWN_WORD);
    expect(check.invalidCount).toBe(1);
    expect(JSON.stringify(check)).not.toContain('zzzone');
  });

  it('全大写输入由引擎归一后仍判 VALID', () => {
    const check = classify(MNEMONIC.toUpperCase());
    expect(check.code).toBe(CODES.VALID);
    expect(check.wordCount).toBe(12);
  });

  it('空输入 → EMPTY；词数分隔符（逗号/换行）与引擎一致', () => {
    expect(classify('   ').code).toBe(CODES.EMPTY);
    expect(onboarding.countMnemonicWords('abandon,abandon;about')).toBe(3);
    expect(onboarding.countMnemonicWords('abandon\nabandon\tabout')).toBe(3);
    expect(onboarding.countMnemonicWords('')).toBe(0);
  });

  it('结果对象不是对象 / 缺 valid 时 fail-closed', () => {
    expect(() => onboarding.classifyMnemonicValidation(null)).toThrow(/ONBOARDING_MNEMONIC_RESULT_INVALID/);
    expect(() => onboarding.classifyMnemonicValidation({ words: [] })).toThrow(/ONBOARDING_MNEMONIC_RESULT_INVALID/);
  });

  it('双语提示按注入的 t 取值（中/英各一份）', () => {
    const check = classify(MNEMONIC);
    expect(onboarding.describeMnemonicCheck(check, zh)).toContain('有效 12 词助记词');
    expect(onboarding.describeMnemonicCheck(check, en)).toBe('✓ Valid 12-word phrase');
    const short = classify('abandon abandon');
    expect(onboarding.describeMnemonicCheck(short, zh)).toContain('检测到 2 个单词');
    expect(onboarding.describeMnemonicCheck(short, en)).toContain('got 2');
    expect(onboarding.describeMnemonicCheck(classify(BAD_CHECKSUM), zh)).toContain('校验未通过');
    expect(onboarding.describeMnemonicCheck(classify(UNKNOWN_WORD), zh)).toContain('无效单词');
    expect(onboarding.describeMnemonicCheck({ code: CODES.EMPTY }, zh)).toBe('');
  });
});

describe('onboarding · 流程状态机', () => {
  it('选择 → 创建 → 返回 → 导入，步骤与追加标记正确', () => {
    let state = onboarding.createOnboardingFlowState();
    expect(state).toEqual({ step: 'choice', isAddingAdditionalWallet: false });
    state = onboarding.transitionOnboardingFlow(state, 'open_create');
    expect(state.step).toBe('create');
    state = onboarding.transitionOnboardingFlow(state, 'back');
    expect(state.step).toBe('choice');
    state = onboarding.transitionOnboardingFlow(state, 'open_import');
    expect(state.step).toBe('import');
    state = onboarding.transitionOnboardingFlow(state, 'complete');
    expect(state).toEqual({ step: 'choice', isAddingAdditionalWallet: false });
  });

  it('追加钱包入口任意步骤进入并标记 isAdding，取消后清标记', () => {
    let state = onboarding.createOnboardingFlowState();
    state = onboarding.transitionOnboardingFlow(state, 'start_additional_create');
    expect(state).toEqual({ step: 'create', isAddingAdditionalWallet: true });
    state = onboarding.transitionOnboardingFlow(state, 'cancel');
    expect(state).toEqual({ step: 'choice', isAddingAdditionalWallet: false });
    state = onboarding.transitionOnboardingFlow(state, 'start_additional_import');
    expect(state).toEqual({ step: 'import', isAddingAdditionalWallet: true });
  });

  it('非法转换一律抛 ONBOARDING_ILLEGAL_TRANSITION（带 from/action）', () => {
    const choice = onboarding.createOnboardingFlowState();
    const illegal = [
      [choice, 'complete'],
      [choice, 'back'],
      [onboarding.transitionOnboardingFlow(choice, 'open_create'), 'open_import'],
      [{ step: 'nope', isAddingAdditionalWallet: false }, 'open_create'],
      [choice, 'not_an_action']
    ];
    for (const [state, action] of illegal) {
      let err = null;
      try {
        onboarding.transitionOnboardingFlow(state, action);
      } catch (e) {
        err = e;
      }
      expect(err).toBeTruthy();
      expect(err.code).toBe('ONBOARDING_ILLEGAL_TRANSITION');
      expect(err.action).toBe(action);
    }
  });

  it('重复打开同一面板是幂等的（双击不报错）', () => {
    const create = onboarding.transitionOnboardingFlow(onboarding.createOnboardingFlowState(), 'open_create');
    expect(onboarding.transitionOnboardingFlow(create, 'open_create').step).toBe('create');
  });

  it('控制器封装状态：动作推进、reset 复位、getter 只读', () => {
    const flow = onboarding.createOnboardingFlow();
    expect(flow.step).toBe('choice');
    flow.startAdditional('import');
    expect(flow.step).toBe('import');
    expect(flow.isAddingAdditionalWallet).toBe(true);
    flow.reset();
    expect(flow.step).toBe('choice');
    expect(flow.isAddingAdditionalWallet).toBe(false);
    flow.openCreate();
    let err = null;
    try { flow.openImport(); } catch (e) { err = e; }
    expect(err && err.code).toBe('ONBOARDING_ILLEGAL_TRANSITION');
  });
});

describe('onboarding · 面板 / 首屏可见性 / 导入落点', () => {
  it('三块面板永远互斥', () => {
    for (const step of ['choice', 'create', 'import', 'bogus']) {
      const plan = onboarding.buildOnboardingPanelPlan(step);
      const hiddenCount = [plan.choiceHidden, plan.createHidden, plan.importHidden].filter(Boolean).length;
      expect(hiddenCount).toBe(2);
    }
    expect(onboarding.buildOnboardingPanelPlan('import')).toEqual({ choiceHidden: true, createHidden: true, importHidden: false });
  });

  it('首屏可见性三条分支与旧实现一致', () => {
    expect(onboarding.buildOnboardingVisibilityPlan({ hasWallet: true, isAddingAdditionalWallet: true })).toEqual({
      showOnboarding: true, showNav: false, hideAppViews: false, resetSubPanel: false, syncActiveTab: false
    });
    expect(onboarding.buildOnboardingVisibilityPlan({ hasWallet: true })).toEqual({
      showOnboarding: false, showNav: true, hideAppViews: false, resetSubPanel: false, syncActiveTab: true
    });
    expect(onboarding.buildOnboardingVisibilityPlan({ hasWallet: false })).toEqual({
      showOnboarding: true, showNav: false, hideAppViews: true, resetSubPanel: true, syncActiveTab: false
    });
  });

  it('导入落点：同助记词/同地址切旧钱包，其余新增；三种都清空两个输入框', () => {
    const byMnemonic = onboarding.buildImportSubmitPlan({ existingByMnemonic: true });
    expect(byMnemonic).toEqual({
      action: 'switch_existing',
      dedupe: 'mnemonic',
      clearInputIds: ['onboard-import-phrase', 'onboard-import-name'],
      toastKey: 'switched_existing'
    });
    expect(onboarding.buildImportSubmitPlan({ existingByAddress: true })).toMatchObject({ action: 'switch_existing', dedupe: 'address' });
    const added = onboarding.buildImportSubmitPlan({});
    expect(added.action).toBe('add');
    expect(added.clearInputIds).toEqual(['onboard-import-phrase', 'onboard-import-name']);
    expect(added.toastKey).toBe('imported');
  });

  it('提交按钮态：创建/导入各自动作，非提交态恢复可用', () => {
    expect(onboarding.buildOnboardingSubmitButtonPlan('create')).toEqual({ disabled: true, labelKey: 'creating' });
    expect(onboarding.buildOnboardingSubmitButtonPlan('import')).toEqual({ disabled: true, labelKey: 'importing' });
    expect(onboarding.buildOnboardingSubmitButtonPlan('')).toEqual({ disabled: false, labelKey: '' });
    expect(onboarding.describeOnboardingSubmitLabel({ labelKey: 'creating' }, zh)).toBe('正在创建钱包...');
    expect(onboarding.describeOnboardingSubmitLabel({ labelKey: 'importing' }, en)).toBe('Importing...');
    expect(onboarding.describeOnboardingSubmitLabel({ labelKey: '' }, zh)).toBe('');
  });

  it('App Tab 归一（不在白名单回落 wallet）', () => {
    expect(onboarding.resolveAppTab('perp')).toBe('perp');
    expect(onboarding.resolveAppTab('nope')).toBe('wallet');
    expect(onboarding.resolveAppTab(undefined)).toBe('wallet');
  });
});

describe('onboarding · 钱包双清与移除计划', () => {
  it('切换钱包清理计划：金额/委托价/收款地址全部清空，输入框回填新钱包地址', () => {
    const plan = onboarding.buildWalletSwitchResetPlan({ hasWallet: true, walletId: 'w2', walletAddress: 'prl2addr' });
    expect(plan.swap).toEqual({ quoteData: null, recipientAddress: '', amountIn: '', activeOrder: null });
    expect(plan.limit.amountIn).toBe('');
    expect(plan.limit.targetRate).toBe('');
    expect(plan.limitFormDefaults).toEqual({ amountIn: '', targetRate: '', errorMsg: '' });
    expect(plan.perp.fundingQuote).toBeNull();
    expect(plan.perpOrderFormReset).toEqual({ clearPrice: true, clearMargin: true, clearTpSl: true });
    expect(plan.domValues).toEqual({
      'mining-address-input': 'prl2addr',
      'swap-recipient-input': '',
      'swap-amount-in': ''
    });
    expect(plan.mining).toEqual({ minerAddress: 'prl2addr', telemetry: null, sweepQuote: null, _boundWalletId: 'w2' });
  });

  it('无钱包时清理计划不留下别人的地址', () => {
    const plan = onboarding.buildWalletSwitchResetPlan({ hasWallet: false });
    expect(plan.mining.minerAddress).toBe('');
    expect(plan.mining._boundWalletId).toBe('');
    expect(plan.domValues['mining-address-input']).toBe('');
    expect(plan.resumePerpSnapshot).toBe(false);
  });

  it('钱包移除：最后一个禁止；删当前钱包换到剩余第一个；删非当前保留 active', () => {
    const wallets = [{ id: 'w1' }, { id: 'w2' }];
    expect(onboarding.planWalletRemoval({ wallets: [{ id: 'w1' }], activeWalletId: 'w1', walletId: 'w1' })).toEqual({ allowed: false, reason: 'last_wallet' });
    expect(onboarding.planWalletRemoval({ wallets, activeWalletId: 'w1', walletId: 'nope' })).toEqual({ allowed: false, reason: 'not_found' });
    expect(onboarding.planWalletRemoval({ wallets, activeWalletId: 'w1', walletId: 'w1' })).toEqual({
      allowed: true, reason: '', deletedActive: true, nextActiveWalletId: 'w2'
    });
    expect(onboarding.planWalletRemoval({ wallets, activeWalletId: 'w2', walletId: 'w1' })).toEqual({
      allowed: true, reason: '', deletedActive: false, nextActiveWalletId: 'w2'
    });
  });
});

describe('onboarding · 安全边界：Domain 不存也不返回助记词/私钥', () => {
  it('所有接受助记词的函数，返回值序列化后不含助记词原文/任一单词', () => {
    const words = MNEMONIC.split(' ');
    const results = {
      classifyValid: onboarding.classifyMnemonicValidation(validateMnemonic(MNEMONIC), { wordCount: 12 }),
      classifyUpper: onboarding.classifyMnemonicValidation(validateMnemonic(MNEMONIC.toUpperCase()), { wordCount: 12 }),
      classifyUnknown: onboarding.classifyMnemonicValidation(validateMnemonic(UNKNOWN_WORD), { wordCount: 12 }),
      count: { n: onboarding.countMnemonicWords(MNEMONIC) },
      text: { s: onboarding.describeMnemonicCheck(onboarding.classifyMnemonicValidation(validateMnemonic(MNEMONIC), { wordCount: 12 }), zh) },
      submit: onboarding.buildImportSubmitPlan({ existingByMnemonic: true }),
      reset: onboarding.buildWalletSwitchResetPlan({ hasWallet: true, walletId: 'w', walletAddress: 'addr' }),
      removal: onboarding.planWalletRemoval({ wallets: [{ id: 'a' }, { id: 'b' }], activeWalletId: 'a', walletId: 'a' })
    };
    for (const [name, value] of Object.entries(results)) {
      const serialized = JSON.stringify(value);
      for (const w of words) expect(serialized, `${name} leaks "${w}"`).not.toContain(w);
      expect(findSecretLeaks(value), `${name} 被 secret-scan 判为泄漏`).toEqual([]);
    }
  });

  it('返回对象只含白名单字段（不含 mnemonic / privateKey / seed）', () => {
    const check = onboarding.classifyMnemonicValidation(validateMnemonic(UNKNOWN_WORD), { wordCount: 12 });
    expect(Object.keys(check).sort()).toEqual(['code', 'invalidCount', 'tone', 'wordCount']);
    const plan = onboarding.buildWalletSwitchResetPlan({ hasWallet: true, walletId: 'w', walletAddress: 'addr' });
    const keys = Object.keys(plan).join(',');
    expect(keys).not.toMatch(/mnemonic|private|seed|secret/i);
    expect(JSON.stringify(plan)).not.toMatch(/mnemonic|privateKey|seed/i);
  });

  it('错误对象里也不带输入原文', () => {
    try {
      onboarding.classifyMnemonicValidation({ valid: 'yes', words: MNEMONIC.split(' ') });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e.code).toBe('ONBOARDING_MNEMONIC_RESULT_INVALID');
      expect(JSON.stringify({ ...e, message: e.message })).not.toContain('abandon');
    }
  });

  it('模块级没有可变状态：连续两次调用结果只取决于入参', () => {
    const a = classify(MNEMONIC);
    classify(BAD_CHECKSUM);
    expect(classify(MNEMONIC)).toEqual(a);
    expect(onboarding.createOnboardingFlowState()).toEqual({ step: 'choice', isAddingAdditionalWallet: false });
  });
});
