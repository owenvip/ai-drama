export interface VideoModelOption {
  id: string
  label: string
  hint: string
}

/**
 * 网关 supported_endpoint_types 含 openai-video 的 4 个模型（见 docs/geega-video-provider.md 1.1）。
 * 新增模型时同步修改这里；后端不做前缀白名单校验（走 Geega 网关分支）。
 */
export const VIDEO_MODELS: VideoModelOption[] = [
  { id: 'doubao-seedance-2-0-fast-260128', label: 'Seedance 2.0 Fast', hint: '最快' },
  { id: 'doubao-seedance-2-0-260128', label: 'Seedance 2.0', hint: '标准' },
  { id: 'doubao-seedance-2-0-mini-260615', label: 'Seedance 2.0 Mini', hint: '轻量' },
  { id: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5', hint: '高质量' },
]

export const DEFAULT_MODEL = VIDEO_MODELS[0].id

/** 时长限制：normalizeDuration 会四舍五入并夹到 4~120 */
export const DURATION_MIN = 4
路口吗经验JN    纽奶乐w'w'j'nv'n'j
export const DURATION_DEFAULT = 10

export const EXAMPLE_PROMPTS = [
  '傍晚的老街，雨后霓虹倒映在积水里，镜头从地面缓慢升起，一位穿风衣的男人推门而入，环境音嘈杂',
  '清晨的雪山之巅，无人机贴着雪脊高速掠过，阳光穿破云层，风声呼啸',
  '特写：老式打字机的按键被按下，纸张缓缓卷出，镜头轻推，背景是昏黄台灯与浮尘',
]
k那你MNJMN     M,a<Km IMQkm j和报辅导班v'ghtfrdeswaqhngyfgyu2e421m4132j131jg36`y636yj`123232`z