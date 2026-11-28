/**
 * 包入口：默认导出 `WorldDefinition`，加载器按 `cortico.kind === 'world'` 认它。
 *
 * 这一份只做装配：配置默认值、构造 TlmWorld、给扩展市场看的自描述。
 */
import type { WorldDefinition, WorldDescribe } from 'cortico/world.ts';
import { TLM_DEFAULTS, TLM_ID, type TlmConfigSection } from './config.ts';
import { TlmWorld } from './world.ts';
import { TLM_COMMAND, TLM_SAY } from './tools.ts';

const DESCRIBE: WorldDescribe = {
  tools: [{
    name: TLM_SAY.name,
    description: TLM_SAY.description,
    parameters: TLM_SAY.parameters,
    tags: TLM_SAY.tags,
    summary: {
      zh: '把一句话交给 Minecraft 里女仆的气泡',
      en: 'Shows a line in the maid\'s chat bubble in Minecraft',
    },
  }, {
    name: TLM_COMMAND.name,
    description: TLM_COMMAND.description,
    parameters: TLM_COMMAND.parameters,
    tags: TLM_COMMAND.tags,
    summary: {
      zh: '切换女仆的跟随、坐、日程、工作或技能，行为交给女仆自己跑',
      en: 'Switches the maid\'s follow, sit, schedule, work or skill; she does the moving herself',
    },
  }],
  events: [{
    type: 'tlm.chat',
    description: {
      zh: '主人在游戏里对女仆说了一句话，附带此刻的游戏状态；游戏正等着回复或指令。',
      en: 'The owner said something to the maid in game, with the current game state; the game is waiting for a reply or a command.',
    },
    trigger: 'flush',
  }, {
    type: 'tlm.self',
    description: {
      zh: '自己刚经女仆说出去的话，只落库不投递。',
      en: 'A line just spoken through the maid; archived only, never delivered.',
    },
    trigger: 'piggyback',
  }],
};

export const TLM: WorldDefinition<TlmConfigSection> = {
  id: TLM_ID,
  label: '车万女仆 · Touhou Little Maid',
  defaults: () => ({ ...TLM_DEFAULTS }),
  create: (ctx) => new TlmWorld({ cfg: ctx.cfg, timezone: ctx.timezone }),
  describe: DESCRIBE,
};

export default TLM;
export { TlmWorld } from './world.ts';
export { TLM_DEFAULTS, TLM_ID, configGroups } from './config.ts';
export { TLM_SAY, TLM_COMMAND, TLM_TOOL_SCHEMAS, ATTACK_TASKS, FALLBACK_TASK_IDS } from './tools.ts';
export { planCommand, commandCalls, COMMAND_ACTIONS, type CommandPlan, type CommandAction } from './commands.ts';
export { BASIC_CATEGORIES, FULL_CATEGORIES, categoriesFor, buildBrief } from './context.ts';
export { decodePng, encodePng, resizeRgba, compressFrame, ScreenCache, VISION_MAX_WIDTH, VISION_MAX_HEIGHT } from './vision.ts';
export type { TlmConfigSection } from './config.ts';
