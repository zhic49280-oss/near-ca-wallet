// Shared kernel · HTML 转义唯一实现（纯函数，零依赖）。
export function escapeHtml(str: unknown): string {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
