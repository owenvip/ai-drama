# Geega 供应商视频生成接入指南（Seedance 2.0 / 2.5）

> 适用版本：huobao-drama（Hono + Nuxt 3，视频适配器 `VolcEngineVideoAdapter`）
> 本文覆盖：**配置项、模型清单、接口协议、参数限制、环境变量、常见问题、代码索引**。照着做即可从零跑通 Geega 视频生成。

---

## 0. 配置卡（TL;DR）

Geega 通过 **TokenHub 的 OpenAI 兼容视频网关** 提供 Seedance 能力。视频服务在代码里**只注册了 `volcengine` 一个 provider**，所以 `provider` 必须填 `volcengine`，不能填 `openai`。

| 配置项 | 值 | 说明 |
|---|---|---|
| `service_type` | `video` | 固定值 |
| `provider` | `volcengine` | **必须**。`officialProviders.video = ['volcengine']`，填别的会被 API 拒绝 |
| `name` | `Geega` | 自定义，便于识别 |
| `base_url` | `https://tokenhub-dne.geega.com` | 也可写 `https://tokenhub-dne.geega.com/v1`（自动去掉 `/v1` 再拼） |
| `api_key` | `<GEEGA_TOKENHUB_API_KEY>` | Geega TokenHub 签发的 Key，形如 `sk-...`（51 位） |
| `model` | 见下方模型清单 | 数据库存 **JSON 数组字符串**，**首位即默认模型** |
| `priority` | `0` 或更大 | 同类型里取 `is_active=1` 且优先级最高的配置；数值越大越优先 |
| 协议 | OpenAI 兼容视频网关 | 生成 `/v1/video/generations`，查询 `/v1/video/generations/{id}`，下载 `/v1/videos/{id}/content` |

推荐直接粘贴的模型数组：

```json
["doubao-seedance-2-0-fast-260128","doubao-seedance-2-0-260128","doubao-seedance-2-0-mini-260615","doubao-seedance-2-5-260628"]
```

> 首位 `doubao-seedance-2-0-fast-260128` 是默认模型（也是代码内置 `DEFAULT_MODEL`）。

---

## 1. 模型清单

### 1.1 网关实际可用（已通过 `GET /v1/models` 校验）

Geega 网关共暴露 36 个模型，其中 `supported_endpoint_types` 含 **`openai-video`** 的只有 4 个：

| 模型 ID | 归属 | 说明 | 是否在代码内置预设中 |
|---|---|---|---|
| `doubao-seedance-2-0-fast-260128` | doubao | 快速版，**默认模型** | ✅ |
| `doubao-seedance-2-0-260128` | doubao | 标准版 | ✅ |
| `doubao-seedance-2-0-mini-260615` | doubao | 轻量版 | ✅ |
| `doubao-seedance-2-5-260628` | doubao | 2.5 版本，画质/一致性更好 | ❌（需手动加，网关已支持） |

校验命令（不会产生费用）：

```bash
curl -s -H "Authorization: Bearer $GEEGA_TOKENHUB_API_KEY" \
  https://tokenhub-dne.geega.com/v1/models \
| python3 -c "import sys,json;d=json.load(sys.stdin)['data'];print('\n'.join(sorted(m['id'] for m in d if 'openai-video' in (m.get('supported_endpoint_types') or []))))"
```

### 1.2 模型选择规则（重要）

1. **配置里的 `model` 是数组，`models[0]` 是默认模型**（`getActiveConfig` 取首位）。
2. 工作台顶栏「模型」下拉会把**所有启用中的视频配置的模型去重合并**，可临时覆盖默认模型；请求体里的 `model` 优先级高于配置默认值。
3. 视频适配器对 `doubao-seedance-2-0` 前缀的白名单校验**只对火山官方 Ark 生效**；Geega 走网关分支，不做前缀校验，所以 `doubao-seedance-2-5-260628` 可以直接用。
4. ⚠️ **启动迁移会重写模型数组**：`mysql-schema.ts` 里有一条 `UPDATE ai_service_configs SET model = '[三个 2.0 模型]' WHERE service_type='video' AND provider='volcengine' AND model NOT LIKE '%doubao-seedance-2-0%'`。只要你的模型列表里**保留至少一个 `doubao-seedance-2-0*`**，配置就不会被覆盖；如果只填 2.5，重启后会被重置。

---

## 2. 三种配置方式（任选其一）

### 2.1 设置页配置（推荐）

1. 打开 `http://<host>:5679/settings`（本地前端为 `http://localhost:3013/settings`）。
2. 进入 **AI 服务** → 点击「添加视频服务」。
3. 按下面填写：

| 表单项 | 填写内容 |
|---|---|
| 配置名称 | `Geega` |
| 服务商 | `volcengine`（**不要选 openai**，视频没有 openai 适配器） |
| 优先级 | `0` ~ `999`，想让它接管默认就填比同类型其他配置更大的值 |
| API Key | Geega TokenHub Key |
| Base URL | `https://tokenhub-dne.geega.com` |
| 模型（逗号分隔） | `doubao-seedance-2-0-fast-260128, doubao-seedance-2-0-260128, doubao-seedance-2-0-mini-260615, doubao-seedance-2-5-260628` |

4. 先点「测试配置」，返回 `reachable: true`（HTTP 200/204/400/401/403 均算可达）再保存。
5. 保存后确认该配置为 **启用** 状态；同类型存在多条配置时，只有优先级最高的那条生效。

> 前端保存时会把逗号分隔的模型串 `split(',').map(trim).filter(Boolean)` 转成数组提交（`settings.vue:650-658`）。

### 2.2 REST API 配置

```bash
curl -X POST http://localhost:5679/api/v1/ai-configs \
  -H "Content-Type: application/json" \
  -d '{
    "service_type": "video",
    "provider": "volcengine",
    "name": "Geega",
    "base_url": "https://tokenhub-dne.geega.com",
    "api_key": "sk-你的GeegaKey",
    "model": [
      "doubao-seedance-2-0-fast-260128",
      "doubao-seedance-2-0-260128",
      "doubao-seedance-2-0-mini-260615",
      "doubao-seedance-2-5-260628"
    ],
    "priority": 10
  }'
```

验证 / 更新 / 启停：

```bash
# 列出视频配置（model 会还原成数组）
curl -s "http://localhost:5679/api/v1/ai-configs?service_type=video"

# 改优先级或模型
curl -X PUT http://localhost:5679/api/v1/ai-configs/<ID> \
  -H "Content-Type: application/json" \
  -d '{"priority": 20, "model": ["doubao-seedance-2-5-260628", "doubao-seedance-2-0-fast-260128"]}'

# 启停
curl -X PUT http://localhost:5679/api/v1/ai-configs/<ID> \
  -H "Content-Type: application/json" -d '{"is_active": true}'

# 连通性探测
curl -X POST http://localhost:5679/api/v1/ai-configs/test \
  -H "Content-Type: application/json" \
  -d '{"service_type":"video","provider":"volcengine","base_url":"https://tokenhub-dne.geega.com","api_key":"sk-你的GeegaKey","model":["doubao-seedance-2-0-fast-260128"]}'
```

### 2.3 直接写库

```sql
INSERT INTO ai_service_configs
  (service_type, provider, name, base_url, api_key, model, priority, is_default, is_active, created_at, updated_at)
VALUES
  ('video', 'volcengine', 'Geega', 'https://tokenhub-dne.geega.com', 'sk-你的GeegaKey',
   '["doubao-seedance-2-0-fast-260128","doubao-seedance-2-0-260128","doubao-seedance-2-0-mini-260615","doubao-seedance-2-5-260628"]',
   10, 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
```

> 写库方式不会触发前端表单校验，注意 `model` 必须是**合法 JSON 数组字符串**，`service_type` 只能是 `text|image|video`。

---

## 3. 接口协议（Geega / TokenHub 网关）

### 3.1 Base URL 归一化

后端先执行 `normalizeVideoGatewayBaseUrl()`：去掉末尾 `/`、`/api/v3`、`/v1`，再用 `joinProviderUrl()` 拼接固定前缀 `/v1`。

| 你填的 Base URL | 实际请求 |
|---|---|
| `https://tokenhub-dne.geega.com` | `https://tokenhub-dne.geega.com/v1/...` |
| `https://tokenhub-dne.geega.com/v1` | `https://tokenhub-dne.geega.com/v1/...` |
| `https://tokenhub-dne.geega.com/api/v3` | 仍走网关（host 含 `tokenhub`），归一化为 `/v1/...` |

网关判定逻辑：host 含 `tokenhub` → 网关；`*.volces.com` 或 path 以 `/volcengine` 结尾、含 `/api/v3` → 原生 Ark；其余默认走网关。

### 3.2 生成

```http
POST {base}/v1/video/generations
Content-Type: application/json
Authorization: Bearer <GEEGA_TOKENHUB_API_KEY>
```

```json
{
  "model": "doubao-seedance-2-0-fast-260128",
  "prompt": "傍晚的老街，@图片1志远 推门而入，镜头缓慢推进，环境音嘈杂",
  "seconds": "10",
  "metadata": {
    "resolution": "720p",
    "ratio": "16:9",
    "generate_audio": true,
    "watermark": false,
    "content": [
      { "type": "image_url", "image_url": { "url": "https://example.com/ref1.png" }, "role": "reference_image" },
      { "type": "video_url", "video_url": { "url": "https://example.com/ref1.mp4" }, "role": "reference_video" },
      { "type": "audio_url", "audio_url": { "url": "https://example.com/ref1.mp3" }, "role": "reference_audio" }
    ]
  }
}
```

字段说明：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `model` | string | ✅ | 见模型清单 |
| `prompt` | string | 条件 | 无任何参考素材时必填；支持 `@图片N名字` 引用参考图 |
| `seconds` | string | ✅ | 时长，**4–120 的整数字符串**（`normalizeDuration` 会四舍五入并夹到 4~120，非法值兜底 `5`） |
| `metadata.resolution` | string | ❌ | 只支持 `480p` / `720p`，其他值一律按 `720p` |
| `metadata.ratio` | string | ❌ | 画面比例，默认取项目 `aspect_ratio`，兜底 `16:9`；官方 Ark 分支还支持 `adaptive` |
| `metadata.generate_audio` | boolean | ❌ | 是否生成音轨，默认 `true` |
| `metadata.watermark` | boolean | ❌ | 固定 `false` |
| `metadata.content[]` | array | ❌ | 参考素材，**必须放在 `metadata` 里**（网关会合并进 Ark 的 `content`） |

### 3.3 轮询

```http
GET {base}/v1/video/generations/{taskId}
Authorization: Bearer <GEEGA_TOKENHUB_API_KEY>
```

Geega 返回 **New API 双层包装**，需要先解包 `data`：

```json
{
  "code": "success",
  "message": "",
  "data": {
    "task_id": "xxxx",
    "status": "succeeded",
    "result_url": "https://...",
    "data": { "content": { "video_url": "https://..." } }
  }
}
```

状态归一化（大小写不敏感）：

| 网关返回 | 内部状态 |
|---|---|
| `succeeded` / `success` / `completed` / `complete` | `completed` |
| `failed` / `failure` / `error` / `cancelled` / `canceled` / `expired` | `failed` |
| `queued` / `pending` / `submitted` / `not_start` | `pending` |
| `running` / `in_progress` / `processing` / 其他 | `processing` |

错误信息按 `fail_reason` → `error` → `error.message` → `message` 依次取，兜底 `Video generation failed`。
视频地址会依次尝试 15 个候选路径（`video_url`、`url`、`content.video_url`、`data.content.video_url`、`output.video_url`、`artifacts.video.url` 等）。

### 3.4 下载

查询响应没有直出视频地址时，回退到带鉴权的 content 端点：

```http
GET {base}/v1/videos/{taskId}/content
Authorization: Bearer <GEEGA_TOKENHUB_API_KEY>
```

后端会把该 `Authorization` 头透传给下载逻辑，文件落到 `STORAGE_PATH`（默认 `data/static/videos`），扩展名兜底 `.mp4`。

### 3.5 轮询节奏

| 类型 | 次数 | 间隔 | 总时长上限 |
|---|---|---|---|
| video | 300 | 10s | 无（约 50 分钟） |

---

## 4. 参数与限制

| 项目 | 限制 | 校验位置 |
|---|---|---|
| 参考图片 | ≤ 9 张 | Adapter + `POST /tasks` + 前端 UI |
| 参考视频 | ≤ 3 个 | 同上 |
| 参考音频 | ≤ 3 个 | 同上 |
| 音频前置条件 | 传了音频，必须至少 1 张参考图或 1 个参考视频 | Adapter + `POST /tasks` |
| 空请求 | `prompt` 与参考素材不能同时为空 | Adapter + `POST /tasks` |
| 时长 | 4–120 秒 | `normalizeDuration` + 前端输入框 `min=4 max=120` |
| 分辨率 | `480p` / `720p` | 适配器 + 集级锁定字段 |
| 画面比例 | 取项目 `dramas.aspect_ratio`，默认 `16:9` | 前端 `dramaAspectRatio` |

补充约定：

- **参考图内联**：本地 `/static/...` 图片会被压成 768×768、质量 68 的 `data:image/*` dataURL 再传。
- **参考视频/音频不能内联**：本地路径必须能拼成公网地址，否则直接报错，要求配置 `PUBLIC_BASE_URL`。
- **`@名字` 语法**：提示词里写 `@场景名` / `@角色名` / `@道具名`，前端生成时会按参考图顺序替换成 `@图片N名字`，名字必须与资产库完全一致。
- **集级锁定**：创建分集时会把当时的视频配置 ID 写进 `episodes.video_config_id`；后续该配置被停用/删除/厂商不合法时会自动回退到当前启用的最高优先级配置。

---

## 5. 环境变量

| 变量 | 是否必需 | 说明 |
|---|---|---|
| `PORT` | 否，默认 `5679` | 后端端口 |
| `DATABASE_URL` | ✅ | MySQL 连接串，优先于 `MYSQL_*` |
| `STORAGE_PATH` | 否，默认 `data/static` | 生成视频落盘目录 |
| `PUBLIC_BASE_URL` | 传本地参考视频/音频时 **必需** | 本地 `/static` 路径会拼成 `PUBLIC_BASE_URL + path` 给 Seedance；不配会报「未配置 PUBLIC_BASE_URL」 |

最小 `backend/.env` 示例：

```dotenv
PORT=5679
DATABASE_URL=mysql://huobao:huobao@127.0.0.1:3307/huobao_drama
MYSQL_CONNECTION_LIMIT=10
PUBLIC_BASE_URL=https://your-domain.com
```

> `docker-compose.yml` 目前**没有**注入 `PUBLIC_BASE_URL`，需要本地参考视频/音频时请自行在 `environment` 里补上。

---

## 6. 端到端调用（应用内任务 API）

### 6.1 建任务

```bash
curl -X POST http://localhost:5679/api/v1/tasks \
  -H "Content-Type: application/json" \
  -d '{
    "type": "video",
    "storyboard_id": 123,
    "prompt": "傍晚的老街，@图片1志远 推门而入，镜头缓慢推进，环境音嘈杂",
    "duration": 10,
    "aspect_ratio": "16:9",
    "resolution": "720p",
    "generate_audio": true,
    "model": "doubao-seedance-2-5-260628",
    "reference_image_urls": ["https://example.com/ref1.png"],
    "reference_video_urls": [],
    "reference_audio_urls": []
  }'
```

字段映射：`reference_image_urls` / `reference_video_urls` / `reference_audio_urls` 分别对应 `reference_image` / `reference_video` / `reference_audio`；不传 `model` 时用配置数组首位。

### 6.2 轮询

```bash
curl -s http://localhost:5679/api/v1/tasks/123
```

任务记录里的 `status` 会经历 `pending → processing → completed / failed`；完成后 `result_url` 是上游原始地址，`local_path` 是本地落盘相对路径（如 `static/videos/xxx.mp4`，可通过 `/static/videos/xxx.mp4` 访问）。

### 6.3 前端工作台用法

1. 项目详情 → 分集工作台 → 选中分镜。
2. 「参考图片 / 视频 / 音频」区上传素材（上限 9/3/3，UI 会有计数提示）。
3. 「生成时长」填 4–15 秒。
4. 顶栏「模型」下拉选具体 Seedance 版本（不选则用配置默认）。
5. 点生成，任务面板轮询到完成即可预览/合并。

---

## 7. 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 保存配置报 `Unsupported service_type/provider` | `provider` 填成了 `openai` 等 | 视频只能填 `volcengine` |
| 401 / 403 | Key 错误或未带 `Bearer` 前缀 | 重新拷贝 Geega TokenHub Key；确认请求头 `Authorization: Bearer sk-...` |
| 404 | Base URL 带了额外前缀，或被误判成原生 Ark | Base URL 只填根域 `https://tokenhub-dne.geega.com`（可带 `/v1`），不要填 `/api/v3/xxx` |
| 测试可达但生成失败 | 模型 ID 不被网关接受 | 用第 1 节 4 个 ID 之一，先 `GET /v1/models` 核对 |
| 一直 `processing` 不结束 | 查询响应被双层包装，未解包 | 已在 `unwrapTaskPayload` 处理；自研客户端记得读 `data.status`，不是顶层 `status` |
| 参考音频报「需要至少 1 个参考图片或视频」 | 只传了音频 | 补 1 张参考图或 1 个参考视频 |
| 报「未配置 PUBLIC_BASE_URL」 | 传了本地参考视频/音频 | 在 `backend/.env` 配 `PUBLIC_BASE_URL`，或改传公网 URL |
| 重启后模型列表被改回 3 个 | 启动迁移按 `NOT LIKE '%doubao-seedance-2-0%'` 重置 | 模型数组里保留至少一个 `doubao-seedance-2-0*` |
| 图片配置误填了 seedance 模型 | 图片走的是 image 适配器，与视频模型不通用 | 图片请填 `doubao-seedream-*`（如 `doubao-seedream-5-5-261028`） |

---

## 8. 代码索引（维护用）

| 内容 | 位置 |
|---|---|
| 视频 adapter 注册表 | `backend/src/services/adapters/registry.ts:18-21` |
| provider 白名单 | `backend/src/services/ai.ts:18-27` |
| 网关判定 / Base URL 归一化 | `backend/src/services/adapters/volcengine-video.ts:59-85` |
| 状态映射 / 错误提取 / 双层解包 | `backend/src/services/adapters/volcengine-video.ts:87-123` |
| 生成请求体（网关分支） | `backend/src/services/adapters/volcengine-video.ts:190-209`、`:245-282` |
| 生成请求体（官方 Ark 分支） | `backend/src/services/adapters/volcengine-video.ts:212-243` |
| 轮询 / 下载回退 | `backend/src/services/adapters/volcengine-video.ts:297-344` |
| 参考素材限制 / 时长归一化 | `backend/src/services/adapters/volcengine-video.ts:29-34`、`:350-355` |
| 激活配置选择（优先级 + 首位模型） | `backend/src/services/ai.ts:51-82` |
| 视频任务入队 | `backend/src/services/generation.ts:95-135` |
| 参考素材归一化 / PUBLIC_BASE_URL | `backend/src/services/generation.ts:548-604` |
| 任务 API 参数校验 | `backend/src/routes/tasks.ts:13-96` |
| 配置 CRUD / 连通性探测 | `backend/src/routes/aiConfigs.ts:102-207` |
| 前端视频预设与快捷配置 | `frontend/app/pages/settings.vue:514-532` |
| 前端模型下拉聚合 | `frontend/app/pages/drama/[id]/episode/[episodeNumber].vue:2296-2341` |
| 提示词 `@名字 → @图片N` 替换 | `frontend/app/pages/drama/[id]/episode/[episodeNumber].vue:3835-3849` |
| 启动迁移（模型数组重置） | `backend/src/db/mysql-schema.ts:397-406` |
| 表结构 | `docker/init.sql:166-196` |
