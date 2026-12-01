/**
 * WalletConnect 弹窗的文案与请求解码（UI 层唯一实现）。
 *
 * 旧分片 `229-walletconnect-core` / `230-walletconnect` 只负责会话编排与「把原始请求/错误对象
 * 交给 UI」的数据整形；方法名、链名、请求预览、高危提示、错误码文案全部在这里生成，
 * 因此切语言只影响本模块的 `lang` 参数，不会出现两份文案实现。
 *
 * 红线：不 import chains / domain / infra，不读私钥，不做任何网络或签名动作；
 * 只做字符串、十六进制解码与中英双语文案。
 */

const EVM_ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

/** EVM 地址判断（`personal_sign` 参数顺序与 typedData 参数位共用）。 */
export function isEvmAddrHex(v) {
  return typeof v === 'string' && EVM_ADDR_RE.test(v.trim());
}

export function isEnLang(lang) {
  return String(lang || '').toLowerCase().startsWith('en');
}

/** 双语文案选择：唯一语言分支，供桥接调用方按 lang 取其中一路。 */
export function pickLang(zh, en, lang) {
  return isEnLang(lang) ? en : zh;
}

/** 与旧 `shortenAddr` 逐字一致（默认 head 6 / tail 4，空值 `--`）。 */
export function shortenWcAddr(addr, head = 6, tail = 4) {
  const s = String(addr || '').trim();
  if (!s) return '--';
  if (s.length <= head + tail + 3) return s;
  return `${s.slice(0, head)}...${s.slice(-tail)}`;
}

// WalletConnect 方法 → 中英标签（顺序与 229 旧表一致）。
const METHOD_LABELS = [
  ['eth_sendTransaction', '发送交易', 'Send Transaction'],
  ['personal_sign', '消息签名', 'Sign Message'],
  ['eth_sign', '消息签名', 'Sign Message'],
  ['eth_signTypedData', '结构化数据签名', 'Sign Typed Data'],
  ['eth_signTypedData_v3', '结构化数据签名', 'Sign Typed Data'],
  ['eth_signTypedData_v4', '结构化数据签名', 'Sign Typed Data'],
  ['wallet_switchEthereumChain', '切换网络', 'Switch Network'],
  ['wallet_addEthereumChain', '添加网络', 'Add Network'],
  ['solana_signTransaction', 'Solana 交易签名', 'Sign Solana Transaction'],
  ['solana_signAllTransactions', 'Solana 批量签名', 'Sign Solana Transactions'],
  ['solana_signAndSendTransaction', '发送 Solana 交易', 'Send Solana Transaction'],
  ['solana_signMessage', 'Solana 消息签名', 'Sign Solana Message'],
  ['near_signAndSendTransaction', '发送 NEAR 交易', 'Send NEAR Transaction'],
  ['near_signAndSendTransactions', '批量发送 NEAR 交易', 'Send NEAR Transactions'],
  ['near_signMessage', 'NEAR 消息签名', 'Sign NEAR Message']
];

const METHOD_LABEL_MAP = new Map(METHOD_LABELS.map(([method, zh, en]) => [method, { zh, en }]));

/** 已知方法返回双语标签，未知方法原样透出（与旧行为一致，未知不再显示 `--` 兜底）。 */
export function formatWcMethodLabel(method, lang = 'zh') {
  const m = String(method || '').trim();
  const hit = METHOD_LABEL_MAP.get(m);
  if (hit) return pickLang(hit.zh, hit.en, lang);
  return m || '--';
}

function asParamList(reqParams) {
  return Array.isArray(reqParams) ? reqParams : (reqParams ? [reqParams] : []);
}

/** 结构化请求（typedData / 切链 / Solana / NEAR）的可读摘要。 */
export function summarizeWcStructuredPayload(method, reqParams, lang = 'zh') {
  const m = String(method || '').trim();
  const list = asParamList(reqParams);
  const zh = (z, e) => pickLang(z, e, lang);
  if (m.startsWith('eth_signTypedData')) {
    const typedArg = (list[1] !== undefined && !isEvmAddrHex(list[1])) ? list[1] : list[0];
    const rawTyped = typeof typedArg === 'string' ? JSON.parse(typedArg) : (typedArg || {});
    const domain = rawTyped.domain || {};
    const msg = rawTyped.message || {};
    const lines = [];
    if (domain.name || domain.version) {
      lines.push(`${zh('应用', 'Domain')}: ${domain.name || '--'}${domain.version ? ` v${domain.version}` : ''}`);
    }
    if (rawTyped.primaryType) lines.push(`${zh('类型', 'Type')}: ${rawTyped.primaryType}`);
    if (domain.verifyingContract) {
      lines.push(`${zh('合约', 'Contract')}: ${shortenWcAddr(domain.verifyingContract, 10, 8)}`);
    }
    for (const [k, v] of Object.entries(msg).slice(0, 6)) {
      const valStr = (v && typeof v === 'object') ? JSON.stringify(v).slice(0, 80) : String(v);
      lines.push(`${k}: ${valStr.slice(0, 80)}`);
    }
    return lines.join('\n') || formatWcMethodLabel(m, lang);
  }
  if (m === 'wallet_switchEthereumChain' || m === 'wallet_addEthereumChain') {
    const arg = list[0] || {};
    const target = arg.chainName ? `${arg.chainName} (${arg.chainId || '--'})` : (arg.chainId || '--');
    return `${zh('目标网络', 'Target Chain')}: ${target}`;
  }
  if (m.startsWith('solana_')) {
    const arg = list[0] || {};
    if (m === 'solana_signMessage') {
      const rawMsg = arg.message || list[0] || '';
      return `${zh('网络', 'Chain')}: Solana\n${zh('消息', 'Message')}: ${String(rawMsg).slice(0, 300)}`;
    }
    if (m === 'solana_signAllTransactions') {
      const count = Array.isArray(arg.transactions) ? arg.transactions.length : list.length;
      return `${zh('网络', 'Chain')}: Solana\n${zh('交易数量', 'Transactions')}: ${count}`;
    }
    return `${zh('网络', 'Chain')}: Solana\n${zh('操作', 'Action')}: ${formatWcMethodLabel(m, lang)}`;
  }
  if (m.startsWith('near_')) {
    const arg = list[0] || {};
    if (m === 'near_signMessage') {
      return `${zh('接收方', 'Recipient')}: ${arg.recipient || '--'}\n${zh('消息', 'Message')}: ${String(arg.message || '').slice(0, 300)}`;
    }
    if (m === 'near_signAndSendTransactions') {
      const txs = Array.isArray(arg.transactions) ? arg.transactions : list;
      return `${zh('网络', 'Chain')}: NEAR\n${zh('批量交易数', 'Transactions')}: ${txs.length}`;
    }
    const actions = Array.isArray(arg.actions) ? arg.actions : [];
    return `${zh('接收方', 'Receiver')}: ${arg.receiverId || '--'}\n${zh('操作数', 'Actions')}: ${actions.length}`;
  }
  return `${zh('请求类型', 'Method')}: ${formatWcMethodLabel(m, lang)}`;
}

function decodeHexText(v) {
  const s = String(v || '');
  if (!/^0x[0-9a-fA-F]+$/.test(s) || s.length <= 2) return s;
  try {
    const pairs = s.slice(2).match(/.{2}/g) || [];
    return new TextDecoder().decode(new Uint8Array(pairs.map((h) => parseInt(h, 16))));
  } catch (_) {
    return s;
  }
}

function bigFromHex(hex) {
  try {
    return BigInt(`0x${String(hex || '0')}`);
  } catch (_) {
    return 0n;
  }
}

/**
 * calldata 高危解码：ERC-20 approve / NFT setApprovalForAll。
 * 返回 `{ riskZh, riskEn, detailZh, detailEn }`，无高危行为时 risk 为空、detail 说明授权明细。
 */
function decodeApprovalCalldata(dataHex, lang) {
  const zh = (z, e) => pickLang(z, e, lang);
  const dataLower = String(dataHex || '').toLowerCase();
  if (dataLower.startsWith('0x095ea7b3') && dataHex.length >= 138) {
    const spender = `0x${dataHex.slice(34, 74)}`;
    const amountBig = bigFromHex(dataHex.slice(74, 138));
    if (amountBig >= (1n << 255n)) {
      return {
        risk: zh('⚠️ 高危无限代币授权：授权对象可转走您钱包中的全部该代币。', '⚠️ High-risk unlimited token approval: spender can transfer all of this token from your wallet.'),
        detail: `\n⚠️ ${zh('授权操作', 'Approval')}: ERC-20 approve\n${zh('授权对象', 'Spender')}: ${spender}\n${zh('授权额度', 'Allowance')}: ${zh('无限授权 (Unlimited)', 'Unlimited Approval')}`
      };
    }
    if (amountBig === 0n) {
      return {
        risk: '',
        detail: `\n${zh('撤权操作', 'Revoke Approval')}: ERC-20 approve (0)\n${zh('撤权对象', 'Spender')}: ${spender}`
      };
    }
    return {
      risk: '',
      detail: `\n${zh('授权操作', 'Approval')}: ERC-20 approve\n${zh('授权对象', 'Spender')}: ${spender}\n${zh('授权额度', 'Allowance')}: ${amountBig.toString()}`
    };
  }
  if (dataLower.startsWith('0xa22cb465') && dataHex.length >= 138) {
    const operator = `0x${dataHex.slice(34, 74)}`;
    const approved = bigFromHex(dataHex.slice(74, 138)) !== 0n;
    if (approved) {
      return {
        risk: zh('⚠️ 高危 NFT 全部资产授权：授权对象可转移该合集下的全部 NFT。', '⚠️ High-risk NFT full approval: operator can transfer all NFTs in this collection.'),
        detail: `\n⚠️ ${zh('授权操作', 'Approval')}: NFT setApprovalForAll\n${zh('授权对象', 'Operator')}: ${operator}\n${zh('授权状态', 'Approved')}: ${zh('开启 (全部资产)', 'Enabled (All)')}`
      };
    }
    return {
      risk: '',
      detail: `\n${zh('撤权操作', 'Revoke Approval')}: NFT setApprovalForAll\n${zh('撤权对象', 'Operator')}: ${operator}\n${zh('授权状态', 'Approved')}: ${zh('已撤销 (安全)', 'Revoked')}`
    };
  }
  return { risk: '', detail: '' };
}

/**
 * 请求预览 + 高危横幅的唯一实现。
 *
 * @param {object} vm 旧层整形后的视图模型
 * @param {string} vm.method        JSON-RPC 方法名
 * @param {*}      vm.params        方法参数（原始，未解码）
 * @param {string} vm.chainId       `eip155:1` 形式的会话链
 * @param {string} vm.valueText     旧层用 contracts.fromBaseUnits 算好的原生币金额文本
 * @param {string} vm.symbol        该链原生币符号（旧层按 EVM_CHAINS 查出）
 * @param {string} lang             `zh` / `en`
 * @returns {{methodLabel:string,payload:string,risk:string,highRisk:boolean,method:string,dappLabel:string}}
 */
export function buildWcRequestText(vm = {}, lang = 'zh') {
  const zh = (z, e) => pickLang(z, e, lang);
  const method = String((vm && vm.method) || '').trim();
  const reqParams = vm ? vm.params : undefined;
  let payload = '';
  let risk = '';
  try {
    if (method === 'personal_sign' && Array.isArray(reqParams) && reqParams.length > 0) {
      const p0 = String(reqParams[0] || '');
      const p1 = String(reqParams[1] || '');
      payload = decodeHexText((isEvmAddrHex(p0) && p1) ? p1 : p0);
    } else if (method === 'eth_sign') {
      risk = zh(
        '⚠️ 高危盲签 (eth_sign)：签名原始摘要可能盗取您的全部资产，仅在完全信任该应用时继续。',
        '⚠️ High-risk blind sign (eth_sign): signing raw digests can drain your assets. Continue only if you fully trust this DApp.'
      );
      const p0 = Array.isArray(reqParams) ? String(reqParams[0] || '') : '';
      const p1 = Array.isArray(reqParams) ? String(reqParams[1] || '') : '';
      const rawHex = (isEvmAddrHex(p0) && p1) ? p1 : p0;
      payload = `${zh('原始摘要', 'Raw Digest')}: ${rawHex || '--'}`;
    } else if (method === 'eth_sendTransaction' && Array.isArray(reqParams) && reqParams[0]) {
      const dappTx = reqParams[0];
      const dataHex = String(dappTx.data || '');
      const approval = decodeApprovalCalldata(dataHex, lang);
      if (approval.risk) risk = approval.risk;
      const symbol = String((vm && vm.symbol) || 'ETH');
      const valueText = String((vm && vm.valueText) || '--');
      const dataLabel = dataHex && dataHex !== '0x'
        ? `${String(dappTx.data).slice(0, 42)}...`
        : zh('无', 'None');
      payload = `${zh('收款地址', 'To')}: ${dappTx.to || '--'}\n${zh('金额', 'Value')}: ${valueText} ${symbol}${approval.detail}\n${zh('数据', 'Data')}: ${dataLabel}`;
    } else {
      payload = summarizeWcStructuredPayload(method, reqParams, lang);
    }
  } catch (_) {
    payload = formatWcMethodLabel(method, lang);
    risk = '';
  }
  return {
    method,
    methodLabel: formatWcMethodLabel(method, lang),
    dappLabel: String((vm && vm.dappLabel) || ''),
    payload,
    risk,
    highRisk: Boolean(risk)
  };
}

/** 会话对端展示：`DApp 名 (eip155:1)`，无对端时只显示链。 */
export function buildWcDappLabel(dappName, chainId) {
  const chain = String(chainId || 'eip155:1');
  const name = String(dappName || '').trim();
  return name ? `${name} (${chain})` : chain;
}

// ---------------------------------------------------------------- 错误文案

/** WalletConnect/SDK 原始错误 → 双语文案（配对/连接类，码不明确时用）。 */
export function describeWcError(err, lang = 'zh', fbZh = '签名失败', fbEn = 'Sign failed') {
  const raw = String((err && err.message) || err || '');
  if (/already exists|pairing already exists/i.test(raw)) {
    return pickLang('该配对链接已使用或已过期，请刷新二维码重试', 'Pairing link already used or expired. Refresh the QR code and retry.', lang);
  }
  if (/expired|ttl/i.test(raw)) {
    return pickLang('配对链接或请求已过期，请刷新二维码重试', 'Pairing link or request expired. Refresh the QR code and retry.', lang);
  }
  if (/timed out|timeout|websocket|relayer|transport|socket/i.test(raw)) {
    return pickLang('连接通道超时或不稳定，请检查网络后重试', 'Connection timed out or unstable. Check your network and retry.', lang);
  }
  // 只做模式匹配：错误码文案由 describeWcCodeError 负责（两者不互相回跳，避免递归）。
  return pickLang(fbZh, fbEn, lang);
}

/** WalletConnect 规范错误码 → 双语文案（码由 Domain/Chains 给出，文案只在 UI 生成）。 */
export function describeWcCodeError(error, lang = 'zh') {
  const zh = (z, e) => pickLang(z, e, lang);
  const code = Number(error && error.code);
  const raw = String((error && error.message) || '');
  if (code === 4001) {
    if (/blind/i.test(raw)) return zh('已取消盲签请求', 'Blind signing cancelled');
    return zh('已在钱包中取消该请求', 'Request rejected in wallet');
  }
  if (code === 4100) {
    if (/chain/i.test(raw)) return zh('该网络未在 DApp 会话中授权，请断开后重新连接并授权', 'This network is not approved for the session. Reconnect and approve again.');
    if (/method/i.test(raw)) return zh('该操作未在 DApp 会话中授权，请断开后重新连接并授权', 'This method is not approved for the session. Reconnect and approve again.');
    if (/unknown|disconnected|did not approve/i.test(raw)) return zh('DApp 会话已失效，请断开后重新连接', 'The DApp session is no longer valid. Disconnect and reconnect.');
    return zh('当前钱包与该 DApp 会话绑定的账户不一致，请切换回原钱包或断开重连', 'Active wallet account mismatch. Switch back or reconnect.');
  }
  if (code === 4200) return zh('该 DApp 请求了钱包不支持的方法', 'The DApp requested a method this wallet does not support');
  if (code === 4902) return zh('DApp 请求的网络不受支持', 'The requested network is not supported');
  if (code === -32602) return zh('DApp 请求参数无效，已拒绝执行', 'Invalid DApp request parameters; request rejected');
  return describeWcError(error, lang, '签名失败', 'Sign failed');
}

/** 桥接对象：旧分片只能拿到这一个入口（bundle 会覆盖 window 上的框架对象，故用独立键）。 */
export const WC_TEXT = Object.freeze({
  methodLabel: formatWcMethodLabel,
  buildRequestText: buildWcRequestText,
  dappLabel: buildWcDappLabel,
  describeError: describeWcError,
  describeCodeError: describeWcCodeError,
  summarize: summarizeWcStructuredPayload
});

if (typeof globalThis !== 'undefined') {
  globalThis.__NEARCA_WC_TEXT__ = WC_TEXT;
}
