const net = require('net')
const fs = require('fs')
const os = require('os')
const path = require('path')

// 临时目录与 anonymous_token 已在 background.js 的最前面钉死（那里早于任何 require）。
// 这里再补一层兜底：若入口被其他地方直接引用，至少保证文件存在。
try {
  const tmp = process.env.TEMP || os.tmpdir()
  const token = path.join(tmp, 'anonymous_token')
  if (!fs.existsSync(token)) fs.writeFileSync(token, '', 'utf-8')
} catch (err) {
  console.warn('[Netease API] anonymous_token 兜底创建失败:', err.message)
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
