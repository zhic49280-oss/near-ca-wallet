// WalletConnect 请求预览 / 高危判定 / 错误文案（UI 层唯一实现）真实行为测试。
// 覆盖：方法名双语表、personal_sign 十六进制解码、ERC-20 approve 三种额度、NFT setApprovalForAll 开关、
// 结构化请求摘要、错误码文案，以及「旧层只推视图模型」时的空值/异常兜底。
import { describe, expect, it } from 'vitest';
import {
  WC_TEXT,
  buildWcDappLabel,
  buildWcRequestText,
  describeWcCodeError,
  describeWcError,
  formatWcMethodLabel,
  isEnLang,
  isEvmAddrHex,
  shortenWcAddr,
  summarizeWcStructuredPayload
} from '../../src/app/components/WalletConnectPanelText.jsx';

const ADDR = '0x2222222222222222222222222222222222222222';
const SPENDER = '0x1111111111111111111111111111111111111111';
const pad32 = (hex) => String(hex).replace(/^0x/, '').padStart(64, '0');
const UNLIMITED = 'f'.repeat(64);
const ONE = pad32('1');

function sendTx(data, value = '0x0') {
  return { empty: false, method: 'eth_sendTransaction', params: [{ to: ADDR, value, data }], chainId: 'eip155:1', valueText: '1', symbol: 'ETH' };
}

describe('WalletConnect 请求文案（Preact 文案层）', () => {
  it('方法名双语表：已知方法按语言切换，未知方法原样透出，空值 --', () => {
    expect(formatWcMethodLabel('eth_sendTransaction', 'zh')).toBe('发送交易');
    expect(formatWcMethodLabel('eth_sendTransaction', 'en')).toBe('Send Transaction');
    expect(formatWcMethodLabel('personal_sign', 'en')).toBe('Sign Message');
    expect(formatWcMethodLabel('eth_signTypedData_v4', 'zh')).toBe('结构化数据签名');
    expect(formatWcMethodLabel('solana_signAllTransactions', 'en')).toBe('Sign Solana Transactions');
    expect(formatWcMethodLabel('near_signAndSendTransactions', 'zh')).toBe('批量发送 NEAR 交易');
    expect(formatWcMethodLabel('custom_method', 'en')).toBe('custom_method');
    expect(formatWcMethodLabel('', 'en')).toBe('--');
    expect(isEnLang('en-US')).toBe(true);
    expect(isEnLang('zh')).toBe(false);
  });

  it('personal_sign：十六进制按 UTF-8 解码，地址在前时取第二个参数，明文直接展示', () => {
    const hex = `0x${Buffer.from('Hello WalletConnect!', 'utf8').toString('hex')}`;
    const asAddrFirst = buildWcRequestText({ method: 'personal_sign', params: [ADDR, hex], chainId: 'eip155:1' }, 'en');
    expect(asAddrFirst.payload).toBe('Hello WalletConnect!');
    expect(asAddrFirst.highRisk).toBe(false);
    expect(asAddrFirst.methodLabel).toBe('Sign Message');

    // 消息在前（无地址参数）：直接解码第一个参数。注意 20 字节消息的十六进制恰好 40 位，
    // 会与 EVM 地址混淆（旧层同样按「首参是地址且存在次参」判定），此处用非 20 字节载荷避免歧义。
    const longHex = `0x${Buffer.from('Hello WalletConnect again', 'utf8').toString('hex')}`;
    const messageFirst = buildWcRequestText({ method: 'personal_sign', params: [longHex] }, 'zh');
    expect(messageFirst.payload).toBe('Hello WalletConnect again');

    const plain = buildWcRequestText({ method: 'personal_sign', params: ['签名测试'] }, 'zh');
    expect(plain.payload).toBe('签名测试');
  });

  it('eth_sign：盲签高危横幅 + 原始摘要（中文/英文各一套）', () => {
    const vm = { method: 'eth_sign', params: [ADDR, `0x${'ab'.repeat(32)}`] };
    const en = buildWcRequestText(vm, 'en');
    expect(en.highRisk).toBe(true);
    expect(en.risk).toContain('eth_sign');
    expect(en.risk).toContain('High-risk blind sign');
    expect(en.payload).toBe(`Raw Digest: 0x${'ab'.repeat(32)}`);

    const zh = buildWcRequestText(vm, 'zh');
    expect(zh.risk).toContain('高危盲签');
    expect(zh.payload).toBe(`原始摘要: 0x${'ab'.repeat(32)}`);
  });

  it('ERC-20 approve：无限授权高危、0 额度显示撤权、普通额度显示精确数额', () => {
    const unlimited = buildWcRequestText(sendTx(`0x095ea7b3${pad32(SPENDER)}${UNLIMITED}`), 'zh');
    expect(unlimited.highRisk).toBe(true);
    expect(unlimited.risk).toContain('无限代币授权');
    expect(unlimited.payload).toContain('无限授权 (Unlimited)');
    expect(unlimited.payload).toContain(SPENDER);
    // 2^255 是「无限授权」阈值边界：2^255-1 仍按普通额度展示，2^255 起判为无限
    expect(buildWcRequestText(sendTx(`0x095ea7b3${pad32(SPENDER)}${'7' + 'f'.repeat(63)}`), 'zh').highRisk).toBe(false);
    expect(buildWcRequestText(sendTx(`0x095ea7b3${pad32(SPENDER)}${'8' + '0'.repeat(63)}`), 'zh').highRisk).toBe(true);

    const revoke = buildWcRequestText(sendTx(`0x095ea7b3${pad32(SPENDER)}${pad32('0')}`), 'en');
    expect(revoke.highRisk).toBe(false);
    expect(revoke.payload).toContain('Revoke Approval');
    expect(revoke.payload).not.toContain('⚠️');

    const small = buildWcRequestText(sendTx(`0x095ea7b3${pad32(SPENDER)}${ONE}`), 'en');
    expect(small.highRisk).toBe(false);
    expect(small.payload).toContain('Allowance: 1');
  });

  it('NFT setApprovalForAll：true 为高危、false 为已撤销；匹配前缀但不匹配长度时不误判', () => {
    const on = buildWcRequestText(sendTx(`0xa22cb465${pad32(SPENDER)}${ONE}`), 'en');
    expect(on.highRisk).toBe(true);
    expect(on.risk).toContain('NFT');
    expect(on.payload).toContain('Enabled (All)');

    const off = buildWcRequestText(sendTx(`0xa22cb465${pad32(SPENDER)}${pad32('0')}`), 'zh');
    expect(off.highRisk).toBe(false);
    expect(off.payload).toContain('已撤销 (安全)');

    // 长度不足 138 的短 calldata 不当作授权明细
    const short = buildWcRequestText(sendTx('0xa22cb465'), 'en');
    expect(short.highRisk).toBe(false);
    expect(short.payload).not.toContain('setApprovalForAll');
  });

  it('eth_sendTransaction：地址/金额（来自旧层 fromBaseUnits）/数据摘要与空数据 None', () => {
    const withData = buildWcRequestText(sendTx(`0x095ea7b3${pad32(SPENDER)}${ONE}`), 'en');
    expect(withData.payload.startsWith(`To: ${ADDR}`)).toBe(true);
    expect(withData.payload).toContain('Value: 1 ETH');
    expect(withData.payload).toContain('Data: 0x095ea7b3');

    const noData = buildWcRequestText(sendTx('0x'), 'en');
    expect(noData.payload).toContain('Data: None');
    expect(noData.highRisk).toBe(false);

    // 旧层未算出金额（缺桥）时不伪造数值
    const noValue = buildWcRequestText({ method: 'eth_sendTransaction', params: [{ to: ADDR, value: '0x1' }], chainId: 'eip155:1' }, 'en');
    expect(noValue.payload).toContain('Value: -- ETH');
  });

  it('结构化请求摘要：typedData / 切链 / Solana / NEAR / 未知方法', () => {
    const typed = summarizeWcStructuredPayload('eth_signTypedData_v4', [ADDR, JSON.stringify({
      domain: { name: 'TestDApp', version: '2', verifyingContract: ADDR },
      primaryType: 'Order',
      message: { amount: '100', token: '0x0000000000000000000000000000000000000001' }
    })], 'en');
    expect(typed).toContain('Domain: TestDApp v2');
    expect(typed).toContain('Type: Order');
    expect(typed).toContain('Contract: 0x22222222...22222222');
    expect(typed).toContain('amount: 100');

    // 参数顺序颠倒（typedData 在前）同样能解析
    const typedFirst = summarizeWcStructuredPayload('eth_signTypedData_v4', [JSON.stringify({
      domain: { name: 'Swap' }, primaryType: 'Permit', message: {}
    }), ADDR], 'zh');
    expect(typedFirst).toContain('应用: Swap');

    expect(summarizeWcStructuredPayload('wallet_switchEthereumChain', [{ chainId: '0x2105', chainName: 'Base' }], 'en'))
      .toBe('Target Chain: Base (0x2105)');
    expect(summarizeWcStructuredPayload('wallet_addEthereumChain', [{ chainId: '0xa4b1' }], 'zh'))
      .toBe('目标网络: 0xa4b1');
    expect(summarizeWcStructuredPayload('solana_signMessage', [{ message: 'gm' }], 'en'))
      .toBe('Chain: Solana\nMessage: gm');
    expect(summarizeWcStructuredPayload('solana_signAllTransactions', [{ transactions: ['a', 'b'] }], 'en'))
      .toBe('Chain: Solana\nTransactions: 2');
    expect(summarizeWcStructuredPayload('solana_signTransaction', [{}], 'zh')).toBe('网络: Solana\n操作: Solana 交易签名');
    expect(summarizeWcStructuredPayload('near_signMessage', [{ recipient: 'a.near', message: 'hi' }], 'en'))
      .toBe('Recipient: a.near\nMessage: hi');
    expect(summarizeWcStructuredPayload('near_signAndSendTransactions', [{ transactions: [{}, {}] }], 'zh'))
      .toBe('网络: NEAR\n批量交易数: 2');
    expect(summarizeWcStructuredPayload('near_signAndSendTransaction', [{ receiverId: 'b.near', actions: [{}, {}, {}] }], 'en'))
      .toBe('Receiver: b.near\nActions: 3');
    expect(summarizeWcStructuredPayload('wallet_getSession', [], 'en')).toBe('Method: wallet_getSession');
  });

  it('typedData 非法 JSON：回落到方法名，不抛错（横幅一并清空）', () => {
    const vm = { method: 'eth_signTypedData_v4', params: [ADDR, '{not-json'] };
    const text = buildWcRequestText(vm, 'en');
    expect(text.payload).toBe('Sign Typed Data');
    expect(text.highRisk).toBe(false);
  });

  it('会话对端标签：有名称带链，无名称只显示链', () => {
    expect(buildWcDappLabel('TestDApp', 'eip155:1')).toBe('TestDApp (eip155:1)');
    expect(buildWcDappLabel('', 'eip155:8453')).toBe('eip155:8453');
    expect(buildWcDappLabel(null, '')).toBe('eip155:1');
  });

  it('错误文案：配对/过期/通道三类模式中英各一套，未命中用调用点自带的兜底文案', () => {
    expect(describeWcError(new Error('Pairing already exists'), 'zh')).toContain('已使用或已过期');
    expect(describeWcError(new Error('Pairing already exists'), 'en')).toContain('already used or expired');
    expect(describeWcError(new Error('request ttl expired'), 'en')).toContain('expired');
    expect(describeWcError(new Error('WebSocket transport closed'), 'zh')).toContain('连接通道超时或不稳定');
    expect(describeWcError(new Error('boom'), 'en', '批准失败', 'Approve failed')).toBe('Approve failed');
    expect(describeWcError(new Error('boom'), 'zh', '批准失败', 'Approve failed')).toBe('批准失败');
    expect(describeWcError('raw string', 'zh', '配对失败', 'Pairing failed')).toBe('配对失败');
  });

  it('错误码文案：4001 / 4100 四分支 / 4200 / 4902 / -32602 / 未知码回落', () => {
    expect(describeWcCodeError({ code: 4001 }, 'en')).toBe('Request rejected in wallet');
    expect(describeWcCodeError({ code: 4001, message: 'blind sign cancelled' }, 'zh')).toBe('已取消盲签请求');
    expect(describeWcCodeError({ code: 4100, message: 'unauthorized chain' }, 'en')).toContain('network is not approved');
    expect(describeWcCodeError({ code: 4100, message: 'unauthorized method' }, 'en')).toContain('method is not approved');
    expect(describeWcCodeError({ code: 4100, message: 'unknown session' }, 'zh')).toContain('会话已失效');
    expect(describeWcCodeError({ code: 4100, message: 'mismatch' }, 'zh')).toContain('账户不一致');
    expect(describeWcCodeError({ code: 4200 }, 'en')).toContain('does not support');
    expect(describeWcCodeError({ code: 4902 }, 'zh')).toContain('网络不受支持');
    expect(describeWcCodeError({ code: -32602 }, 'en')).toContain('parameters');
    expect(describeWcCodeError({ code: 9999, message: 'expired' }, 'zh')).toContain('已过期');
  });

  it('工具函数：EVM 地址判断与地址截断（默认 6/4，短地址原样，空值 --）', () => {
    expect(isEvmAddrHex(ADDR)).toBe(true);
    expect(isEvmAddrHex(` ${ADDR} `)).toBe(true);
    expect(isEvmAddrHex('0x1234')).toBe(false);
    expect(isEvmAddrHex(ADDR.slice(0, 41) + 'g')).toBe(false);
    expect(shortenWcAddr(ADDR)).toBe('0x2222...2222');
    expect(shortenWcAddr(ADDR, 10, 8)).toBe('0x22222222...22222222');
    expect(shortenWcAddr('0x1234')).toBe('0x1234');
    expect(shortenWcAddr('')).toBe('--');
  });

  it('WC_TEXT 桥接对象暴露同一批函数（旧分片只认这一个入口）', () => {
    expect(WC_TEXT.methodLabel).toBe(formatWcMethodLabel);
    expect(WC_TEXT.buildRequestText).toBe(buildWcRequestText);
    expect(WC_TEXT.dappLabel).toBe(buildWcDappLabel);
    expect(WC_TEXT.describeError).toBe(describeWcError);
    expect(WC_TEXT.describeCodeError).toBe(describeWcCodeError);
    expect(typeof WC_TEXT.summarize).toBe('function');
  });
});
