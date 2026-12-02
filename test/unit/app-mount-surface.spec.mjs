// UI · Preact 挂载面契约（真实 import main.jsx，直接断言命名导出）。
import { describe, expect, it } from 'vitest';
import * as main from '../../src/app/main.jsx';

const EXPECTED_HELPERS = [
  'mountOnboardSeedGrid',
  'mountTokenDetailIcon',
  'mountTokenDetailChains',
  'mountTokenDetailEarnList',
  'mountTokenPickerPills',
  'mountAssetList',
  'mountTokenPicker',
  'mountLimitOrdersPanel',
  'mountEarnPoolsPanel',
  'mountPerpOverview'
];

describe('main.jsx Preact 挂载面', () => {
  it('每个 mount* 以及核心运行时辅助均作为 main.jsx 命名导出暴露', () => {
    for (const helper of EXPECTED_HELPERS) {
      expect(typeof main[helper], `main.jsx 缺少命名导出 ${helper}`).toBe('function');
    }
    expect(typeof main.mountAppRoot).toBe('function');
    expect(typeof main.notifyFrameworkState).toBe('function');
    expect(main.perpFavorites && typeof main.perpFavorites).toBe('object');
  });

  it('容器缺失时挂载函数返回 false，不抛错', () => {
    for (const helper of EXPECTED_HELPERS) {
      expect(main[helper](null), `${helper}(null) must return false`).toBe(false);
      expect(main[helper](undefined), `${helper}(undefined) must return false`).toBe(false);
    }
  });
});
