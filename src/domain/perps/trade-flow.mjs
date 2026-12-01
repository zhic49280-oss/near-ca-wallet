/**
 * 永续交易动作编排统一出口（Domain 层）。
 *
 * 2026-12 拆分（单文件 407 行 → 两个聚焦模块，均 < 300 行）：
 * - `trade-preview.mjs`：平仓 / 反手 / 撤单 / 现货划转 + 公共小工具；
 * - `trade-exec.mjs`：下单 / 持仓 TP-SL / 批量全平与全部撤单。
 *
 * 本文件只做 re-export，保留既有 import 路径（单测 / 旧层桥接）不变。
 */

export * from './trade-preview.mjs';
export * from './trade-exec.mjs';
