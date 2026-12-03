'use strict';

/**
 * C2-SOL-02 真实接线测试：Solana 的 RPC 执行、代币账户整形、Jupiter escrow/locker、原生质押与签名状态判定
 * 必须由 Chains（src/chains/solana/*）完成，旧 040/030/100 分片只做注入与整形。
 *
 * 做法：通过 bundle.installContractsDomainPorts({ solanaChains: probe }) 安装探针（透传给真实模块并记录调用），
 * 再用 mocked JSON-RPC 跑合约宿主真实入口，断言“走了 Chains + 结果正确”，不读源码文本。
 */

const {
  test,
  assert,
  chainContracts,
  jsonResponse,
  withMockedFetch
} = require('./helpers.js');

const bundle = require('../src/app-bundle.js');
const chains = require('../src/chains/solana/index.mjs');
const { encodeU64LE } = require('../src/chains/utils/bytes.mjs');

const SOL_ADDR = 'CDKfRrFcfgiMsNeyzUjGr9hEtnzWeSy2Gz5WmJj5xBK';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

const bridgeCalls = [];
function installProbe() {
  const prevPorts = bundle.getContractsDomainPorts();
  const proxy = {};
  for (const [key, value] of Object.entries(chains)) {
    proxy[key] =
      typeof value === 'function'
        ? (...args) => {
            bridgeCalls.push(key);
            return value(...args);
          }
        : value;
  }
  bundle.registerContractsDomainPorts({ ...prevPorts, solanaChains: proxy });
  return {
    proxy,
    restore: () => bundle.registerContractsDomainPorts(prevPorts)
  };
}

function rpcResult(method, result) {
  return jsonResponse({ jsonrpc: '2.0', id: 1, result });
}

test('C2-SOL-02: 旧分片扫描质押持仓时真实调用 Chains 的 escrow / 质押账户解析', async () => {
  const probe = installProbe();
  bridgeCalls.length = 0;

  try {
    const escrow = Buffer.alloc(162);
    escrow.set(encodeU64LE(5_000_000_000n), 105); // 5,000 JUP（6 位精度）
    escrow.set(encodeU64LE(1_800_000_000n), 121); // 解锁时间（秒）
    escrow[161] = 0; // 非最大锁仓

    const stakeAccounts = [
      {
        pubkey: 'StakeAcctFixture1111111111111111111111111111',
        account: {
          lamports: 2_000_000_000,
          data: { parsed: { info: { stake: { delegation: { voter: 'VoteAcctFixture', deactivationEpoch: '105' } } } } }
        }
      }
    ];

    const seenMethods = [];
    const positions = await withMockedFetch(
      async (_url, opts) => {
        const body = JSON.parse(opts.body || '{}');
        seenMethods.push(body.method);
        if (body.method === 'getAccountInfo') return rpcResult(body.method, { value: { data: [escrow.toString('base64'), 'base64'] } });
        if (body.method === 'getProgramAccounts') return rpcResult(body.method, stakeAccounts);
        if (body.method === 'getEpochInfo') return rpcResult(body.method, { epoch: 100, absoluteSlot: 1 });
        return rpcResult(body.method, null);
      },
      () => chainContracts.fetchSolanaAccountStakingPositionsAsync(SOL_ADDR)
    );

    assert.deepEqual(seenMethods.sort(), ['getAccountInfo', 'getEpochInfo', 'getProgramAccounts']);
    assert.ok(bridgeCalls.includes('parseJupiterEscrowAccount'), 'escrow 字节解析必须由 Chains 完成');
    assert.ok(bridgeCalls.includes('parseNativeStakeAccounts'), '原生质押账户解析必须由 Chains 完成');
    assert.ok(bridgeCalls.includes('findProgramDerivedAddress'), 'escrow PDA 派生必须由 Chains 完成');
    assert.ok(bridgeCalls.includes('createSolanaRpcCaller'), 'RPC 执行器必须由 Chains 构建');

    const jup = positions.find((p) => p.type === 'jupiter_dao');
    assert.ok(jup, '必须解析出 Jupiter DAO 持仓');
    assert.equal(jup.amount, 5000);
    assert.equal(jup.escrowEndsAtSec, 1_800_000_000);
    assert.equal(jup.isMaxLock, false);
    assert.match(jup.subtitle, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);

    const validator = positions.find((p) => p.type === 'sol_validator');
    assert.ok(validator, '必须解析出原生质押账户');
    assert.equal(validator.title, 'VoteAcctFixture');
    assert.equal(validator.amount, 2);
    assert.equal(validator.isDeactivating, true);
    assert.equal(validator.isCoolingDown, true);
    assert.equal(validator.deactivationEpoch, 105);
  } finally {
    probe.restore();
  }
});

test('C2-SOL-02: 余额整形合并 SPL/Token-2022 账户，token RPC 失败时仍返回原生余额', async () => {
  const probe = installProbe();
  bridgeCalls.length = 0;

  try {
    const tokenAccounts = {
      value: [
        {
          pubkey: 'AtaFixture1111111111111111111111111111111111',
          account: {
            lamports: 2039280,
            owner: TOKEN_PROGRAM,
            data: { parsed: { info: { mint: USDC_MINT, tokenAmount: { amount: '2500000', decimals: 6 } } } }
          }
        }
      ]
    };

    const ok = await withMockedFetch(
      async (_url, opts) => {
        const body = JSON.parse(opts.body || '{}');
        if (body.method === 'getBalance') return rpcResult(body.method, { value: 1_500_000_000 });
        const programId = Array.isArray(body.params) && body.params[1] ? body.params[1].programId : null;
        return rpcResult(body.method, programId === TOKEN_PROGRAM ? tokenAccounts : { value: [] });
      },
      () => chainContracts.fetchSolanaNativeAndSplBalances(SOL_ADDR, [])
    );

    assert.ok(bridgeCalls.includes('shapeSolanaNativeAndSplBalances'), '代币账户聚合/整形必须由 Chains 完成');
    assert.equal(ok.nativeSol, 1.5);
    assert.equal(ok.splFetchFailed, false);
    assert.equal(ok.tokens[USDC_MINT].raw, '2500000');
    assert.equal(ok.tokens[USDC_MINT].formatted, 2.5);
    assert.equal(ok.ataMints[USDC_MINT], true);

    const degraded = await withMockedFetch(
      async (_url, opts) => {
        const body = JSON.parse(opts.body || '{}');
        if (body.method === 'getBalance') return rpcResult(body.method, { value: 1_000_000_000 });
        return jsonResponse({ jsonrpc: '2.0', id: 1, error: { code: 429, message: 'Too many requests' } }, 429);
      },
      () => chainContracts.fetchSolanaNativeAndSplBalances(SOL_ADDR, [])
    );
    assert.ok(degraded, 'token RPC 失败时仍必须返回原生余额');
    assert.equal(degraded.nativeSol, 1);
    assert.equal(degraded.splFetchFailed, true);
  } finally {
    probe.restore();
  }
});

test('C2-SOL-02: 交易确认状态由 Chains 解释（confirmed / 链上失败）', async () => {
  const probe = installProbe();
  bridgeCalls.length = 0;

  try {
    const status = await withMockedFetch(
      async (_url, opts) => {
        const body = JSON.parse(opts.body || '{}');
        return rpcResult(body.method, { value: [{ confirmationStatus: 'confirmed', err: null }] });
      },
      () => chainContracts.waitForSolanaTxConfirmation('5MockSolSig111', 5000)
    );
    assert.ok(bridgeCalls.includes('interpretSignatureStatuses'), '签名状态解释必须由 Chains 完成');
    assert.equal(status.confirmationStatus, 'confirmed');

    await assert.rejects(
      () =>
        withMockedFetch(
          async (_url, opts) => {
            const body = JSON.parse(opts.body || '{}');
            return rpcResult(body.method, { value: [{ confirmationStatus: 'confirmed', err: { InstructionError: [0, 'Custom'] } }] });
          },
          () => chainContracts.waitForSolanaTxConfirmation('5FailedSolSig', 5000)
        ),
      /failed|失败/i
    );
  } finally {
    probe.restore();
  }
});

test('C2-SOL-02: 租金回收扫描走 Chains 分类，空账户数/可回收 SOL 真实可算', async () => {
  const probe = installProbe();
  bridgeCalls.length = 0;

  try {
    const result = await withMockedFetch(
      async (_url, opts) => {
        const body = JSON.parse(opts.body || '{}');
        const value = [
          {
            pubkey: 'EmptyAta111111111111111111111111111111111111',
            account: {
              lamports: 2039280,
              owner: TOKEN_PROGRAM,
              data: { parsed: { info: { mint: USDC_MINT, tokenAmount: { amount: '0', decimals: 6 } } } }
            }
          }
        ];
        return rpcResult(body.method, { value: Array.isArray(body.params) && body.params[1] && body.params[1].programId === TOKEN_PROGRAM ? value : [] });
      },
      () => chainContracts.scanSolanaReclaimableAccounts(SOL_ADDR, {})
    );

    assert.ok(bridgeCalls.includes('classifyReclaimableAccount'), '回收候选分类必须由 Chains 完成');
    assert.ok(bridgeCalls.includes('summarizeReclaimableAccounts'), '汇总排序必须由 Chains 完成');
    assert.equal(result.ok, true);
    assert.equal(result.emptyCount, 1);
    assert.equal(result.dustCount, 0);
    assert.ok(Math.abs(result.totalReclaimableSol - 0.00203928) < 1e-9);
  } finally {
    probe.restore();
  }
});
