'use strict';

const {
  test,
  assert,
  fs,
  path,
  ROOT_DIR,
  cryptoEngine,
  chainContracts,
  nearIntents,
  uiController
} = require('./helpers.js');

test('Phase 1.1: Address checksum helper rejects bad EIP-55 & Pearl addresses and 080-send uses checkChainAddressValid', async () => {
  const badEvm = '0xAb5801a7D398351b8bE11C439e05C5B3259aeC9b'; // last char flipped from B to b
  const evmCheck = cryptoEngine.validateChainAddress('evm', badEvm);
  assert.equal(evmCheck.valid, false);
  assert.ok(evmCheck.error);

  const badPearl = 'prl1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq';
  const prlCheck = cryptoEngine.validateChainAddress('prl', badPearl);
  assert.equal(prlCheck.valid, false);

  // 080-send 的地址校验委托 Domain checkSendRecipientAddress（与 send-sheet.checkAddressValid 同一实现）。
  const sendInput = require('../src/domain/send/input.mjs');
  const checkRecipient = (net, addr) => sendInput.checkSendRecipientAddress({
    address: addr,
    detectNetwork: () => net,
    validateAddress: (network, address) => cryptoEngine.validateChainAddress(network, address)
  });
  assert.equal(checkRecipient('evm', badEvm).valid, false, 'send must reject bad EIP-55 checksum');
  assert.equal(checkRecipient('prl', badPearl).valid, false, 'send must reject bad Pearl address checksum');

  // 余额同步中（avail: null）的本地拒绝已迁入 Domain（src/domain/send/flow.mjs）：
  // 直接调用真实编排函数验证返回 SEND_BALANCE_SYNCING 且零网络/零鉴权。
  const sendFlow = await import('../src/domain/send/flow.mjs');
  let authCalled = false;
  let dispatchCalled = false;
  const syncRes = await sendFlow.runUnifiedSendFlow({
    input: {
      wallet: { id: 'w_sync_guard' },
      asset: { blockchain: 'near', symbol: 'NEAR', assetId: 'nep141:wrap.near' },
      recipientText: 'bob.near',
      amountText: '1',
      avail: null
    },
    ports: {
      authorize: async () => { authCalled = true; return true; },
      dispatch: async () => { dispatchCalled = true; return { txHash: 'nope' }; }
    }
  });
  assert.equal(syncRes.ok, false);
  assert.equal(syncRes.code, 'SEND_BALANCE_SYNCING');
  assert.equal(authCalled, false, 'Must block before auth when balance is syncing');
  assert.equal(dispatchCalled, false, 'Must block before dispatch when balance is syncing');

  // Arc 原生/预编译地址判定已迁入 Chains（src/chains/evm/erc20.mjs）：旧分片不再自带常量，
  // 因此这里改成调用唯一实现（不读源码找文字，见 AGENTS §10.2）。
  const arcErc20 = await import('../src/chains/evm/erc20.mjs');
  assert.equal(arcErc20.isNativeEvmToken(arcErc20.ARC_USDC_PRECOMPILE), true, 'executeEvmTransfer must recognize Arc native precompile');
  assert.equal(arcErc20.isNativeEvmToken('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'), false);
});

test('Phase 1.2: Security lock uses device-native auth without PIN/Vault fallback and degrades gracefully when unavailable', async () => {
  const { state, uiController } = require('./helpers.js');
  assert.equal(state.hasConfiguredWalletPin, undefined, 'in-app PIN helper must be removed');
  assert.equal(state.isWalletVaultLocked, undefined, 'vault lock helper must be removed');

  // 设备无系统锁屏/生物识别时：敏感操作优雅放行，而不是弹应用内密码。
  const prevWallet = state.getActiveWallet;
  const prevDoc = globalThis.document;
  state.getActiveWallet = () => ({ id: 'w_phase12', biometricEnabled: true });
  globalThis.document = { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null };
  try {
    assert.equal(await uiController.verifySecurityAuthAsync(null, 'test'), true,
      'missing device lock must degrade to allow, never prompt for an app PIN');
  } finally {
    state.getActiveWallet = prevWallet;
    globalThis.document = prevDoc;
  }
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

  // 换钥编排已迁入 src/app/legacy/modules/near-keys.mjs（180 分片只剩薄桥），断言口径不变。
  const nearKeysUi = fs.readFileSync(path.join(ROOT_DIR, 'src/app/legacy/modules/near-keys.mjs'), 'utf8');
  assert.ok(nearKeysUi.includes('legacyEvmMnemonic'));
  assert.ok(nearKeysUi.includes('legacySolMnemonic'));
  assert.ok(nearKeysUi.includes('if (savedOk === false)'), 'Must alert user if saveWallets fails after rotation');
});

test('Phase 1.5: WalletConnect enforces session wallet match, advances request queue on reject/error, and validates chain switch', async () => {
  // 会话归属、队列推进、4902 链切换校验已迁入 Domain / Chains（真实行为验证，不读旧分片源码）。
  const { authorizeRequest, buildWcRequestVm, createRequestQueue } = require('../src/domain/wallet/wc-request.mjs');
  const { createWcRequestFlow } = require('../src/domain/wallet/wc-request-flow.mjs');
  const { createEvmWcPorts } = require('../src/chains/evm/wc-ports.mjs');
  const wcText = fs.readFileSync(path.join(ROOT_DIR, 'src/app/components/WalletConnectPanelText.jsx'), 'utf8');
  assert.ok(wcText.includes('Active wallet account mismatch'));

  const evmAddr = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
  const session = {
    topic: 't_phase1',
    namespaces: { eip155: { chains: ['eip155:1'], accounts: [`eip155:1:${evmAddr}`], methods: ['personal_sign'] } }
  };
  const walletRef = { walletId: 'w1', evmAddress: evmAddr.toLowerCase(), solAddress: '', nearAccountId: '' };
  const reqEv = { id: 1, topic: 't_phase1', params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: [evmAddr, 'hi'] } } };
  const mismatch = authorizeRequest({ session, event: reqEv, walletRef, mappedWalletId: 'w_other' });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.error.code, 4100);

  const vmPol = buildWcRequestVm({
    event: { id: 2, topic: 't_phase1', params: { chainId: 'eip155:137', request: { method: 'eth_sendTransaction', params: [{ value: '0x0de0b6b3a7640000' }] } } },
    session,
    evmChains: { polygon: { chainId: 137, symbol: 'POL' } }
  });
  assert.equal(vmPol.symbol, 'POL');

  const evmPorts = createEvmWcPorts({
    wallet: { mpcEvmAddress: evmAddr },
    chains: { evm: { signWcPersonalMessage: async () => ({}) } },
    contracts: { EVM_CHAINS: { ethereum: { chainId: 1, symbol: 'ETH' } } }
  });
  assert.throws(() => evmPorts.switchEvmChain({ targetChainId: '0x999', targetChainIdNum: 0x999 }), (e) => e && e.code === 4902);

  const q = createRequestQueue();
  const ev2 = { ...reqEv, id: 2 };
  q.push(reqEv);
  q.push(ev2);
  const st = { wc: { pendingRequest: q.pending } };
  const responded = [];
  const client = {
    session: { get: () => session },
    respondSessionRequest: async (r) => { responded.push(r); },
    _nexusShiftNextRequest: () => { q.shift(); st.wc.pendingRequest = q.pending; }
  };
  const flow = createWcRequestFlow({
    getState: () => st,
    getClient: () => client,
    getWallet: () => ({ id: 'w1' }),
    getWalletRef: () => walletRef,
    getSessionWallets: () => ({ sync: () => ({ t_phase1: 'w1' }) }),
    buildPorts: () => ({ evmChains: [], ports: { confirmRequest: async () => true, signEvmMessage: async () => { throw new Error('boom'); } } })
  });
  await flow.approveRequest();
  assert.equal(st.wc.pendingRequest.id, 2, 'Error path must advance queue to next request');
  await flow.rejectRequest();
  assert.equal(st.wc.pendingRequest, null, 'Reject path must advance queue');
  assert.equal(responded.length, 2);
});

test('Phase 1.6: Balance sync uses _pendingPostRefresh so .near discovery refresh is not dropped', () => {
  // 040 的编排已迁入 src/app/legacy/modules/balance-sync.mjs（分片只剩宿主注入与同名转发），断言口径不变。
  const syncPart = fs.readFileSync(path.join(ROOT_DIR, 'src/app/legacy/modules/balance-sync.mjs'), 'utf8');
  assert.ok(syncPart.includes('_pendingPostRefresh = true'));
  assert.ok(syncPart.includes('if (_pendingPostRefresh)'));
});
