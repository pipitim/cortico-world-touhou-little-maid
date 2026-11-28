// 从定义生成 describe.json（扩展市场只读这个文件，不执行代码）。
// 用法：node scripts/describe.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import TLM from '../src/index.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(new URL(rel, `file://${root.replace(/\\/g, '/')}/`), 'utf8');

const describe = {
  tools: TLM.describe?.tools ?? [],
  events: TLM.describe?.events ?? [],
  prompts: [{
    key: 'worlds.tlm.envPrompt',
    title: 'Touhou Little Maid · environment prompt',
    role: 'envPrompt',
    content: read('src/ENV_PROMPT.md').trim(),
  }],
};

writeFileSync(`${root}/describe.json`, `${JSON.stringify(describe, null, 2)}\n`, 'utf8');
console.log(`describe.json 已更新：${describe.tools.length} 个工具、${describe.events.length} 个事件、${describe.prompts.length} 份提示词`);
