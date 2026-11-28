# Changelog

## 0.3.0

- **输入方式可配**：新配置 `inputMode` —— `state` 只读状态简报、`screen` 优先最近画面（没有才退回去查状态）、`both` 都要（默认）。切到 `screen` 且有新鲜画面时省掉一次查状态往返。
- **配置分组**：配置页拆成「连接 / 输入 / 指令」三组，字段说明补齐；世界卡片新增「最近画面」徽标（尺寸）。
- 测试扩到 14 个用例（新增 state 不附图、screen 直进 Coo、screen 无画面回落）。
- 市场标签：game、external-setup、high-cost、experimental。

## 0.2.0

- **自动读状态**：每条消息先按档位（`off` / `basic` / `full`）并行发 `query_game_context`，把世界、女仆、主人、位置、附近实体、装备、buff 拼成「状态简报」再交给 Coo。
- **指令透传**：新工具 `tlm_command`，五类动作（follow / sit / schedule / work / skill）翻成车万女仆自己的 `switch_follow_state` / `switch_sit` / `switch_schedule` / `switch_work_task` / `use_skill`；工作 id 与攻击目标来自游戏上报的枚举，非法指令不下发。行为仍由 TLM 的工作/战斗 AI 执行。
- **回合状态机**：按 `tool_call_id` 把「查状态 → 思考 → 下指令 → 收回执 → 回话」串成跨多次请求的一轮，支持并行查询、多指令、超时与中断。
- **画面接口**：`POST /v1/vision` 接收游戏侧推来的 PNG，扩展用自带的纯 JS PNG 编解码压到 480p（854×480 框内）并缓存最近一帧；`tlm.chat` 按新鲜度把这一帧作为 blob 附给 Coo。契约见 `docs/vision-protocol.md`。
- **可选指令开关**：`allowCommands`、`commandTimeoutSeconds`、`visionMaxAgeSeconds` 配置项。
- 中英环境提示词重写：读状态、说话、下指令的分工；明确「走路和干活是她自己的事」。
- 测试扩到 11 个端到端用例（状态流、指令流、攻击目标、非法指令、画面压缩、新鲜度、令牌、400）。

## 0.1.0

- 首个版本：`tlm` World，本地 OpenAI 兼容接口（`/v1/chat/completions`、`/v1/models`、`/health`）。
- 工具 `tlm_say`：把 Coo 的话交回等待中的游戏请求；多次调用按顺序接起来。
- 事件 `tlm.chat`（external, flush）与 `tlm.self`（只落库）。
- 兜底：正文增量与 `pet_say` 参数都能捞回来，避免 Coo 忘记调工具时游戏干等。
- 配置：端口、局域网、访问令牌、模型名、主人称呼、等待上限。
- 中英两份环境提示词与 World 页文案。
