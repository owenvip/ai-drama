/**
 * 火山引擎（豆包 / Seedream）图片生成 Adapter
 * 端点: /api/v3/images/generations (注意 /api/v3 前缀)
 * 响应格式: { data: [{ url: "..." }] }（官方为同步返回）
 *
 * 兼容两种 Base URL：
 * 1. 火山方舟官方：https://ark.cn-beijing.volces.com（*.volces.com）
 *    协议：{ model, prompt, size: "1920x1080", image: [参考图], response_format, watermark }
 *    - size 必须为字符串（"1024x1024" / "2K"），不接受 width/height
 *    - 参考图放在 image（Seedream 支持单图或数组，数组即多图参考）
 * 2. 第三方兼容网关（如 api.chatfire.site/volcengine）
 *    协议：{ model, prompt, width, height }
 */
import type {
  ImageProviderAdapter,
  ProviderRequest,
  AIConfig,
  ImageGenerationRecord,
  ImageGenResponse,
  ImagePollResponse,
} from './types'
import { joinProviderUrl } from './url'

/**
 * 火山方舟 Seedream 可用型号（数组首位为默认生效型号）。
 * 注意：doubao-seedream-5-0-260128 已 Retiring，调用会返回
 * InvalidEndpointOrModel.NotFound，不能再作为默认值。
 */
export const SEEDREAM_MODELS = [
  'doubao-seedream-5-5-261028',
  'doubao-seedream-5-0-pro-260628',
  'doubao-seedream-5-0-flash-260915',
  'doubao-seedream-4-0-20260415',
] as const

export const DEFAULT_SEEDREAM_MODEL = SEEDREAM_MODELS[0]

/** Seedream 尺寸约束：单边 1024~4096、宽高为 16 的倍数、宽高比 1/16~16 */
const SEEDREAM_MIN_SIDE = 1024
const SEEDREAM_MAX_SIDE = 4096
const SEEDREAM_MAX_RATIO = 16
const DEFAULT_IMAGE_SIZE = '1920x1080'

function roundTo16(value: number): number {
  return Math.max(16, Math.round(value / 16) * 16)
}

/**
 * 归一化 Seedream 尺寸，避免上游返回
 * “size is outside the model's pixel and aspect-ratio limits”。
 * 支持 "1K"/"2K"/"4K" 预设值与 "宽x高" 两种写法。
 */
export function normalizeSeedreamSize(raw?: string | null): string {
  const value = (raw || '').trim()
  if (!value) return DEFAULT_IMAGE_SIZE

  if (/^(1K|2K|4K)$/i.test(value)) return value.toUpperCase()

  const match = value.toLowerCase().match(/^(\d+)\s*[x*×]\s*(\d+)$/)
  if (!match) return DEFAULT_IMAGE_SIZE

  let width = Math.min(SEEDREAM_MAX_SIDE, Math.max(SEEDREAM_MIN_SIDE, roundTo16(Number(match[1]))))
  let height = Math.min(SEEDREAM_MAX_SIDE, Math.max(SEEDREAM_MIN_SIDE, roundTo16(Number(match[2]))))

  const ratio = width / height
  if (ratio > SEEDREAM_MAX_RATIO) width = roundTo16(Math.min(SEEDREAM_MAX_SIDE, height * SEEDREAM_MAX_RATIO))
  if (ratio < 1 / SEEDREAM_MAX_RATIO) height = roundTo16(Math.min(SEEDREAM_MAX_SIDE, width * SEEDREAM_MAX_RATIO))

  return `${width}x${height}`
}

/** 判断是否为火山方舟官方端点 */
export function isOfficialArkUrl(baseUrl: string): boolean {
  const raw = (baseUrl || '').trim()
  if (!raw) return false
  try {
    const host = new URL(raw).hostname.toLowerCase()
    return host === 'ark.cn-beijing.volces.com' || host.endsWith('.volces.com')
  } catch {
    return /volces\.com/i.test(raw)
  }
}

function parseUrlArray(raw?: string | null): string[] {
  if (!raw) return []
  try {
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr.filter((u) => typeof u === 'string' && u.trim()) : []
  } catch {
    return []
  }
}

/**
 * 把方舟「模型未开通 / 型号已下线」这类 404 翻译成可执行的修复指引。
 * 返回 null 表示不是已知的可修复错误，交给通用错误处理。
 */
function mapArkImageError(payload: any): Error | null {
  const error = payload?.error
  if (!error) return null

  const code = typeof error === 'string' ? '' : error.code
  const message = typeof error === 'string' ? error : error.message || error.code || ''
  if (code !== 'ModelNotOpen' && code !== 'InvalidEndpointOrModel.NotFound') return null

  // 方舟文案形如：
  // - The model or endpoint doubao-seedream-5-0-260128 does not exist ...
  // - Your account xxx has not activated the model doubao-seedream-5-5-261028. Please activate the model service ...
  const model = (/(doubao-[\w.\-]+)/i.exec(message)?.[1]
    || /(?:model or endpoint)\s+([\w.\-]+)/i.exec(message)?.[1]
    || '')
    // 句末句号/连字符不属于型号
    .replace(/[.\-]+$/, '') || undefined
  const name = model ? `「${model}」` : ''
  if (code === 'ModelNotOpen') {
    return new Error(
      `豆包生图模型${name}未开通：请到火山方舟控制台「开通管理」开通该模型，或在设置页切换到已开通的图片模型`,
    )
  }
  return new Error(
    `豆包生图模型${name}不存在或无访问权限（型号可能已下线）：请在设置页更换图片模型，当前可用型号：${SEEDREAM_MODELS.join(' / ')}`,
  )
}

export class VolcEngineImageAdapter implements ImageProviderAdapter {
  provider = 'volcengine'

  parseError(_status: number, body: string): string | undefined {
    if (!body) return undefined
    try {
      const friendly = mapArkImageError(JSON.parse(body))
      return friendly?.message
    } catch {
      return undefined
    }
  }

  buildGenerateRequest(config: AIConfig, record: ImageGenerationRecord): ProviderRequest {
    // 火山引擎使用 seedream 模型
    const model = record.model || config.model || DEFAULT_SEEDREAM_MODEL
    // 官方只认字符串尺寸（如 1920x1080 / 2K），且对像素与宽高比有硬限制
    const size = normalizeSeedreamSize(record.size)
    const referenceImages = parseUrlArray(record.referenceImages)

    const url = joinProviderUrl(config.baseUrl, '/api/v3', '/images/generations')
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${config.apiKey}`,
    }

    if (isOfficialArkUrl(config.baseUrl)) {
      const body: any = {
        model,
        prompt: record.prompt || '',
        // 官方只认字符串尺寸（如 1920x1080 / 2K）
        size,
        response_format: 'url',
        watermark: false,
      }
      if (referenceImages.length) {
        // 单图直接传字符串，多图传数组（多图参考用于保持角色/场景一致性）
        body.image = referenceImages.length === 1 ? referenceImages[0] : referenceImages
        body.sequential_image_generation = 'disabled'
      }
      return { url, method: 'POST', headers, body }
    }

    const body: any = {
      model,
      prompt: record.prompt,
    }

    // 兼容网关：尺寸参数
    const [w, h] = size.split('x')
    if (w && h) {
      body.width = parseInt(w)
      body.height = parseInt(h)
    }

    return { url, method: 'POST', headers, body }
  }

  parseGenerateResponse(result: any): ImageGenResponse {
    // 官方错误体：{ error: { code, message } }
    if (result?.error) {
      const friendly = mapArkImageError(result)
      if (friendly) throw friendly
      const message = typeof result.error === 'string' ? result.error : result.error.message || result.error.code
      throw new Error(`VolcEngine image error: ${message || 'unknown error'}`)
    }
    // 兼容网关可能返回 task_id 进行轮询
    if (result.task_id || result.id) {
      return { isAsync: true, taskId: result.task_id || result.id }
    }
    // 同步返回（官方 Seedream）
    const imageUrl = result.data?.[0]?.url || result.url
    if (imageUrl) {
      return { isAsync: false, imageUrl }
    }
    // 只返回 base64 时交给 extractImageBase64
    if (result.data?.[0]?.b64_json) {
      return { isAsync: false }
    }
    throw new Error('No image URL in response')
  }

  buildPollRequest(config: AIConfig, taskId: string): ProviderRequest {
    return {
      url: joinProviderUrl(config.baseUrl, '/api/v3', `/images/generations/${taskId}`),
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${config.apiKey}`,
      },
      body: undefined,
    }
  }

  parsePollResponse(result: any): ImagePollResponse {
    const status = result.status
    if (status === 'succeeded') {
      return {
        status: 'completed',
        imageUrl: result.data?.[0]?.url || result.image_url,
      }
    }
    if (status === 'failed') {
      return { status: 'failed', error: result.error || 'Generation failed' }
    }
    return { status: status || 'processing' }
  }

  extractImageUrl(result: any): string | null {
    return result.data?.[0]?.url || result.image_url || null
  }

  extractImageBase64(result: any): { data: string; mimeType: string } | null {
    const b64 = result?.data?.[0]?.b64_json
    if (typeof b64 === 'string' && b64.trim()) {
      return { data: b64.trim(), mimeType: 'image/png' }
    }
    return null
  }
}
