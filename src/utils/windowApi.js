const native = typeof window !== 'undefined' ? window.windowApi : null

const shim = {
  windowMin() {},
  windowMax() {},
  windowClose() {},
  onWindowMaximized() {},
  setWindowTitle() {},
  secretEncrypt: async () => null,
  secretDecrypt: async () => null,
  downloadUpdate: async () => ({ ok: false, error: '仅桌面端支持自动更新' }),
  cancelUpdate: async () => ({ ok: false }),
  installUpdate: async () => ({ ok: false }),
  onUpdateProgress: () => () => {},
  registerShortcuts() {},
  recheckShortcuts: async () => ({ failed: [] }),
  setAutoLaunch: async () => ({ ok: false }),
  setPowerBlock: async () => ({ ok: false }),
  setProxy: async () => ({ ok: false }),
  getCacheInfo: async () => ({ ok: false, size: 0, dir: '' }),
  clearCache: async () => ({ ok: false }),
  setStartupFlags: async () => ({ ok: false }),
  relaunchApp() {},
  powerOff: async () => ({ ok: false }),
  quitNow() {},

  openExternal: async (url) => { try { window.open(url, '_blank') } catch (e) {} },
  devOpenLog: async () => ({ ok: false, error: '仅桌面端支持' }),
  devOpenDataDir: async () => ({ ok: false }),
  devLogTail: async () => ({ ok: false, text: '' }),
  getSettings: async () => ({ music: { level: 'exhigh' }, other: { quitApp: 'minimize', globalShortcuts: true } }),
  setSettings() {},
  getLastPlaylist: async () => {
    try {
      return JSON.parse(localStorage.getItem('hydrogen:lastPlaylist') || 'null')
    } catch (err) {
      return null
    }
  },
  saveLastPlaylist: (playlist) => localStorage.setItem('hydrogen:lastPlaylist', JSON.stringify(playlist)),
  beforeQuit() {},
  exitApp() {},
  playOrPauseMusic() {},
  lastOrNextMusic() {},
  changeMusicPlaymode() {},
  volumeUp() {},
  volumeDown() {},
  musicProcessControl() {},
  playOrPauseMusicCheck() {},
  changeTrayMusicPlaymode() {},
  setTraySong() {},
  copyTxt: (text) => navigator.clipboard?.writeText(text),
  quitApp() {},

  // 下载：纯浏览器里没有主进程，直接给出可读的提示
  downloadSong: async () => ({ ok: false, error: '浏览器环境不支持下载，请在桌面端使用' }),
  cancelDownload() {},
  onDownloadProgress() {},
  chooseDownloadDir: async () => null,
  getDownloadDir: async () => '',
  openDir: async () => '',
  revealFile() {},
  deleteFiles: async () => [],
  chooseImage: async () => null,
  chooseVideoFile: async () => null,
  resolveBilibili: async () => ({ ok: false, error: '仅桌面端支持 B 站视频' }),
  resolveVideoSource: async () => ({ ok: false, error: '仅桌面端支持本地路径识别' }),
  biliLoginQr: async () => ({ ok: false, error: '仅桌面端支持 B 站登录' }),
  biliLoginPoll: async () => ({ ok: false, error: '仅桌面端支持 B 站登录' }),
  biliAuthGet: async () => null,
  biliAuthClear: async () => ({ ok: true }),
  onMvCacheProgress: () => () => {},
  // 浏览器环境没有主进程文件系统：返回空结果，UI 会显示「请在桌面端使用」
  pickLocalFolders: async () => [],
  scanLocalFolders: async () => [],
  pickCoverImage: async () => null,
  // 桌面歌词：浏览器里只提示，不真正开窗
  toggleDesktopLyric: async () => false,
  updateDesktopLyric() {},
  onDesktopLyricRequestState() {}
}

export const isDesktop = !!native

// 主进程的 preload 暴露了 windowApi，但字段可能随版本增删；渲染层若直接调用一个
// 不存在的成员会抛 TypeError（表现为界面白屏/闪退）。这里用 Proxy 兜底：
// 调不到的方法返回一个安全的空实现，取不到的属性回落到 shim 的默认值。
const MISSING = () => undefined
const base = native || shim

// 注意：contextBridge 暴露的对象是不可配置、只读的，Proxy 的 get 必须原样返回
// 目标上的值（否则 Chromium 会抛 "read-only and non-configurable data property"），
// 所以绝不能对已存在的成员做 .bind()。只对「缺失成员」给兜底。
const api = new Proxy(base, {
  get(target, key) {
    const v = Reflect.get(target, key)
    if (v !== undefined) return v
    if (key in shim) return shim[key]
    if (typeof key === 'string' && /^(on|set|update|save|open|close|cancel|quit)/.test(key)) {
      return MISSING
    }
    return undefined
  }
})

export default api
