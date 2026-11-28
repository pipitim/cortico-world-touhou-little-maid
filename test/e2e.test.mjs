// 不启动 Coo 也能验的端到端测试：起一个 TlmWorld，用假宿主收事件，再用 HTTP 走一遍
// 「车万女仆请求 → 查状态 → 事件 → tlm_say / tlm_command → 响应」的整条链路。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import TLM from '../src/index.ts';
import { TLM_DEFAULTS, configGroups } from '../src/config.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await sleep(20);
  }
  throw new Error('condition not met in time');
}

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'query_game_context',
      description: 'Load one context category',
      parameters: {
        type: 'object',
        properties: { category_id: { type: 'string', enum: ['world', 'status', 'position', 'nearby_entities', 'equipment', 'user', 'effects'] } },
        required: ['category_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'switch_work_task',
      description: 'Switch work task',
      parameters: {
        type: 'object',
        properties: { task_id: { type: 'string', enum: ['idle', 'farm', 'attack', 'ranged_attack'] }, entity_id: { type: 'integer' } },
        required: ['task_id'],
      },
    },
  },
  {
    type: 'function',
    function: { name: 'switch_follow_state', parameters: { type: 'object', properties: { follow: { type: 'boolean' } } } },
  },
];

const SYSTEM = '你是一只女仆（测试固定前缀）';

const chatBody = (text = '在吗？', extra = {}) => ({
  model: 'coo',
  messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: text }],
  tools: TOOLS,
  ...extra,
});

/** 把上一轮的 tool_calls 和结果拼成车万女仆会发来的第二次请求。 */
function continuation(previous, calls, results) {
  return {
    ...previous,
    messages: [
      ...previous.messages,
      { role: 'assistant', content: null, tool_calls: calls },
      ...results.map(([id, content]) => ({ role: 'tool', tool_call_id: id, content })),
    ],
  };
}

function makeHost() {
  const events = [];
  const log = { info() {}, warn() {}, error() {}, debug() {} };
  const host = {
    log,
    pushEvent: async (event) => {
      const saved = { ...event, cursor: events.length + 1 };
      events.push(saved);
      return saved;
    },
    pushDeferred() {},
    drainPendingEvents: async () => [],
    modelFacts: { model: () => 'test', accepts: () => true, contextWindow: () => undefined },
    store: { latestCursor: () => events.length, range: () => [] },
  };
  return { host, events };
}

async function startWorld(overrides = {}) {
  const cfg = { ...TLM_DEFAULTS, port: 0, autoContext: 'off', ...overrides };
  const world = TLM.create({ id: 'tlm', cfg, timezone: 'Asia/Shanghai' });
  const { host, events } = makeHost();
  await world.start(host);
  const base = `http://127.0.0.1:${world.port}`;
  return { world, events, base, cfg };
}

const post = (base, body) => fetch(`${base}/v1/chat/completions`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const toolOf = (world, name) => world.tools().find((tool) => tool.name === name);

test('自动读状态：先回 query_game_context 的 tool_calls，再带简报进 Coo', async (t) => {
  const { world, events, base } = await startWorld({ autoContext: 'basic' });
  t.after(() => world.stop());

  const first = chatBody('附近有怪吗？');
  const firstRes = await post(base, first);
  const firstJson = await firstRes.json();
  const calls = firstJson.choices[0].message.tool_calls;
  assert.ok(Array.isArray(calls));
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.map((c) => JSON.parse(c.function.arguments).category_id).sort(), ['nearby_entities', 'position', 'status', 'world']);
  assert.equal(events.length, 0, '查状态时还不该叫醒 Coo');

  const second = continuation(first, calls, [
    [calls[0].id, '主世界 · 平原 · 晴天'],
    [calls[1].id, '女仆血量 20/20 · 白班 · 空闲'],
    [calls[2].id, '女仆 (10,64,10)，主人 (12,64,10)，相距 2 格'],
    [calls[3].id, '僵尸 id=1234 距离 6.2'],
  ]);
  const pending = post(base, second);
  await until(() => events.length === 1);
  assert.match(events[0].text, /附近有怪吗/);
  assert.match(events[0].text, /nearby_entities/);
  assert.match(events[0].text, /id=1234/);

  await toolOf(world, 'tlm_say').handler({ text: '有两只，离你六格' }, { role: 'tlm' });
  const body = await (await pending).json();
  assert.equal(body.choices[0].message.content, '有两只，离你六格');
  assert.equal(body.choices[0].finish_reason, 'stop');
});

test('下指令：Coo 说「去种地」→ switch_work_task → 回执后再说话', async (t) => {
  const { world, events, base } = await startWorld();
  t.after(() => world.stop());

  const first = chatBody('去把麦子收了');
  const pending = post(base, first);
  await until(() => events.length === 1);

  const receipt = await toolOf(world, 'tlm_command').handler({ action: 'work', task_id: 'farm', say: '好，去收麦子' }, { role: 'tlm' });
  assert.match(receipt, /^\[queued\]/);

  const commandJson = await (await pending).json();
  assert.equal(commandJson.choices[0].finish_reason, 'tool_calls');
  const calls = commandJson.choices[0].message.tool_calls;
  assert.equal(calls[0].function.name, 'switch_work_task');
  assert.deepEqual(JSON.parse(calls[0].function.arguments), { task_id: 'farm' });

  const second = continuation(first, calls, [[calls[0].id, 'Switched to task farm']]);
  const finalBody = await (await post(base, second)).json();
  assert.equal(finalBody.choices[0].message.content, '好，去收麦子');
});

test('攻击任务带 entity_id，跟随/日程也映射对', async (t) => {
  const { world, events, base } = await startWorld();
  t.after(() => world.stop());

  const cmd = toolOf(world, 'tlm_command');

  const attackFirst = chatBody('打那只僵尸');
  const attackPending = post(base, attackFirst);
  await until(() => events.length === 1);
  await cmd.handler({ action: 'work', task_id: 'attack', entity_id: 1234, say: '打它' }, { role: 'tlm' });
  const attackCalls = (await (await attackPending).json()).choices[0].message.tool_calls;
  assert.deepEqual(JSON.parse(attackCalls[0].function.arguments), { task_id: 'attack', entity_id: 1234 });
  await post(base, continuation(attackFirst, attackCalls, [[attackCalls[0].id, 'Switched to task attack']]));

  const followFirst = chatBody('跟着我');
  const followPending = post(base, followFirst);
  await until(() => events.length === 2);
  await cmd.handler({ action: 'follow', value: 'on', say: '跟着呢' }, { role: 'tlm' });
  const followCalls = (await (await followPending).json()).choices[0].message.tool_calls;
  assert.equal(followCalls[0].function.name, 'switch_follow_state');
  assert.deepEqual(JSON.parse(followCalls[0].function.arguments), { follow: true });
  await post(base, continuation(followFirst, followCalls, [[followCalls[0].id, 'Following']]));

  const schedFirst = chatBody('上夜班吧');
  const schedPending = post(base, schedFirst);
  await until(() => events.length === 3);
  await cmd.handler({ action: 'schedule', value: 'night', say: '好，夜班' }, { role: 'tlm' });
  const schedCalls = (await (await schedPending).json()).choices[0].message.tool_calls;
  assert.equal(schedCalls[0].function.name, 'switch_schedule');
  assert.deepEqual(JSON.parse(schedCalls[0].function.arguments), { schedule: 'NIGHT' });
});

test('非法指令被拒，不会下发给游戏', async (t) => {
  const { world, events, base } = await startWorld();
  t.after(() => world.stop());

  const pending = post(base, chatBody('去挖矿'));
  await until(() => events.length === 1);
  const receipt = await toolOf(world, 'tlm_command').handler({ action: 'work', task_id: 'mine', say: '好' }, { role: 'tlm' });
  assert.match(receipt, /^\[not run\]/);
  assert.match(receipt, /unknown task_id/);

  await toolOf(world, 'tlm_say').handler({ text: '这个我干不了' }, { role: 'tlm' });
  const body = await (await pending).json();
  assert.equal(body.choices[0].message.content, '这个我干不了');
});

test('allowCommands 关掉后没有 tlm_command 工具，指令也拒绝', async (t) => {
  const { world, events, base } = await startWorld({ allowCommands: false });
  t.after(() => world.stop());

  assert.deepEqual(world.tools().map((tool) => tool.name), ['tlm_say']);
  const pending = post(base, chatBody('坐下'));
  await until(() => events.length === 1);
  await toolOf(world, 'tlm_say').handler({ text: '好' }, { role: 'tlm' });
  const body = await (await pending).json();
  assert.equal(body.choices[0].message.content, '好');
});

test('480p 画面：/v1/vision 收图、压到框内，并附进事件', async (t) => {
  const { world, events, base } = await startWorld({ visionMaxAgeSeconds: 30 });
  t.after(() => world.stop());

  const png = readFileSync(new URL('./fixtures/screen-1600x900.png', import.meta.url));
  const up = await fetch(`${base}/v1/vision`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: png });
  const upJson = await up.json();
  assert.equal(up.status, 200);
  assert.equal(upJson.ok, true);
  assert.equal(upJson.height, 480);
  assert.ok(upJson.width <= 854);
  assert.equal(upJson.scaled, true);

  const status = await (await fetch(`${base}/v1/vision`)).json();
  assert.equal(status.has, true);

  const pending = post(base, chatBody('你看到什么了？'));
  await until(() => events.length === 1);
  const blobs = events[0].blobs ?? [];
  assert.equal(blobs.length, 1);
  assert.equal(blobs[0].mime, 'image/png');
  assert.match(blobs[0].fallbackText, /480p/);
  assert.ok(blobs[0].bytes.length > 1000);

  await toolOf(world, 'tlm_say').handler({ text: '看到一只僵尸' }, { role: 'tlm' });
  const body = await (await pending).json();
  assert.equal(body.choices[0].message.content, '看到一只僵尸');
});

test('画面太旧就不附，接口仍然收', async (t) => {
  const { world, events, base } = await startWorld({ visionMaxAgeSeconds: 1 });
  t.after(() => world.stop());

  const png = readFileSync(new URL('./fixtures/screen-1600x900.png', import.meta.url));
  await fetch(`${base}/v1/vision`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: png });
  await sleep(1200);

  const pending = post(base, chatBody('还记得刚才吗？'));
  await until(() => events.length === 1);
  assert.equal(events[0].blobs, undefined);
  await toolOf(world, 'tlm_say').handler({ text: '看不清了' }, { role: 'tlm' });
  await (await pending).json();
});

test('base64 形式的画面、坏图与健康检查', async (t) => {
  const { base, world } = await startWorld();
  t.after(() => world.stop());

  const png = readFileSync(new URL('./fixtures/screen-1600x900.png', import.meta.url));
  const res = await fetch(`${base}/v1/vision`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image: `data:image/png;base64,${png.toString('base64')}` }),
  });
  assert.equal(res.status, 200);

  const bad = await fetch(`${base}/v1/vision`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: 'not a png' });
  assert.equal(bad.status, 400);

  const health = await (await fetch(`${base}/health`)).json();
  assert.equal(health.world, 'tlm');
  assert.equal(health.vision.has, true);
  assert.equal(health.vision.maxHeight, 480);

  const models = await (await fetch(`${base}/v1/models`)).json();
  assert.equal(models.data[0].id, 'coo');
});

test('输入方式 state：只查状态，即使有新鲜画面也不附', async (t) => {
  const { world, events, base } = await startWorld({ autoContext: 'basic', inputMode: 'state', visionMaxAgeSeconds: 30 });
  t.after(() => world.stop());

  const png = readFileSync(new URL('./fixtures/screen-1600x900.png', import.meta.url));
  await fetch(`${base}/v1/vision`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: png });

  const first = chatBody('你看到什么了？');
  const firstJson = await (await post(base, first)).json();
  const calls = firstJson.choices[0].message.tool_calls;
  assert.ok(Array.isArray(calls), 'state 模式仍然先查状态');

  const second = continuation(first, calls, calls.map((call) => [call.id, '状态一行']));
  const pending = post(base, second);
  await until(() => events.length === 1);
  assert.equal(events[0].blobs, undefined, 'state 模式不附画面');
  await toolOf(world, 'tlm_say').handler({ text: '只看到状态' }, { role: 'tlm' });
  await (await pending).json();
});

test('输入方式 screen：有画面就直接进 Coo，省掉查状态那一轮', async (t) => {
  const { world, events, base } = await startWorld({ autoContext: 'basic', inputMode: 'screen', visionMaxAgeSeconds: 30 });
  t.after(() => world.stop());

  const png = readFileSync(new URL('./fixtures/screen-1600x900.png', import.meta.url));
  await fetch(`${base}/v1/vision`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: png });

  const pending = post(base, chatBody('看到了什么？'));
  await until(() => events.length === 1, 2000);
  assert.equal(events[0].blobs?.length, 1);
  await toolOf(world, 'tlm_say').handler({ text: '看到一只僵尸' }, { role: 'tlm' });
  const body = await (await pending).json();
  assert.equal(body.choices[0].message.content, '看到一只僵尸');
});

test('输入方式 screen：没有画面时退回去查状态', async (t) => {
  const { world, events, base } = await startWorld({ autoContext: 'basic', inputMode: 'screen', visionMaxAgeSeconds: 30 });
  t.after(() => world.stop());

  const first = chatBody('附近有怪吗？');
  const firstJson = await (await post(base, first)).json();
  const calls = firstJson.choices[0].message.tool_calls;
  assert.ok(Array.isArray(calls), '没画面就查状态');

  const second = continuation(first, calls, calls.map((call) => [call.id, '状态一行']));
  const pending = post(base, second);
  await until(() => events.length === 1);
  assert.equal(events[0].blobs, undefined);
  await toolOf(world, 'tlm_say').handler({ text: '没看到画面，只能看状态' }, { role: 'tlm' });
  await (await pending).json();
});

test('设了访问令牌就要校验', async (t) => {
  const { world, events, base } = await startWorld({ apiKey: 's3cret' });
  t.after(() => world.stop());

  const denied = await post(base, chatBody('没带令牌'));
  assert.equal(denied.status, 401);

  const allowed = fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer s3cret' },
    body: JSON.stringify(chatBody('带了令牌')),
  });
  await until(() => events.length === 1);
  await toolOf(world, 'tlm_say').handler({ text: '收到' }, { role: 'tlm' });
  const body = await (await allowed).json();
  assert.equal(body.choices[0].message.content, '收到');
});

test('没有 user 消息时回 400', async (t) => {
  const { base, world } = await startWorld();
  t.after(() => world.stop());

  const res = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'coo', messages: [{ role: 'system', content: 'hi' }] }),
  });
  assert.equal(res.status, 400);
});

test('World 声明面：默认配置、工具、事件与自动上下文档位', async () => {
  assert.equal(TLM.id, 'tlm');
  assert.equal(TLM.defaults().port, 18800);
  assert.equal(TLM.defaults().autoContext, 'basic');
  assert.equal(TLM.defaults().inputMode, 'both');
  assert.equal(configGroups('zh').length, 3);
  assert.equal(TLM.defaults().allowCommands, true);
  assert.deepEqual((TLM.describe?.tools ?? []).map((tool) => tool.name), ['tlm_say', 'tlm_command']);
  assert.equal(TLM.describe?.events?.[0]?.type, 'tlm.chat');
});
