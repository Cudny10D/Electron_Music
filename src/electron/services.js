const net = require('net')
const fs = require('fs')
const os = require('os')
const path = require('path')

// NeteaseCloudMusicApi 的 util/request.js 在**模块加载时**就 readFileSync(tmpdir/anonymous_token)，
// 而这个文件通常由它的 app.js/main.js 创建。我们直接 require('.../server')，加载顺序不保证，
// 打包后第一次运行时该文件不存在 → 主进程抛 ENOENT（便携版直接弹框退出）。
// 所以先把它补上，再加载 API。
// 关键：系统 %TEMP% 在部分环境下不可写（EPERM），而 API 又必须在那儿读写这个文件。
// 所以把临时目录整体指到用户目录下的可写位置，再补出 anonymous_token。
const { app } = require('electron')
let apiTmpDir
try {
  apiTmpDir = path.join(app.getPath('userData'), 'api-tmp')
} catch {
  apiTmpDir = path.join(os.tmpdir(), 'electron-music-api')
}
try {
  fs.mkdirSync(apiTmpDir, { recursive: true })
  process.env.TEMP = apiTmpDir
  process.env.TMP = apiTmpDir
  const anonymousTokenPath = path.join(apiTmpDir, 'anonymous_token')
  if (!fs.existsSync(anonymousTokenPath)) fs.writeFileSync(anonymousTokenPath, '', 'utf-8')
} catch (err) {
  console.warn('[Netease API] 临时目录准备失败:', err.message)
}

const server = require('NeteaseCloudMusicApi/server')

const API_PORT = 36530

// 端口是否已经有服务在听：用来复用而不是重复 listen。
// 注意 app.listen() 的 EADDRINUSE 是异步 error 事件，await/catch 捕获不到，
// 会直接冒泡成主进程未捕获异常（弹 DBus/Error 框），所以必须先探测再 listen，并挂 error 监听兜底。
function isPortListening(port) {
  return new Promise((resolve) => {
    const socket = new net.Socket()
    let settled = false
    const done = (result) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(800, () => done(false))
    socket.once('error', () => done(false))
    socket.once('connect', () => done(true))
    socket.connect(port, '127.0.0.1')
  })
}

// 启动网易云音乐 API
module.exports = async function startNeteaseMusicApi() {
  if (await isPortListening(API_PORT)) {
    console.log(`[Netease API] 端口 ${API_PORT} 已有服务运行，直接复用`)
    return null
  }
  const app = await server.serveNcmApi({ checkVersion: true, port: API_PORT })
  app.server?.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`[Netease API] 端口 ${API_PORT} 已被占用，复用现有服务`)
    } else {
      console.error('[Netease API] 服务错误:', err?.message || err)
    }
  })
  return app.server
}
