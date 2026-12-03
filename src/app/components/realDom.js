/**
 * Node 单测会注入最小 `document` 桩（只有 getElementById/querySelector）。
 * Preact DOM 渲染需要 createElement/createElementNS/createTextNode 与真实节点树；
 * 对非真实 DOM 的容器直接跳过渲染，由旧层/调用方走视图模型或 innerHTML 兜底。
 */
export function isRealDomNode(el) {
  const doc = el && el.ownerDocument;
  return Boolean(doc && typeof doc.createElementNS === 'function' && typeof doc.createElement === 'function');
}

export function hasRealDocument(doc = typeof document !== 'undefined' ? document : null) {
  return Boolean(doc && typeof doc.createElementNS === 'function' && typeof doc.createElement === 'function');
}
