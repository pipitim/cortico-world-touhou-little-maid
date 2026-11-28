// 用 Coopanion 自己那份 parseExtensionManifest 校验本包的 package.json。
// 需要从 Coopanion 的安装目录跑：
//   node <Coopanion>/resources/app/node_modules/tsx/dist/cli.mjs scripts/check-manifest.mjs
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const CORTOCO = process.env.CORTICO_SRC
  ?? 'D:/软件/桌宠/Coopanion/resources/app/build/cortico/src';
const manifestUrl = pathToFileURL(`${CORTOCO}/extensions/manifest.ts`).href;
const { parseExtensionManifest } = await import(manifestUrl);

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const result = parseExtensionManifest(pkg, 'zh');

console.log(JSON.stringify({ ok: result.ok, reasons: result.reasons ?? [], warnings: result.warnings ?? [], manifest: result.manifest }, null, 2));
process.exit(result.ok ? 0 : 1);
