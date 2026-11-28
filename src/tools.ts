/**
 * Coo 侧的两个工具：
 *   tlm_say     把一句话交给游戏里的女仆（气泡）
 *   tlm_command 让女仆自己动：跟随 / 坐 / 日程 / 工作 / 技能
 *
 * `tlm_command` 的描述会按游戏报上来的任务 id 动态生成，见 commands.ts。
 */
import type { ToolTag } from 'cortico/core/types.ts';

export interface TlmToolSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  tags: readonly ToolTag[];
}

export const TLM_SAY: TlmToolSchema = {
  name: 'tlm_say',
  description:
    'Say one line through the maid in Minecraft (the Touhou Little Maid mod). Call it for every reply to a `tlm.chat` event: '
    + 'the text becomes the maid\'s chat bubble, and the game is waiting for this call to close its request. '
    + 'The bubble is small — one or two short spoken sentences, no Markdown, no lists, no code blocks, no stage directions. '
    + 'Call it again for another bubble; lines are joined in call order. Never put the reply only in your message body: '
    + 'the body is not sent to the game.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      text: {
        type: 'string',
        maxLength: 1000,
        description: 'The line to show in the maid\'s chat bubble.',
      },
    },
    required: ['text'],
  },
  tags: ['speak'],
};

export const TLM_COMMAND: TlmToolSchema = {
  name: 'tlm_command',
  description:
    'Change what the maid is doing in Minecraft: follow, sit, schedule, work mode, or a skill. '
    + 'This only flips the maid\'s own mode — she walks, harvests, fights and pathfinds herself, so do not describe her steps and do not try to steer her. '
    + 'Every message you get from this channel carries the maid\'s current mode and state; read it before switching. '
    + 'Put what you want to say to the owner in `say`: it is spoken after the game confirms the switch, and the game is waiting for this call.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      action: {
        type: 'string',
        enum: ['follow', 'sit', 'schedule', 'work', 'skill'],
        description: 'follow: start/stop following; sit: sit down/stand up; schedule: day/night/all; work: switch work task; skill: use a skill.',
      },
      value: {
        type: 'string',
        description: 'follow/sit: "on" or "off"; schedule: "day", "night" or "all".',
      },
      task_id: {
        type: 'string',
        description: 'Only for action=work: the work task id, from the list this game reported.',
      },
      entity_id: {
        type: 'integer',
        description: 'Only for action=work with an attack task: target entity id from the nearby list in the state brief.',
      },
      name: {
        type: 'string',
        description: 'Only for action=skill: the skill name from the list this game reported.',
      },
      say: {
        type: 'string',
        maxLength: 500,
        description: 'What to say to the owner after the switch is confirmed, one short spoken line.',
      },
    },
    required: ['action', 'say'],
  },
  tags: ['act', 'speak'],
};

export const TLM_TOOL_SCHEMAS: readonly TlmToolSchema[] = [TLM_SAY, TLM_COMMAND];

/** 已知的攻击类任务：带 entity_id 时是「打这只」，不带就是「自己去打」。 */
export const ATTACK_TASKS = [
  'attack',
  'ranged_attack',
  'crossbow_attack',
  'danmaku_attack',
  'trident_attack',
  'gun_attack',
] as const;

/** 游戏没报任务列表时的兜底（1.5.3 的全部工作模式）。 */
export const FALLBACK_TASK_IDS = [
  'idle', 'farm', 'sugar_cane', 'melon', 'cocoa', 'honey', 'grass', 'snow', 'feed',
  'shears', 'milk', 'torch', 'feed_animal', 'extinguishing', 'fishing', 'board_games',
  ...ATTACK_TASKS,
] as const;
