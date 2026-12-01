// Domain 层 · UI 导航（Tab 切换 / 返回栈 / 面板滚动锁定与恢复 / 下拉手势数学）出口。
// 过渡期：发布到 globalThis.NearCAExecution.uiNav，供旧分片 020-navigation 薄 delegate 调用；
// 删除旧分片后移除 publish。
import * as uiNavigation from './navigation.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

export * from './navigation.mjs';

publishExecutionBridge('uiNav', { ...uiNavigation });
