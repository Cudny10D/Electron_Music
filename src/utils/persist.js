/** store id -> 需要落盘的字段（唯一来源；各 store 里遗留的 persist 配置已删除，别再加回去） */
const PATHS = {
  settingsStore: [
    'accent',
    'theme',
    'customBg',
    'grid',
    'lowPerformance',
    'quality',
    'startVolume',
    'startPlayMode',
    'seekLive',
    'crossfade',
    'lyricSize',
    'lyricInterlude',
    'transSize',
    'showLyric',
    'showTrans',
    'showRoma',
    'hideCredits',
    'downloadFolder',
    'downloadConcurrency',
    'globalShortcuts',
    'quitApp',
    'rememberWindow',
    'p3rUnlocked',
    'forceP3r',
    'forceMili',
    'devUnlocked',
    'p3rCutMs',
    'p3rWordFadeMs',
    'p3rMenuScale',
    'p3rIntroRate',
    'disableVideoBg',
    'limbusCharMs',
    'limbusShowDisc',
    'shortcutMap',
    'updateSkipVersion',
    'lastSeenVersion',
    // 双布局（侧边栏 / 顶部导航）与界面字体只存在本地，必须落盘
    'layout',
    'uiFont',
    'glassOpacity',
    'autoLaunch',
    'autoLaunchMode',
    'gpuAccel',
    'disableDpiScale',
    'sleepTimerMinutes',
    'sleepTimerPowerOff',
    'autoPlayOnStart',
    'preventSleep',
    'rememberProgress',
    'doubleClickMode',
    'smtc',
    'downloadQuality',
    'namingFormat',
    'folderMode',
    'cacheMaxMb',
    'cacheDir',
    'dlFont',
    'dlSize',
    'dlWeight',
    'dlOutline',
    'dlLayout',
    'dlAlign',
    'dlPlayedColor',
    'dlIdleColor',
    'proxyMode',
    'proxyServer'
  ],
  playerStore: ['volume', 'playMode', 'quality'],
  userStore: ['user', 'accounts'],
  historyStore: ['items'],
  searchStore: ['recents'],
  localStore: ['folders', 'includeDownloads']
}

/**
 * 显式挂载 localStorage 持久化。
 * 不用 pinia 插件是因为 player.js 在模块加载期就创建了 5 个 store，
 * 插件注册晚于创建，那几个 store 从来没被持久化过。
 */

/* ---------------------------------------------------------------
   写盘节流：拖音量/改字体大小时 mutation 可能每帧都来，
   原来每次都 JSON.stringify + 同步写 localStorage，会卡主线程。
   这里合并成 120ms 一次，窗口隐藏/关闭前强制 flush。
   --------------------------------------------------------------- */
const writeTimers = new Map()
const pendingWrites = new Map()
let flushHooked = false

function flushPersist() {
  for (const timer of writeTimers.values()) clearTimeout(timer)
  writeTimers.clear()
  for (const [key, data] of pendingWrites) {
    try {
      localStorage.setItem(key, JSON.stringify(data))
    } catch (err) {
      // 配额不足时忽略
    }
  }
  pendingWrites.clear()
}

function hookFlush() {
  if (flushHooked || typeof window === 'undefined') return
  flushHooked = true
  window.addEventListener('beforeunload', flushPersist)
  // Electron 里窗口被直接关闭/销毁时 beforeunload 不一定触发，pagehide 兜底
  window.addEventListener('pagehide', flushPersist)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPersist()
  })
}

export function attachPersist(store, paths = PATHS[store.$id], options = {}) {
  const key = store.$id
  const debounceMs = options.debounce == null ? 120 : Number(options.debounce)

  const snapshot = (state) => {
    if (!paths) return { ...state }
    return paths.reduce((acc, path) => {
      acc[path] = state[path]
      return acc
    }, {})
  }

  hookFlush()

  try {
    const raw = localStorage.getItem(key)
    if (raw) store.$patch(JSON.parse(raw))
  } catch (err) {
    // 数据损坏就用默认值
  }

  store.$subscribe(
    (mutation, state) => {
      pendingWrites.set(key, snapshot(state))
      clearTimeout(writeTimers.get(key))
      if (debounceMs <= 0) {
        // 关键设置（settingsStore）立即落盘，进程被关闭/强杀也不丢
        const data = pendingWrites.get(key)
        pendingWrites.delete(key)
        writeTimers.delete(key)
        try {
          localStorage.setItem(key, JSON.stringify(data))
        } catch (err) {
          // 配额不足时忽略
        }
        return
      }
      writeTimers.set(
        key,
        setTimeout(() => {
          const data = pendingWrites.get(key)
          pendingWrites.delete(key)
          writeTimers.delete(key)
          try {
            localStorage.setItem(key, JSON.stringify(data))
          } catch (err) {
            // 配额不足时忽略
          }
        }, debounceMs)
      )
    },
    { detached: true }
  )

  try {
    localStorage.setItem(key, JSON.stringify(snapshot(store.$state)))
  } catch (err) {
    // 忽略
  }

  return store
}
