/**
 * OpenAI 兼容面的解析与构造。
 *
 * 车万女仆每次请求都把整段历史带上来（system / user / assistant(tool_calls) / tool），
 * 所以「这一轮进行到哪」不靠会话 id，而靠消息里 role:"tool" 的 tool_call_id 对上我们自己发出去的 id。
 */
import { createHash } from 'node:crypto';

export interface WireToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface WireMessage {
  role?: string;
  content?: unknown;
  tool_calls?: unknown;
  tool_call_id?: unknown;
}

export interface ToolResult {
  id: string;
  content: string;
}

export interface ToolSchemaInfo {
  name: string;
  parameters: Record<string, unknown>;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

export const messagesOf = (body: unknown): WireMessage[] => {
  const messages = record(body).messages;
  return Array.isArray(messages) ? messages as WireMessage[] : [];
};

export function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (typeof part === 'string' ? part : String(record(part).text ?? '')))
    .join('');
}

/** 最后一条 user 消息的文本；车万女仆每次只发玩家这一句。 */
export function lastUserText(body: unknown): string {
  const messages = messagesOf(body);
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      const text = textOfContent(messages[i].content).trim();
      if (text) return text;
    }
  }
  return '';
}

/** 这条请求里带回来的工具结果（role:"tool"）。 */
export function toolResults(body: unknown): ToolResult[] {
  const out: ToolResult[] = [];
  for (const message of messagesOf(body)) {
    if (message.role !== 'tool') continue;
    const id = typeof message.tool_call_id === 'string' ? message.tool_call_id : '';
    if (!id) continue;
    out.push({ id, content: textOfContent(message.content) });
  }
  return out;
}

/** 请求里声明的工具（车万女仆每轮都带）。 */
export function toolsOf(body: unknown): ToolSchemaInfo[] {
  const tools = record(body).tools;
  if (!Array.isArray(tools)) return [];
  const out: ToolSchemaInfo[] = [];
  for (const entry of tools) {
    const fn = record(record(entry).function);
    const name = typeof fn.name === 'string' ? fn.name : '';
    if (name) out.push({ name, parameters: record(fn.parameters) });
  }
  return out;
}

const enumOf = (tool: ToolSchemaInfo | undefined, property: string): string[] => {
  const props = record(tool?.parameters.properties);
  const values = record(props[property]).enum;
  return Array.isArray(values) ? values.filter((v): v is string => typeof v === 'string') : [];
};

/** 游戏报上来的工作模式 id（switch_work_task 的 task_id 枚举）。 */
export const taskIdsFromTools = (tools: readonly ToolSchemaInfo[]): string[] =>
  enumOf(tools.find((tool) => tool.name === 'switch_work_task'), 'task_id');

/** `query_game_context` 支持的类别 id（来自它的 category_id 枚举）。 */
export const categoryIdsFromTools = (tools: readonly ToolSchemaInfo[]): string[] =>
  enumOf(tools.find((tool) => tool.name === 'query_game_context'), 'category_id');

/** 会话键：同一只女仆的 system 前缀相同，用它把多只女仆的请求分开。 */
export function conversationKey(body: unknown): string {
  const messages = messagesOf(body);
  const system = messages.find((message) => message.role === 'system');
  const basis = system ? textOfContent(system.content) : '';
  if (!basis) return 'main';
  return createHash('sha1').update(basis).digest('hex').slice(0, 16);
}

export function modelOf(body: unknown, fallback: string): string {
  const model = record(body).model;
  return typeof model === 'string' && model ? model : fallback;
}

export const toolCall = (id: string, name: string, args: Record<string, unknown>): WireToolCall => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
});

export function completionPayload(model: string, content: string): Record<string, unknown> {
  return {
    id: `chatcmpl-${Date.now().toString(36)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

export function toolCallPayload(model: string, calls: readonly WireToolCall[]): Record<string, unknown> {
  return {
    id: `chatcmpl-${Date.now().toString(36)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: null, tool_calls: calls },
      finish_reason: 'tool_calls',
    }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}
