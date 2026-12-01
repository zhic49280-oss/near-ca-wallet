// 联系人：地址格式/校验和（EVM EIP-55、Solana base58 32 字节）+ 归一/去重 真实行为测试。
import { describe, expect, it } from 'vitest';
import { keccak256Bytes } from '../../src/infra/crypto/hash.mjs';
import { decodeBase58 } from '../../src/chains/utils/bytes.mjs';
import {
  CONTACT_ADDRESS_CODE,
  describeContactAddressError,
  eip55ChecksumAddress,
  isEvmAddressFormat,
  isSolanaAddressFormat,
  validateContactAddress,
  validateEvmAddress,
  validateSolanaAddress
} from '../../src/domain/contacts/address.mjs';
import {
  createContactRecord,
  isContactCompatibleWithNetwork,
  isDuplicateContact,
  removeContactById
} from '../../src/domain/contacts/contact-record.mjs';

const zh = (zhText) => zhText;
const en = (_zhText, enText) => enText;
const base58Decode = decodeBase58;

// EIP-55 官方测试向量（已知答案）
const EVM_VECTORS = [
  '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
  '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
  '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb'
];

describe('EVM 地址（EIP-55 校验和）', () => {
  it('官方向量：校验和地址通过且重算结果与原文一致', () => {
    for (const address of EVM_VECTORS) {
      expect(eip55ChecksumAddress(address, keccak256Bytes)).toBe(address);
      expect(validateEvmAddress(address, { keccak256: keccak256Bytes })).toEqual({ network: 'evm', valid: true, code: null });
    }
  });

  it('反例：改动一个字母大小写后校验和不匹配', () => {
    const broken = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD';
    expect(eip55ChecksumAddress(broken, keccak256Bytes)).toBe(EVM_VECTORS[0]);
    expect(validateEvmAddress(broken, { keccak256: keccak256Bytes })).toMatchObject({
      network: 'evm',
      valid: false,
      code: CONTACT_ADDRESS_CODE.EVM_CHECKSUM
    });
  });

  it('全小写/全大写按历史口径放行（不做校验和判定）', () => {
    expect(validateEvmAddress('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed', { keccak256: keccak256Bytes })).toMatchObject({ valid: true });
    expect(validateEvmAddress('0x5AAEB6053F3E94C9B9A09F33669435E7EF1BEAED', { keccak256: keccak256Bytes })).toMatchObject({ valid: true });
  });

  it('格式反例：长度不对 / 非 hex / 缺 0x', () => {
    expect(isEvmAddressFormat('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beae')).toBe(false);
    expect(isEvmAddressFormat('5aaeb6053f3e94c9b9a09f33669435e7ef1beaed')).toBe(false);
    expect(isEvmAddressFormat('0xZZaeb6053f3e94c9b9a09f33669435e7ef1beaed')).toBe(false);
    expect(validateEvmAddress('0x1234', { keccak256: keccak256Bytes }).code).toBe(CONTACT_ADDRESS_CODE.EVM_FORMAT);
  });

  it('混合大小写但缺 keccak 原语：显式失败，绝不静默放行', () => {
    expect(validateEvmAddress(EVM_VECTORS[0], {})).toMatchObject({
      valid: false,
      code: CONTACT_ADDRESS_CODE.EVM_CHECKSUM_UNAVAILABLE
    });
  });
});

describe('Solana 地址（base58 → 32 字节公钥）', () => {
  it('已知答案：WSOL mint / 32 个 1 / Serum market 均为合法', () => {
    for (const address of [
      'So11111111111111111111111111111111111111112',
      '11111111111111111111111111111111',
      '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin'
    ]) {
      expect(isSolanaAddressFormat(address)).toBe(true);
      expect(validateSolanaAddress(address, { base58Decode })).toMatchObject({ network: 'sol', valid: true, bytes: 32 });
    }
  });

  it('反例：解码只有 31 字节 / 超长 / 非法 base58 字符', () => {
    expect(validateSolanaAddress('So1111111111111111111111111111111111111111', { base58Decode })).toMatchObject({
      valid: false,
      code: CONTACT_ADDRESS_CODE.SOL_FORMAT,
      bytes: 31
    });
    expect(validateSolanaAddress('So1111111111111111111111111111111111111111111', { base58Decode }).valid).toBe(false);
    // 0 / O / I / l 不在 base58 字母表内
    expect(validateSolanaAddress('So111111111111111111111111111111111111111O2', { base58Decode }).valid).toBe(false);
  });

  it('缺解码原语：显式失败（不靠字符长度猜合法性）', () => {
    expect(validateSolanaAddress('So11111111111111111111111111111111111111112', {})).toMatchObject({
      valid: false,
      code: CONTACT_ADDRESS_CODE.SOL_DECODER_UNAVAILABLE
    });
  });
});

describe('validateContactAddress 网络判定', () => {
  const deps = { keccak256: keccak256Bytes, base58Decode };

  it('EVM / Solana 由 Domain 判定', () => {
    expect(validateContactAddress({ address: EVM_VECTORS[0], ...deps })).toMatchObject({ network: 'evm', valid: true });
    expect(validateContactAddress({ address: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin', ...deps })).toMatchObject({ network: 'sol', valid: true });
  });

  it('其他链交给注入的 fallbackValidate（NEAR / BTC 等编码留在 Infra）', () => {
    const res = validateContactAddress({
      address: 'alice.near',
      ...deps,
      fallbackValidate: (addr) => ({ network: 'near', valid: /^[a-z0-9._-]+\.near$/.test(addr) })
    });
    expect(res).toEqual({ network: 'near', valid: true, code: null });
  });

  it('空地址与未知网络明确失败', () => {
    expect(validateContactAddress({ address: '   ', ...deps })).toEqual({ network: null, valid: false, code: CONTACT_ADDRESS_CODE.EMPTY });
    expect(validateContactAddress({ address: 'not-an-address', ...deps })).toEqual({
      network: null,
      valid: false,
      code: CONTACT_ADDRESS_CODE.UNKNOWN_NETWORK
    });
  });

  it('错误码 → 中英文提示（未知码返回 null）', () => {
    expect(describeContactAddressError({ code: CONTACT_ADDRESS_CODE.EVM_CHECKSUM }, en)).toBe('EVM address checksum mismatch; please double-check');
    expect(describeContactAddressError({ code: CONTACT_ADDRESS_CODE.SOL_FORMAT }, zh)).toBe('Solana 地址格式无效，请核对后重试');
    expect(describeContactAddressError({ code: 'SOMETHING_ELSE' }, zh)).toBeNull();
  });
});

describe('联系人归一 / 去重（大小写不敏感）', () => {
  it('createContactRecord 去空格、网络小写', () => {
    const record = createContactRecord({
      id: 'c_1',
      name: '  Alice  ',
      address: '  0xAbC  ',
      network: 'EVM',
      createdAt: '2026-01-01T00:00:00.000Z'
    });
    expect(record).toEqual({
      id: 'c_1',
      name: 'Alice',
      address: '0xAbC',
      network: 'evm',
      createdAt: '2026-01-01T00:00:00.000Z'
    });
  });

  it('isDuplicateContact 大小写不敏感，空地址不算重复', () => {
    const contacts = [{ address: '0xAbC123' }, { address: 'prl1pXYZ' }];
    expect(isDuplicateContact(contacts, ' 0xabc123 ')).toBe(true);
    expect(isDuplicateContact(contacts, 'PRL1Pxyz')).toBe(true);
    expect(isDuplicateContact(contacts, '0xdef456')).toBe(false);
    expect(isDuplicateContact(contacts, '   ')).toBe(false);
  });

  it('removeContactById 返回新数组且不改原数组', () => {
    const contacts = [{ id: 'a' }, { id: 'b' }];
    const next = removeContactById(contacts, 'a');
    expect(next).toEqual([{ id: 'b' }]);
    expect(contacts).toHaveLength(2);
  });

  it('isContactCompatibleWithNetwork：EVM 系互认，其余要求一致', () => {
    const EVM = ['eth', 'base', 'arb'];
    expect(isContactCompatibleWithNetwork('evm', 'base', EVM)).toBe(true);
    expect(isContactCompatibleWithNetwork('sol', 'sol', EVM)).toBe(true);
    expect(isContactCompatibleWithNetwork('sol', 'base', EVM)).toBe(false);
    expect(isContactCompatibleWithNetwork('', 'base', EVM)).toBe(false);
  });
});
