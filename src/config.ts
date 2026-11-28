/**
 * 配置段 `worlds.tlm`：连接、输入、指令三组。
 *
 * 端口、绑定、令牌需要重启这个 World；其余字段（包括输入方式和指令开关）每次现读。
 */
import type { ConfigGroup } from 'cortico/core/config-schema.ts';
import type { Language } from 'cortico/core/language.ts';

/** World id：同时是事件 source、工具前缀和配置段名。 */
export const TLM_ID = 'tlm';

/** 每条消息自动查多少状态的档位。 */
export type AutoContextLevel = 'off' | 'basic' | 'full';

/** 交给 Coo 的输入：只要状态、只要画面、还是都要。 */
export type InputMode = 'state' | 'screen' | 'both';

/** `worlds.tlm` 段的形状。 */
export interface TlmConfigSection {
  enabled: boolean;
  /** 监听端口；0 表示由系统分配（测试用）。 */
  port: number;
  /** true 时绑 0.0.0.0，否则只绑 127.0.0.1。 */
  bindLan: boolean;
  /** 非空时请求必须带 `Authorization: Bearer <apiKey>`。 */
  apiKey: string;
  /** 车万女仆站点里填的模型名；本服务只回这一个模型。 */
  modelName: string;
  /** 事件里标识说话人的称呼。 */
  speaker: string;
  /** 等 Coo 调 tlm_say 的上限（秒）。 */
  waitSeconds: number;
  /** 输入方式：state / screen / both。 */
  inputMode: InputMode;
  /** 每条消息自动查哪些状态：off / basic / full。 */
  autoContext: AutoContextLevel;
  /** 多久以内的画面算「新鲜」；0 表示不附。 */
  visionMaxAgeSeconds: number;
  /** 允许 Coo 通过 tlm_command 切换女仆的跟随、坐、日程、工作和技能。 */
  allowCommands: boolean;
  /** 等游戏执行指令回执的上限（秒）。 */
  commandTimeoutSeconds: number;
}

export const TLM_DEFAULTS: TlmConfigSection = {
  enabled: false,
  port: 18800,
  bindLan: false,
  apiKey: '',
  modelName: 'coo',
  speaker: '主人',
  waitSeconds: 90,
  inputMode: 'both',
  autoContext: 'basic',
  visionMaxAgeSeconds: 8,
  allowCommands: true,
  commandTimeoutSeconds: 20,
};

const K = `worlds.${TLM_ID}`;

interface FieldText {
  title: string;
  description: string;
}

interface Texts {
  groupLink: FieldText;
  groupInput: FieldText;
  groupAction: FieldText;
  port: FieldText;
  bindLan: FieldText;
  apiKey: FieldText;
  modelName: FieldText;
  speaker: FieldText;
  waitSeconds: FieldText;
  inputMode: FieldText;
  autoContext: FieldText;
  visionMaxAgeSeconds: FieldText;
  allowCommands: FieldText;
  commandTimeoutSeconds: FieldText;
}

const TEXT: Record<'zh' | 'en', Texts> = {
  zh: {
    groupLink: {
      title: '连接',
      description: '车万女仆的 LLM 站点指到这里。改端口、局域网或令牌后要重启这个 World。',
    },
    groupInput: {
      title: '输入：让她知道什么',
      description: '每条消息交给 Coo 之前，先准备状态简报和最近画面；按需要取舍。',
    },
    groupAction: {
      title: '指令：让她做什么',
      description: 'Coo 能不能切换女仆的跟随、坐、日程、工作、攻击和技能。行为由女仆自己的 AI 执行。',
    },
    port: {
      title: '监听端口',
      description: '车万女仆的站点 URL 写成 http://127.0.0.1:<端口>/v1/chat/completions。改了要重启这个 World。',
    },
    bindLan: {
      title: '允许局域网访问',
      description: '打开后同一网络的其他机器也能连进来。除非确实需要，否则保持关闭，并同时设置访问令牌。',
    },
    apiKey: {
      title: '访问令牌',
      description: '留空表示不校验；设置后请求必须带 Authorization: Bearer <令牌>。改了要重启这个 World。',
    },
    modelName: {
      title: '模型名',
      description: '车万女仆站点里「模型」填同一个名字即可，本站点只有这一个模型。',
    },
    speaker: {
      title: '主人称呼',
      description: '事件正文里用来标识说话的人，例如「主人」。',
    },
    waitSeconds: {
      title: '等待回复上限（秒）',
      description: '超时还没调用 tlm_say 就回一个省略号，免得游戏里一直转圈。',
    },
    inputMode: {
      title: '输入方式',
      description: 'state：只读状态简报（省一次往返）；screen：优先附最近画面，没有画面时退回去查状态；both：状态 + 画面（默认）。',
    },
    autoContext: {
      title: '状态范围',
      description: 'basic：世界、女仆、位置、附近；full：再加装备、主人、buff；off：不查状态（只看画面）。',
    },
    visionMaxAgeSeconds: {
      title: '画面新鲜度（秒）',
      description: '游戏侧推来的画面在这个时间内才会附上；0 表示不附图（接口仍然收图）。',
    },
    allowCommands: {
      title: '允许下指令',
      description: '关闭后 Coo 只能说话，不能切换女仆的跟随、坐、日程、工作和技能。',
    },
    commandTimeoutSeconds: {
      title: '指令回执超时（秒）',
      description: '等游戏确认「已经切过去了」的上限；超时只回话，不再等。',
    },
  },
  en: {
    groupLink: {
      title: 'Connection',
      description: 'The Touhou Little Maid LLM site points here. Restart this World after changing port, LAN or token.',
    },
    groupInput: {
      title: 'Input: what she knows',
      description: 'Before each line reaches Coo, a state brief and the latest frame are prepared; pick what is worth sending.',
    },
    groupAction: {
      title: 'Actions: what she may do',
      description: 'Whether Coo may switch the maid\'s follow, sit, schedule, work, attack and skills. The maid\'s own AI performs them.',
    },
    port: {
      title: 'Listen port',
      description: 'Set the LLM site URL in Touhou Little Maid to http://127.0.0.1:<port>/v1/chat/completions. Restart this World after changing it.',
    },
    bindLan: {
      title: 'Allow LAN access',
      description: 'Lets other machines on your network connect. Keep it off unless you need it, and set an access token when you turn it on.',
    },
    apiKey: {
      title: 'Access token',
      description: 'Empty means no check; when set, requests must send Authorization: Bearer <token>. Restart this World after changing it.',
    },
    modelName: {
      title: 'Model name',
      description: 'Use the same name for the model in the Touhou Little Maid site; this endpoint serves only this one model.',
    },
    speaker: {
      title: 'Owner name',
      description: 'How the speaker is labelled in the event text, for example "master".',
    },
    waitSeconds: {
      title: 'Reply timeout (seconds)',
      description: 'If tlm_say is not called in time, an ellipsis is returned so the game does not spin forever.',
    },
    inputMode: {
      title: 'Input mode',
      description: 'state: read the state brief only (one less round trip); screen: prefer the latest frame, fall back to the state brief when there is none; both: state + frame (default).',
    },
    autoContext: {
      title: 'State scope',
      description: 'basic: world, maid, position, nearby; full: also equipment, owner, effects; off: no state query (frame only).',
    },
    visionMaxAgeSeconds: {
      title: 'Screenshot freshness (seconds)',
      description: 'A frame pushed by the game within this window is attached; 0 never attaches (the endpoint still accepts frames).',
    },
    allowCommands: {
      title: 'Allow commands',
      description: 'When off, Coo can only talk; she cannot change the maid\'s follow, sit, schedule, work or skills.',
    },
    commandTimeoutSeconds: {
      title: 'Command receipt timeout (seconds)',
      description: 'How long to wait for the game to confirm a switch; after that, just answer.',
    },
  },
};

const isZh = (language: Language): boolean => language === 'zh' || language === 'zh-Hant';

/** World 的配置页：连接 / 输入 / 指令三组；文案按界面语言给，键与取值范围各语言一致。 */
export function configGroups(language: Language): ConfigGroup[] {
  const t = TEXT[isZh(language) ? 'zh' : 'en'];
  const owner = `world:${TLM_ID}`;
  return [{
    id: owner,
    owner,
    schema: {
      type: 'object',
      title: t.groupLink.title,
      description: t.groupLink.description,
      properties: {
        [`${K}.port`]: { type: 'integer', title: t.port.title, description: t.port.description, minimum: 1024, maximum: 65535, 'x-hot': true },
        [`${K}.bindLan`]: { type: 'boolean', title: t.bindLan.title, description: t.bindLan.description, 'x-warning': true },
        [`${K}.apiKey`]: { type: 'string', title: t.apiKey.title, description: t.apiKey.description },
        [`${K}.modelName`]: { type: 'string', title: t.modelName.title, description: t.modelName.description, 'x-hot': true },
        [`${K}.speaker`]: { type: 'string', title: t.speaker.title, description: t.speaker.description, 'x-hot': true },
        [`${K}.waitSeconds`]: { type: 'number', title: t.waitSeconds.title, description: t.waitSeconds.description, minimum: 10, maximum: 600, multipleOf: 1, 'x-hot': true },
      },
    },
  }, {
    id: `${owner}:input`,
    owner,
    schema: {
      type: 'object',
      title: t.groupInput.title,
      description: t.groupInput.description,
      properties: {
        [`${K}.inputMode`]: { type: 'string', title: t.inputMode.title, description: t.inputMode.description, enum: ['state', 'screen', 'both'], 'x-hot': true },
        [`${K}.autoContext`]: { type: 'string', title: t.autoContext.title, description: t.autoContext.description, enum: ['off', 'basic', 'full'], 'x-hot': true },
        [`${K}.visionMaxAgeSeconds`]: { type: 'number', title: t.visionMaxAgeSeconds.title, description: t.visionMaxAgeSeconds.description, minimum: 0, maximum: 120, multipleOf: 1, 'x-hot': true },
      },
    },
  }, {
    id: `${owner}:action`,
    owner,
    schema: {
      type: 'object',
      title: t.groupAction.title,
      description: t.groupAction.description,
      properties: {
        [`${K}.allowCommands`]: { type: 'boolean', title: t.allowCommands.title, description: t.allowCommands.description, 'x-hot': true },
        [`${K}.commandTimeoutSeconds`]: { type: 'number', title: t.commandTimeoutSeconds.title, description: t.commandTimeoutSeconds.description, minimum: 5, maximum: 120, multipleOf: 1, 'x-hot': true },
      },
    },
  }];
}
