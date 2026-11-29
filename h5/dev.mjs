#!/usr/bin/env node
/**
 * 开发启动器：同时拉起 h5/proxy.mjs（8787）与 Vite（5180）。
 *
 * 为什么不直接用 vite：Vite 的 /api 代理连不上 8787 时只会返回
 * `500 Internal Server Error`（text/plain），看不出原因。这里保证两个进程一起起停。
 *
 * 用法：
 *   npm run dev                 # 代理 + 前端
 *   npm run dev -- --port 5199  # 额外参数透传给 Vite
 *   npm run dev:web             # 只起 Vite（自己另开代理时用）
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('.', import.meta.url))
const PROXY_PORT = process.env.PORT || '8787'
const viteBin = `${ROOT}node_modules/.bin/vite${process.platform === 'win32' ? '.cmd' : ''}`

const children = []
let exiting = false

function shutdown(code = 0) {
  if (exiting) return
  exiting = true
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM')
  }
  setTimeout(() => process.exit(code), 200)
}

function run(label, command, args, env) {
  const child = spawn(command, args, {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  })
  child.on('error', (err) => {
    console.error(`[${label}] 启动失败: ${err.message}`)
    shutdown(1)
  })
  child.on('exit', (code) => {
    if (exiting) return
    console.error(`\n[${label}] 已退出（code ${code}），停止其余进程`)
    shutdown(code ?? 1)
  })
  children.push(child)
  return child
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

console.log(`[dev] 代理 : http://127.0.0.1:${PROXY_PORT}`)
console.log(`[dev] 前端 : Vite（见下方输出）\n`)

run('proxy', process.execPath, ['proxy.mjs'], {
  PORT: PROXY_PORT,
  H5_API_TARGET: `http://127.0.0.1:${PROXY_PORT}`,
})
run('vite', viteBin, process.argv.slice(2), {
  H5_API_TARGET: `http://127.0.0.1:${PROXY_PORT}`,
})
