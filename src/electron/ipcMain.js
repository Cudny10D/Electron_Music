const { ipcMain, clipboard, dialog, shell, safeStorage } = require('electron')
const axios = require('axios')
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')
const Store = require('electron-store')
const NodeID3 = require('node-id3')
const registerShortcuts = require('./shortcuts')
const { resolveBilibili, resolveVideoSource, createBiliQr, pollBiliQr } = require('./mvSources')

/** 下载目录里的元数据索引：songId -> { path, title, artist, album, coverUrl }。
 *  本地扫描时用它把「歌名 - 歌手.mp3」反查回网易云 id，从而关联歌词与评论区。 */
const DOWNLOAD_META_FILE = 'download-meta.json'
function readDownloadMeta(dir) {
  try {
    const p = path.join(dir, DOWNLOAD_META_FILE)
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {}
  } catch (err) {
    return {}
  }
}
function writeDownloadMeta(dir, meta) {
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, DOWNLOAD_META_FILE), JSON.stringify(meta, null, 2))
  } catch (err) {
    // 索引写失败不影响下载本身
  }
}

/** 把封面 URL 下载成 buffer，供写入 ID3 APIC 帧 */
async function fetchCoverBuffer(url) {
  if (!url) return null
  try {
    const u = String(url).startsWith('http') ? url : `https:${url}`
    const res = await axios.get(u, {
      responseType: 'arraybuffer',
      timeout: 15000,
      headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://music.163.com/' }
    })
    const contentType = res.headers['content-type'] || 'image/jpeg'
    if (!String(contentType).startsWith('image/')) return null
    return { buffer: Buffer.from(res.data), mime: contentType }
  } catch (err) {
    return null
  }
}

/** 下载完成后写 ID3 标签：标题 / 歌手 / 专辑 / 封面 / 歌词 */
async function writeMusicTags(filePath, meta = {}) {
  try {
    // 只处理 mp3（ID3 是 mp3 的标签格式）
    if (path.extname(filePath).toLowerCase() !== '.mp3') return
    const tags = {
      title: meta.title || '',
      artist: meta.artist || '',
      album: meta.album || ''
    }
    const cover = await fetchCoverBuffer(meta.coverUrl)
    if (cover) {
      tags.image = {
        mime: cover.mime,
        type: { id: 3, name: 'front cover' },
        description: '',
        imageBuffer: cover.buffer
      }
    }
    // 歌词（原文 + 翻译）写进 USLT 帧，离线播放器也能读到
    const lyric = [meta.lyric, meta.trans].filter(Boolean).join('\n')
    if (lyric) {
      tags.unsynchronisedLyrics = {
        language: 'zho',
        text: lyric
      }
    }
    NodeID3.write(tags, filePath)
  } catch (err) {
    // 写标签失败不影响已下载的文件
  }
}

const DEFAULT_SETTINGS = {
  music: { level: 'exhigh' },
  download: { folder: '' },
  other: { quitApp: 'minimize', globalShortcuts: true, rememberWindow: true }
}

// 登录态加解密：Windows 上走 DPAPI，密钥由系统托管，磁盘上的密文离开本机解不开。
// 没有可用后端时返回 null，渲染层会退回 Web Crypto。
function secretAvailable() {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch (err) {
    return false
  }
}

ipcMain.handle('secret-encrypt', (_e, plain) => {
  if (!secretAvailable() || typeof plain !== 'string') return null
  try {
    return safeStorage.encryptString(plain).toString('base64')
  } catch (err) {
    return null
  }
})

ipcMain.handle('secret-decrypt', (_e, payload) => {
  if (!secretAvailable() || typeof payload !== 'string') return null
  try {
    return safeStorage.decryptString(Buffer.from(payload, 'base64'))
  } catch (err) {
    return null
  }
})

module.exports = function registerIpc(win, app, quitApp, lyric = {}) {
  const settingsStore = new Store({ name: 'settings' })
  const playlistStore = new Store({ name: 'lastPlaylist' })

  ipcMain.on('window-min', () => win.minimize())

  ipcMain.on('window-max', () => {
    if (win.isMaximized()) win.restore()
    else win.maximize()
  })

  ipcMain.on('window-close', async () => {
    const settings = settingsStore.get('settings') || DEFAULT_SETTINGS
    if (settings.other.quitApp === 'minimize') win.hide()
    else win.close()
  })

  ipcMain.handle('get-settings', () => {
    const settings = settingsStore.get('settings')
    if (settings) return settings
    settingsStore.set('settings', DEFAULT_SETTINGS)
    return DEFAULT_SETTINGS
  })

  ipcMain.on('set-settings', (e, settings) => {
    settingsStore.set('settings', settings)
    registerShortcuts(win)
  })

  ipcMain.handle('get-last-playlist', () => playlistStore.get('playlist') || null)

  ipcMain.on('save-last-playlist', (e, playlist) => {
    playlistStore.set('playlist', playlist)
  })

  ipcMain.on('exit-app', (e, playlist) => {
    if (playlist) playlistStore.set('playlist', playlist)
    quitApp()
  })

  ipcMain.on('copy-txt', (e, txt) => clipboard.writeText(txt))

  ipcMain.on('set-window-title', (e, title) => win.setTitle(title))

  // 开发者面板用：日志与数据目录
ipcMain.handle('dev-open-log', async () => {
  const { app, shell } = require('electron')
  const candidates = []
  try {
    candidates.push(path.join(app.getPath('userData'), 'crash.log'))
  } catch (_) {}
  candidates.push(path.join(path.dirname(process.execPath), 'data', 'crash.log'))
  const file = candidates.find((f) => { try { return fs.existsSync(f) } catch { return false } })
  if (!file) return { ok: false, error: '还没有日志文件（未发生过异常）' }
  // 没装默认编辑器就退回用资源管理器定位
  const opened = await shell.openPath(file)
  if (opened) {
    shell.showItemInFolder(file)
    return { ok: true, path: file, fallback: true }
  }
  return { ok: true, path: file }
})

ipcMain.handle('dev-open-data-dir', async () => {
  const { app, shell } = require('electron')
  let dir
  try {
    dir = app.getPath('userData')
  } catch (_) {
    dir = path.join(path.dirname(process.execPath), 'data')
  }
  const err = await shell.openPath(dir)
  return err ? { ok: false, error: err, path: dir } : { ok: true, path: dir }
})

ipcMain.handle('dev-log-tail', async () => {
  const { app } = require('electron')
  const candidates = []
  try {
    candidates.push(path.join(app.getPath('userData'), 'crash.log'))
  } catch (_) {}
  candidates.push(path.join(path.dirname(process.execPath), 'data', 'crash.log'))
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file)) continue
      const text = fs.readFileSync(file, 'utf8')
      return { ok: true, path: file, text: text.slice(-4000) }
    } catch (_) {}
  }
  return { ok: false, text: '' }
})

ipcMain.handle('open-external', async (_e, url) => {
  const { shell } = require('electron')
  if (!/^https?:\/\//i.test(String(url || ''))) return { ok: false }
  await shell.openExternal(url)
  return { ok: true }
})

/* ---------- 常规 / 系统 / 工具 ---------- */

// 开机自启（Windows 走注册表 Run 项）
ipcMain.handle('app-autolaunch', (_e, { enabled, mode }) => {
  const { app } = require('electron')
  try {
    app.setLoginItemSettings({
      openAtLogin: !!enabled,
      openAsHidden: mode === 'minimized',
      args: mode === 'minimized' ? ['--hidden'] : []
    })
    return { ok: true, actual: app.getLoginItemSettings().openAtLogin }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

// 播放时阻止系统休眠 / 熄屏
let sleepBlocker = null
ipcMain.handle('power-block', (_e, enabled) => {
  const { powerSaveBlocker } = require('electron')
  try {
    if (enabled) {
      if (!sleepBlocker || !powerSaveBlocker.isStarted(sleepBlocker)) {
        sleepBlocker = powerSaveBlocker.start('prevent-display-sleep')
      }
    } else if (sleepBlocker) {
      powerSaveBlocker.stop(sleepBlocker)
      sleepBlocker = null
    }
    return { ok: true, active: sleepBlocker ? powerSaveBlocker.isStarted(sleepBlocker) : false }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

// 代理
ipcMain.handle('set-proxy', async (_e, { mode, server }) => {
  const { session } = require('electron')
  try {
    if (!mode || mode === 'none') await session.defaultSession.setProxy({ mode: 'direct' })
    else if (mode === 'system') await session.defaultSession.setProxy({ mode: 'system' })
    else await session.defaultSession.setProxy({ mode: 'fixed_servers', proxyRules: server || '' })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

// 缓存：目录、体积、清理
function appCacheDir() {
  const { app } = require('electron')
  try {
    return app.getPath('sessionData')
  } catch (_) {
    return app.getPath('userData')
  }
}

function dirSize(dir, depth = 0) {
  let total = 0
  try {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name)
      let st
      try { st = fs.statSync(full) } catch { continue }
      if (st.isDirectory()) {
        if (depth < 4) total += dirSize(full, depth + 1)
      } else {
        total += st.size
      }
    }
  } catch (_) {}
  return total
}

ipcMain.handle('cache-info', () => {
  const { app } = require('electron')
  try {
    const dir = appCacheDir()
    return { ok: true, dir, size: dirSize(dir), userData: app.getPath('userData') }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('cache-clear', async () => {
  const { session, app } = require('electron')
  try {
    await session.defaultSession.clearCache()
    await session.defaultSession.clearStorageData({ storages: ['shadercache', 'serviceworkers'] })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

// GPU / DPI 开关：写进 userData 下的启动标志，下次启动由 background.js 读取
ipcMain.handle('set-startup-flags', (_e, flags) => {
  const { app } = require('electron')
  try {
    const file = path.join(app.getPath('userData'), 'startup-flags.json')
    fs.writeFileSync(file, JSON.stringify(flags || {}, null, 2), 'utf8')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('relaunch-app', () => {
  const { app } = require('electron')
  app.relaunch()
  app.exit(0)
})

// 定时关闭 / 关机
ipcMain.handle('power-off', () => {
  const { exec } = require('child_process')
  try {
    exec('shutdown /s /t 0')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('quit-app', () => {
  require('electron').app.quit()
})

/* ---------- 自动更新：下载 + 安装 ---------- */

const updateDownloads = new Map()
let updateSeq = 0

ipcMain.handle('update-download', async (e, { url, fileName }) => {
  const { app, net } = require('electron')
  if (!url) return { ok: false, error: '缺少下载地址' }
  const id = ++updateSeq
  const dir = path.join(app.getPath('temp'), 'electron-music-updates')
  try { fs.mkdirSync(dir, { recursive: true }) } catch (_) {}
  const name = String(fileName || 'update.exe').replace(/[\\/:*?"<>|]/g, '_')
  const file = path.join(dir, name)
  const part = `${file}.part`
  const job = { canceled: false, request: null, writer: null, part, finished: false }
  updateDownloads.set(id, job)

  const send = (payload) => {
    try { e.sender.send('update-progress', { id, ...payload }) } catch (_) {}
  }

  const cleanupPart = () => {
    try { job.writer?.destroy() } catch (_) {}
    try { if (fs.existsSync(part)) fs.unlinkSync(part) } catch (_) {}
  }

  const fail = (message) => {
    if (job.finished) return
    job.finished = true
    cleanupPart()
    updateDownloads.delete(id)
    send({ phase: 'error', error: message || '下载失败' })
  }

  const done = (received, total) => {
    if (job.finished) return
    job.finished = true
    updateDownloads.delete(id)
    send({ phase: 'done', received, total, file })
  }

  // 异步跑，进度用事件推回渲染层
  ;(async () => {
    try {
      // 关键：用 Electron 的 net（Chromium 网络栈）下载。
      // 之前用 axios -> Node https，部分网络（系统代理 / 证书链不完整）下会报
      // "unable to verify the first certificate"；Chromium 走系统证书与代理，不会。
      const request = net.request({ url, method: 'GET', redirect: 'follow' })
      job.request = request
      request.setHeader('User-Agent', 'Mozilla/5.0 Electron-Music-Updater')

      request.on('response', (response) => {
        if (job.canceled) {
          try { response.destroy?.() } catch (_) {}
          return
        }
        const status = Number(response.statusCode) || 0
        if (status >= 400) {
          fail(`服务器返回 HTTP ${status}`)
          return
        }

        const rawLength = response.headers['content-length']
        const total = Number(Array.isArray(rawLength) ? rawLength[0] : rawLength) || 0
        let received = 0
        let last = 0
        const writer = fs.createWriteStream(part)
        job.writer = writer

        writer.on('error', (err) => fail(err.message))
        writer.on('drain', () => {
          try { response.resume?.() } catch (_) {}
        })

        response.on('data', (chunk) => {
          if (job.canceled || job.finished) return
          received += chunk.length
          try {
            if (writer.write(chunk) === false) response.pause?.()
          } catch (err) {
            fail(err.message)
            return
          }
          const now = Date.now()
          if (now - last > 120) {
            last = now
            send({ phase: 'progress', received, total })
          }
        })

        response.on('end', () => {
          if (job.canceled || job.finished) return
          writer.end(() => {
            if (job.canceled || job.finished) return
            try {
              fs.renameSync(part, file)
            } catch (err) {
              fail(err.message)
              return
            }
            done(received, total)
          })
        })

        response.on('aborted', () => fail('下载被中断'))
        response.on('error', (err) => fail(err.message))
      })

      request.on('error', (err) => {
        if (job.canceled) return
        const message = String(err?.message || err)
        if (/CERT|certificate/i.test(message)) {
          fail(`HTTPS 证书校验失败（${message}）`)
        } else {
          fail(message)
        }
      })

      request.end()
    } catch (err) {
      fail(err.message)
    }
  })()

  return { ok: true, id }
})

ipcMain.handle('update-cancel', (_e, id) => {
  const job = updateDownloads.get(id)
  if (job) {
    job.canceled = true
    job.finished = true
    try { job.request?.abort() } catch (_) {}
    try { job.writer?.destroy() } catch (_) {}
    try { if (fs.existsSync(job.part)) fs.unlinkSync(job.part) } catch (_) {}
  }
  updateDownloads.delete(id)
  return { ok: true }
})

ipcMain.handle('update-install', async (_e, file) => {
  const { app, shell } = require('electron')
  try {
    if (!file || !fs.existsSync(file)) return { ok: false, error: '安装包不存在，请重新下载' }
    // 交给系统执行安装包，然后退出，让安装程序覆盖当前版本
    const child = require('child_process').spawn(file, [], { detached: true, stdio: 'ignore' })
    child.unref()
    setTimeout(() => app.quit(), 600)
    return { ok: true }
  } catch (err) {
    // spawn 失败时退回用默认方式打开
    try {
      await shell.openPath(file)
      setTimeout(() => app.quit(), 800)
      return { ok: true, fallback: true }
    } catch (err2) {
      return { ok: false, error: err2.message }
    }
  }
})

ipcMain.on('register-shortcuts', () => registerShortcuts(win))
ipcMain.handle('recheck-shortcuts', () => {
  registerShortcuts(win)
  return { failed: registerShortcuts.lastFailed || [] }
})

  ipcMain.on('app-quit', () => quitApp())

  /* ---------------------------- 下载 ---------------------------- */

  const defaultDownloadDir = () => path.join(app.getPath('music'), 'ElectronMusic')

  const resolveDownloadDir = () => {
    const settings = settingsStore.get('settings')
    const configured = settings?.download?.folder
    return configured && configured.trim() ? configured : defaultDownloadDir()
  }

  ipcMain.handle('get-download-dir', () => resolveDownloadDir())

  ipcMain.handle('choose-download-dir', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: '选择下载目录',
      properties: ['openDirectory', 'createDirectory']
    })
    return canceled ? null : filePaths[0]
  })

  ipcMain.handle('open-dir', async (e, dir) => {
    const target = dir && String(dir).trim() ? dir : resolveDownloadDir()
    try {
      fs.mkdirSync(target, { recursive: true })
    } catch (err) {
      return '无法创建目录'
    }
    return shell.openPath(target)
  })

  ipcMain.handle('choose-image', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: '选择背景图片',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }]
    })
    return canceled ? null : filePaths[0]
  })

  // MV / 背景视频：选择本地视频文件
  ipcMain.handle('choose-video-file', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: '选择本地视频',
      properties: ['openFile'],
      filters: [{ name: '视频', extensions: ['mp4', 'webm', 'm4v', 'mov', 'mkv'] }]
    })
    return canceled ? null : filePaths[0]
  })

  // ---- Bilibili 登录凭证：主进程加密落盘（系统 safeStorage / DPAPI），Cookie 不再进 localStorage ----
  const BILI_AUTH_FILE = () => path.join(app.getPath('userData'), 'bilibili-auth.json')

  function readEncryptedBiliAuth() {
    try {
      const raw = JSON.parse(fs.readFileSync(BILI_AUTH_FILE(), 'utf8'))
      if (!raw || !raw.cookie) return null
      const cookie = secretAvailable() && raw.cookie ? safeStorage.decryptString(Buffer.from(raw.cookie, 'base64')) : ''
      if (!cookie) return null
      return { cookie, user: raw.user || null }
    } catch (_) {
      return null
    }
  }

  function writeEncryptedBiliAuth(auth) {
    try {
      if (!auth?.cookie || !secretAvailable()) return false
      const payload = {
        v: 1,
        cookie: safeStorage.encryptString(String(auth.cookie)).toString('base64'),
        user: auth.user || null,
        savedAt: Date.now()
      }
      fs.writeFileSync(BILI_AUTH_FILE(), JSON.stringify(payload, null, 2), 'utf8')
      return true
    } catch (_) {
      return false
    }
  }

  function clearEncryptedBiliAuth() {
    try { if (fs.existsSync(BILI_AUTH_FILE())) fs.unlinkSync(BILI_AUTH_FILE()) } catch (_) {}
  }

  ipcMain.handle('bili-auth-get', () => readEncryptedBiliAuth())

  ipcMain.handle('bili-auth-clear', () => {
    clearEncryptedBiliAuth()
    return { ok: true }
  })

  // MV / 背景视频：解析 B 站链接或 BV 号，并缓存纯视频流
  ipcMain.handle('resolve-bilibili', async (e, payload) => {
    const input = typeof payload === 'string' ? payload : payload?.input
    // 渲染层只传 useAuth 标记，不再传明文 Cookie；主进程从加密存储读取
    const auth = payload && typeof payload === 'object' && payload.useAuth ? readEncryptedBiliAuth() : null
    const cookie = auth?.cookie || ''
    if (payload && typeof payload === 'object' && payload.useAuth && !cookie) {
      return { ok: false, error: '未找到已保存的 Bilibili 登录凭证，请重新扫码登录' }
    }
    const cacheDir = path.join(app.getPath('userData'), 'mv-cache')
    return resolveBilibili(input, {
      cacheDir,
      cookie,
      onProgress: (data) => {
        try { if (!e.sender.isDestroyed()) e.sender.send('mv-cache-progress', data) } catch (_) {}
      }
    })
  })

  // 自动识别：本地路径 / file:// / 网络链接 / B 站链接
  ipcMain.handle('resolve-video-source', async (_e, input) => resolveVideoSource(input))

  // Bilibili 扫码登录（QR 由登录接口返回的 URL 生成）；轮询成功后 Cookie 在主进程加密保存，不回传渲染层
  ipcMain.handle('bili-login-qr', async () => createBiliQr())
  ipcMain.handle('bili-login-poll', async (_e, key) => {
    const res = await pollBiliQr(key)
    if (res?.ok && res.status === 0 && res.cookie) {
      const saved = writeEncryptedBiliAuth({ cookie: res.cookie, user: res.user || null })
      const { cookie, ...safe } = res
      return { ...safe, saved, error: saved ? '' : 'Bilibili 登录凭证加密保存失败' }
    }
    return res
  })

  /** 删除已下载的文件（可批量）。只删真实存在的文件，返回每个结果。 */
  ipcMain.handle('delete-files', (e, filePaths) => {
    const results = []
    for (const p of Array.isArray(filePaths) ? filePaths : [filePaths]) {
      if (!p) { results.push({ path: p, ok: false, error: '无文件路径' }); continue }
      try {
        // 防误删：只允许删除下载目录 / 本地扫描目录之外的常规文件路径仍可删，
        // 但绝不接受目录本身，避免误传文件夹。
        const stat = fs.statSync(p)
        if (stat.isDirectory()) {
          results.push({ path: p, ok: false, error: '不能删除目录' })
          continue
        }
        fs.unlinkSync(p)
        // 同步从下载索引里移除（文件删了索引还留着会导致扫描时关联到不存在的文件）
        const dir = path.dirname(p)
        const idx = readDownloadMeta(dir)
        let changed = false
        for (const [sid, info] of Object.entries(idx)) {
          if (info?.path === p) { delete idx[sid]; changed = true }
        }
        if (changed) writeDownloadMeta(dir, idx)
        results.push({ path: p, ok: true })
      } catch (err) {
        results.push({ path: p, ok: false, error: err?.message || String(err) })
      }
    }
    return results
  })

  ipcMain.handle('reveal-file', (e, filePath) => {
    try {
      if (filePath && fs.existsSync(filePath)) shell.showItemInFolder(filePath)
    } catch (err) {
      // 文件可能已被移动，忽略
    }
  })

  /* ---------------------- 本地音乐 / 歌单封面 ---------------------- */

  const AUDIO_EXT = new Set(['.mp3', '.flac', '.wav', '.m4a', '.aac', '.ogg', '.wma', '.ape', '.opus'])
  const MAX_SCAN_FILES = 3000

  /**
   * 从文件名猜歌手 / 标题。通用目录按「歌手 - 歌名」，本项目下载目录按「歌名 - 歌手」
   * （buildFileName 生成的是 `${song.name} - ${artist}`），两套顺序可通过 nameOrder 指定。
   */
  const parseAudioName = (base, order) => {
    const s = base.replace(/^\d{1,3}[\s.\-_]+/, '').trim()
    const parts = s.split(/\s+-\s+/)
    if (parts.length >= 2) {
      if (order === 'song-artist') {
        return { artist: parts.slice(1).join(' - ').trim(), name: parts[0].trim() }
      }
      return { artist: parts[0].trim(), name: parts.slice(1).join(' - ').trim() }
    }
    return { artist: '', name: s || base }
  }

  const walkAudio = (dir, out, depth = 0, order = 'artist-song') => {
    if (depth > 6 || out.length >= MAX_SCAN_FILES) return
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch (err) {
      return
    }
    for (const ent of entries) {
      if (out.length >= MAX_SCAN_FILES) return
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) {
        if (!ent.name.startsWith('.')) walkAudio(full, out, depth + 1, order)
      } else if (ent.isFile() && AUDIO_EXT.has(path.extname(ent.name).toLowerCase())) {
        let size = 0
        try {
          size = fs.statSync(full).size
        } catch (err) {
          // 忽略
        }
        const parsed = parseAudioName(path.basename(ent.name, path.extname(ent.name)), order)
        out.push({
          id: `local:${full}`,
          name: parsed.name,
          artist: parsed.artist,
          path: full,
          url: pathToFileURL(full).href,
          ext: path.extname(ent.name).slice(1).toLowerCase(),
          size,
          folder: path.basename(dir),
          local: true,
          dt: 0,
          ar: parsed.artist ? [{ name: parsed.artist }] : [],
          al: { name: path.basename(dir) }
        })
      }
    }
  }

  ipcMain.handle('local-pick-folders', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: '添加本地音乐目录',
      properties: ['openDirectory', 'multiSelections']
    })
    return canceled ? [] : filePaths
  })

  ipcMain.handle('local-scan', (e, dirs, opts) => {
    const out = []
    const seen = new Set()
    for (const dir of dirs || []) {
      if (!dir || seen.has(dir)) continue
      seen.add(dir)
      walkAudio(String(dir), out, 0, opts?.nameOrder || 'artist-song')
    }
    // 汇总所有扫描目录里的下载索引：本地文件 -> 网易云 id / 封面 / 标题，
    // 这样下载过的歌在本地列表里也能拿到歌词和评论区（见 player.load）。
    const metaByPath = new Map()
    for (const dir of dirs || []) {
      const idx = readDownloadMeta(String(dir))
      for (const [songId, info] of Object.entries(idx)) {
        if (info?.path) metaByPath.set(String(info.path), { songId, ...info })
      }
    }
    for (const f of out) {
      const m = metaByPath.get(String(f.path))
      if (!m) continue
      f.songId = m.songId
      f.neteaseId = m.songId
      f.name = m.title || f.name
      f.artist = m.artist || f.artist
      f.coverUrl = m.coverUrl || ''
      f.ar = m.artist ? [{ name: m.artist }] : f.ar
      f.al = { ...(f.al || {}), name: m.album || f.al?.name }
      if (m.coverUrl) f.al.picUrl = m.coverUrl
    }
    out.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    return out
  })

  ipcMain.handle('pick-cover-image', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: '选择歌单封面',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }]
    })
    if (canceled || !filePaths[0]) return null
    const file = filePaths[0]
    try {
      if (fs.statSync(file).size > 8 * 1024 * 1024) return { error: '图片不能超过 8 MB' }
      const buf = fs.readFileSync(file)
      const ext = path.extname(file).toLowerCase()
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
      return { name: path.basename(file), mime, dataUrl: `data:${mime};base64,${buf.toString('base64')}` }
    } catch (err) {
      return { error: err?.message || '读取图片失败' }
    }
  })

  // taskId -> 正在进行的下载。批量队列靠它把进度回传给对应任务、并支持中途取消。
  const activeDownloads = new Map()

  const removePartial = (filePath) => {
    try {
      if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath)
    } catch (err) {
      // 文件可能被占用，忽略
    }
  }

  ipcMain.on('download-cancel', (e, taskId) => {
    const job = activeDownloads.get(String(taskId))
    if (!job || job.canceled) return
    job.canceled = true
    try { job.controller?.abort() } catch (err) {}
    try { job.response?.data?.unpipe?.(job.writer) } catch (err) {}
    try { job.response?.data?.destroy?.() } catch (err) {}
    try { job.writer?.destroy?.() } catch (err) {}
  })

  ipcMain.handle('download-song', async (e, { url, fileName, dir, taskId, meta, subDir }) => {
    const id = String(taskId ?? '')
    let filePath = null
    try {
      if (!url) return { ok: false, error: '没有可用的音频地址' }
      const target = dir && String(dir).trim() ? dir : resolveDownloadDir()
      fs.mkdirSync(target, { recursive: true })

      // 单段目录/文件名的 Windows 兜底：非法字符、结尾点和空格、保留设备名
      const segment = (value, fallback) => {
        let s = String(value || '')
          .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
          .replace(/[. ]+$/g, '')
          .trim()
          .slice(0, 90)
        if (!s) s = fallback
        if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(s)) s = `_${s}`
        return s
      }
      const originalName = path.basename(String(fileName || 'track.mp3'))
      const ext = path.extname(originalName) || '.mp3'
      const safeName = `${segment(path.basename(originalName, ext), 'track')}${ext}`
      // 按「文件分类方式」落到子目录里；没有则平铺，必须基于解析后的绝对 target
      const parts = String(subDir || '')
        .split(/[\\/]+/)
        .map((part) => segment(part, ''))
        .filter(Boolean)
      const targetDir = parts.length ? path.join(target, ...parts) : target
      fs.mkdirSync(targetDir, { recursive: true })
      filePath = path.join(targetDir, safeName)
      // 同名文件自动加序号，不覆盖
      let index = 1
      while (fs.existsSync(filePath)) {
        const ext = path.extname(safeName)
        filePath = path.join(targetDir, `${path.basename(safeName, ext)} (${index++})${ext}`)
      }

      const controller = new AbortController()
      const job = { canceled: false, controller, response: null, writer: null }
      if (id) activeDownloads.set(id, job)

      const response = await axios.get(url, {
        responseType: 'stream',
        timeout: 120000,
        maxRedirects: 5,
        signal: controller.signal,
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://music.163.com/' }
      })
      job.response = response

      const total = Number(response.headers['content-length']) || 0
      let loaded = 0
      let lastSent = 0
      const sendProgress = (force) => {
        if (!id || job.canceled) return
        const now = Date.now()
        if (!force && now - lastSent < 110) return // 节流，别把渲染层刷爆
        lastSent = now
        e.sender.send('download-progress', {
          taskId: id,
          loaded,
          total,
          percent: total ? Math.min(100, Math.round((loaded / total) * 100)) : 0
        })
      }

      response.data.on('data', (chunk) => {
        loaded += chunk.length
        sendProgress(false)
      })

      // 用 close 而不是 finish：被 destroy 取消时 close 同样会触发，Promise 不会挂死
      await new Promise((resolve, reject) => {
        const writer = fs.createWriteStream(filePath)
        job.writer = writer
        response.data.pipe(writer)
        writer.on('close', resolve)
        writer.on('error', reject)
        response.data.on('error', (err) => {
          if (!job.canceled) reject(err)
        })
        response.data.on('aborted', () => {
          if (!job.canceled) reject(new Error('下载被中断'))
        })
      })

      if (job.canceled) {
        removePartial(filePath)
        return { ok: false, canceled: true }
      }

      sendProgress(true)

      // 写入 ID3 标签（封面 / 歌手 / 专辑 / 歌词），并登记到索引供本地音乐反查
      await writeMusicTags(filePath, meta || {})
      if (meta?.songId) {
        const index = readDownloadMeta(target)
        index[String(meta.songId)] = {
          path: filePath,
          title: meta.title || safeName,
          artist: meta.artist || '',
          album: meta.album || '',
          coverUrl: meta.coverUrl || '',
          fileName: path.basename(filePath)
        }
        writeDownloadMeta(target, index)
      }

      return { ok: true, path: filePath, size: loaded }
    } catch (err) {
      removePartial(filePath)
      const job = id ? activeDownloads.get(id) : null
      const canceled = job?.canceled || err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError'
      let message = err?.message || String(err)
      if (!canceled && (err?.code === 'EPERM' || err?.code === 'EACCES')) {
        message = '没有写入下载目录的权限。请检查 Windows 文件夹权限，或在设置中换一个下载目录。'
      }
      return {
        ok: false,
        canceled,
        error: canceled ? '已取消' : message
      }
    } finally {
      if (id) activeDownloads.delete(id)
    }
  })

  /* ---------------------------- 桌面歌词 ---------------------------- */

  // 主窗口切换歌词窗（返回是否可见，供 UI 同步状态）
  ipcMain.handle('desktop-lyric-toggle', () => {
    return typeof lyric.toggleDesktopLyric === 'function' ? lyric.toggleDesktopLyric() : false
  })

  ipcMain.on('desktop-lyric-close', () => {
    if (typeof lyric.closeDesktopLyric === 'function') lyric.closeDesktopLyric()
  })

  // 桌面歌词鼠标穿透开关。forward:true 让窗口在穿透时仍收到 mousemove，
  // 歌词页据此在鼠标靠近右上角解锁把手时临时恢复命中，解决"锁死解不开"。
  ipcMain.on('desktop-lyric-locked', (e, passthrough) => {
    const win = typeof lyric.getLyricWindow === 'function' ? lyric.getLyricWindow() : null
    if (!win || win.isDestroyed()) return
    win.setIgnoreMouseEvents(!!passthrough, { forward: true })
  })

  // 主窗口推送歌词状态 -> 歌词窗
  ipcMain.on('desktop-lyric-update', (e, data) => {
    const win = typeof lyric.getLyricWindow === 'function' ? lyric.getLyricWindow() : null
    if (!win || win.isDestroyed()) return
    win.webContents.send('desktop-lyric-data', data)
  })

  // 歌词窗已就绪时，主窗口可主动拉一次最新状态（避免打开瞬间是空的）
  ipcMain.on('desktop-lyric-ready', () => {
    win.webContents.send('desktop-lyric-request-state')
  })
}
