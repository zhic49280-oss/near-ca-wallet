'use strict';

const {
  test,
  assert,
  fs,
  path,
  ROOT_DIR,
  cryptoEngine,
  chainContracts,
  nearIntents
} = require('./helpers.js');

test('Phase 1.1: Address checksum helper rejects bad EIP-55 & Pearl addresses and 080-send uses checkChainAddressValid', async () => {
  const badEvm = '0xAb5801a7D398351b8bE11C439e05C5B3259aeC9b'; // last char flipped from B to b
  const evmCheck = cryptoEngine.validateChainAddress('evm', badEvm);
  assert.equal(evmCheck.valid, false);
  assert.ok(evmCheck.error);

  const badPearl = 'prl1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq';
  const prlCheck = cryptoEngine.validateChainAddress('prl', badPearl);
  assert.equal(prlCheck.valid, false);

  const sendPart = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/080-send.part.js'), 'utf8');
  assert.ok(sendPart.includes('function checkChainAddressValid('));
  // Ensure no direct truthy check on validateChainAddress(...) remains
  const directBoolMatches = sendPart.match(/crypto\.validateChainAddress\([^)]*\)\s*[)&|]/g) || [];
  assert.equal(directBoolMatches.length, 0, 'Must not treat validateChainAddress() object return value as boolean');
  assert.ok(sendPart.includes("avail === null || avail === undefined"), 'Must guard null balance while syncing');

  // Arc 原生/预编译地址判定已迁入 Chains（src/chains/evm/erc20.mjs）：旧分片不再自带常量，
  // 因此这里改成调用唯一实现（不读源码找文字，见 AGENTS §10.2）。
  const arcErc20 = await import('../src/chains/evm/erc20.mjs');
  assert.equal(arcErc20.isNativeEvmToken(arcErc20.ARC_USDC_PRECOMPILE), true, 'executeEvmTransfer must recognize Arc native precompile');
  assert.equal(arcErc20.isNativeEvmToken('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'), false);
});

test('Phase 1.2: Security lock uses device-native auth without PIN/Vault fallback and degrades gracefully when unavailable', () => {
  const secPart = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/010-security.part.js'), 'utf8');
  assert.ok(!secPart.includes('hasConfiguredWalletPin'), 'PIN must be completely removed');
  assert.ok(!secPart.includes('isWalletVaultLocked'), 'Vault lock must be completely removed');
  assert.ok(secPart.includes('hintEnableDeviceLock()'), 'Must hint user to enable device lock when biometrics unavailable');
});

test('Phase 1.3: EVM MPC 签名在故障切换之外，且支持 yParity ^ 1 复原与 USDT 归零授权', async () => {
  // 实现已迁入 Chains/Domain：用真实签名与真实 approve 计划钉住这两条安全语义（不读源码找文字）。
  const ethers = require('../ethers.umd.min.js');
  const { createMpcEvmSigner, sendEvmTransfer } = require('../src/chains/evm/transfer.mjs');
  const { planEvmApproval } = require('../src/chains/evm/call.mjs');
  const pk = '0x4646464646464646464646464646464646464646464646464646464646464646';
  const signerAddress = '0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F';
  const recipient = '0x3535353535353535353535353535353535353535';
  const gwei = 1000000000n;
  const signingKey = new ethers.SigningKey(pk);
  const signer = createMpcEvmSigner({
    ethers,
    address: signerAddress,
    signDigest: async (digest) => {
      const sig = signingKey.sign(digest);
      // NEAR MPC 的 recovery_id 可能是反向 parity；签名器必须尝试 yParity ^ 1 后仍能复原发送地址。
      return { r: sig.r, s: sig.s, yParity: sig.yParity ^ 1 };
    }
  });
  let rawTx = null;
  const provider = {
    async getTransactionCount() { return 0; },
    async getFeeData() { return { maxFeePerGas: 20n * gwei, maxPriorityFeePerGas: 1n * gwei }; },
    async estimateGas() { return 21000n; },
    async broadcastTransaction(raw) {
      rawTx = raw;
      return { hash: ethers.keccak256(raw) };
    }
  };
  const out = await sendEvmTransfer({
    ethers,
    chainKey: 'eth',
    chainId: 1,
    fromAddress: signerAddress,
    to: recipient,
    value: '1',
    signer,
    runWithProvider: async (task) => task(provider),
    getReceipt: async () => ({ status: '0x1', blockNumber: '0x1' })
  });
  assert.ok(rawTx, 'yParity 反向时也必须成功广播');
  assert.equal(ethers.Transaction.from(rawTx).from, signerAddress);
  assert.equal(out.txHash, ethers.keccak256(rawTx));

  const usdt = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
  const spender = '0x1111111111111111111111111111111111111111';
  const plan = planEvmApproval({ ethers, tokenAddress: usdt, spender, amountRaw: '100', currentAllowance: 5n });
  assert.deepEqual(plan.steps.map((step) => step.purpose), ['approve-reset', 'approve'], 'USDT 非 0 额度必须先归零');
  assert.ok(plan.steps[0].data.endsWith('0'.repeat(64)), '归零授权的 amount 必须是 0');
  assert.equal(plan.steps[1].data.slice(-64), (100n).toString(16).padStart(64, '0'), '最终授权 amount 必须是 100');
});

test('Phase 1.4: NEAR key rotation verifies new key on-chain before DeleteKey and preserves legacy EVM/SOL mnemonics', async () => {
  // 行为断言（替代旧的源码字符串查找）：新密钥要经过多轮 RPC 轮询确认可见，之后才允许删旧密钥。
  const { pathToFileURL } = require('node:url');
  const nearKeysChain = await import(pathToFileURL(path.join(ROOT_DIR, 'src/chains/near/keys.mjs')).href);
  let verifyCalls = 0;
  const verified = await nearKeysChain.waitForNearAccessKeyVisible({
    rpcPost: async (payload) => {
      verifyCalls += 1;
      return verifyCalls >= 3 ? { jsonrpc: '2.0', id: payload.id, result: { permission: 'FullAccess' } } : { result: null };
    },
    accountId: 'alice.near',
    publicKeyStr: 'ed25519:3D4YudUahN1nawWogh8pAKSj92s7UbwLLAt1bGDT1Fy7',
    attempts: 5,
    delayMs: 0,
    sleep: async () => {}
  });
  assert.equal(verified.visible, true, 'Must verify new key on-chain before DeleteKey');
  assert.equal(verified.attempts, 3, 'Verification must poll until the new key is visible');

  const nearKeysUi = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/180-near-keys.part.js'), 'utf8');
  assert.ok(nearKeysUi.includes('legacyEvmMnemonic'));
  assert.ok(nearKeysUi.includes('legacySolMnemonic'));
  assert.ok(nearKeysUi.includes('if (savedOk === false)'), 'Must alert user if saveWallets fails after rotation');
});

test('Phase 1.5: WalletConnect enforces session wallet match, advances request queue on reject/error, and validates chain switch', () => {
  const wcPart = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/230-walletconnect.part.js'), 'utf8');
  // 4100「账户不一致」等码→文案已迁到 UI 文案层（真实行为见 test/unit/walletconnect-request-text.spec.mjs）。
  const wcText = fs.readFileSync(path.join(ROOT_DIR, 'src/app/components/WalletConnectPanelText.jsx'), 'utf8');
  assert.ok(wcPart.includes('_wcSessionWallets'));
  assert.ok(wcPart.includes('_wcApprovingRequest'));
  assert.ok(wcText.includes('Active wallet account mismatch'));
  assert.ok(wcPart.includes('err.code = 4902'));
  assert.ok(!wcPart.includes('ETH\\n'), 'Must not hardcode ETH symbol for non-ETH chains');
  // _nexusShiftNextRequest should be called in approve success, approve catch, and rejectWcRequest
  const shiftCalls = wcPart.match(/_nexusShiftNextRequest\(\)/g) || [];
  assert.ok(shiftCalls.length >= 4, `Expected >= 4 _nexusShiftNextRequest calls, found ${shiftCalls.length}`);
});

test('Phase 1.6: Balance sync uses _pendingPostRefresh so .near discovery refresh is not dropped', () => {
  const syncPart = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/040-balance-sync.part.js'), 'utf8');
  assert.ok(syncPart.includes('_pendingPostRefresh = true'));
  assert.ok(syncPart.includes('if (_pendingPostRefresh)'));
});
