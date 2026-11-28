# 画面接口协议（给未来的 Minecraft mod 看）

扩展自己不做截图。它只提供**收图**的接口：游戏侧把世界画面渲染成 PNG 推过来，扩展负责压缩、缓存、在必要时附给 Coo。

## 为什么是「推」

Coo 的对话是「玩家说一句话 → 秒级思考 → 回一句」，不像游戏那样每 tick 都能问。所以由游戏侧决定什么时候给画面：

- 玩家打开 AI 聊天、或按了「看一眼」的键；
- 或者 AI 聊天窗口开着的时候，每 2~3 秒推一帧。

扩展只保留**最近一帧**，并在下一次 `tlm.chat` 时按 `visionMaxAgeSeconds`（默认 8 秒）决定附不附。推得太勤没有意义，推得太稀会让 Coo 拿到过期画面。

## 请求

```
POST http://127.0.0.1:18800/v1/vision
```

两种 body 二选一：

| 形式 | Content-Type | Body |
|---|---|---|
| 原始字节（推荐） | `image/png` | PNG 文件的字节 |
| JSON + base64 | `application/json` | `{ "image": "data:image/png;base64,<...>" }` 或 `{ "base64": "<...>" }` |

如果 World 配置了 `apiKey`，带 `Authorization: Bearer <令牌>`。

### 格式要求

- **只收 PNG**：8 位深、非隔行；灰度 / RGB / 灰度+alpha / RGBA 都支持（MC 截图就是 RGBA PNG）。
- 单帧上限 16 MB（压缩前）。
- 尺寸不限：扩展自己缩，目标是装进 **854×480**；本来就在框内就原样保留字节。

### 响应

```json
{ "ok": true, "width": 853, "height": 480, "bytes": 12230, "scaled": true,
  "maxWidth": 854, "maxHeight": 480 }
```

失败时 `400`，body 是 `{ "error": { "message": "..." } }`。扩展只报错，不会把坏帧交给模型。

## 查询

```
GET  /v1/vision   → { ok, has, width, height, ageMs, error, maxWidth, maxHeight }
GET  /health      → 同上，放在 vision 段里；另有 port / waiting / turns
```

## 实现提示（Forge 1.20.1）

1. 在客户端主线程、渲染结束之后读主 render target 的像素（`glReadPixels` / `RenderTarget`），避免在 GUI 还没画完时读。
2. 要不要隐藏 HUD 由你决定：带 HUD 的截图 Coo 能看到血量/物品栏，信息更全；纯世界画面更干净。
3. 编码成 PNG（Java 自带 `ImageIO` 或 STB），按上面的协议 POST。
4. 别在主线程做压缩和发送：拷出像素后丢给后台线程，失败就丢帧，不要重试堆积。
5. 玩家切到聊天/GUI 时是否继续推由你决定；建议只在「AI 聊天开着」或「玩家刚说了话」时推。

## 没有 mod 时

接口一样在监听，只是没有帧：`has: false`，`tlm.chat` 不带 blob，Coo 只按状态简报回话。功能不受影响。
