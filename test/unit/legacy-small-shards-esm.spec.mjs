// 四层迁移契约：已下沉到四层的 legacy 模块文件必须不存在，且对应目标 ESM 模块可正常导入。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

const MIGRATED_MODULES = [
  'token-registry',
  'crypto-engine',
  'swap-exec-adapters',
  'state-shell',
  'home-shell',
  'send-receipt',
  'earn-helpers',
  'tx-flow-ui',
  'token-picker',
  'near-storage',
  'qr-scanner',
  'swap-state',
  'swap-orders',
  'chain-contracts',
  'earn',
  'near-keys',
  'balance-sync',
  'navigation',
  'mining-pro'
];

// 已拆除的 legacy surface：装配已上提到 store / Chains 宿主，文件本身必须消失。
const REMOVED_SURFACES = ['hub', 'earn', 'contracts'];

describe('legacy 模块下沉契约', () => {
  it('已下沉模块的 legacy 文件必须已删除', () => {
    for (const name of MIGRATED_MODULES) {
      const file = path.join(ROOT, 'src/app/legacy/modules', `${name}.mjs`);
      expect(fs.existsSync(file), `${name}.mjs 应已迁出并删除`).toBe(false);
    }
  });

  it('已拆除的 legacy surface 文件必须不存在', () => {
    for (const name of REMOVED_SURFACES) {
      expect(fs.existsSync(path.join(ROOT, 'src/app/legacy/surface', `${name}.mjs`)), `${name}.mjs 应已拆除`).toBe(false);
    }
    expect(fs.existsSync(path.join(ROOT, 'src/app/legacy'))).toBe(false);
  });

  it('组合根可正常导入装配', async () => {
    const comp = await import('../../src/app/composition/index.mjs');
    expect(comp && typeof comp === 'object').toBe(true);
  });

  it('迁移目标文件可被真实 ESM 导入且导出非空', async () => {
    const targets = [
      '../../src/infra/tokens/index.mjs',
      '../../src/infra/crypto/surface.mjs',
      '../../src/domain/swap/exec-adapters.mjs',
      '../../src/app/store/state-shell.mjs',
      '../../src/app/store/home-shell.mjs',
      '../../src/domain/send/receipt.mjs',
      '../../src/domain/earn/ui-helpers.mjs',
      '../../src/domain/wallet/tx-flow/ui-controller.mjs',
      '../../src/domain/tokens/picker.mjs',
      '../../src/chains/near/storage.mjs',
      '../../src/infra/qr/scanner.mjs',
      '../../src/app/store/swap-state.mjs',
      '../../src/app/store/swap-orders.mjs',
      '../../src/domain/swap/orders.mjs',
      '../../src/chains/shared/contracts.mjs',
      '../../src/app/store/earn.mjs',
      '../../src/app/store/near-keys.mjs',
      '../../src/app/store/balance-sync.mjs',
      '../../src/app/store/navigation.mjs',
      '../../src/domain/mining/index.mjs'
    ];
    for (const rel of targets) {
      const mod = await import(rel);
      expect(mod && typeof mod === 'object', `${rel} 应可导入`).toBe(true);
      expect(Object.keys(mod).length, `${rel} 应有导出`).toBeGreaterThan(0);
    }
  });
});
