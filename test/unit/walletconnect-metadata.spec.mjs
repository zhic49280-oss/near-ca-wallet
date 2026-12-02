// WalletConnect 钱包元数据：DApp 看到的钱包名称与图标必须是真实、可访问的自家 Logo。
// 历史问题：icons 曾指向 near.org/favicon.ico，DApp 加载失败后退化成文字图标。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..', '..');

// 与旧测试一致的加载顺序（这些模块依次挂到 globalThis 上）
require('../../src/app-bundle.js').crypto;
require('../../src/app-bundle.js').tokens;
require('../../src/app-bundle.js').intents;
require('../../src/app-bundle.js').contracts;
require('../../src/app-bundle.js').limitOrders;
require('../../src/app/legacy/modules/mining-pro.mjs');
require('../../src/app/legacy/surface/hyperliquid.mjs');
require('../../src/app-bundle.js').state;
require('../../src/app/legacy/modules/dapp-browser-api.mjs');
const ui = require('../../src/app-bundle.js').ui;

describe('WalletConnect 钱包元数据', () => {
  const meta = ui.resolveWcMetadata();

  it('钱包名称是 Nexus Wallet', () => {
    expect(meta.name).toBe('Nexus Wallet');
  });

  it('至少提供一个图标，且全部是 https 的 PNG（.ico 或 http 在多数 DApp 中会退化成文字图标）', () => {
    expect(meta.icons.length).toBeGreaterThan(0);
    for (const url of meta.icons) {
      expect(url).toMatch(/^https:\/\/.+\.png$/i);
    }
  });

  it('图标不再指向别人的网站（near.org）', () => {
    for (const url of meta.icons) {
      expect(new URL(url).hostname).not.toMatch(/near\.org$/i);
    }
  });

  it('图标指向本仓库 assets 里真实存在的 Logo 文件', () => {
    for (const url of meta.icons) {
      const file = path.basename(new URL(url).pathname);
      expect(fs.existsSync(path.join(ROOT, 'assets', file))).toBe(true);
    }
  });
});
