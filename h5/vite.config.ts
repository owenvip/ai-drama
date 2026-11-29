import { defineConfig } from 'vite'
import type { ProxyOptions } from 'vite'
import vue from '@vitejs/plugin-vue'

// 开发/预览时把 /api 代理到 h5/proxy.mjs（默认 8787）；
// 生产由该代理直接托管 dist 或 nginx 反代，页面始终同源，无需 CORS。
const apiTarget = process.env.H5_API_TARGET || 'http://127.0.0.1:8787'

const proxy: Record<string, ProxyOptions> = {
  '/api': {
    target: apiTarget,
    changeOrigin: true,
    configure(instance) {
      instance.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'ECONNREFUSED') {
          console.error(
            `\n[vite] /api 代理连接失败：${apiTarget} 没有服务在监听。\n` +
              `       请用 npm run dev（同时启动代理与前端），或另开终端执行 npm start。\n`,
          )
        }
      })
    },
  },
}

export default defineConfig({
  plugins: [vue()],
  base: './',
  server: {
    host: true,
    port: 5180,
    proxy,
  },
  preview: {
    port: 5180,
    proxy,
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
  },
})
