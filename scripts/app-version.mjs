// 应用版本号的唯一计算入口（CI 与本地都用它，避免两个工作流各自用 GITHUB_RUN_NUMBER 算出不同版本）。
//
// 规则：
//   MAJOR.MINOR 取自 package.json 的 version（人工维护，例如 2.7.0）；
//   PATCH 取 git 提交数（rev-list --count HEAD）—— 同一个 commit 在任何工作流里都算出同一个值，
//   且随每次提交单调递增，足以让 SideStore / AltStore 识别升级。
//
// 用法：
//   node scripts/app-version.mjs           → 完整版本号，如 2.7.674
//   node scripts/app-version.mjs --build   → 构建号（提交数），用于 CFBundleVersion / versionCode
//   APP_BUILD_NUMBER=42 node ...           → 显式指定构建号（本地复现某个 CI 版本时用）
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const pkgPath = new URL('../package.json', import.meta.url);
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const [major, minor] = String(pkg.version || '2.7.0').split('.');

let build = Number.parseInt(process.env.APP_BUILD_NUMBER || '', 10);
if (!Number.isFinite(build) || build <= 0) {
  try {
    build = Number.parseInt(execFileSync('git', ['rev-list', '--count', 'HEAD'], { encoding: 'utf8' }).trim(), 10);
  } catch {
    build = 0;
  }
}
if (!Number.isFinite(build) || build <= 0) build = 1;

if (process.argv.includes('--build')) {
  console.log(String(build));
} else {
  console.log(`${major}.${minor}.${build}`);
}
