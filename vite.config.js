import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

export default defineConfig({
  plugins: [vue()],
  base: './',
  resolve: {
    alias: {
      '@': resolve(__dirname, './src')
    }
  },
  server: {
    port: 5273,
    strictPort: true,
    watch: {
      // 这些路径会持续出现「刚创建就被锁住」的文件，chokidar 一 watch 就 EBUSY 把 dev server 打崩：
      //  - Electron userData（.run-profile / .shot-profile）：Chromium 常驻写 tmp
      //  - *.tmpdir：编辑器/工具原子写文件时的临时目录
      //  - shots / dist / release：纯产物
      ignored: (p) => {
        const s = String(p).split('\\').join('/')
        if (s.indexOf('.tmpdir') >= 0) return true
        return ['/.run-profile', '/.shot-profile', '/.probe', '/.build-tmp', '/shots/', '/dist/', '/release/']
          .some((frag) => s.indexOf(frag) >= 0)
      }
    }
  }
})
