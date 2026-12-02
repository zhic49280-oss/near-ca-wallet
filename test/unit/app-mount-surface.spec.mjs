// UI · Preact 挂载面契约（真实 import main.jsx，替代原先「读 main.jsx 源码找 export function」）。
//
// 旧分片只通过 NearCAFramework.<mountXxx> 取用这些挂载函数，因此两件事都必须真实成立：
//   1) main.jsx 有对应命名导出（模块层契约）；
//   2) 默认导出的 NearCAFramework 命名空间上也能取到同一个函数（旧层运行时路径）。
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

describe('NearCAFramework 挂载面', () => {
  it('每个 mount* 既是 main.jsx 命名导出，也挂在 NearCAFramework 命名空间上', () => {
    const framework = main.default;
    expect(framework).toBeTruthy();
    for (const helper of EXPECTED_HELPERS) {
      expect(typeof main[helper], `main.jsx 缺少命名导出 ${helper}`).toBe('function');
      expect(typeof framework[helper], `NearCAFramework 未暴露 ${helper}`).toBe('function');
      expect(framework[helper]).toBe(main[helper]);
    }
  });

  it('容器缺失时挂载函数返回 false，不抛错（旧层用返回值决定是否回退）', () => {
    for (const helper of EXPECTED_HELPERS) {
      expect(main[helper](null), `${helper}(null) must return false`).toBe(false);
      expect(main[helper](undefined), `${helper}(undefined) must return false`).toBe(false);
    }
  });
});
