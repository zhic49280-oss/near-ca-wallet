'use strict';
/**
 * Bundles src/infra/index.mjs into src/infra.js (IIFE, global `NearCAInfra`, also CommonJS-exported for Node tests).
 * Generated file: edit src/infra/*.mjs, never src/infra.js. Run via `npm run build`.
 */
const path = require('path');
const esbuild = require('esbuild');

const ROOT_DIR = path.resolve(__dirname, '..');

esbuild.buildSync({
  entryPoints: [path.join(ROOT_DIR, 'src', 'infra', 'index.mjs')],
  outfile: path.join(ROOT_DIR, 'src', 'infra.js'),
  bundle: true,
  format: 'iife',
  globalName: 'NearCAInfra',
  // es2020：Infra 的密码学模块使用 BigInt（secp256k1/ed25519/BIP-32），ES2019 目标会刷满
  // 「bigint literal 不可用」的告警。运行环境本就要求支持 BigInt（旧 crypto-engine 同款）。
  target: 'es2020',
  banner: { js: '// GENERATED FILE: bundled by scripts/build-infra.js from src/infra/*.mjs. Edit the sources, then run npm run build.' },
  footer: {
    js: "if (typeof globalThis !== 'undefined') globalThis.NearCAInfra = NearCAInfra;\nif (typeof module !== 'undefined' && module.exports) module.exports = NearCAInfra;"
  },
  legalComments: 'none'
});
console.log('Bundled src/infra.js from src/infra/');