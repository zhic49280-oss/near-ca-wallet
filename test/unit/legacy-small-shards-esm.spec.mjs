// 过渡期契约：已下沉到四层的 legacy 模块必须「文件不存在 + 不再发布宿主全局桥」。
// 每次迁移批次会扩大这个列表；等 legacy 目录整体删除后本文件一并删除。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

// 已迁出的模块 → 它们曾经的桥键
const MIGRATED = {
  'token-registry': 'NearCATokenRegistry',
  'crypto-engine': 'NearCACryptoEngine',
  'swap-exec-adapters': 'NearCASwapExecAdapters',
  'state-shell': 'NearCAStateShell',
  'home-shell': 'NearCAHomeShell',
  'send-receipt': 'NearCASendReceipt',
  'earn-helpers': 'NearCAEarnHelpers',
  'tx-flow-ui': 'NearCATxFlowUi',
  'token-picker': 'NearCATokenPicker',
  'near-storage': 'NearCANearStorage',
  'qr-scanner': 'NearCAQrScanner',
  'swap-state': 'NearCASwapState',
  'swap-orders': 'NearCASwapOrders',
  'chain-contracts': 'NearCAContractsMjs',
  'earn': 'NearCAEarn',
  'near-keys': 'NearCANearKeys',
  'balance-sync': 'NearCABalanceSync',
  'navigation': 'NearCANavigation',
  // mining-pro 从未发布宿主全局桥（旧入口只经 core-host.getMining() 返回），仅删除文件。
  'mining-pro': null
};

// 已拆除的 legacy surface：装配已上提到 store / Chains 宿主，文件本身必须消失。
const REMOVED_SURFACES = ['hub', 'earn', 'contracts'];

describe('legacy 模块下沉契约', () => {
  it('已下沉模块的 legacy 文件必须已删除', () => {
    for (const name of Object.keys(MIGRATED)) {
      const file = path.join(ROOT, 'src/app/legacy/modules', `${name}.mjs`);
      expect(fs.existsSync(file), `${name}.mjs 应已迁出并删除`).toBe(false);
    }
  });

  it('已拆除的 legacy surface 文件必须不存在', () => {
    for (const name of REMOVED_SURFACES) {
      expect(fs.existsSync(path.join(ROOT, 'src/app/legacy/surface', `${name}.mjs`)), `${name}.mjs 应已拆除`).toBe(false);
    }
  });

  it('已下沉模块不再向宿主发布全局桥', async () => {
    await import('../../src/app/legacy/boot-surface.mjs');
    for (const [name, key] of Object.entries(MIGRATED)) {
      if (!key) continue;
      expect(globalThis[key], `${name} 不应再发布 ${key}`).toBeUndefined();
    }
  });

  it('迁移目标文件可被真实 ESM 导入', async () => {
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
    }
  });
});
