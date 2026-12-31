/**
 * 任务 API 客户端（对接 h5/proxy.mjs 单文件代理）。
 *
 * 代理与页面同源，默认走相对路径：
 *   POST /api/tasks        创建任务
 *   GET  /api/tasks/:id    轮询状态
 *   GET  /api/video/:id    视频流（Range 透传）
 * 浏览器里不会出现跨域，也不会泄露 Geega Key。
 */
export const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '')

export type TaskStatus = 'pending' | 'processing' | 'completed' | 'failed'

/** GET /api/tasks/:id 返回的行（camelCase，见 h5/proxy.mjs 的 toPublic） */
export interface TaskRecord {
  id: number
  type?: string
  status?: string
  prompt?: string
  model?: string
  provider?: string
  taskId?: string
  /** 上游原始地址（可能过期，优先用 localPath） */
  resultUrl?: string
  /** 本地落盘相对路径，如 static/videos/xxx.mp4 */
  localPath?: string
  errorMsg?: string
  createdAt?: string
  updatedAt?: string
}

export interface CreateVideoTaskInput {
  prompt: string
  model: string
  duration: number
  aspect_ratio: '9:16' | '16:9'
  resolution: '480p' | '720p'
  generate_audio: boolean
}

interface Envelope<T> {
  code?: number
  data?: T
  message?: string
  error?: { code?: string; message?: string; request_id?: string }
  request_id?: string
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  })

  let body: Envelope<T> | null = null
  try {
    body = (await res.json()) as Envelope<T>
  } catch {
    body = null
  }

  if (!res.ok || body?.error || (body?.code ?? 200) >= 400) {
    const requestId = body?.request_id || body?.error?.request_id || res.headers.get('x-request-id')
    const message = body?.error?.code === 'async_billing_type_not_supported'
      ? '当前计费方式不支持视频生成，请联系网关管理员检查计费配置。'
      : body?.error?.message || body?.message || `请求失败（HTTP ${res.status}）`
    throw new Error(requestId ? `${message} 请求 ID：${requestId}` : message)
  }
  return body?.data as T
}

/** 发起视频生成任务，返回刚落库的任务记录 */
export function createVideoTask(input: CreateVideoTaskInput): Promise<TaskRecord> {
  return request<TaskRecord>('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({
      type: 'video',
      prompt: input.prompt,
      model: input.model,
      duration: input.duration,
      aspect_ratio: input.aspect_ratio,
      resolution: input.resolution,
      generate_audio: input.generate_audio,
    }),
  })
}

export async function fetchTask(id: number): Promise<TaskRecord | null> {
  return (await request<TaskRecord | null>(`/api/tasks/${id}`)) ?? null
}

/** 统一的可播放地址：优先本地落盘文件，回退上游地址 */
export function mediaUrl(task: Pick<TaskRecord, 'localPath' | 'resultUrl'>): string {
  const local = task.localPath?.trim()
  if (local) {
    const path = local.startsWith('/') ? local : `/${local}`
    return `${API_BASE}${encodeURI(path)}`
  }
  return task.resultUrl?.trim() || ''
}

/** 上游状态可能大小写不一致，统一成小写内部状态 */
export function normalizeStatus(raw?: string): TaskStatus {
  const status = (raw || '').toLowerCase()
  if (['succeeded', 'success', 'completed', 'complete'].includes(status)) return 'completed'
  if (['failed', 'failure', 'error', 'cancelled', 'canceled', 'expired'].includes(status)) return 'failed'
  if (['queued', 'pending', 'submitted', 'not_start'].includes(status)) return 'pending'
  return 'processing'
}
