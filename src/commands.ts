/**
 * 指令白名单：Coo 只能说这五类动作，扩展再翻成车万女仆自己的工具调用。
 *
 *   follow   → switch_follow_state { follow: boolean }
 *   sit      → switch_sit          { sit: boolean }
 *   schedule → switch_schedule     { schedule: "DAY" | "NIGHT" | "ALL" }
 *   work     → switch_work_task    { task_id, entity_id? }
 *   skill    → use_skill           { name }
 *
 * 走路、寻路、收割、战斗全部由车万女仆的工作 AI 自己跑，这里只切模式。
 */
import { ATTACK_TASKS, FALLBACK_TASK_IDS, TLM_COMMAND } from './tools.ts';
import { toolCall, type WireToolCall } from './protocol.ts';

export type CommandAction = 'follow' | 'sit' | 'schedule' | 'work' | 'skill';

export const COMMAND_ACTIONS: readonly CommandAction[] = ['follow', 'sit', 'schedule', 'work', 'skill'];

const SCHEDULES: Record<string, string> = { day: 'DAY', night: 'NIGHT', all: 'ALL' };

/** 一条已经校验过的指令：发给哪个 TLM 工具、参数是什么。 */
export interface CommandPlan {
  action: CommandAction;
  toolName: string;
  toolArgs: Record<string, unknown>;
  /** 游戏确认后要说的话（来自 Coo 的 `say`）。 */
  say: string;
}

export interface CommandInput {
  action?: unknown;
  value?: unknown;
  task_id?: unknown;
  entity_id?: unknown;
  name?: unknown;
  say?: unknown;
}

const asBool = (value: unknown): boolean | null => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (['on', 'true', 'yes', '1', '开', '启动', '跟随', '坐下'].includes(v)) return true;
    if (['off', 'false', 'no', '0', '关', '停', '停止', '站起'].includes(v)) return false;
  }
  return null;
};

/**
 * 校验一条指令。返回 null 表示不合法，`reason` 里是给模型看的拒绝理由。
 */
export function planCommand(
  input: CommandInput,
  knownTaskIds: readonly string[] = [],
): { ok: true; plan: CommandPlan } | { ok: false; reason: string } {
  const action = String(input.action ?? '').trim().toLowerCase() as CommandAction;
  if (!COMMAND_ACTIONS.includes(action)) {
    return { ok: false, reason: `unknown action "${String(input.action ?? '')}"; use one of ${COMMAND_ACTIONS.join(', ')}` };
  }
  const say = String(input.say ?? '').trim();
  if (!say) return { ok: false, reason: 'say is required: one short line to speak after the switch' };

  if (action === 'follow' || action === 'sit') {
    const on = asBool(input.value);
    if (on === null) return { ok: false, reason: `${action} needs value "on" or "off"` };
    return {
      ok: true,
      plan: { action, toolName: action === 'follow' ? 'switch_follow_state' : 'switch_sit', toolArgs: action === 'follow' ? { follow: on } : { sit: on }, say },
    };
  }

  if (action === 'schedule') {
    const schedule = SCHEDULES[String(input.value ?? '').trim().toLowerCase()];
    if (!schedule) return { ok: false, reason: 'schedule needs value "day", "night" or "all"' };
    return { ok: true, plan: { action, toolName: 'switch_schedule', toolArgs: { schedule }, say } };
  }

  if (action === 'work') {
    const taskId = String(input.task_id ?? '').trim();
    if (!taskId) return { ok: false, reason: 'work needs task_id' };
    const allowed = knownTaskIds.length ? knownTaskIds : [...FALLBACK_TASK_IDS];
    if (!allowed.includes(taskId)) {
      return { ok: false, reason: `unknown task_id "${taskId}"; choose from: ${allowed.join(', ')}` };
    }
    const attack = (ATTACK_TASKS as readonly string[]).includes(taskId);
    const rawEntity = input.entity_id;
    if (rawEntity !== undefined && rawEntity !== null && rawEntity !== '') {
      if (!attack) return { ok: false, reason: `entity_id only applies to attack tasks (${ATTACK_TASKS.join(', ')}), not "${taskId}"` };
      const entityId = Number(rawEntity);
      if (!Number.isInteger(entityId) || entityId <= 0) return { ok: false, reason: 'entity_id must be a positive integer from the nearby list' };
      return { ok: true, plan: { action, toolName: 'switch_work_task', toolArgs: { task_id: taskId, entity_id: entityId }, say } };
    }
    return { ok: true, plan: { action, toolName: 'switch_work_task', toolArgs: { task_id: taskId }, say } };
  }

  const name = String(input.name ?? '').trim();
  if (!name) return { ok: false, reason: 'skill needs name' };
  return { ok: true, plan: { action, toolName: 'use_skill', toolArgs: { name }, say } };
}

/** 把校验过的指令变成发给车万女仆的 tool_calls。 */
export function commandCalls(plans: readonly CommandPlan[]): WireToolCall[] {
  return plans.map((plan, index) => toolCall(`tlm_cmd_${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 6)}`, plan.toolName, plan.toolArgs));
}

/** `tlm_command` 的当前描述：带上游戏报上来的工作模式表。 */
export function commandDescription(taskIds: readonly string[]): string {
  const tasks = taskIds.length ? taskIds : [...FALLBACK_TASK_IDS];
  return `${TLM_COMMAND.description} `
    + `Work task ids this game reported: ${tasks.join(', ')}. `
    + `For an attack task (${ATTACK_TASKS.join(', ')}) you may add entity_id from the nearby list to pick one target, or omit it and she picks targets herself. `
    + `If the switch fails (missing tool, wrong schedule, target not allowed) the receipt comes back and you can explain it to the owner.`;
}

/** 指令回执的简短汇总，Coo 没写 `say` 时兜底用。 */
export function receiptSummary(receipts: readonly string[]): string {
  const text = receipts.map((r) => r.trim()).filter(Boolean).join(' / ');
  return text ? text.slice(0, 400) : '……';
}
