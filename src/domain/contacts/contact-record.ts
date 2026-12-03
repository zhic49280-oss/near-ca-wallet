// Domain 层 · 联系人记录（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；地址格式校验由调用方注入结果。

function normalizeAddress(address: unknown): string {
  return String(address || '').trim().toLowerCase();
}

/** 联系人记录输入（调用方已做地址格式校验；这里只做归一化）。 */
export interface ContactRecordInput {
  id?: unknown;
  name?: unknown;
  address?: unknown;
  network?: unknown;
  createdAt?: string | null;
}

/** 归一化后的联系人记录（network 一律小写）。 */
export interface ContactRecord {
  id: string;
  name: string;
  address: string;
  network: string;
  createdAt: string;
}

/** 生成联系人记录；调用方负责地址格式校验与 id 生成。 */
export function createContactRecord({
  id,
  name,
  address,
  network,
  createdAt
}: ContactRecordInput = {}): ContactRecord {
  const trimmedName = String(name || '').trim();
  const trimmedAddress = String(address || '').trim();
  if (!trimmedName || !trimmedAddress) {
    throw new Error('CONTACT_NAME_AND_ADDRESS_REQUIRED');
  }
  return {
    id: String(id || ''),
    name: trimmedName,
    address: trimmedAddress,
    network: String(network || '').toLowerCase(),
    createdAt: createdAt || new Date().toISOString()
  };
}

/** 地址去重（大小写不敏感）；空地址不视为重复。 */
export function isDuplicateContact(
  contacts: ReadonlyArray<{ address?: unknown }> | null | undefined,
  address: unknown
): boolean {
  const needle = normalizeAddress(address);
  if (!needle) return false;
  return Array.isArray(contacts)
    ? contacts.some((contact) => normalizeAddress(contact && contact.address) === needle)
    : false;
}

/** 删除指定 id 的联系人，返回新数组，不修改原数组。 */
export function removeContactById<T extends { id?: unknown }>(
  contacts: ReadonlyArray<T> | null | undefined,
  id: unknown
): T[] {
  const target = String(id || '');
  return Array.isArray(contacts)
    ? contacts.filter((contact) => String(contact && contact.id) !== target)
    : [];
}

/**
 * 联系人网络是否与目标链兼容。
 * EVM 系（eth/base/arb/...）统一视为 evm；其余要求网络完全一致。
 */
export function isContactCompatibleWithNetwork(
  contactNetwork: unknown,
  destinationBlockchain: unknown,
  evmChainKeys: ReadonlyArray<unknown> = []
): boolean {
  const contact = String(contactNetwork || '').toLowerCase();
  const destination = String(destinationBlockchain || '').toLowerCase();
  if (!contact || !destination) return false;
  if (contact === destination) return true;
  const evmSet = new Set((evmChainKeys || []).map((key) => String(key).toLowerCase()));
  return contact === 'evm' && evmSet.has(destination);
}
