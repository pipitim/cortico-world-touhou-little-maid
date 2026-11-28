# 车万女仆 · Touhou Little Maid

把 Minecraft 的 **车万女仆（Touhou Little Maid）** 接成 Coo 的**感官 + 指挥通道**：

- 女仆知道**自己和主人的状态**（维度、天气、血量、日程、位置、附近实体、背包、护甲）；
- Coo 只负责**看懂状态、说话、下指令**；
- **走路、寻路、收割、补种、喂动物、战斗全部交给 TLM 自己的 AI**——Coo 切模式，不抢方向盘；
- 输入方式可选：**只读状态**（省一次往返）、**优先画面**、或**两者都要**（默认）；
- 可选：游戏侧把画面推给扩展，扩展自己压到 **480p** 再交给 Coo。

不改游戏、不写 mod（画面部分留了接口，等 mod 来接）、不轮询 transcript。

```
车万女仆（Forge / NeoForge，LLM 站点）
   │  POST http://127.0.0.1:18800/v1/chat/completions
   ▼
本扩展（跑在 Coopanion 的 Core 里）
   │  ① 先回一轮 tool_calls：query_game_context × N（world/status/position/nearby_entities…）
   │  ② 游戏把结果作为 role:"tool" 回传
   │  ③ 拼成「状态简报」+ 最近画面（如果有）→ pushEvent(`tlm.chat`)
   ▼
Coo 用自己的人设 + 记忆 + 状态想一遍
   │  tlm_say（说一句） / tlm_command（让她动）
   ▼
扩展把指令翻成 TLM 自己的 tool_calls（switch_follow_state / switch_work_task …）
   │  TLM 执行，回执回传
   ▼
扩展把 Coo 的 `say` 作为 content 回给游戏 → 女仆冒泡
```

## 状态简报长什么样

每条 `tlm.chat` 事件里，Coo 看到的是：

```
[14:32] 主人（通过女仆）：附近有怪吗？
—— 游戏状态 / game state ——
[world] 主世界 · 平原 · 晴 · 白天
[status] 血量 20/20 · 跟随中 · 未坐下 · 白班 · 当前工作：空闲
[position] 女仆 (128,64,-32)，主人 (134,64,-30)，相距 6.3 格，光照 12
[nearby_entities] 僵尸 id=1234 距离 6.2；牛 id=1240 距离 9.1
—— 状态结束 ——
```

`basic` 档查前四项；`full` 档再加 `equipment`（女仆主手/副手/背包/护甲）、`user`（主人名字/血量/主手/护甲）、`effects`（buff）。

## Coo 的两个工具

| 工具 | 干什么 |
|---|---|
| `tlm_say({text})` | 把一句话放进女仆的气泡 |
| `tlm_command({action, value?, task_id?, entity_id?, name?, say})` | 让女仆自己动；`say` 是切换确认后要说的话 |

`action` 只有五类，全部落到 TLM 自己的工具：

| action | 转成 | 行为 |
|---|---|---|
| `follow` + `on/off` | `switch_follow_state` | 跟随 / 停止跟随（TLM 自己寻路） |
| `sit` + `on/off` | `switch_sit` | 坐下 / 站起 |
| `schedule` + `day/night/all` | `switch_schedule` | 白班 / 夜班 / 全天 |
| `work` + `task_id` | `switch_work_task` | 换工作模式，**TLM 的工作 AI 自己找活干** |
| `skill` + `name` | `use_skill` | 放技能（装了技能才有） |

攻击是 `work` 的一种：`task_id` 用 `attack / ranged_attack / crossbow_attack / danmaku_attack / trident_attack / gun_attack`，可选 `entity_id`（从状态里的附近实体挑）指定目标；不带就是「自己去打」。

条件不满足时 TLM 会回执（缺锄头、没箭、日程不对、目标被攻击规则排除），扩展原样转给 Coo，她会照实说。

## 画面（480p）

扩展自己留了收图接口，**游戏侧（未来的 mod）推 PNG，扩展负责压到 480p 并缓存**：

```
POST http://127.0.0.1:18800/v1/vision
Content-Type: image/png          ← 直接发 PNG 字节
或 Content-Type: application/json
{ "image": "data:image/png;base64,..." }

→ { "ok": true, "width": 853, "height": 480, "bytes": 12230, "scaled": true }
```

- 只收 PNG（MC 截图本来就是 PNG）；8 位、非隔行，灰度/RGB/带 alpha 都行。
- 「480p」= 装进 **854×480** 的框：1920×1080 → 853×480，1920×1200 → 768×480；本来就在框内就原样保留。
- `GET /v1/vision` 看最近一帧的尺寸、年龄；`GET /health` 里有 `vision` 段。
- 收到的帧在下一条 `tlm.chat` 里按 `visionMaxAgeSeconds`（默认 8 秒）决定附不附：附上时是一张 `image/png` 的 blob，模型不支持图片时会退化成一行文字说明。
- 怎么让 mod 推帧、推多勤，见 [docs/vision-protocol.md](docs/vision-protocol.md)。

## 配置界面

装好、重启 Coopanion、在世界页启用之后，**配置表单会自动出现**，不用另写 UI：Coopanion 按扩展声明的 config schema 渲染成三组——

- **连接**：端口、局域网、令牌、模型名、称呼、等待上限；
- **输入：让她知道什么**：输入方式（state / screen / both）、状态范围（off / basic / full）、画面新鲜度；
- **指令：让她做什么**：允许下指令、指令回执超时。

每个字段都带说明；`x-hot` 的改动即时生效，端口 / 局域网 / 令牌三项要在这个 World 上点一次「重启」。世界卡片上还有三个徽标：端口、正在等回复、最近一帧的尺寸。

## 配置（`worlds.tlm.*`）

| 键 | 默认 | 说明 |
|---|---|---|
| `port` | `18800` | 车万女仆站点 URL 要对上；改了要重启 World |
| `bindLan` | 关 | 绑 `0.0.0.0`，请同时设令牌 |
| `apiKey` | 空 | 非空时要求 `Authorization: Bearer <令牌>` |
| `modelName` | `coo` | 站点里的「模型」填同一个名字 |
| `speaker` | `主人` | 事件里的说话人标签 |
| `waitSeconds` | 90 | 等 Coo 说话的上限 |
| `inputMode` | `both` | `state` 只读状态；`screen` 优先画面、没画面退回去查状态；`both` 状态 + 画面 |
| `autoContext` | `basic` | `off` / `basic` / `full`，每句话先查多少状态 |
| `visionMaxAgeSeconds` | 8 | 画面多久以内算新鲜；0 表示不附（接口照收） |
| `allowCommands` | 开 | 关掉后 Coo 只能说话，不能让她动 |
| `commandTimeoutSeconds` | 20 | 等游戏确认切换的上限 |

## 安装

### 1. 装进 Coopanion

扩展页搜索安装（发布后），或本地：

```powershell
cd "D:\软件\桌宠\Coopanion\data\extensions"
pnpm add file:"D:\path\to\cortico-world-touhou-little-maid"
```

装完**重启 Coopanion**（World 代码在 Core 进程里）。

### 2. 启用 World

Coopanion → 世界 → 「车万女仆 · Touhou Little Maid」→ 启用。

### 3. 在车万女仆里接上

1. 右键女仆 → **AI 对话** → 齿轮 → **🏠 站点配置 → 大语言模型（LLM）→ 新建站点**
2. 类型 **OpenAI**，URL 填 `http://127.0.0.1:18800/v1/chat/completions`（只填 `/v1` 也行），秘钥随便，模型加 `coo`
3. 保存 → 在女仆的 **LLM 选择**里选中这个站点 + `coo`
4. **填角色设定**（TLM 的门槛，不填连请求都不会发）：AI 聊天设置 → 自定义设定 → 编辑 → 保存并退出

然后试三句话：问她「我现在什么状态」、说「跟着我」、说「去种地」。

## 开发

```powershell
node test/e2e.test.mjs                    # 11 个端到端用例（不需要启动 Coo）
node scripts/describe.mjs                 # 重新生成 describe.json
node --experimental-transform-types scripts/check-dry-mount.mjs   # 用 Coopanion 自己的 dryMountWorld 干装载
node --experimental-transform-types scripts/check-manifest.mjs    # 用 Coopanion 自己的 parseExtensionManifest 校验
```

`check-dry-mount` / `check-manifest` 需要本机装了 Coopanion，路径可用 `CORTICO_SRC` 覆盖。

## 发布到 Coo 扩展市场

扩展本身发布在 **npm**，市场（索引仓 [Pal-AI-Lab/cortico-extensions](https://github.com/Pal-AI-Lab/cortico-extensions)）的 Action 扫 npm 收录，**不需要往索引仓提 PR**（PR 只用于改标签词表）。

1. 先把 `package.json` 的 `author` / `repository` / `homepage` / `bugs` 换成真地址（`repository` 指向 GitHub 仓库，详情页与“官方”判断都看它）。
2. 检查 `npm run describe && node test/e2e.test.mjs`，确认 `describe.json` 与源码一致、测试全过。
3. `npm publish --access public`（名字被占就换成 `@你的scope/cortico-world-touhou-little-maid`）。
4. 市场 Action 每 30 分钟扫一次 npm；想立刻收录，去索引仓开一个
   `[sync] cortico-world-touhou-little-maid` 的 issue（`[同步]` 也认），Action 会马上同步、回帖并关闭。
5. 标签写在自己的 `cortico.tags` 里即可（当前：`game`、`external-setup`、`high-cost`、`experimental`）；
   蓝色官方标注（`coopanion`）只能由维护者加，可另开 `[other]` 申请。
6. 想申请**认证**：发布过至少两个版本后，在索引仓开 `[certify]` issue，附稳定运行与更新记录。

> 市场只读 npm 包的 `package.json`、`describe.json`、`CHANGELOG.md`、图标与截图，不执行包里的代码。
> 当前版本在 `CHANGELOG.md` 里有对应 `## 版本` 段，卡片的“更新说明”才显示；`cortico.screenshots` 可选（还没放）。

## 安全与边界

- 默认只绑 `127.0.0.1`；开局域网务必设令牌。
- Coo 的动作上限就是 TLM 那五类工具，没有任意命令执行；她不下指令，游戏里什么都不会变。
- 每句话都会进 Coo 的上下文（和桌宠、QQ、微信共享 session），按 Coo 的用量算。
- 没有视觉输入时她只能看状态简报；画面要不要推、推多勤由游戏侧决定。

## 许可

MIT。见 [LICENSE](LICENSE)。
