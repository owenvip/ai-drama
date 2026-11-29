export interface ComposerForm {
  prompt: string
  model: string
  duration: number
  ratio: '9:16' | '16:9'
  resolution: '480p' | '720p'
  generateAudio: boolean
}
