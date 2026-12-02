// Infra · 底部面板打开/关闭登记与滚动锁计数（零 DOM、零 State）。
// 规则（原 ui-controller/000-core 确认弹窗内联记账，以及 020-navigation 的显隐约束）：
// 1. 打开登记：同一面板重复打开只保留一份并置顶（不产生第二份锁）；
// 2. 堆叠关闭：closeAll 按「栈顶→栈底」顺序返回关闭列表，close 单个返回下一个栈顶；
// 3. 滚动锁计数：每打开一个面板持有一把锁，全部关闭后归零（等价旧层「有 .open 就锁 body」）；
// 4. 互斥打开计划：planSheetOpen 给出打开新面板前需要先关闭的旧面板（栈顶优先）。
// 旧分片只负责把计划落成 classList / aria-hidden / body class，规则集中在这里。

/** 创建一个空的底部面板登记表。 */
export function createSheetRegistry() {
  const stack = [];

  const lastIndexOf = (id) => {
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i] === id) return i;
    }
    return -1;
  };

  const snapshot = (extra = {}) => Object.assign({
    openIds: stack.slice(),
    top: stack.length ? stack[stack.length - 1] : null,
    scrollLockCount: stack.length,
    scrollLocked: stack.length > 0
  }, extra);

  function close(id) {
    const index = lastIndexOf(id);
    if (index === -1) return snapshot({ closed: false, closedId: null });
    stack.splice(index, 1);
    return snapshot({ closed: true, closedId: id });
  }

  function closeAll() {
    const closedIds = stack.slice().reverse();
    stack.length = 0;
    return snapshot({ closedIds });
  }

  return {
    /** 打开登记：已存在则移到栈顶；返回打开后的快照。 */
    open(id) {
      if (!id) return snapshot({ opened: false, reopened: false, closed: [] });
      const index = lastIndexOf(id);
      if (index !== -1) {
        stack.splice(index, 1);
        stack.push(id);
        return snapshot({ opened: true, reopened: true, closed: [] });
      }
      stack.push(id);
      return snapshot({ opened: true, reopened: false, closed: [] });
    },

    /** 关闭登记：不在栈里返回 closed:false（幂等）。 */
    close,

    /** 关闭栈顶（等价旧的「关闭最上面那层」）。 */
    closeTop() {
      if (!stack.length) return snapshot({ closed: false, closedId: null });
      return close(stack[stack.length - 1]);
    },

    /** 全部关闭，返回按栈顶→栈底排列的关闭顺序。 */
    closeAll,

    isOpen(id) { return lastIndexOf(id) !== -1; },
    openIds() { return stack.slice(); },
    top() { return stack.length ? stack[stack.length - 1] : null; },
    size() { return stack.length; },
    scrollLockCount() { return stack.length; },
    isScrollLocked() { return stack.length > 0; }
  };
}

/**
 * 互斥打开计划：底部面板同一时刻只显示一层。
 * 返回需要先关闭的旧面板（栈顶优先）与打开后的登记状态。
 */
export function planSheetOpen(openIds, nextId) {
  const current = Array.isArray(openIds) ? openIds.filter(Boolean) : [];
  const top = current.length ? current[current.length - 1] : null;
  if (!nextId) return { closeIds: [], openIds: current.slice(), top, scrollLockCount: current.length };
  const closeIds = current.filter((id) => id !== nextId).reverse();
  return {
    closeIds,
    openIds: [nextId],
    top: nextId,
    scrollLockCount: 1
  };
}

/** 滚动锁是否应生效（供旧层映射 body/html class）。 */
export function shouldLockSheetScroll(openIds) {
  return Array.isArray(openIds) ? openIds.filter(Boolean).length > 0 : Number(openIds) > 0;
}
