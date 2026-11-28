// 用 Coopanion 自己的 dryMountWorld 做一次「干装载」：构造 World、取 tools()/envPromptVars()/webUi()、
// 核对配置路径与工具名冲突。不调用 start()，不碰端口。
//
// 需要从 Coopanion 的安装目录借用框架源码：
//   node --experimental-transform-types scripts/check-dry-mount.mjs
// 可用 CORTICO_SRC 覆盖默认路径。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CORTICO_SRC = process.env.CORTICO_SRC ?? 'D:/软件/桌宠/Coopanion/resources/app/build/cortico/src';
const here = fileURLToPath(new URL('..', import.meta.url));

const { dryMountWorld } = await import(pathToFileURL(`${CORTICO_SRC}/extensions/dry-mount.ts`).href);
const mod = await import(pathToFileURL(join(here, 'src/index.ts')).href);

const scratchDir = mkdtempSync(join(tmpdir(), 'tlm-dry-mount-'));
try {
  const report = await dryMountWorld(mod.default, { scratchDir, packageDir: here, language: 'zh' });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.failures.length === 0 ? 0 : 1);
} finally {
  rmSync(scratchDir, { recursive: true, force: true });
}
