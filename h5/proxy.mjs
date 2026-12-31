#!/usr/bin/env node
/**
 * 一句话出片 · 单文件代理（零依赖，Node 20+）
 *
 * 为什么需要它：浏览器不能直连 Geega 网关 —— 网关的 `Access-Control-Allow-Headers: *`
 * 按 Fetch 规范不覆盖 `Authorization`（CORS non-wildcard request-header），预检必被拦；
 * 且 Key 放前端等于公开，带鉴权的 /v1/videos/{id}/content 也无法给 <video> 加头。
 *
 * 它做什么：
 *   1. POST /api/tasks      → 转发 POST {base}/v1/video/generations
 *   2. GET  /api/tasks/:id  → 转发 GET  {base}/v1/video/generations/{taskId}，双层解包
 *   3. GET  /api/video/:id  → 带 Bearer 拉流并透传 Range（iOS 可拖动进度条）
 *   4. 其余路径             → 静态托管 h5/dist（单进程即可对外服务）
 *
 * 任务表落盘到 h5/.data/tasks.json，重启后历史记录与视频仍可播放。
 *
 * 用法：
 *   GEEGA_TOKENHUB_API_KEY=sk-xxx node h5/proxy.mjs
 *   可选环境变量：GEEGA_BASE_URL、PORT(8787)、H5_DIST
 */
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('.', import.meta.url))

/** 极简 .env 加载：h5/.env → 仓库根 .env，已存在的环境变量优先 */
function loadEnvFiles() {
  for (const file of [join(ROOT, '.env'), resolve(ROOT, '..', '.env')]) {
    if (!existsSync(file)) continue
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
      if (!match) continue
      const [, key, rawValue] = match
      if (key in process.env) continue
      process.env[key] = rawValue.replace(/^['"]|['"]$/g, '')
    }
  }
}

loadEnvFiles()

/* ------------------------------ 配置 ------------------------------ */

const API_KEY = (process.env.GEEGA_TOKENHUB_API_KEY || '').trim()
const BASE_URL = normalizeBase(process.env.GEEGA_BASE_URL || 'https://tokenhub-dne.geega.com')
const PORT = Number(process.env.PORT || 8787)
const DIST_DIR = resolve(ROOT, process.env.H5_DIST || 'dist')
const DATA_DIR = resolve(ROOT, '.data')
const STORE_FILE = join(DATA_DIR, 'tasks.json')

const DURATION_MIN = 4
const DURATION_MAX = 120

/** 网关 Base URL 归一化：去掉末尾 /、/api/v3、/v1（文档 3.1） */
function normalizeBase(input) {
  return input
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api\/v3$/, '')
    .replace(/\/v1$/, '')
}

/* ------------------------------ 工具 ------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
}

function json(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': MIME['.json'],
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
      if (raw.length > 1024 * 1024) {
        reject(new Error('请求体过大'))
        req.destroy()
      }
    })
    req.on('end', () => {
      if (!raw) return resolveBody({})
      try {
        resolveBody(JSON.parse(raw))
      } catch {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

function safeJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** 双层包装解包：New API 返回 { code, message, data }（文档 3.3） */
function unwrap(payload) {
  if (payload && typeof payload === 'object' && payload.data && typeof payload.data === 'object') {
    return payload.data
  }
  return payload || {}
}

/** 状态归一化，大小写不敏感（文档 3.3 表格） */
function normalizeStatus(raw) {
  const status = String(raw || '').toLowerCase()
  if (['succeeded', 'success', 'completed', 'complete'].includes(status)) return 'completed'
  if (['failed', 'failure', 'error', 'cancelled', 'canceled', 'expired'].includes(status)) return 'failed'
  if (['queued', 'pending', 'submitted', 'not_start'].includes(status)) return 'pending'
  return 'processing'
}

function pick(obj, path) {
  return path
    .split('.')
    .reduce((acc, key) => (acc && typeof acc === 'object' ? acc[key] : undefined), obj)
}

/** 视频地址候选路径（与后端 adapter 同思路，文档 3.3） */
const VIDEO_URL_PATHS = [
  'result_url',
  'video_url',
  'url',
  'output_url',
  'content.video_url',
  'data.content.video_url',
  'output.video_url',
  'result.video_url',
  'artifacts.video.url',
  'video.url',
  'metadata.url',
]

function pickVideoUrl(record) {
  for (const path of VIDEO_URL_PATHS) {
    const value = pick(record, path)
    if (typeof value === 'string' && /^https?:\/\//i.test(value.trim())) return value.trim()
  }
  return ''
}

/** 错误信息按 fail_reason → error → error.message → message 取值（文档 3.3） */
function extractError(payload, fallbackText = '') {
  const record = unwrap(payload)
  const candidates = [
    record.fail_reason,
    record.failure_reason,
    typeof record.error === 'string' ? record.error : record.error?.message,
    payload?.error?.message,
    record.message,
    payload?.message,
  ]
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  const text = String(fallbackText || '').trim()
  return text ? text.slice(0, 300) : ''
}

/* ------------------------------ 任务存储 ------------------------------ */

let store = { seq: 0, tasks: [] }
let saveChain = Promise.resolve()

async function loadStore() {
  try {
    const parsed = JSON.parse(await readFile(STORE_FILE, 'utf8'))
    if (parsed && Array.isArray(parsed.tasks)) {
      store = { seq: Number(parsed.seq) || parsed.tasks.length, tasks: parsed.tasks }
    }
  } catch {
    // 首次启动没有文件
  }
}

function saveStore() {
  saveChain = saveChain
    .then(async () => {
      await mkdir(DATA_DIR, { recursive: true })
      const tmp = `${STORE_FILE}.tmp`
      await writeFile(tmp, JSON.stringify(store, null, 2))
      await rename(tmp, STORE_FILE)
    })
    .catch((err) => console.error('[store] 写入失败:', err.message))
  return saveChain
}

/** 对外字段与 H5 的 TaskRecord 对齐 */
function toPublic(task) {
  return {
    id: task.id,
    type: 'video',
    status: task.status,
    prompt: task.prompt,
    model: task.model,
    taskId: task.taskId,
    resultUrl: task.status === 'completed' ? `/api/video/${task.id}` : '',
    localPath: '',
    errorMsg: task.errorMsg || '',
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  }
}

/* ------------------------------ 网关调用 ------------------------------ */

function authHeaders(extra = {}) {
  return { Authorization: `Bearer ${API_KEY}`, ...extra }
}

async function createTask(req, res) {
  if (!API_KEY) {
    return json(res, 500, {
      code: 500,
      message: '缺少环境变量 GEEGA_TOKENHUB_API_KEY，请先导出再启动代理',
    })
  }

  const body = await readBody(req)
  const prompt = String(body.prompt || '').trim()
  if (!prompt) return json(res, 400, { code: 400, message: 'prompt 不能为空' })

  const model = String(body.model || '').trim()
  if (!model) return json(res, 400, { code: 400, message: 'model 不能为空' })

  const duration = body.duration ?? 5
  if (!Number.isInteger(duration) || duration < DURATION_MIN || duration > DURATION_MAX) {
    return json(res, 400, { code: 400, message: `H5 单段时长请选 ${DURATION_MIN}–${DURATION_MAX} 秒的整数，长视频请分段生成` })
  }
  const rawRatio = String(body.ratio || body.aspect_ratio || '').trim()
  const ratio = rawRatio === '16:9' ? '16:9' : '9:16'
  const resolution = body.resolution === '480p' ? '480p' : '720p'
  const generateAudio = body.generate_audio !== false

  const upstream = await fetch(`${BASE_URL}/v1/video/generations`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      model,
      prompt,
      seconds: String(duration),
      metadata: {
        resolution,
        ratio,
        generate_audio: generateAudio,
        watermark: false,
      },
    }),
  })

  const text = await upstream.text()
  const payload = safeJson(text)

  const record = unwrap(payload)
  const taskId = record.task_id ?? record.taskId ?? record.id
  if (!upstream.ok || !taskId) {
    const status = upstream.ok ? 502 : upstream.status
    const error = payload?.error ?? record.error
    return json(res, status, {
      code: status,
      message: extractError(payload, text) || (upstream.ok ? '上游未返回 task_id' : `上游返回 HTTP ${status}`),
      error: error?.code ? { code: error.code } : undefined,
      request_id: payload?.request_id || error?.request_id || upstream.headers.get('x-request-id') || upstream.headers.get('x-new-api-request-id'),
    })
  }

  const now = new Date().toISOString()
  const task = {
    id: ++store.seq,
    taskId: String(taskId),
    prompt,
    model,
    duration,
    ratio,
    resolution,
    generateAudio,
    status: normalizeStatus(record.status),
    errorMsg: '',
    directUrl: pickVideoUrl(record),
    createdAt: now,
    updatedAt: now,
  }

  store.tasks.unshift(task)
  await saveStore()
  return json(res, 200, { code: 0, data: toPublic(task) })
}

async function getTask(res, id) {
  const task = store.tasks.find((item) => item.id === Number(id))
  if (!task) return json(res, 200, { code: 0, data: null })

  // 终态或没配 Key 时不再打扰上游
  if (task.status === 'completed' || task.status === 'failed' || !API_KEY) {
    return json(res, 200, { code: 0, data: toPublic(task) })
  }

  const upstream = await fetch(
    `${BASE_URL}/v1/video/generations/${encodeURIComponent(task.taskId)}`,
    { headers: authHeaders() },
  )
  const text = await upstream.text()
  const payload = safeJson(text)

  if (!upstream.ok) {
    // 5xx 视为临时故障，保持原状态让前端继续轮询
    if (upstream.status >= 500) return json(res, 200, { code: 0, data: toPublic(task) })
    return json(res, upstream.status, {
      code: upstream.status,
      message: extractError(payload, text) || `上游返回 HTTP ${upstream.status}`,
    })
  }

  const record = unwrap(payload)
  task.status = normalizeStatus(record.status)
  task.directUrl = pickVideoUrl(record) || task.directUrl
  if (task.status === 'failed') task.errorMsg = extractError(payload, text) || '视频生成失败'
  task.updatedAt = new Date().toISOString()

  await saveStore()
  return json(res, 200, { code: 0, data: toPublic(task) })
}

/**
 * 视频流：优先上游直出地址，否则回退带鉴权的 content 端点（文档 3.4）。
 * Range 必须透传，否则 iOS Safari 不能拖动进度条。
 */
async function pipeVideo(req, res, id) {
  const task = store.tasks.find((item) => item.id === Number(id))
  if (!task) return json(res, 404, { code: 404, message: '任务不存在' })
  if (task.status !== 'completed') {
    return json(res, 409, { code: 409, message: '视频尚未生成完成' })
  }

  const useDirect = Boolean(task.directUrl)
  const target = useDirect
    ? task.directUrl
    : `${BASE_URL}/v1/videos/${encodeURIComponent(task.taskId)}/content`

  const headers = {}
  // 直出地址多为预签名 URL，带上 Authorization 反而会被拒
  if (!useDirect && API_KEY) headers.Authorization = `Bearer ${API_KEY}`
  if (req.headers.range) headers.Range = req.headers.range

  const upstream = await fetch(target, { headers, redirect: 'follow' })
  if (!upstream.ok && upstream.status !== 206) {
    const text = await upstream.text().catch(() => '')
    return json(res, 502, {
      code: 502,
      message: extractError(safeJson(text), text) || `拉取视频失败（HTTP ${upstream.status}）`,
    })
  }

  const outHeaders = {}
  for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
    const value = upstream.headers.get(name)
    if (value) outHeaders[name] = value
  }
  if (!outHeaders['content-type']) outHeaders['content-type'] = MIME['.mp4']
  if (!outHeaders['accept-ranges']) outHeaders['accept-ranges'] = 'bytes'
  outHeaders['cache-control'] = 'private, max-age=3600'

  res.writeHead(upstream.status, outHeaders)
  if (req.method === 'HEAD' || !upstream.body) return res.end()
  Readable.fromWeb(upstream.body).pipe(res)
}

/* ------------------------------ 静态托管 ------------------------------ */

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return json(res, 405, { code: 405, message: 'Method Not Allowed' })
  }

  let filePath = resolve(join(DIST_DIR, pathname))
  if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + sep)) {
    return json(res, 403, { code: 403, message: 'Forbidden' })
  }

  let info = await stat(filePath).catch(() => null)
  if (info?.isDirectory()) {
    filePath = join(filePath, 'index.html')
    info = await stat(filePath).catch(() => null)
  }

  if (!info) {
    // SPA 兜底
    filePath = join(DIST_DIR, 'index.html')
    info = await stat(filePath).catch(() => null)
    if (!info) {
      return json(res, 404, { code: 404, message: '未找到构建产物，请先执行 npm run build' })
    }
  }

  res.writeHead(200, {
    'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=604800' : 'no-cache',
  })
  if (req.method === 'HEAD') return res.end()
  createReadStream(filePath).pipe(res)
}

/* ------------------------------ 路由 ------------------------------ */

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const pathname = decodeURIComponent(url.pathname)

  try {
    if (pathname === '/api/health') {
      return json(res, 200, {
        code: 0,
        data: { ok: true, upstream: BASE_URL, hasKey: Boolean(API_KEY), tasks: store.tasks.length },
      })
    }

    if (pathname === '/api/tasks' && req.method === 'POST') return await createTask(req, res)

    if (pathname === '/api/tasks' && req.method === 'GET') {
      return json(res, 200, { code: 0, data: store.tasks.map(toPublic) })
    }

    const taskMatch = pathname.match(/^\/api\/tasks\/(\d+)$/)
    if (taskMatch && (req.method === 'GET' || req.method === 'HEAD')) {
      return await getTask(res, taskMatch[1])
    }

    const videoMatch = pathname.match(/^\/api\/video\/(\d+)$/)
    if (videoMatch && (req.method === 'GET' || req.method === 'HEAD')) {
      return await pipeVideo(req, res, videoMatch[1])
    }

    if (pathname.startsWith('/api/')) {
      return json(res, 404, { code: 404, message: '接口不存在' })
    }

    return await serveStatic(req, res, pathname)
  } catch (err) {
    console.error('[proxy]', err)
    if (!res.headersSent) {
      json(res, 500, { code: 500, message: err?.message || '服务器内部错误' })
    } else {
      res.end()
    }
  }
})

/* ------------------------------ 启动 ------------------------------ */

function localAddresses() {
  const result = []
  for (const list of Object.values(networkInterfaces())) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) result.push(item.address)
    }
  }
  return result
}

await loadStore()
server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n一句话出片 · 单文件代理已启动`)
  console.log(`  上游网关 : ${BASE_URL}${API_KEY ? '' : '  ⚠️ 未配置 GEEGA_TOKENHUB_API_KEY'}`)
  console.log(`  静态目录 : ${DIST_DIR}`)
  console.log(`  本机访问 : http://localhost:${PORT}`)
  for (const ip of localAddresses()) console.log(`  手机访问 : http://${ip}:${PORT}`)
  console.log('')
})


