// Infra 层 · 质押/理财池静态表（唯一数据源）。
// 依赖规则：纯数据 + 纯查表，不依赖任何上层、不做 I/O、不读全局、不做国际化。
// 迁移来源：原 src/parts/chain-contracts/010-staking-pools-data.part.js（旧分片只保留引用转发 shim）。
// 字段语义（apy/rate/tvlText/stakersCount）由指标抓取层在运行期回填；缺值一律 null（UI 显示 `--`），绝不写 0。

export const POOL_ICON_NEAR =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%2300EC97'/%3E%3Cpath d='M21.4 9.2l-3.9 5.8c-.3.4.2.9.6.5l3.8-3.1c.1-.1.3 0 .3.2v7.2c0 .2-.2.3-.3.1l-9.9-11.8c-.5-.6-1.2-.9-2-.9h-.6c-1.4 0-2.5 1.1-2.5 2.5v12.8c0 1.4 1.1 2.5 2.5 2.5.9 0 1.7-.5 2.2-1.2l3.9-5.8c.3-.4-.2-.9-.6-.5l-3.8 3.1c-.1.1-.3 0-.3-.2v-7.2c0-.2.2-.3.3-.1l9.9 11.8c.5.6 1.2.9 2 .9h.6c1.4 0 2.5-1.1 2.5-2.5V10.5c0-1.4-1.1-2.5-2.5-2.5-.9 0-1.7.5-2.2 1.2z' fill='%23000'/%3E%3C/svg%3E";
export const POOL_ICON_RNEAR =
  'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzIiIGhlaWdodD0iMzIiIHZpZXdCb3g9IjAgMCAzMiAzMiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPGcgY2xpcC1wYXRoPSJ1cmwoI2NsaXAwXzIwMjE2XzIyNzQpIj4KPGNpcmNsZSBjeD0iMTYiIGN5PSIxNiIgcj0iMTUuNSIgZmlsbD0iYmxhY2siIHN0cm9rZT0iIzRDNEM0QyIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTEwLjY1NTEgMTEuOTg3MlYyMC4wOTY4TDE0LjY3MTcgMTYuOTk4NEwxNS4wNzMzIDE3LjM2MjFMMTEuNzA1MiAyMi4yNTk5QzEwLjQ1MzcgMjMuNDQ1MiA4LjI0NTEyIDIyLjY0MzIgOC4yNDUxMiAyMS4wMDM1VjEwLjk5MDhDOC4yNDUxMiA5LjI5NDg4IDEwLjU4MyA4LjUyMjM3IDExLjc4OTYgOS44MTk2M0wyMS4wOTgzIDE5LjgyNzdWMTIuMDUwOUwxNy40ODMzIDE0LjgxNjVMMTcuMDgxNyAxNC40NTI5TDE5Ljk0NjUgOS44ODA5MkMyMS4xNDIyIDguNTU5NjMgMjMuNTA4MiA5LjMyNTE0IDIzLjUwODIgMTEuMDMzM1YyMC44MjQxQzIzLjUwODIgMjIuNTIwMSAyMS4xNzA0IDIzLjI5MjYgMTkuOTYzNyAyMS45OTUzTDEwLjY1NTEgMTEuOTg3MloiIGZpbGw9IiMwMEY3QTUiLz4KPC9nPgo8ZGVmcz4KPGNsaXBQYXRoIGlkPSJjbGlwMF8yMDIxNl8yMjc0Ij4KPHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiBmaWxsPSJ3aGl0ZSIvPgo8L2NsaXBQYXRoPgo8L2RlZnM+Cjwvc3ZnPgo=';
export const POOL_ICON_XRHEA =
  'data:image/png;base64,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';
export const POOL_ICON_ORHEA =
  'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAiIGhlaWdodD0iMjAiIHZpZXdCb3g9IjAgMCAyMCAyMCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPGcgY2xpcC1wYXRoPSJ1cmwoI2NsaXAwXzIxNDcyXzc0MjIpIj4KPHBhdGggZD0iTTEwIDAuMzQ5NjA5QzE1LjMyOTYgMC4zNDk2MDkgMTkuNjUwNCA0LjY3MDQ1IDE5LjY1MDQgMTBDMTkuNjUwNCAxNS4zMjk1IDE1LjMyOTYgMTkuNjUwNCAxMCAxOS42NTA0QzQuNjcwNDUgMTkuNjUwNCAwLjM0OTYwOSAxNS4zMjk1IDAuMzQ5NjA5IDEwQzAuMzQ5NjA5IDQuNjcwNDYgNC42NzA0NSAwLjM0OTYyMiAxMCAwLjM0OTYwOVoiIGZpbGw9IiMwOTEyMUEiIHN0cm9rZT0iIzRDNEM0QyIgc3Ryb2tlLXdpZHRoPSIwLjciLz4KPHBhdGggZD0iTTEwLjEwNjQgMTUuNDYwOUwxMS4zODY3IDE2LjUyNjRMMTEuMDUzNyAxNi44MTI1TDEwLjA3ODEgMTUuNDk5TDkuMTAzNTIgMTYuODEyNUw4Ljc3MDUxIDE2LjUyNjRMMTAuMDQ5OCAxNS40NjA5TDkuOTU3MDMgMTUuMzM1OUwxMC4wNzgxIDE1LjQzNjVMMTAuMjAwMiAxNS4zMzU5TDEwLjEwNjQgMTUuNDYwOVpNNy41MzIyMyAxMy40MzE2QzguOTQzMjMgMTMuODEyNiA5LjcwOTM5IDE0LjgyODYgOS45MTYwMiAxNS4yODkxQzkuODkxNDUgMTUuMjg0MyA5Ljg2NzIzIDE1LjI3NjkgOS44NDI3NyAxNS4yNzE1QzguODg4NTEgMTUuOTkyNyA3LjQxMTc0IDE2LjA4NDQgNi44OTE2IDE1LjgxNTRDNy45MDg3NCAxNS4xNDM1IDguOTYwNjcgMTUuMTAyMyA5LjU2MTUyIDE1LjE5MzRDOC41MjkwMSAxNC44NDkxIDcuNjYwNzQgMTMuOTQ1MiA3LjUzMjIzIDEzLjQzMTZaTTEyLjYyODkgMTMuNDMxNkMxMi41MDAxIDEzLjk0NjQgMTEuNjI3NSAxNC44NTI4IDEwLjU5MTggMTUuMTk1M0MxMS4xOTAxIDE1LjEwMTQgMTIuMjUwOSAxNS4xMzggMTMuMjc2NCAxNS44MTU0QzEyLjc1NTkgMTYuMDg0NiAxMS4yNzc0IDE1Ljk5MjkgMTAuMzIzMiAxNS4yNzA1QzEwLjI5NzEgMTUuMjc2NCAxMC4yNzE0IDE1LjI4NCAxMC4yNDUxIDE1LjI4OTFDMTAuNDUxOSAxNC44Mjg2IDExLjIxOCAxMy44MTI2IDEyLjYyODkgMTMuNDMxNlpNMTEuNzE2OCAxNC44NDQ3QzEyLjAzNDkgMTQuNjgwNSAxMy4wODE4IDE0LjQyMTYgMTMuODkyNiAxNC45Mjc3QzEzLjU2MDkgMTUuMTgxNiAxMi40NzM0IDE1LjIzOSAxMS43MTY4IDE0Ljg0NDdaTTUuOTQxNDEgMTQuOTA3MkM2LjgwOTk0IDE0LjM2NDkgNy45MzE5MiAxNC42NDE1IDguMjcyNDYgMTQuODE3NEM3LjQ2MjE3IDE1LjIzOTggNi4yOTY5MyAxNS4xNzkxIDUuOTQxNDEgMTQuOTA3MlpNMy45MDYyNSAxMy44MzVDNC4zMzQzOCAxMy42NjE3IDUuODM2NDMgMTMuMzc1NiA2Ljk0NTMxIDE0LjM1MTZDNi42NTIyOCAxNC41Mzg2IDQuNzA3MjcgMTQuNTQgMy45MDYyNSAxMy44MzVaTTEzLjIxNDggMTQuMzUxNkMxNC4zMjM3IDEzLjM3NTYgMTUuODI1NyAxMy42NjE3IDE2LjI1MzkgMTMuODM1QzE1LjQ1MjUgMTQuNTQgMTMuNTA2OSAxNC41Mzg3IDEzLjIxNDggMTQuMzUxNlpNNS44MTkzNCAxMS43Njc2QzYuMjMyOTEgMTEuOTc0NCA3LjQzOTM4IDEyLjkxMDkgNy40Mzk0NSAxNC4zODY3QzcuMTA1MyAxNC4yOTA3IDUuODE5NDggMTIuODM0MSA1LjgxOTM0IDExLjc2NzZaTTE0LjM1MTYgMTEuNzY3NkMxNC4zNTE0IDEyLjgzNDQgMTMuMDY0MiAxNC4yOTE1IDEyLjczMDUgMTQuMzg2N0MxMi43MzA1IDEyLjkxMDUgMTMuOTM4MyAxMS45NzQxIDE0LjM1MTYgMTEuNzY3NlpNMy45MDYyNSAxMi4xMjIxQzQuMzY4MTMgMTIuMTE3NCA1Ljg3MDcgMTIuNDAwMiA2LjU0NDkyIDEzLjcxMzlDNi4yMDQwOCAxMy43ODA5IDQuMzkzNDIgMTMuMDcxMiAzLjkwNjI1IDEyLjEyMjFaTTE2LjI1MzkgMTIuMTIyMUMxNS43NjY1IDEzLjA3MTMgMTMuOTU1NiAxMy43ODEyIDEzLjYxNTIgMTMuNzEzOUMxNC4yODkzIDEyLjQwMDEgMTUuNzkxOCAxMi4xMTc1IDE2LjI1MzkgMTIuMTIyMVpNNC45NjI4OSAxMC4yODcxQzUuMzAyOTkgMTAuNzAyNiA1LjYwOTY1IDExLjQzMjMgNS4yMTA5NCAxMi4zNDY3QzUuMDI5OTUgMTIuMTk3NyA0LjY3NDg0IDEwLjk0ODEgNC45NjI4OSAxMC4yODcxWk0xNS4yNDggMTAuMzk0NUMxNS41MTY2IDExLjAxMTUgMTUuMTg0NSAxMi4xNzc0IDE1LjAxNTYgMTIuMzE2NEMxNC42NDM2IDExLjQ2MjkgMTQuOTMwNSAxMC43ODIyIDE1LjI0OCAxMC4zOTQ1Wk0yLjk2ODc1IDEwLjM3MTFDMy42MzgwNyAxMC40NzYzIDQuNTQwNjcgMTAuOTA1NiA0LjkzNDU3IDEyLjEwMDZDNC42Mzg5NSAxMi4xMTIzIDMuMzAyMjEgMTEuNTI4NSAyLjk2ODc1IDEwLjM3MTFaTTE3LjIwNyAxMC4zNzExQzE2Ljg3MzYgMTEuNTI4NSAxNS41MzY3IDEyLjExMjQgMTUuMjQxMiAxMi4xMDA2QzE1LjYzNTEgMTAuOTA1NiAxNi41Mzc3IDEwLjQ3NjMgMTcuMjA3IDEwLjM3MTFaTTMuMzMzMDEgOC43Mjc1NEMzLjkzNzYyIDkuMDMzMDYgNC42NjQ0NiA5LjcxODQyIDQuNjcxODggMTAuOTc2NkM0LjM4NzAzIDEwLjg5NzEgMy4yOTQ0OSA5LjkzMTM1IDMuMzMzMDEgOC43Mjc1NFpNMTYuODI0MiA4LjcyNzU0QzE2Ljg2MjcgOS45MzA3NiAxNS43NzE4IDEwLjg5NjIgMTUuNDg2MyAxMC45NzY2QzE1LjQ5MzcgOS43MTg1MyAxNi4yMTk2IDkuMDMzMSAxNi44MjQyIDguNzI3NTRaTTUuNTQ5OCA3Ljc2MzY3QzUuNjk1MzcgOC40MjQ3NiA1LjYyMzk0IDkuNDIwMTEgNC42NTMzMiAxMC4yMjE3QzQuNTM0OTQgOS45NTAzIDQuNTkyNTkgOC40OTUxNCA1LjU0OTggNy43NjM2N1pNMTQuNjA3NCA3Ljc2MzY3QzE1LjU2NDQgOC40OTUxIDE1LjYyMjIgOS45NTAxMyAxNS41MDM5IDEwLjIyMTdDMTQuNTMzMiA5LjQyMDEgMTQuNDYxOSA4LjQyNDc4IDE0LjYwNzQgNy43NjM2N1pNMy4zODM3OSA2LjkwOTE4QzMuOTE3MzYgNy4zMjYzNyA0LjU3NjU4IDguMDU0NSA0LjMzODg3IDkuMjkwMDRDNC4wNzQ2MSA5LjE1NjE2IDMuMTExOTMgOC4wODIwMSAzLjM4Mzc5IDYuOTA5MThaTTE2Ljc3NzMgNi45MDkxOEMxNy4wNDk0IDguMDgyNDUgMTYuMDg2MiA5LjE1NjcgMTUuODIyMyA5LjI5MDA0QzE1LjU4NDcgOC4wNTQ3OSAxNi4yNDM4IDcuMzI2NDEgMTYuNzc3MyA2LjkwOTE4Wk0xNS41NTc2IDYuMTg5NDVDMTYuMTQ5MyA2Ljk0MzE4IDE1LjgxNzEgOC4wNDE2NyAxNS42NzE5IDguMjI2NTZDMTUuMjI3NSA3LjQ0NjY5IDE1LjQxNzYgNi42NTA4OSAxNS41NTc2IDYuMTg5NDVaTTQuNjEyMyA2LjE3NDhDNC43NTI4MiA2LjYzODEgNC45NDIwMiA3LjQzNjEyIDQuNDk2MDkgOC4yMTg3NUM0LjM1MDE3IDguMDMxODEgNC4wMTg3NyA2LjkzMDgyIDQuNjEyMyA2LjE3NDhaTTYuODkyNTggNi4wNTU2NkM2LjYyNDk1IDYuNTk5ODMgNi4xMTU0NSA3LjQ5MzIxIDUuMDM3MTEgNy44MjkxQzUuMDYyOTQgNy41MzQwMSA1LjcwMTg4IDYuMjQxMTYgNi44OTI1OCA2LjA1NTY2Wk0xMy4yNzY0IDYuMDU1NjZDMTQuNDY2OCA2LjI0MTQyIDE1LjEwNSA3LjUzNCAxNS4xMzA5IDcuODI5MUMxNC4wNTI2IDcuNDkzMjEgMTMuNTQ0IDYuNTk5ODQgMTMuMjc2NCA2LjA1NTY2Wk01LjU0Njg4IDQuMzM4ODdDNS44NTg5OCA0Ljg2MTgyIDUuODU5MzIgNi4wNTIxNyA1LjE0NDUzIDYuOTU3MDNDNC45NzQwNyA2LjcxNTQ2IDQuNzU1NzkgNS4yNDc0OCA1LjU0Njg4IDQuMzM4ODdaTTE0LjYxMTMgNC4zMzg4N0MxNS40MDI0IDUuMjQ3NDYgMTUuMTg0MSA2LjcxNTM3IDE1LjAxMzcgNi45NTcwM0MxNC4yOTg5IDYuMDUyMTYgMTQuMjk5MiA0Ljg2MTgyIDE0LjYxMTMgNC4zMzg4N1pNNy4yNDQxNCA0LjEzOTY1QzcuMjg0MDcgNC43NDcyOSA2Ljc0MjAzIDUuODA3OSA1LjY5MzM2IDYuMjg5MDZDNS42NTE0IDUuOTk2NTggNi4xMjU4MiA0LjU4OTU1IDcuMjQ0MTQgNC4xMzk2NVpNMTIuOTIxOSA0LjEzOTY1QzE0LjA0IDQuNTg5NjcgMTQuNTE0NiA1Ljk5NjYgMTQuNDcyNyA2LjI4OTA2QzEzLjQyNCA1LjgwNzg5IDEyLjg4MTkgNC43NDcyOSAxMi45MjE5IDQuMTM5NjVaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNOC42NjM5MSA2LjQ5MDUyTDguNTI3MjkgNi45Mzg2N0w5LjIxMjEyIDYuOTEwNjRMOS4yNzQzIDYuNjk3OUM5LjI3MTU2IDYuNTgzMzYgOS4xMjMzMSA2LjAyNTEyIDkuMDk4OTEgNS45MzM5NkM5LjA5ODU4IDUuOTMwNTYgOS4wOTc1NSA1LjkyNjE0IDkuMDk1NTMgNS45MjA1MkM4Ljk3NDg3IDYuMDA5NjcgOC42NjM5MSA2LjQ5MDUyIDguNjYzOTEgNi40OTA1MloiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGQ9Ik04LjQ2MDY1IDcuMzY2MDdMOC4xNTQ0MiA4LjM1NTk4TDguNjg1MzIgOS4zOTQ4N0w5LjQ3ODE3IDkuNDYwMTVMOS44NDc0NCA4Ljk2MTk5TDkuODQwMTMgOC4zODg5NUw5LjU0MTEzIDcuNTQwNTlMOC40NjA2NSA3LjM2NjA3WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZD0iTTcuMDg0OTUgOC4yMTYxN0w3LjIwNzUxIDguMDc4MjhMNy4zMDg0NCA4LjQyNDUxTDcuNDQyNTEgOC43OTk2M0w3LjM4MDUxIDguODk1MTNMNi45NTIyNiA5LjAzODUzTDYuODIzNTggOC44NTUwM0w3LjA4NDk1IDguMjE2MTdaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNNi45NzA1NyAxMC4zMTUzTDYuNzg4MDkgOS40NzM4Nkw3Ljg5NzAzIDkuMTcxOTNMOC42OTM1OCAxMC4zMDc5TDcuODk3MDMgMTEuMTc5Mkw2Ljk3MDU3IDEwLjMxNTNaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNMTAuNjQwNiA2LjA4MzQzTDEwLjc1MTIgNS44MzQ5NkwxMS4zMjEyIDYuNjQ3ODJMMTEuMjY4OCA2LjcwMjYxTDEwLjc4MjIgNi44NTM5N0wxMC42NjIzIDYuNTgxNDdMMTAuNjQwNiA2LjA4MzQzWiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZD0iTTEwLjMxMDkgOC4zOTU1NUwxMC41Njg1IDcuMjYwMDlMMTEuNDI5OCA3LjEyNzc0TDEyLjAwMzkgOC4xMDg4NEwxMS43NDE0IDkuMTc2NDJMMTEuMzQwMiA5LjQ1NzIyTDEwLjcwNzkgOS4yODY2OEwxMC4zMTA5IDguMzk1NTVaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNNy45MjkxIDExLjc3N0w4Ljg5NDIgMTAuOTQ1Nkw5Ljg1OTI2IDkuODMwNTZMMTEuMDIyNyAxMC4xOTM0TDExLjc2OTggMTEuMjU4OUwxMi41NDg3IDEyLjQ1ODZMMTEuOTU2NyAxMi45NDMzTDEwLjIwMTcgMTMuMzExM0w3Ljk3MDIgMTIuODY4Nkw3LjcyOTA3IDEyLjIwMDdMNy45MjkxIDExLjc3N1oiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGQ9Ik0xMi45MjYzIDcuODA1NjRMMTIuODcxMyA4LjEyOTMyTDEyLjgzMzIgOC40MDA0NkwxMy4zMzk5IDguNjIxNDJMMTMuNDAyNSA4LjE5NTA4TDEzLjEwMzIgNy44ODU1NEwxMi45MjYzIDcuODA1NjRaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNMTIuNDg5MyA4LjkzMTMyTDExLjYxNTYgMTAuMTkzM0wxMi4zMzQ3IDExLjE3OTJMMTIuNzI2NiAxMS4yMDVMMTMuNDAyNCA5Ljg3ODA5TDEzLjE4ODIgOS4yNjA2MkwxMi40ODkzIDguOTMxMzJaIiBmaWxsPSJ3aGl0ZSIvPgo8L2c+CjxkZWZzPgo8Y2xpcFBhdGggaWQ9ImNsaXAwXzIxNDcyXzc0MjIiPgo8cmVjdCB3aWR0aD0iMjAiIGhlaWdodD0iMjAiIGZpbGw9IndoaXRlIi8+CjwvY2xpcFBhdGg+CjwvZGVmcz4KPC9zdmc+Cg==';
export const POOL_ICON_STNEAR =
  "data:image/svg+xml;utf8,%3csvg width='96' height='96' viewBox='0 0 96 96' fill='none' xmlns='http://www.w3.org/2000/svg'%3e%3crect width='96' height='96' rx='48' fill='white'/%3e%3cpath fill-rule='evenodd' clip-rule='evenodd' d='M48.0006 20L41.2575 26.7431L48.0006 33.4862L54.7437 26.7431L48.0006 20ZM37.281 30.7188L30.7144 37.2853L47.9998 54.5707L65.2851 37.2853L58.7186 30.7188L47.9998 41.4376L37.281 30.7188ZM26.7384 41.261L19.9953 48.0041L47.9995 76.0083L76.0037 48.0041L69.2606 41.2611L47.9995 62.5221L26.7384 41.261Z' fill='%23231B51'/%3e%3c/svg%3e";
export const POOL_ICON_LINEAR =
  "data:image/svg+xml;utf8,%3Csvg width='40' height='40' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill-rule='evenodd' clip-rule='evenodd' d='M30.74 28.78c.21-.36.32-.78.32-1.21v-6.33c0-.24-.06-.46-.17-.66-.12-.21-.28-.38-.48-.49l-16.86-9.77c-.35-.2-.73-.31-1.13-.32-.64 0-1.24.26-1.69.72-.45.45-.7 1.07-.71 1.71v6.39c0 .24.06.47.18.67.11.21.28.37.48.48l16.82 9.71c.36.22.77.32 1.19.32.41 0 .82-.12 1.19-.33.36-.21.66-.52.86-.89zm.32-16.27c0-.42-.1-.84-.29-1.21-.2-.38-.49-.7-.85-.93-.36-.22-.78-.34-1.21-.34-.42 0-.84.12-1.21.34l-4.97 2.81c-.04.02-.08.07-.1.12-.03.04-.04.1-.04.14 0 .06.01.11.04.16.02.04.06.08.1.1l8.05 4.62c.05.02.1.04.15.04.05 0 .1-.02.15-.05.04-.02.08-.06.11-.11.02-.04.04-.1.03-.15l.04-5.54zM10.05 27.5c-.01.43.08.86.28 1.23.2.38.49.7.85.93.36.22.78.34 1.2.34.42 0 .83-.12 1.2-.34l4.92-2.85c.04-.02.08-.06.1-.11.03-.04.05-.1.05-.15 0-.05-.02-.11-.05-.15-.02-.05-.06-.09-.1-.12l-8.05-4.6c-.05-.03-.09-.04-.15-.04-.05 0-.1.01-.15.04-.05.02-.08.07-.11.12-.02.04-.04.09-.04.14l.05 5.56z' fill='url(%23paint0_linear_186_370)'/%3E%3Cdefs%3E%3ClinearGradient id='paint0_linear_186_370' x1='11.135' y1='11.152' x2='30.145' y2='30.457' gradientUnits='userSpaceOnUse'%3E%3Cstop stop-color='%231BB3CC'/%3E%3Cstop offset='1' stop-color='%23824ACC'/%3E%3C/linearGradient%3E%3C/defs%3E%3C/svg%3E";
export const POOL_ICON_NEARX =
  "data:image/svg+xml;utf8,%3Csvg width='24' height='24' viewBox='0 0 24 24' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill-rule='evenodd' clip-rule='evenodd' d='M24 12C24 18.6274 18.6274 24 12 24C5.37258 24 0 18.6274 0 12C0 5.37258 5.37258 0 12 0C18.6274 0 24 5.37258 24 12ZM17.1421 21.3847L21.3848 17.1421L19.3669 15.1243C18.5576 17.0302 17.0303 18.5576 15.1243 19.3669L17.1421 21.3847ZM9.4329 19.5792C7.45318 18.9089 5.82112 17.4847 4.87847 15.6484L3.24263 17.2842L7.48527 21.5269L9.4329 19.5792ZM4.63307 8.87568C5.4424 6.96973 6.96977 5.44237 8.87573 4.63305L7.24263 2.99995L2.99999 7.24259L4.63307 8.87568ZM15.6484 4.87847L17.3848 3.14209L21.6274 7.38473L19.5792 9.4329C18.9089 7.45318 17.4847 5.82112 15.6484 4.87847Z' fill='%232FA8AF'/%3E%3Cpath d='M8.00119 11.9921C8.00119 11.0268 8.00119 10.0615 8.00119 9.09612C8.00119 8.50505 8.16497 8.1743 8.56285 8.05781C8.97778 7.93628 9.40619 7.97917 9.79565 8.45228C11.3533 10.3447 12.9343 12.218 14.5092 14.0959C14.5692 14.1676 14.6117 14.3122 14.734 14.2626C14.8496 14.2157 14.7858 14.0805 14.786 13.9878C14.7904 12.6326 14.7898 11.2774 14.7868 9.92226C14.7868 9.83668 14.838 9.7162 14.7271 9.67372C14.6401 9.64029 14.5824 9.74185 14.522 9.79358C14.0492 10.1981 13.5804 10.6073 13.1088 11.0133C13.0208 11.089 12.9332 11.2118 12.8002 11.1012C12.6657 10.9894 12.7696 10.8872 12.8364 10.7881C13.3547 10.0186 13.8728 9.24898 14.3909 8.47919C14.6656 8.07085 15.0079 7.92282 15.4056 8.04141C15.786 8.15475 15.9986 8.48592 15.9992 8.97668C16.0007 10.0905 15.9996 11.2045 15.9996 12.3183C15.9996 13.2094 16.0003 14.1005 15.9994 14.9916C15.999 15.4826 15.8137 15.798 15.4512 15.9324C15.0256 16.0901 14.5767 15.9683 14.2734 15.6058C12.6823 13.705 11.0924 11.8029 9.50198 9.90144C9.46029 9.85161 9.42303 9.7961 9.37377 9.75489C9.28998 9.68487 9.21967 9.68108 9.21314 9.81797C9.20999 9.88273 9.21188 9.94791 9.21188 10.0129C9.21188 11.3496 9.21062 12.6862 9.2142 14.0227C9.21441 14.1186 9.15609 14.2557 9.26114 14.3038C9.38093 14.3587 9.45061 14.2178 9.52998 14.1503C9.98259 13.7651 10.4291 13.3728 10.8805 12.9859C10.9729 12.9066 11.0626 12.7651 11.208 12.8973C11.3402 13.0176 11.2213 13.1196 11.159 13.2127C10.6323 13.9989 10.1032 14.7837 9.57145 15.5663C9.32788 15.9248 8.9881 16.056 8.61085 15.9488C8.23739 15.8428 8.00498 15.5246 8.00287 15.0827C7.99761 14.0523 8.00119 13.022 8.00119 11.9917V11.9921Z' fill='white'/%3E%3C/svg%3E";
export const POOL_ICON_USDT =
  "data:image/svg+xml;utf8,%3Csvg width='111' height='90' viewBox='0 0 111 90' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill-rule='evenodd' clip-rule='evenodd' d='M24.4825 0.862305H88.0496C89.5663 0.862305 90.9675 1.64827 91.7239 2.92338L110.244 34.1419C111.204 35.7609 110.919 37.8043 109.549 39.1171L58.5729 87.9703C56.9216 89.5528 54.2652 89.5528 52.6139 87.9703L1.70699 39.1831C0.305262 37.8398 0.0427812 35.7367 1.07354 34.1077L20.8696 2.82322C21.6406 1.60483 23.0087 0.862305 24.4825 0.862305ZM79.8419 14.8003V23.5597H61.7343V29.6329C74.4518 30.2819 83.9934 32.9475 84.0642 36.1425L84.0638 42.803C83.993 45.998 74.4518 48.6635 61.7343 49.3125V64.2168H49.7105V49.3125C36.9929 48.6635 27.4513 45.998 27.3805 42.803L27.381 36.1425C27.4517 32.9475 36.9929 30.2819 49.7105 29.6329V23.5597H31.6028V14.8003H79.8419ZM55.7224 44.7367C69.2943 44.7367 80.6382 42.4827 83.4143 39.4727C81.0601 36.9202 72.5448 34.9114 61.7343 34.3597V40.7183C59.7966 40.8172 57.7852 40.8693 55.7224 40.8693C53.6595 40.8693 51.6481 40.8172 49.7105 40.7183V34.3597C38.8999 34.9114 30.3846 36.9202 28.0304 39.4727C30.8066 42.4827 42.1504 44.7367 55.7224 44.7367Z' fill='%23009393'/%3E%3C/svg%3E";
export const POOL_ICON_USDC =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Ccircle cx='128' cy='128' r='128' fill='%232775CA'/%3E%3Cpath fill='%23FFFFFF' d='M104,217c0,3-2.4,4.7-5.2,3.8C60,208.4,32,172.2,32,129.3c0-42.8,28-79.1,66.8-91.5c2.9-0.9,5.2,0.8,5.2,3.8v7.5c0,2-1.5,4.3-3.4,5C69.9,65.4,48,94.9,48,129.3c0,34.5,21.9,63.9,52.6,75.1c1.9,0.7,3.4,3,3.4,5V217z'/%3E%3Cpath fill='%23FFFFFF' d='M136,189.3c0,2.2-1.8,4-4,4h-8c-2.2,0-4-1.8-4-4v-12.6c-17.5-2.4-26-12.1-28.3-25.5c-0.4-2.3,1.4-4.3,3.7-4.3h9.1c1.9,0,3.5,1.4,3.9,3.2c1.7,7.9,6.3,14,20.3,14c10.3,0,17.7-5.8,17.7-14.4c0-8.6-4.3-11.9-19.5-14.4c-22.4-3-33-9.8-33-27.3c0-13.5,10.3-24.1,26.1-26.3V69.3c0-2.2,1.8-4,4-4h8c2.2,0,4,1.8,4,4v12.7c12.9,2.3,21.1,9.6,23.8,21.8c0.5,2.3-1.3,4.4-3.7,4.4h-8.4c-1.8,0-3.3-1.2-3.8-2.9c-2.3-7.7-7.8-11.1-17.4-11.1c-10.6,0-16.1,5.1-16.1,12.3c0,7.6,3.1,11.4,19.4,13.7c22,3,33.4,9.3,33.4,28c0,14.2-10.6,25.7-27.1,28.3V189.3z'/%3E%3Cpath fill='%23FFFFFF' d='M157.2,220.8c-2.9,0.9-5.2-0.8-5.2-3.8v-7.5c0-2.2,1.3-4.3,3.4-5c30.6-11.2,52.6-40.7,52.6-75.1c0-34.5-21.9-63.9-52.6-75.1c-1.9-0.7-3.4-3-3.4-5v-7.5c0-3,2.4-4.7,5.2-3.8C196,50.2,224,86.5,224,129.3C224,172.2,196,208.4,157.2,220.8z'/%3E%3C/svg%3E";
export const POOL_ICON_ETH =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23627EEA'/%3E%3Cpath d='M16.4 5v8.2l6.9 3.1L16.4 5z' fill='%23fff' fill-opacity='.6'/%3E%3Cpath d='M16.4 5L9.5 16.3l6.9-3.1V5z' fill='%23fff'/%3E%3Cpath d='M16.4 21.5V27l6.9-9.6-6.9 4.1z' fill='%23fff' fill-opacity='.6'/%3E%3Cpath d='M16.4 27v-5.5l-6.9-4.1L16.4 27z' fill='%23fff'/%3E%3Cpath d='M16.4 20.2l6.9-4-6.9-3v7z' fill='%23fff' fill-opacity='.2'/%3E%3Cpath d='M9.5 16.2l6.9 4v-7l-6.9 3z' fill='%23fff' fill-opacity='.6'/%3E%3C/svg%3E";
export const POOL_ICON_STETH =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%2300A3FF'/%3E%3Cpath d='M16 6l-5.5 8.5L16 17.8l5.5-3.3L16 6z' fill='%23fff'/%3E%3Cpath d='M16 19.3l-6.2-3.7c-1 2.2-.3 5.2 1.7 7.1 2.5 2.3 6.5 2.3 9 0 2-1.9 2.7-4.9 1.7-7.1L16 19.3z' fill='%23fff' fill-opacity='.85'/%3E%3C/svg%3E";
export const POOL_ICON_SUSDE =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23111827'/%3E%3Ccircle cx='16' cy='16' r='14.5' fill='none' stroke='%2338BDF8' stroke-width='1.5'/%3E%3Cpath d='M10 11h12v2.4H12.8v1.8h7.4v2.2h-7.4v1.8H22V21.5H10V11z' fill='%23fff'/%3E%3C/svg%3E";
export const POOL_ICON_KHYPE =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23072723'/%3E%3Cpath d='M22 16c0 3.3-1.8 5.2-3.8 5.2-1.7 0-2.5-1.3-3.2-2.7-.5-1-.9-1.7-1.6-1.7-.9 0-1.4 1.1-1.4 2.6 0 1.4.4 2.4.4 2.4H9.6s-.6-1.1-.6-3c0-3.1 1.6-5.6 4.1-5.6 1.8 0 2.6 1.3 3.2 2.6.5 1 .9 1.8 1.7 1.8.9 0 1.4-1 1.4-2.4 0-1.3-.4-2.2-.4-2.2h2.7s.3 1.1.3 3z' fill='%2397FCE4'/%3E%3C/svg%3E";
export const POOL_ICON_JUP =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cdefs%3E%3ClinearGradient id='jg' x1='0' y1='0' x2='32' y2='32' gradientUnits='userSpaceOnUse'%3E%3Cstop stop-color='%23C7F284'/%3E%3Cstop offset='1' stop-color='%2300BEF0'/%3E%3C/linearGradient%3E%3C/defs%3E%3Ccircle cx='16' cy='16' r='16' fill='%230D1B2A'/%3E%3Cpath d='M8.5 12.5c4.5-3.2 10.5-3.2 15 0M7.2 16.5c5.4-3.3 12.2-3.3 17.6 0M9.2 20.5c4-2.4 9.6-2.4 13.6 0' stroke='url(%23jg)' stroke-width='2.4' stroke-linecap='round' fill='none'/%3E%3C/svg%3E";
export const POOL_ICON_MSOL =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23183B37'/%3E%3Cpath d='M9 21V11l7 6.5L23 11v10' stroke='%2343D9A3' stroke-width='2.8' stroke-linecap='round' stroke-linejoin='round' fill='none'/%3E%3C/svg%3E";
export const POOL_ICON_INF =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%231E1B4B'/%3E%3Cpath d='M11.5 19.5c-2 0-3.5-1.5-3.5-3.5s1.5-3.5 3.5-3.5c2.2 0 4.5 3.5 4.5 3.5s2.3-3.5 4.5-3.5c2 0 3.5 1.5 3.5 3.5s-1.5 3.5-3.5 3.5c-2.2 0-4.5-3.5-4.5-3.5s-2.3 3.5-4.5 3.5z' stroke='%23A78BFA' stroke-width='2.4' fill='none'/%3E%3C/svg%3E";

export const STAKING_POOLS = [
  {
    id: 'rhea_rnear',
    name: 'Rhea Liquid Staking',
    protocol: 'Rhea Liquid Staking',
    category: 'staking',
    chain: 'near',
    chainLabel: 'NEAR',
    inSymbol: 'NEAR',
    outSymbol: 'rNEAR',
    icon: POOL_ICON_RNEAR,
    decimals: 24,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: 'lst.rhealab.near',
    method: 'deposit_and_stake',
    featured: true
  },
  {
    id: 'rhea_xrhea',
    name: 'Rhea xRHEA Staking',
    protocol: 'Rhea xRHEA Staking',
    category: 'staking',
    chain: 'near',
    chainLabel: 'NEAR',
    inSymbol: 'RHEA',
    outSymbol: 'xRHEA',
    icon: POOL_ICON_XRHEA,
    decimals: 18,
    isTokenStake: true,
    tokenContract: 'token.rhealab.near',
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: 'xtoken.rhealab.near',
    method: 'ft_transfer_call',
    featured: true
  },
  {
    id: 'rhea_orhea_convert',
    name: 'Rhea oRHEA Convert',
    protocol: 'Rhea oRHEA Convert',
    category: 'lending',
    chain: 'near',
    chainLabel: 'NEAR',
    inSymbol: 'oRHEA',
    outSymbol: 'RHEA',
    icon: POOL_ICON_ORHEA,
    decimals: 18,
    isTokenStake: true,
    isLockConvert: true,
    tokenContract: 'otoken.rhealab.near',
    lockTiers: null,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: 'orhea-conv.rhealab.near',
    method: 'ft_transfer_call',
    featured: true
  },
  {
    id: 'metapool_stnear',
    legacyIds: ['near'],
    name: 'Meta Pool',
    protocol: 'Meta Pool',
    category: 'staking',
    chain: 'near',
    chainLabel: 'NEAR',
    inSymbol: 'NEAR',
    outSymbol: 'stNEAR',
    icon: POOL_ICON_STNEAR,
    decimals: 24,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: 'meta-pool.near',
    method: 'deposit_and_stake',
    featured: true
  },
  {
    id: 'linear_near',
    name: 'LiNEAR Protocol',
    protocol: 'LiNEAR Protocol',
    category: 'staking',
    chain: 'near',
    chainLabel: 'NEAR',
    inSymbol: 'NEAR',
    outSymbol: 'LiNEAR',
    icon: POOL_ICON_LINEAR,
    decimals: 24,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: 'linear-protocol.near',
    method: 'deposit_and_stake',
    featured: false
  },
  {
    id: 'stader_nearx',
    name: 'Stader NearX',
    protocol: 'Stader NearX',
    category: 'staking',
    chain: 'near',
    chainLabel: 'NEAR',
    inSymbol: 'NEAR',
    outSymbol: 'NearX',
    icon: POOL_ICON_NEARX,
    decimals: 24,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: 'v2-nearx.stader-labs.near',
    method: 'deposit_and_stake',
    featured: false
  },
  {
    id: 'burrow_near_wnear',
    name: 'Burrow Finance NEAR',
    protocol: 'Burrow (Rhea Lend)',
    category: 'lending',
    chain: 'near',
    chainLabel: 'NEAR',
    inSymbol: 'NEAR',
    outSymbol: 'bNEAR',
    icon: POOL_ICON_NEAR,
    decimals: 24,
    isBurrowSupply: true,
    isNativeWrapSupply: true,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: 'contract.main.burrow.near',
    tokenContract: 'wrap.near',
    method: 'ft_transfer_call',
    featured: false
  },
  {
    id: 'burrow_near_usdt',
    name: 'Burrow Finance USDT',
    protocol: 'Burrow (Rhea Lend)',
    category: 'lending',
    chain: 'near',
    chainLabel: 'NEAR',
    inSymbol: 'USDT',
    outSymbol: 'bUSDT',
    icon: POOL_ICON_USDT,
    decimals: 6,
    isTokenStake: true,
    isBurrowSupply: true,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: 'contract.main.burrow.near',
    tokenContract: 'usdt.tether-token.near',
    method: 'ft_transfer_call',
    featured: false
  },
  {
    id: 'jito_sol',
    legacyIds: ['jito'],
    name: 'Jito Liquid Staking',
    protocol: 'Jito',
    category: 'staking',
    chain: 'sol',
    chainLabel: 'Solana',
    inSymbol: 'SOL',
    outSymbol: 'JitoSOL',
    icon: 'https://static.datapi.jup.ag/token-icons/86932ec91f48cf380c8b694112b68ec9c18528deecfb82b11a88dadd927c2c6e.webp',
    decimals: 9,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    mintOut: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
    contract: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
    featured: true
  },
  {
    id: 'jupiter_jup',
    name: 'Jupiter DAO Staking',
    protocol: 'Jupiter DAO (ASR)',
    category: 'staking',
    chain: 'sol',
    chainLabel: 'Solana',
    inSymbol: 'JUP',
    outSymbol: 'Staked JUP',
    icon: POOL_ICON_JUP,
    decimals: 6,
    isTokenStake: true,
    isJupiterDao: true,
    tokenContract: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    inputMint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    lockerAddress: 'CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN',
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: 'voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj',
    featured: true
  },
  {
    id: 'jupiter_sol',
    name: 'Jupiter Staked SOL',
    protocol: 'Jupiter Liquid Staking',
    category: 'staking',
    chain: 'sol',
    chainLabel: 'Solana',
    inSymbol: 'SOL',
    outSymbol: 'jupSOL',
    icon: 'https://static.datapi.jup.ag/token-icons/f65f73e25b3eadcdd65ac25be847bf9d2766822164fb118b37bb3824ee3cb69b.webp',
    decimals: 9,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    mintOut: 'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v',
    contract: 'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v',
    featured: true
  },
  {
    id: 'marinade_msol',
    name: 'Marinade Finance',
    protocol: 'Marinade',
    category: 'staking',
    chain: 'sol',
    chainLabel: 'Solana',
    inSymbol: 'SOL',
    outSymbol: 'mSOL',
    icon: POOL_ICON_MSOL,
    decimals: 9,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    mintOut: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So',
    contract: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So',
    featured: false
  },
  {
    id: 'sanctum_inf',
    name: 'Sanctum Infinity',
    protocol: 'Sanctum',
    category: 'staking',
    chain: 'sol',
    chainLabel: 'Solana',
    inSymbol: 'SOL',
    outSymbol: 'INF',
    icon: POOL_ICON_INF,
    decimals: 9,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    mintOut: '5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm',
    contract: '5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm',
    featured: false
  },
  {
    id: 'lido_steth',
    legacyIds: ['lido'],
    name: 'Lido Liquid Staking',
    protocol: 'Lido',
    category: 'staking',
    chain: 'eth',
    chainLabel: 'Ethereum',
    inSymbol: 'ETH',
    outSymbol: 'stETH',
    icon: POOL_ICON_STETH,
    decimals: 18,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84',
    method: 'submit(address)',
    featured: true
  },
  {
    id: 'arc_steak_usdc',
    name: 'Steakhouse Prime (Arc)',
    protocol: 'Steakhouse Morpho',
    category: 'lending',
    chain: 'arc',
    chainLabel: 'Arc Mainnet',
    inSymbol: 'USDC',
    outSymbol: 'steakUSDC',
    icon: POOL_ICON_USDC,
    decimals: 6,
    outDecimals: 18,
    tokenContract: '0x3600000000000000000000000000000000000000',
    useNativeOrPrecompile: true,
    isErc4626: true,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298',
    method: 'deposit(uint256,address)',
    featured: true
  },
  {
    id: 'aave_base_usdc',
    name: 'Aave V3 Base USDC',
    protocol: 'Aave V3',
    category: 'lending',
    chain: 'base',
    chainLabel: 'Base',
    inSymbol: 'USDC',
    outSymbol: 'aBasUSDC',
    icon: POOL_ICON_USDC,
    decimals: 6,
    outDecimals: 6,
    isTokenStake: true,
    isAaveV3: true,
    tokenContract: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    aTokenAddress: '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB',
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5',
    method: 'supply(address,uint256,address,uint16)',
    featured: false
  },
  {
    id: 'aave_eth_usdc',
    name: 'Aave V3 Ethereum USDC',
    protocol: 'Aave V3',
    category: 'lending',
    chain: 'eth',
    chainLabel: 'Ethereum',
    inSymbol: 'USDC',
    outSymbol: 'aEthUSDC',
    icon: POOL_ICON_USDC,
    decimals: 6,
    outDecimals: 6,
    isTokenStake: true,
    isAaveV3: true,
    tokenContract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    aTokenAddress: '0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c',
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2',
    method: 'supply(address,uint256,address,uint16)',
    featured: false
  },
  {
    id: 'aave_arb_usdc',
    name: 'Aave V3 Arbitrum USDC',
    protocol: 'Aave V3',
    category: 'lending',
    chain: 'arb',
    chainLabel: 'Arbitrum',
    inSymbol: 'USDC',
    outSymbol: 'aArbUSDCn',
    icon: POOL_ICON_USDC,
    decimals: 6,
    outDecimals: 6,
    isTokenStake: true,
    isAaveV3: true,
    tokenContract: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    aTokenAddress: '0x724dc807b04555b71ed48a6896b6f41593b8c637',
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
    method: 'supply(address,uint256,address,uint16)',
    featured: false
  },
  {
    id: 'aave_eth_weth',
    name: 'Aave V3 Ethereum ETH',
    protocol: 'Aave V3',
    category: 'lending',
    chain: 'eth',
    chainLabel: 'Ethereum',
    inSymbol: 'ETH',
    outSymbol: 'aEthWETH',
    icon: POOL_ICON_ETH,
    decimals: 18,
    outDecimals: 18,
    isTokenStake: true,
    isAaveV3: true,
    isNativeWrapSupply: true,
    useNativeOrPrecompile: true,
    tokenContract: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    aTokenAddress: '0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8',
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2',
    method: 'supply(address,uint256,address,uint16)',
    featured: false
  },
  {
    id: 'ethena_susde',
    name: 'Ethena Staked USDe',
    protocol: 'Ethena',
    category: 'lending',
    chain: 'eth',
    chainLabel: 'Ethereum',
    inSymbol: 'USDe',
    outSymbol: 'sUSDe',
    icon: POOL_ICON_SUSDE,
    decimals: 18,
    outDecimals: 18,
    isTokenStake: true,
    isErc4626: true,
    tokenContract: '0x4c9EDD5852cd905f086C759E8383e09bff1E68B3',
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497',
    method: 'deposit(uint256,address)',
    featured: false
  },
  {
    id: 'hyper_khype',
    name: 'Kinetiq kHYPE',
    protocol: 'Kinetiq',
    category: 'staking',
    chain: 'hype',
    chainLabel: 'HyperEVM',
    inSymbol: 'HYPE',
    outSymbol: 'kHYPE',
    icon: POOL_ICON_KHYPE,
    decimals: 18,
    isKyberSwapStake: true,
    apy: null,
    rate: null,
    tvlText: null,
    stakersCount: null,
    contract: '0xfD739d4e423301CE9385c1fb8850539D657C296D',
    featured: false
  }
];

/** 池别名表：旧入口（UI 选择值 / 历史 id）→ 规范池 id。 */
export const STAKING_POOL_ALIASES = Object.freeze({
  near: 'metapool_stnear',
  metapool: 'metapool_stnear',
  'meta-pool': 'metapool_stnear',
  stnear: 'metapool_stnear',
  jito: 'jito_sol',
  sol: 'jito_sol',
  jitosol: 'jito_sol',
  lido: 'lido_steth',
  eth: 'lido_steth',
  steth: 'lido_steth'
});

/**
 * 按 id / 别名 / legacyIds 查池；未命中返回 null（不返回占位池）。
 * 别名大小写不敏感，输入两侧空白忽略。
 */
export function findStakingPool(poolId, pools = STAKING_POOLS) {
  const key = String(poolId === undefined || poolId === null ? '' : poolId).toLowerCase().trim();
  if (!key) return null;
  const list = Array.isArray(pools) ? pools : [];
  const aliasId = STAKING_POOL_ALIASES[key];
  if (aliasId) return list.find((p) => p && p.id === aliasId) || null;
  return list.find((p) => p && (p.id === key || (Array.isArray(p.legacyIds) && p.legacyIds.includes(key)))) || null;
}

/** 池 id 列表（保持表内顺序），供 UI/测试核对覆盖面。 */
export function listStakingPoolIds(pools = STAKING_POOLS) {
  return (Array.isArray(pools) ? pools : []).map((p) => (p && p.id) || null).filter(Boolean);
}
