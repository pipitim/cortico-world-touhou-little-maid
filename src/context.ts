/**
 * 状态简报：把 `query_game_context` 的结果拼成一段给 Coo 看的文字。
 *
 * 车万女仆一次只让查一个类别，所以一轮消息会并行发好几个查询，结果按类别收回。
 */
import type { AutoContextLevel } from './config.ts';
import { toolCall, type WireToolCall } from './protocol.ts';

/** basic 档查这些：够回答「我在哪、附近有什么、女仆在干嘛」。 */
export const BASIC_CATEGORIES = ['world', 'status', 'position', 'nearby_entities'] as const;

/** full 档再加：装备、主人、buff。 */
export const FULL_CATEGORIES = [...BASIC_CATEGORIES, 'equipment', 'user', 'effects'] as const;

const MAX_BRIEF_CHARS = 6000;

export function categoriesFor(level: AutoContextLevel, supported: readonly string[] = []): string[] {
  if (level === 'off') return [];
  const wanted = level === 'full' ? [...FULL_CATEGORIES] : [...BASIC_CATEGORIES];
  if (!supported.length) return wanted;
  return wanted.filter((category) => supported.includes(category));
}

/** 一轮里并行发出的查询调用。 */
export function contextCalls(categories: readonly string[]): WireToolCall[] {
  return categories.map((category, index) => toolCall(`tlm_ctx_${index}_${Math.random().toString(36).slice(2, 7)}`, 'query_game_context', { category_id: category }));
}

/** 把结果拼成简报；空结果返回空串。 */
export function buildBrief(results: Map<string, string>, order: readonly string[]): string {
  const lines: string[] = [];
  for (const category of order) {
    const text = (results.get(category) ?? '').trim();
    if (!text) continue;
    lines.push(`[${category}] ${text}`);
  }
  if (!lines.length) return '';
  const joined = lines.join('\n');
  const clipped = joined.length > MAX_BRIEF_CHARS ? `${joined.slice(0, MAX_BRIEF_CHARS)}…` : joined;
  return `—— 游戏状态 / game state ——\n${clipped}\n—— 状态结束 ——`;
}
