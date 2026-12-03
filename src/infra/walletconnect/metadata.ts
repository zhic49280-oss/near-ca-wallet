// Infra · WalletConnect 客户端元数据（DApp 授权页展示的应用身份）。
// 纯函数：只读 location，不碰 state / DOM / 网络。非 https 域名回落到项目主页，避免把 localhost 暴露给 DApp。
//
// 类型口径：只把 location 收窄成「有 origin 的宿主对象」；hostname/localhost 判定与回退 URL 逐字保留。
const NEXUS_WC_ICONS: readonly string[] = Object.freeze([
  'https://raw.githubusercontent.com/zhic49280-oss/near-ca-wallet/main/assets/nexus-logo-192.png',
  'https://raw.githubusercontent.com/zhic49280-oss/near-ca-wallet/main/assets/nexus-logo-512.png'
]);

/** DApp 授权页看到的钱包元数据。 */
export interface WcMetadata {
  name: string;
  description: string;
  url: string;
  icons: string[];
}

/** 宿主 location 的最小面（浏览器为 Location，测试可传裸对象）。 */
interface LocationLike {
  origin?: string;
}

export function resolveWcMetadata(
  locationLike: LocationLike | null = typeof location !== 'undefined' ? location : null
): WcMetadata {
  let originUrl = '';
  try {
    const origin = locationLike && locationLike.origin ? String(locationLike.origin) : '';
    if (/^https:\/\/[^/]+$/i.test(origin)) {
      const u = new URL(origin);
      if (u.hostname && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') originUrl = u.origin;
    }
  } catch (_) {}
  return {
    name: 'Nexus Wallet',
    description: 'Self-Custody Chain Abstraction Wallet',
    url: originUrl || 'https://near.org',
    icons: [...NEXUS_WC_ICONS]
  };
}
