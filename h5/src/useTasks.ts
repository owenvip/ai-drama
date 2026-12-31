import { onBeforeUnmount, onMounted, ref } from 'vue'
import {
  createVideoTask,
  fetchTask,
  mediaUrl,
  normalizeStatus,
  type CreateVideoTaskInput,
  type TaskStatus,
} from './api'

const STORAGE_KEY = 'huobao-h5-video-tasks-v1'
/** 后端轮询是 300 次 × 10s，这里给到 55 分钟上限 */
const MAX_TRACK_MS = 55 * 60 * 1000
const POLL_INTERVAL_MS = 4000

export interface H5Task {
  id: number
  status: TaskStatus
  prompt: string
  model: string
  duration?: number
  resolution?: CreateVideoTaskInput['resolution']
  generateAudio?: boolean
  ratio: string
  startedAt: number
  finishedAt?: number
  /** 上游失败原因 */
  errorMsg?: string
  /** 轮询过程中的网络错误，成功后清除 */
  netError?: string
  /** 可播放地址（本地落盘优先） */
  src?: string
}

const isActive = (task: H5Task) => task.status === 'pending' || task.status === 'processing'

function load(): H5Task[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item) => item && typeof item.id === 'number')
      .map((item) => ({ ...item, status: normalizeStatus(item.status) }))
  } catch {
    return []
  }
}

export function useTasks() {
  const tasks = ref<H5Task[]>(load())
  const submitting = ref(false)

  let timer: number | undefined
  let polling = false

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks.value))
    } catch {
      // 隐私模式下写入失败可忽略
    }
  }

  function ensureTimer() {
    const active = tasks.value.some(isActive)
    if (active && timer === undefined) {
      timer = window.setInterval(pollOnce, POLL_INTERVAL_MS)
    } else if (!active && timer !== undefined) {
      window.clearInterval(timer)
      timer = undefined
    }
  }

  async function pollOnce() {
    if (polling) return
    const active = tasks.value.filter(isActive)
    if (!active.length) {
      ensureTimer()
      return
    }

    polling = true
    try {
      await Promise.all(
        active.map(async (task) => {
          if (Date.now() - task.startedAt > MAX_TRACK_MS) {
            task.status = 'failed'
            task.errorMsg = '轮询超时（超过 55 分钟），请重新生成'
            task.finishedAt = Date.now()
            return
          }
          try {
            // 后端已解包 Geega 的双层响应，这里只读归一化后的 status
            const record = await fetchTask(task.id)
            if (!record) {
              task.status = 'failed'
              task.errorMsg = '任务不存在或已被清理'
              task.finishedAt = Date.now()
              return
            }
            const status = normalizeStatus(record.status)
            task.status = status
            task.model = record.model || task.model
            task.netError = undefined
            if (status === 'failed') task.errorMsg = record.errorMsg || '视频生成失败'
            if (status === 'completed') task.errorMsg = undefined
            const src = mediaUrl(record)
            if (src) task.src = src
            if (status === 'completed' || status === 'failed') task.finishedAt = Date.now()
          } catch (err) {
            // 移动端切后台/弱网会短暂失败，不终止轮询
            task.netError = err instanceof Error ? err.message : '网络异常'
          }
        }),
      )
      persist()
    } finally {
      polling = false
      ensureTimer()
    }
  }

  async function submit(input: CreateVideoTaskInput) {
    submitting.value = true
    try {
      const record = await createVideoTask(input)
      tasks.value.unshift({
        id: record.id,
        status: normalizeStatus(record.status),
        prompt: input.prompt,
        model: record.model || input.model,
        duration: input.duration,
        resolution: input.resolution,
        generateAudio: input.generate_audio,
        ratio: input.aspect_ratio,
        startedAt: Date.now(),
        src: mediaUrl(record) || undefined,
      })
      persist()
      ensureTimer()
      return record
    } finally {
      submitting.value = false
    }
  }

  function remove(id: number) {
    tasks.value = tasks.value.filter((task) => task.id !== id)
    persist()
    ensureTimer()
  }

  function clearFinished() {
    tasks.value = tasks.value.filter(isActive)
    persist()
    ensureTimer()
  }

  function handleVisibility() {
    if (document.visibilityState === 'visible' && tasks.value.some(isActive)) pollOnce()
  }

  function handleOnline() {
    if (tasks.value.some(isActive)) pollOnce()
  }

  onMounted(() => {
    if (tasks.value.some(isActive)) pollOnce()
    ensureTimer()
    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('online', handleOnline)
  })

  onBeforeUnmount(() => {
    if (timer !== undefined) window.clearInterval(timer)
    document.removeEventListener('visibilitychange', handleVisibility)
    window.removeEventListener('online', handleOnline)
  })

  return { tasks, submitting, submit, remove, clearFinished }
}
