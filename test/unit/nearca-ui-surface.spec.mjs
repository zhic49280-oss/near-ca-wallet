// 真实行为测试：UI 组合根导出面在迁移前后逐项不变（ESM 导出 + app-bundle.js 表面）。
// 基线 fixture 由迁移前快照生成（键顺序 + 每项 typeof）。
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { NearCAUI as esmUi, globalHandlers as esmHandlers } from '../../src/app/composition/nearca-ui.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures/nearca-ui-surface.json'), 'utf8'));

describe('UI 组合根导出面（迁移前快照对照）', () => {
  const ui = require(path.join(ROOT, 'src/app-bundle.js')).ui;

  // 000-core 在模块求值后用一个微任务挂上 toUserFriendlyError（迁移前后同样行为），
  // 静态出口面基线只记录对象字面量里的键；该动态键在下面单独断言。
  const DYNAMIC_KEYS = ['toUserFriendlyError'];

  it('键集合与顺序逐项一致（deepEqual）', () => {
    expect(Object.keys(ui).filter((key) => !DYNAMIC_KEYS.includes(key))).toEqual(baseline.keys);
    expect(Object.keys(esmUi).filter((key) => !DYNAMIC_KEYS.includes(key))).toEqual(baseline.keys);
  });

  it('000-core 的异步挂载键仍然存在（迁移未打断）', () => {
    for (const key of DYNAMIC_KEYS) expect(typeof ui[key]).toBe('function');
  });

  it('每个键的 typeof 与迁移前一致（常量 / 函数不串型）', () => {
    const drifted = baseline.keys.filter((key) => typeof ui[key] !== baseline.types[key]);
    expect(drifted).toEqual([]);
    const esmDrifted = baseline.keys.filter((key) => typeof esmUi[key] !== baseline.types[key]);
    expect(esmDrifted).toEqual([]);
  });

  it('globalHandlers 仍然逐个挂到 globalThis 且 ESM 导出完整（数量与名字一致）', () => {
    const onGlobal = baseline.globalHandlerNames.filter((name) => typeof globalThis[name] === 'function');
    expect(onGlobal).toEqual(baseline.globalHandlerNames);
    const esmHandlerNames = baseline.globalHandlerNames.filter((name) => name !== '__NEARCA_SWAP_QR__');
    const inEsm = esmHandlerNames.filter((name) => typeof esmHandlers[name] === 'function');
    expect(inEsm).toEqual(esmHandlerNames);
  });

  it('ESM 命名导出与 bundle.ui 暴露一致的常量与方法', () => {
    expect(typeof esmUi.APP_LOCK_TIMEOUT_MS).toBe(baseline.types.APP_LOCK_TIMEOUT_MS);
    expect(typeof ui.APP_LOCK_TIMEOUT_MS).toBe(baseline.types.APP_LOCK_TIMEOUT_MS);
    expect(esmUi.APP_LOCK_TIMEOUT_MS).toBe(ui.APP_LOCK_TIMEOUT_MS);
  });
});
