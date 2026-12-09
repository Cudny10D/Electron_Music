// 这些必须在最前面：下面的启动钩子（数据目录 / 临时目录 / 崩溃日志）都要用
const __fs = require('fs')
const __path = require('path')

// 数据目录兜底：某些环境里 %APPDATA% 不可写，Chromium 连单实例锁都建不出来就静默退出
// （process_singleton_win.cc: Lock file can not be created! Error code: 5）——表现就是"双击没反应"。
// 这里先探测 userData 是否真的可写，不可写就退到 exe 旁边的 data 目录；
// 便携版（PORTABLE_EXECUTABLE_DIR）则优先用 exe 同级目录。
;(function pickUserDataDir() {
  const { app } = require('electron')
  const candidates = []
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    candidates.push(__path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'data'))
  }
  try {
    candidates.push(app.getPath('userData'))
  } catch (_) {}
  candidates.push(__path.join(__path.dirname(process.execPath), 'data'))

  for (const dir of candidates) {
    try {
      __fs.mkdirSync(dir, { recursive: true })
      const probe = __path.join(dir, '.write-test')
      __fs.writeFileSync(probe, 'ok')
      __fs.unlinkSync(probe)
      app.setPath('userData', dir)
      try { global.__crashLog && global.__crashLog('userData=' + dir, '') } catch (_) {}
      return
    } catch (_) {
      // 换下一个
    }
  }
})()


// 便携版会被 NSIS 解压到 %TEMP%\Low\... 这类低完整性目录，Chromium 的渲染进程
// 从那里启动会直接 launch-failed（exitCode 18，对应 render-process-gone），
// 表现就是"双击后闪一下就没了"。便携版因此关掉渲染进程沙箱。
;(function portableSandboxFix() {
  if (!process.env.PORTABLE_EXECUTABLE_DIR) return
  try {
    const { app } = require('electron')
    app.commandLine.appendSwitch('no-sandbox')
    app.commandLine.appendSwitch('disable-gpu-sandbox')
    app.commandLine.appendSwitch('disable-features', 'RendererCodeIntegrity')
    try { global.__crashLog && global.__crashLog('portable: sandbox switches applied', '') } catch (_) {}
  } catch (_) {}
})()


// GPU 加速 / 系统缩放开关：设置页写 userData/startup-flags.json，这里在 app ready 前读取
;(function applyStartupFlags() {
  try {
    const { app } = require('electron')
    const file = __path.join(app.getPath('userData'), 'startup-flags.json')
    if (!__fs.existsSync(file)) return
    const flags = JSON.parse(__fs.readFileSync(file, 'utf8') || '{}')
    if (flags.gpuAccel === false) {
      app.disableHardwareAcceleration()
      app.commandLine.appendSwitch('disable-gpu')
    }
    if (flags.disableDpiScale) {
      app.commandLine.appendSwitch('force-device-scale-factor', '1')
      app.commandLine.appendSwitch('high-dpi-support', '1')
    }
  } catch (_) {}
})()

// ⚠️ 必须在任何模块之前执行：NeteaseCloudMusicApi/util/request.js 在模块顶层就
//    fs.readFileSync(path.resolve(os.tmpdir(), 'anonymous_token'))
// 之后再改 process.env.TEMP 已经晚了。临时目录不可写时这里直接抛 ENOENT。
;(function pinApiTempDir() {
  const { app } = require('electron')
  const dirs = []
  try {
    dirs.push(__path.join(app.getPath('userData'), 'api-tmp'))
  } catch (_) {}
  dirs.push(__path.join(__path.dirname(process.execPath), 'data', 'api-tmp'))
  for (const dir of dirs) {
    try {
      __fs.mkdirSync(dir, { recursive: true })
      process.env.TEMP = dir
      process.env.TMP = dir
      process.env.TMPDIR = dir
      const token = __path.join(dir, 'anonymous_token')
      if (!__fs.existsSync(token)) __fs.writeFileSync(token, '', 'utf-8')
      return
    } catch (_) {}
  }
})()

// 便携版没有控制台，出错只能弹框或静默退出。这里把未捕获异常写进
// %APPDATA%\Electron Music\crash.log，方便定位（也只写这一处）。
;(function installCrashLog() {
  const write = (tag, err) => {
    try {
      const base = require('electron').app.getPath('userData')
      const file = __path.join(base, 'crash.log')
      const text = `[${new Date().toISOString()}] ${tag}\n${(err && (err.stack || err.message)) || err}\n\n`
      __fs.appendFileSync(file, text, 'utf-8')
    } catch (_) {
      // 连日志都写不了就算了
    }
  }
  process.on('uncaughtException', (err) => {
    write('uncaughtException', err)
    try {
      require('electron').dialog.showErrorBox('启动失败', String(err && (err.stack || err.message) || err))
    } catch (_) {}
    process.exit(1)
  })
  process.on('unhandledRejection', (err) => write('unhandledRejection', err))
  process.on('exit', (code) => write('process exit code=' + code, ''))
  global.__crashLog = write
  write('--- app start ---', process.argv.join(' '))
})()

const path = require('path')
const { app, BrowserWindow, globalShortcut } = require('electron')
const Store = require('electron-store')

const startNeteaseMusicApi = require('./src/electron/services')
const registerIpc = require('./src/electron/ipcMain')
const createTray = require('./src/electron/tray')
const registerShortcuts = require('./src/electron/shortcuts')

const windowStore = new Store({ name: 'window' })
const settingsStore = new Store({ name: 'settings' })

let mainWindow = null
let lyricWindow = null

const DEV_URL = 'http://localhost:5273'

/** 桌面歌词浮窗：无边框、置顶、可拖动、跳过任务栏 */
function createDesktopLyric() {
  if (lyricWindow && !lyricWindow.isDestroyed()) {
    if (lyricWindow.isMinimized()) lyricWindow.restore()
    lyricWindow.show()
    lyricWindow.focus()
    return lyricWindow
  }

  const saved = windowStore.get('lyricBounds') || { width: 560, height: 150, x: 200, y: 120 }
  lyricWindow = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    x: saved.x,
    y: saved.y,
    minWidth: 320,
    minHeight: 90,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    show: false,
    backgroundColor: '#00000000',
    icon: path.resolve(__dirname, './src/assets/icon/icon.ico'),
    webPreferences: {
      preload: path.resolve(__dirname, './src/electron/desktop-lyric-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  lyricWindow.loadFile(path.join(__dirname, './src/electron/desktop-lyric.html'))
  lyricWindow.once('ready-to-show', () => lyricWindow.show())
  lyricWindow.on('always-on-top-changed', () => {})

  // 记住位置，随主窗口退出时保存
  const saveBounds = () => {
    if (lyricWindow && !lyricWindow.isDestroyed()) {
      windowStore.set('lyricBounds', lyricWindow.getBounds())
    }
  }
  lyricWindow.on('close', saveBounds)
  lyricWindow.on('moved', saveBounds)
  lyricWindow.on('resized', saveBounds)
  lyricWindow.on('closed', () => { lyricWindow = null })

  return lyricWindow
}

function toggleDesktopLyric() {
  if (lyricWindow && !lyricWindow.isDestroyed() && lyricWindow.isVisible()) {
    lyricWindow.hide()
    return false
  }
  createDesktopLyric()
  return true
}

function closeDesktopLyric() {
  if (lyricWindow && !lyricWindow.isDestroyed()) lyricWindow.close()
}

/** 设置里关掉「记住窗口位置与大小」时，用默认尺寸并居中 */
const rememberBounds = () => settingsStore.get('settings')?.other?.rememberWindow !== false

function createWindow() {
  const saved = windowStore.get('bounds') || { width: 1280, height: 800 }
  const bounds = rememberBounds() ? saved : { width: 1280, height: 800 }

  const win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: 1060,
    minHeight: 680,
    frame: false,
    show: false,
    backgroundColor: '#e9f4f7',
    title: 'Electron Music',
    icon: path.resolve(__dirname, './src/assets/icon/icon.ico'),
    webPreferences: {
      preload: path.resolve(__dirname, './src/electron/preload.js'),
      webSecurity: false,
      contextIsolation: true
    }
  })

  mainWindow = win

  const loadBundle = () => win.loadFile(path.join(__dirname, 'dist/index.html'))
  if (app.isPackaged) {
    loadBundle()
  } else {
    // 开发态优先用 Vite 的热更新；若 dev server 没开（例如只跑已构建的 dist），
    // 自动回退到本地 bundle，避免窗口停在空白页。
    win.loadURL(DEV_URL)
    win.webContents.once('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || !validatedURL.startsWith(DEV_URL)) return
      console.warn(`[main] dev server ${DEV_URL} unavailable (${errorCode}), loading dist bundle`)
      loadBundle()
    })
  }

  // 页面里任何 window.open / target=_blank 都不要开新窗口，交给外部浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) require('electron').shell.openExternal(url)
    return { action: 'deny' }
  })

  win.once('ready-to-show', () => {
    try { global.__crashLog && global.__crashLog('window ready-to-show → show()', '') } catch (_) {}
    win.show()
  })
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    try { global.__crashLog && global.__crashLog('did-fail-load ' + code + ' ' + desc + ' ' + url, '') } catch (_) {}
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    try { global.__crashLog && global.__crashLog('render-process-gone ' + JSON.stringify(details), '') } catch (_) {}
  })

  win.on('close', (event) => {
    // 交给渲染进程保存播放列表后再真正退出
    if (!win.__quitting) {
      event.preventDefault()
      if (rememberBounds()) windowStore.set('bounds', win.getBounds())
      win.webContents.send('player-save')
      setTimeout(() => {
        if (!win.__quitting) {
          win.__quitting = true
          app.quit()
        }
      }, 1200)
    } else if (rememberBounds()) {
      windowStore.set('bounds', win.getBounds())
    }
  })

  win.on('maximize', () => win.webContents.send('window-maximized', true))
  win.on('unmaximize', () => win.webContents.send('window-maximized', false))

  return win
}

try { global.__crashLog && global.__crashLog('requestSingleInstanceLock...', '') } catch (_) {}
const gotLock = app.requestSingleInstanceLock()
try { global.__crashLog && global.__crashLog('gotLock=' + gotLock, '') } catch (_) {}

if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      if (!mainWindow.isVisible()) mainWindow.show()
      mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    const win = createWindow()

    registerIpc(win, app, () => {
      win.__quitting = true
      if (lyricWindow && !lyricWindow.isDestroyed()) {
        windowStore.set('lyricBounds', lyricWindow.getBounds())
        lyricWindow.destroy()
      }
      app.quit()
    }, { toggleDesktopLyric, closeDesktopLyric, getLyricWindow: () => lyricWindow })

    try {
      await startNeteaseMusicApi()
    } catch (err) {
      console.error('网易云 API 启动失败（端口 36530 可能被占用）：', err?.message || err)
    }

    createTray(win, app, () => {
      win.__quitting = true
      app.quit()
    }, { toggleDesktopLyric })
    registerShortcuts(win)
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  app.on('will-quit', () => globalShortcut.unregisterAll())
}

process.env['ELECTRON_DISABLE_SECURITY_WARNINGS'] = 'true'
