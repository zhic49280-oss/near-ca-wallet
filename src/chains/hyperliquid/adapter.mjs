/**
 * Chains · Hyperliquid 链适配器（唯一对外接口）。
 * 依赖规则：Chains 不依赖 UI / Domain / Infra；所有外部能力（ethers / typed-data 签名器 / HTTP）
 * 由构造参数注入，缺省读宿主全局（过渡期浏览器契约）。
 */
import * as constants from './constants.mjs';
import { msgpackEncode } from './msgpack.mjs';
import { createHyperliquidSigning } from './signing.mjs';
import { createHyperliquidTransport } from './transport.mjs';

export function createHyperliquidChainAdapter({
  requestJson = null,
  getEthers = undefined,
  getContracts = undefined,
  translate = undefined
} = {}) {
  const signing = createHyperliquidSigning({ getEthers, getContracts, translate });
  const transport = createHyperliquidTransport({ requestJson });

  return {
    ...constants,
    msgpackEncode,
    ...signing,
    ...transport
  };
}
