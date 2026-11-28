/**
 * TlmWorld：车万女仆（Minecraft 模组）和 Coo 之间的通道。
 *
 * 一个回合可能跨两次 HTTP 请求（车万女仆带着工具结果再来一次），所以这里是按
 * 「tool_call_id 对不对得上」推进的状态机：
 *
 *   context → 并行查游戏状态 → coo → Coo 说话(tlm_say) / 下指令(tlm_command)
 *                                   ├─ 只有话 → content 回给游戏，回合结束
 *                                   └─ 有指令 → tool_calls 回给游戏 → command
 *                                               → 收到回执 → content（Coo 的 say），回合结束
 *
 * 另外暴露 /v1/vision：游戏侧（未来的 mod）把 PNG 推过来，这里自己压到 480p 并缓存，
 * 下一次 tlm.chat 事件按新鲜度把这一帧作为 blob 附给 Coo。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BlobInput, OutputTap, ToolDef, World, WorldHost, WorldWebUiDecl } from 'cortico/core/types.ts';
import type { Language } from 'cortico/core/language.ts';
import { configGroups, TLM_DEFAULTS, TLM_ID, type TlmConfigSection } from './config.ts';
import { webText } from './i18n.ts';
import { TLM_COMMAND, TLM_SAY } from './tools.ts';
import { commandCalls, commandDescription, planCommand, receiptSummary, type CommandPlan } from './commands.ts';
import { buildBrief, categoriesFor, contextCalls } from './context.ts';
import {
  completionPayload, conversationKey, lastUserText, modelOf, taskIdsFromTools, toolCallPayload, toolsOf, toolResults,
  categoryIdsFromTools, type WireToolCall,
} from './protocol.ts';
import { ScreenCache, VISION_MAX_HEIGHT, VISION_MAX_WIDTH } from './vision.ts';

/** 同时在等回复的请求上限。 */
const MAX_QUEUE = 4;
/** 多次 tlm_say / tlm_command 之间的合并窗口。 */
const FLUSH_MS = 600;
/** 请求体上限。 */
const MAX_BODY_BYTES = 4 * 1024 * 1024;
/** 画面帧上限（压缩前的 PNG）。 */
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;

type Issued =
  | { kind: 'context'; category: string }
  | { kind: 'command'; action: string };

interface Turn {
  key: string;
  phase: 'context' | 'coo' | 'command';
  issued: Map<string, Issued>;
  categories: string[];
  context: Map<string, string>;
  tapText: string;
  plans: CommandPlan[];
  receipts: string[];
  sayParts: string[];
  attachFrame: boolean;
  wait: (() => void) | null;
  flushTimer: NodeJS.Timeout | null;
  timeoutTimer: NodeJS.Timeout | null;
  createdAt: number;
}

interface TlmWorldOptions {
  cfg: TlmConfigSection;
  timezone: string;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

const isZh = (language: Language): boolean => language === 'zh' || language === 'zh-Hant';

/** 优先用这份提示词文件，没有就退回另一份。 */
function promptFile(preferred: string, fallback: string): string {
  const file = fileURLToPath(new URL(preferred, import.meta.url));
  return existsSync(file) ? file : fileURLToPath(new URL(fallback, import.meta.url));
}

export class TlmWorld implements World {
  readonly id = TLM_ID;
  private readonly cfg: TlmConfigSection;
  private readonly timezone: string;
  private readonly screen = new ScreenCache();
  private readonly turns = new Map<string, Turn>();
  private host: WorldHost | null = null;
  private server: Server | null = null;
  private boundPort = 0;
  private stopped = true;
  private waitingTurn: Turn | null = null;
  private queueDepth = 0;
  private chain: Promise<unknown> = Promise.resolve();
  /** 游戏报上来的工作模式 id，用来生成 tlm_command 的描述、校验 Coo 的选择。 */
  private knownTaskIds: string[] = [];
  /** 输出流里正在拼的 function_call；用来从 pet_say 的参数里捞正文。 */
  private tapCall: { name: string; args: string } | null = null;

  constructor(opts: TlmWorldOptions) {
    this.cfg = opts.cfg;
    this.timezone = opts.timezone;
  }

  /** 实际监听的端口（配置为 0 时是系统分配的）。 */
  get port(): number {
    return this.boundPort;
  }

  // ── World 契约 ────────────────────────────────────────────────────────────

  envPromptVars(): Record<string, string> {
    return {
      'tlm.port': String(this.boundPort || this.cfg.port),
      'tlm.speaker': String(this.cfg.speaker || '主人'),
    };
  }

  tools(): ToolDef[] {
    const defs: ToolDef[] = [{
      name: TLM_SAY.name,
      description: TLM_SAY.description,
      parameters: TLM_SAY.parameters,
      tags: TLM_SAY.tags,
      handler: async (args) => this.say(String(args.text ?? '')),
    }];
    if (this.cfg.allowCommands !== false) {
      defs.push({
        name: TLM_COMMAND.name,
        description: commandDescription(this.knownTaskIds),
        parameters: TLM_COMMAND.parameters,
        tags: TLM_COMMAND.tags,
        handler: async (args) => this.command(args),
      });
    }
    return defs;
  }

  webUi(language: Language = 'zh'): WorldWebUiDecl {
    const t = webText(language);
    const online = this.server !== null;
    const origin = this.cfg.bindLan ? '0.0.0.0' : '127.0.0.1';
    const vision = this.screen.status();
    return {
      label: t.label,
      lamps: [{
        label: t.lamp,
        state: online ? 'online' : 'offline',
        hint: online ? t.lampOnline(origin, this.boundPort) : t.lampOffline,
      }],
      badges: [
        { label: t.badgePort, value: online ? String(this.boundPort) : '—', tone: online ? 'on' : 'off' },
        { label: t.badgeWaiting, value: this.waitingTurn ? 1 : 0, tone: this.waitingTurn ? 'on' : 'plain' },
        { label: t.badgeVision, value: vision.has ? `${vision.width}×${vision.height}` : t.visionNone, tone: vision.has ? 'on' : 'plain' },
      ],
      promptDocs: [{
        key: `worlds.${TLM_ID}.envPrompt`,
        title: t.promptTitle,
        description: t.promptDesc,
        path: isZh(language) ? promptFile('./ENV_PROMPT.zh.md', './ENV_PROMPT.md') : promptFile('./ENV_PROMPT.md', './ENV_PROMPT.zh.md'),
        role: 'envPrompt',
        vars: [
          { name: 'tlm.port', description: t.varPort },
          { name: 'tlm.speaker', description: t.varSpeaker },
        ],
      }],
      config: configGroups(language),
    };
  }

  outputTap(): OutputTap {
    return {
      onEvent: (event) => this.tapEvent(event as unknown as Record<string, unknown>),
      onRoundEnd: () => this.settleFromBuffer(),
      onAbort: () => this.settleFromBuffer(),
      externalizes: () => false,
    };
  }

  async start(host: WorldHost): Promise<void> {
    this.host = host;
    this.stopped = false;
    const server = createServer((req, res) => { void this.handle(req, res); });
    await this.listen(server);
    this.server = server;
    host.log.info('车万女仆通道已开始监听', { port: this.boundPort, lan: this.cfg.bindLan === true, autoContext: this.cfg.autoContext });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.host = null;
    for (const turn of [...this.turns.values()]) this.finishTurn(turn);
    this.waitingTurn = null;
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1500);
      timer.unref?.();
      server.close(() => { clearTimeout(timer); resolve(); });
    });
  }

  // ── 监听 ──────────────────────────────────────────────────────────────────

  private async listen(server: Server): Promise<void> {
    const host = this.cfg.bindLan ? '0.0.0.0' : '127.0.0.1';
    const base = Number.isInteger(this.cfg.port) && this.cfg.port >= 0 ? this.cfg.port : TLM_DEFAULTS.port;
    const tries = base === 0 ? 1 : 10;
    let last: unknown = null;
    for (let i = 0; i < tries; i++) {
      const port = base === 0 ? 0 : base + i;
      try {
        await new Promise<void>((resolve, reject) => {
          const onError = (err: unknown) => { server.off('listening', onListening); reject(err); };
          const onListening = () => { server.off('error', onError); resolve(); };
          server.once('error', onError);
          server.once('listening', onListening);
          server.listen(port, host);
        });
        const address = server.address();
        this.boundPort = address && typeof address === 'object' ? address.port : port;
        return;
      } catch (err) {
        last = err;
        if (record(err).code !== 'EADDRINUSE') break;
      }
    }
    const detail = last instanceof Error ? last.message : String(last);
    throw new Error(`车万女仆通道无法监听 ${host}:${base}：${detail}`);
  }

  // ── HTTP 面 ───────────────────────────────────────────────────────────────

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = url.pathname.replace(/\/+$/, '') || '/';

      if (!this.authorized(req)) {
        this.sendJson(res, 401, { error: { message: 'invalid or missing access token' } });
        return;
      }
      if (req.method === 'GET' && (path === '/health' || path === '/')) {
        this.sendJson(res, 200, {
          ok: this.server !== null,
          service: 'cortico-world-touhou-little-maid',
          world: TLM_ID,
          port: this.boundPort,
          waiting: this.waitingTurn !== null,
          vision: { ...this.screen.status(), maxWidth: VISION_MAX_WIDTH, maxHeight: VISION_MAX_HEIGHT },
          turns: this.turns.size,
        });
        return;
      }
      if (req.method === 'GET' && (path === '/v1/models' || path === '/models')) {
        const id = String(this.cfg.modelName || 'coo');
        this.sendJson(res, 200, { object: 'list', data: [{ id, object: 'model', owned_by: 'coopanion', created: Math.floor(Date.now() / 1000) }] });
        return;
      }
      if (path === '/v1/vision' || path === '/vision') {
        if (req.method === 'GET') { this.sendJson(res, 200, { ok: true, ...this.screen.status(), maxWidth: VISION_MAX_WIDTH, maxHeight: VISION_MAX_HEIGHT }); return; }
        if (req.method === 'POST') { await this.acceptFrame(req, res); return; }
      }
      if (req.method !== 'POST') {
        this.sendJson(res, 404, { error: { message: `no route ${req.method} ${path}` } });
        return;
      }

      // 车万女仆的站点 URL 是「完整 endpoint」（…/v1/chat/completions），也可能只填到 /v1，两种都收。
      let body: unknown;
      try {
        body = JSON.parse((await this.readBody(req, MAX_BODY_BYTES)).toString('utf8'));
      } catch (err) {
        this.sendJson(res, 400, { error: { message: `invalid JSON body: ${err instanceof Error ? err.message : String(err)}` } });
        return;
      }
      if (this.queueDepth >= MAX_QUEUE) {
        this.sendJson(res, 429, { error: { message: 'too many requests are waiting for a reply' } });
        return;
      }
      this.queueDepth += 1;
      try {
        await this.enqueue(() => this.handleCompletion(body, res));
      } finally {
        this.queueDepth -= 1;
      }
    } catch (err) {
      this.host?.log.error('车万女仆通道处理请求失败', { err: String(err) });
      if (!res.headersSent) this.sendJson(res, 500, { error: { message: String(err instanceof Error ? err.message : err) } });
      else res.end();
    }
  }

  private authorized(req: IncomingMessage): boolean {
    const key = String(this.cfg.apiKey ?? '').trim();
    if (!key) return true;
    const header = String(req.headers.authorization ?? '');
    return header === `Bearer ${key}` || header === key;
  }

  private readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  private sendJson(res: ServerResponse, status: number, payload: unknown): void {
    if (res.writableEnded) return;
    const text = JSON.stringify(payload);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
    res.end(text);
  }

  // ── 画面：游戏侧推 PNG 过来 ───────────────────────────────────────────────

  private async acceptFrame(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    try {
      let bytes: Buffer;
      if (contentType.startsWith('image/')) {
        bytes = await this.readBody(req, MAX_IMAGE_BYTES);
      } else {
        const body = record(JSON.parse((await this.readBody(req, MAX_IMAGE_BYTES)).toString('utf8')));
        const raw = String(body.base64 ?? body.image ?? '');
        const comma = raw.indexOf(',');
        const payload = raw.startsWith('data:') && comma >= 0 ? raw.slice(comma + 1) : raw;
        if (!payload) throw new Error('send image/png bytes, or JSON { "image": "<data URL or base64>" }');
        bytes = Buffer.from(payload, 'base64');
        if (!bytes.length) throw new Error('base64 image is empty');
      }
      const frame = this.screen.ingest(bytes, 'image/png');
      this.host?.log.info('收到一帧游戏画面', { width: frame.width, height: frame.height, bytes: frame.bytes.length, scaled: frame.scaled });
      this.sendJson(res, 200, {
        ok: true,
        width: frame.width,
        height: frame.height,
        bytes: frame.bytes.length,
        scaled: frame.scaled,
        maxWidth: VISION_MAX_WIDTH,
        maxHeight: VISION_MAX_HEIGHT,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.screen.fail(message);
      this.host?.log.warn('收到一帧无法处理的画面', { err: message });
      this.sendJson(res, 400, { error: { message } });
    }
  }

  // ── 回合状态机 ────────────────────────────────────────────────────────────

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }

  private async handleCompletion(body: unknown, res: ServerResponse): Promise<void> {
    const key = conversationKey(body);
    const results = toolResults(body);
    const existing = this.turns.get(key);
    if (existing && results.some((result) => existing.issued.has(result.id))) {
      await this.continueTurn(existing, body, results, res);
      return;
    }
    if (existing) this.finishTurn(existing);
    await this.startTurn(key, body, res);
  }

  private newTurn(key: string, phase: Turn['phase']): Turn {
    const turn: Turn = {
      key,
      phase,
      issued: new Map(),
      categories: [],
      context: new Map(),
      tapText: '',
      plans: [],
      receipts: [],
      sayParts: [],
      attachFrame: false,
      wait: null,
      flushTimer: null,
      timeoutTimer: null,
      createdAt: Date.now(),
    };
    this.turns.set(key, turn);
    return turn;
  }

  private async startTurn(key: string, body: unknown, res: ServerResponse): Promise<void> {
    const userText = lastUserText(body);
    if (!userText) {
      this.sendJson(res, 400, { error: { message: 'no user message in request' } });
      return;
    }
    const tools = toolsOf(body);
    const taskIds = taskIdsFromTools(tools);
    if (taskIds.length) this.knownTaskIds = taskIds;

    const hasContextTool = tools.some((tool) => tool.name === 'query_game_context');
    const supported = categoryIdsFromTools(tools);
    const mode = this.inputMode();
    const hasFrame = this.freshFrame() !== null;
    // state：只要状态；screen：优先画面，没画面才补查状态；both：状态 + 画面。
    const wantsFrame = mode !== 'state' && hasFrame;
    const wantsState = mode !== 'screen' || !hasFrame;
    const categories = wantsState && hasContextTool ? categoriesFor(this.cfg.autoContext, supported.length ? supported : undefined) : [];

    const turn = this.newTurn(key, categories.length ? 'context' : 'coo');
    turn.categories = categories;
    turn.attachFrame = wantsFrame;
    if (categories.length) {
      const calls = contextCalls(categories);
      for (const call of calls) {
        const category = String(record(JSON.parse(call.function.arguments)).category_id ?? '');
        turn.issued.set(call.id, { kind: 'context', category });
      }
      this.sendJson(res, 200, toolCallPayload(modelOf(body, String(this.cfg.modelName || 'coo')), calls));
      return;
    }
    await this.proceedToCoo(turn, body, userText, '', res);
  }

  private async continueTurn(
    turn: Turn,
    body: unknown,
    results: readonly { id: string; content: string }[],
    res: ServerResponse,
  ): Promise<void> {
    const collected = results.filter((result) => turn.issued.has(result.id));

    if (turn.phase === 'context') {
      for (const result of collected) {
        const issued = turn.issued.get(result.id);
        if (issued?.kind === 'context') turn.context.set(issued.category, result.content);
      }
      turn.issued.clear();
      const brief = buildBrief(turn.context, turn.categories);
      await this.proceedToCoo(turn, body, lastUserText(body), brief, res);
      return;
    }

    if (turn.phase === 'command') {
      for (const result of collected) turn.receipts.push(result.content);
      turn.issued.clear();
      this.clearTimers(turn);
      const content = turn.sayParts.join('\n').trim()
        || turn.plans.map((plan) => plan.say).join('\n').trim()
        || receiptSummary(turn.receipts);
      this.sendJson(res, 200, completionPayload(modelOf(body, String(this.cfg.modelName || 'coo')), content));
      this.finishTurn(turn);
      return;
    }

    // 到了这里说明上一轮的 coo 阶段没有收尾（比如超时），就当新消息处理。
    this.finishTurn(turn);
    await this.startTurn(turn.key, body, res);
  }

  private async proceedToCoo(
    turn: Turn,
    body: unknown,
    userText: string,
    brief: string,
    res: ServerResponse,
  ): Promise<void> {
    const host = this.host;
    if (!host || this.stopped) {
      this.sendJson(res, 503, { error: { message: 'the world is not running' } });
      this.finishTurn(turn);
      return;
    }
    turn.phase = 'coo';
    this.waitingTurn = turn;
    const wait = new Promise<void>((resolve) => { turn.wait = resolve; });
    const timeoutMs = Math.max(10, Number(this.cfg.waitSeconds) || TLM_DEFAULTS.waitSeconds) * 1000;
    turn.timeoutTimer = setTimeout(() => this.finishWait(turn), timeoutMs);

    const frame = turn.attachFrame ? this.freshFrame() : null;
    const blobs: BlobInput[] = frame
      ? [{ bytes: frame.bytes, mime: frame.mime, name: 'screen.png', fallbackText: `[screen] 480p 游戏画面（${frame.width}×${frame.height}）` }]
      : [];
    const text = [`[${this.hhmm()}] ${this.speaker()} (through a maid in Minecraft, Touhou Little Maid): ${userText}`, brief]
      .filter(Boolean)
      .join('\n');

    try {
      await host.pushEvent({
        type: 'tlm.chat',
        ts: this.isoNow(),
        source: this.id,
        origin: 'external',
        text,
        senderKey: 'minecraft',
        meta: { turn: turn.key, categories: turn.categories, screenshot: Boolean(frame) },
        ...(blobs.length ? { blobs } : {}),
      }, { trigger: 'flush' });
    } catch (err) {
      host.log.warn('车万女仆事件投递失败', { err: String(err) });
      this.finishWait(turn);
    }
    await wait;

    if (res.writableEnded) { this.finishTurn(turn); return; }

    const model = modelOf(body, String(this.cfg.modelName || 'coo'));
    if (turn.plans.length && this.cfg.allowCommands !== false) {
      const calls: WireToolCall[] = commandCalls(turn.plans);
      turn.phase = 'command';
      for (let i = 0; i < calls.length; i++) turn.issued.set(calls[i].id, { kind: 'command', action: turn.plans[i].action });
      this.clearTimers(turn);
      const commandTimeout = Math.max(5, Number(this.cfg.commandTimeoutSeconds) || TLM_DEFAULTS.commandTimeoutSeconds) * 1000;
      turn.timeoutTimer = setTimeout(() => this.finishTurn(turn), commandTimeout);
      this.sendJson(res, 200, toolCallPayload(model, calls));
      return;
    }

    const content = turn.sayParts.join('\n').trim() || '……';
    this.clearTimers(turn);
    this.sendJson(res, 200, completionPayload(model, content));
    this.finishTurn(turn);
  }

  // ── Coo 侧工具 ────────────────────────────────────────────────────────────

  private say(raw: string): string {
    const text = raw.trim();
    if (!text) return '[not sent] text is empty';
    const turn = this.waitingTurn;
    if (!turn) return '[not sent] No Minecraft request is waiting right now (it has probably timed out). This line was not delivered.';
    turn.sayParts.push(text);
    this.touch(turn);
    this.recordSelf(text);
    return `[sent] The maid in Minecraft will show it (${[...text].length} characters).`;
  }

  private command(args: Record<string, unknown>): string {
    if (this.cfg.allowCommands === false) return '[not run] Commands are disabled in this channel\'s settings.';
    const turn = this.waitingTurn;
    if (!turn) return '[not run] No Minecraft request is waiting right now (it has probably timed out). Nothing was changed.';
    const planned = planCommand(args, this.knownTaskIds);
    if (!planned.ok) return `[not run] ${planned.reason}`;
    turn.plans.push(planned.plan);
    this.touch(turn);
    return `[queued] ${planned.plan.action} → ${planned.plan.toolName} ${JSON.stringify(planned.plan.toolArgs)}; the game confirms it, then you speak.`;
  }

  private recordSelf(text: string): void {
    const host = this.host;
    if (!host) return;
    void host.pushEvent({
      type: 'tlm.self',
      ts: this.isoNow(),
      source: this.id,
      origin: 'internal',
      text: `[${this.hhmm()}] you (through the maid in Minecraft): ${text}`,
      meta: { text },
    }, { deliver: false }).catch((err) => { host.log.warn('车万女仆回录失败', { err: String(err) }); });
  }

  // ── 等待与收尾 ────────────────────────────────────────────────────────────

  private touch(turn: Turn): void {
    if (turn.flushTimer) clearTimeout(turn.flushTimer);
    turn.flushTimer = setTimeout(() => this.finishWait(turn), FLUSH_MS);
  }

  private finishWait(turn: Turn): void {
    const wasWaiting = this.waitingTurn === turn;
    this.clearTimers(turn);
    if (wasWaiting) this.waitingTurn = null;
    const wait = turn.wait;
    turn.wait = null;
    wait?.();
  }

  private clearTimers(turn: Turn): void {
    if (turn.flushTimer) { clearTimeout(turn.flushTimer); turn.flushTimer = null; }
    if (turn.timeoutTimer) { clearTimeout(turn.timeoutTimer); turn.timeoutTimer = null; }
  }

  private finishTurn(turn: Turn): void {
    this.clearTimers(turn);
    if (this.waitingTurn === turn) this.waitingTurn = null;
    if (this.turns.get(turn.key) === turn) this.turns.delete(turn.key);
    const wait = turn.wait;
    turn.wait = null;
    wait?.();
  }

  // ── 输出流兜底 ────────────────────────────────────────────────────────────

  private tapEvent(event: Record<string, unknown>): void {
    const turn = this.waitingTurn;
    if (!turn) return;
    const type = String(event.type ?? '');

    if (type === 'response.output_text.delta' && typeof event.delta === 'string') {
      turn.tapText += event.delta;
      return;
    }
    if (type === 'response.output_item.added') {
      const item = record(event.item);
      if (item.type === 'function_call') this.tapCall = { name: String(item.name ?? ''), args: String(item.arguments ?? '') };
      return;
    }
    if (type === 'response.function_call_arguments.delta' && this.tapCall) {
      this.tapCall.args += String(event.delta ?? '');
      return;
    }
    if (type === 'response.output_item.done') {
      const item = record(event.item);
      if (item.type !== 'function_call') return;
      const name = String(item.name ?? this.tapCall?.name ?? '');
      const raw = String(item.arguments ?? this.tapCall?.args ?? '');
      this.tapCall = null;
      if (name !== 'pet_say' && name !== 'console_send') return;
      try {
        const args = record(JSON.parse(raw || '{}'));
        const text = String(args.text ?? args.content ?? '').trim();
        if (text) { turn.sayParts.push(text); this.finishWait(turn); }
      } catch { /* 参数不是 JSON 就算了 */ }
    }
  }

  private settleFromBuffer(): void {
    const turn = this.waitingTurn;
    if (!turn) return;
    const buffer = turn.tapText.trim();
    if (buffer) { turn.sayParts.push(buffer); this.finishWait(turn); }
  }

  // ── 时间与称呼 ────────────────────────────────────────────────────────────

  /** 输入方式：state / screen / both（未知值按 both）。 */
  private inputMode(): 'state' | 'screen' | 'both' {
    const mode = String(this.cfg.inputMode ?? '').trim().toLowerCase();
    return mode === 'state' || mode === 'screen' ? mode : 'both';
  }

  /** 新鲜度以内的最近一帧；没有或过期就是 null。 */
  private freshFrame(): ReturnType<ScreenCache['latest']> {
    return this.screen.latest(Math.max(0, Number(this.cfg.visionMaxAgeSeconds) || 0) * 1000);
  }

  private speaker(): string {
    return String(this.cfg.speaker || '主人').trim() || '主人';
  }

  private isoNow(): string {
    return new Date().toISOString();
  }

  private hhmm(): string {
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: this.timezone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
    } catch {
      return new Date().toISOString().slice(11, 16);
    }
  }
}
