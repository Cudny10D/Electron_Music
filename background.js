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

  win.once('ready-to-show', () => win.show())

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

const gotLock = app.requestSingleInstanceLock()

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
