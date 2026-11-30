// Domain 层 · 联系人记录（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；地址格式校验由调用方注入结果。

function normalizeAddress(address) {
  return String(address || '').trim().toLowerCase();
}

/** 生成联系人记录；调用方负责地址格式校验与 id 生成。 */
export function createContactRecord({
  id,
  name,
  address,
  network,
  createdAt
} = {}) {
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
export function isDuplicateContact(contacts, address) {
  const needle = normalizeAddress(address);
  if (!needle) return false;
  return Array.isArray(contacts)
    ? contacts.some((contact) => normalizeAddress(contact && contact.address) === needle)
    : false;
}

/** 删除指定 id 的联系人，返回新数组，不修改原数组。 */
export function removeContactById(contacts, id) {
  const target = String(id || '');
  return Array.isArray(contacts)
    ? contacts.filter((contact) => String(contact && contact.id) !== target)
    : [];
}

/**
 * 联系人网络是否与目标链兼容。
 * EVM 系（eth/base/arb/...）统一视为 evm；其余要求网络完全一致。
 */
export function isContactCompatibleWithNetwork(contactNetwork, destinationBlockchain, evmChainKeys = []) {
  const contact = String(contactNetwork || '').toLowerCase();
  const destination = String(destinationBlockchain || '').toLowerCase();
  if (!contact || !destination) return false;
  if (contact === destination) return true;
  const evmSet = new Set((evmChainKeys || []).map((key) => String(key).toLowerCase()));
  return contact === 'evm' && evmSet.has(destination);
}
