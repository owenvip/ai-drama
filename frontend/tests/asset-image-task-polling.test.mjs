import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

const page = read('app/pages/drama/[id]/episode/[episodeNumber].vue')
const charactersRoute = read('../backend/src/routes/characters.ts')

test('asset image generation polls the task and releases pending on failure', () => {
  // 单张/批量生图都要按任务状态轮询，失败或超时必须解除「生成中」
  assert.match(page, /async function pollAssetImageTasks\(taskIds, fallbackRef\)/)
  assert.match(page, /task = await taskAPI\.get\(Number\(taskId\)\)/)
  assert.match(page, /if \(status !== 'completed' && status !== 'failed'\) return/)
  assert.match(page, /clearAssetImagePending\(target\?\.type, target\?\.id\)/)
  assert.match(page, /图片生成超时，请重试/)

  // 三个入口都用轮询替换了原先只看图片地址的 watchAsyncResult
  assert.match(page, /void pollAssetImageTasks\(\[genId\], \{ \[String\(genId\)\]: \{ type: 'character', id \} \}\)/)
  assert.match(page, /void pollAssetImageTasks\(\[genId\], \{ \[String\(genId\)\]: \{ type: 'scene', id \} \}\)/)
  assert.match(page, /void pollAssetImageTasks\(\[genId\], \{ \[String\(genId\)\]: \{ type: 'prop', id \} \}\)/)
  assert.match(page, /void pollAssetImageTasks\(genIds\)/)
})

test('batch character image endpoint reports per-character results', () => {
  // 逐项返回生成任务 id / 错误，前端才能精确解除失败项的「生成中」标记
  assert.ok(charactersRoute.includes('generation_id: number | null'))
  assert.match(charactersRoute, /results\.push\(\{ character_id: cid, generation_id: null, error: err\.message \}\)/)
  assert.match(charactersRoute, /ids: started\.map\(r => r\.generation_id\), results \}\)/)
  assert.match(page, /if \(Array\.isArray\(res\?\.results\)\)/)
  assert.match(page, /clearAssetImagePending\('character', cid\)/)
})
