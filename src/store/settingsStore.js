import { defineStore } from 'pinia'
import api from '../utils/windowApi'
import { usePlayerStore } from './playerStore'

// 旧版（Mass / 橄榄绿）调色板：升级到 SwiftUI 皮肤时把这些值统一迁移到 systemBlue
const LEGACY_ACCENTS = ['#6f754d', '#3f5d7a', '#8c4a38', '#6b5570', '#2f2c26', '#0a84ff', '#ffc300', '#2b6cb0']

export const ACCENTS = [
  { name: '橄榄', value: '#6f754d' },
  { name: '藏蓝', value: '#3f5d7a' },
  { name: '赭石', value: '#8c4a38' },
  { name: '灰紫', value: '#6b5570' },
  { name: '墨黑', value: '#2f2c26' }
]

export const QUALITIES = [
  { label: '标准', value: 'standard' },
  { label: '较高', value: 'higher' },
  { label: '极高', value: 'exhigh' },
  { label: '无损', value: 'lossless' },
  { label: 'Hi-Res', value: 'hires' }
]

export const PLAY_MODES = [
  { label: '顺序', value: 0 },
  { label: '列表', value: 1 },
  { label: '单曲', value: 2 },
  { label: '随机', value: 3 }
]

export function hexToRgb(hex) {
  const clean = String(hex).replace('#', '')
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean
  const num = parseInt(full, 16)
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 }
}

export function toRgba(hex, alpha) {
  const { r, g, b } = hexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export function darken(hex, amount) {
  const { r, g, b } = hexToRgb(hex)
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * (1 - amount))))
  return `#${[f(r), f(g), f(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

/**
 * accent 上的文字色必须跟着 accent 本身的亮度走，不能按亮/暗主题写死：
 * 用户选「赭红 / 墨黑」这类深 accent 时，暗色主题原本给的 --on-accent 是深色，
 * 就会变成「深底深字」（全屏播放器的开关、播放大圆都看不清）。
 * 这里按 WCAG 相对亮度自动挑浅字或深字。
 */
export function onAccentFor(hex) {
  const { r, g, b } = hexToRgb(hex)
  const lin = (v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  const luminance = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
  return luminance > 0.42 ? '#141410' : '#f7f6f2'
}

export function hexToHsl(hex) {
  const { r, g, b } = hexToRgb(hex)
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  let h = 0
  let s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6
    else if (max === gn) h = ((bn - rn) / d + 2) / 6
    else h = ((rn - gn) / d + 4) / 6
  }
  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) }
}

export function hslToHex({ h, s, l }) {
  const sn = s / 100
  const ln = l / 100
  const k = (n) => (n + h / 30) % 12
  const a = sn * Math.min(ln, 1 - ln)
  const f = (n) => ln - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  const toHex = (v) => Math.round(255 * v).toString(16).padStart(2, '0')
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`
}

/** Windows 路径 -> file:// URL，供 CSS background 使用 */
export function toFileUrl(filePath) {
  const normalized = String(filePath).replace(/\\/g, '/')
  return encodeURI(`file:///${normalized}`)
}

// 上一次成功交给主进程的设置快照：只改 theme / layout 这类纯本地项时，
// 不再重复发同一份 IPC。
let lastRemoteKey = ''

export const useSettingsStore = defineStore('settingsStore', {
  state: () => ({
    // 外观
    accent: '#6f754d',
    theme: 'auto',
    customBg: '',
    grid: true,
    // 低性能：关掉模糊 / 过渡 / 半透明，换取低端设备的流畅度
    lowPerformance: false,
    // 播放
    quality: 'exhigh',
    startVolume: 70,
    startPlayMode: 1,
    seekLive: true,
    crossfade: true,
    // 歌词
    lyricSize: 19,
    lyricInterlude: 13,
    transSize: 12,
    showLyric: true,
    showTrans: true,
    showRoma: false,
    hideCredits: false,
    // 下载
    downloadFolder: '',
    downloadConcurrency: 3,
    // 系统
    globalShortcuts: true,
    quitApp: 'minimize',
    rememberWindow: true,
    // 隐藏彩蛋：设置页连点 logo 五次解锁，解锁后所有歌曲都用 P3R 全屏播放器
    p3rUnlocked: false,
    forceP3r: false,
    forceMili: false,
    // 开发者面板（设置标题连点 7 次解锁）里的隐藏参数
    // 开发者面板（关于页底部 ELECTRON 标连点 7 次解锁，持久化，重启不丢）
    devUnlocked: false,
    // P3R 暂停面板
    p3rCutMs: 3400,
    p3rWordFadeMs: 1200,
    p3rMenuScale: 1,
    p3rIntroRate: 2,
    disableVideoBg: false,
    // 边狱巴士播报面板
    limbusCharMs: 100,
    limbusShowDisc: true,
    // 常规
    // 布局：side = 左侧边栏；top = 顶部导航
    layout: 'side',
    uiFont: 'system',
    // 毛玻璃背景不透明度（0 = 全透明，100 = 接近实色）
    glassOpacity: 0,
    autoLaunch: false,
    autoLaunchMode: 'minimized',
    gpuAccel: true,
    disableDpiScale: false,
    // 系统
    sleepTimerMinutes: 0,
    sleepTimerPowerOff: false,
    // 播放
    autoPlayOnStart: false,
    preventSleep: true,
    rememberProgress: true,
    doubleClickMode: 'replace',
    smtc: true,
    // 下载与缓存
    downloadQuality: 'exhigh',
    namingFormat: 'artist-name',
    folderMode: 'flat',
    cacheMaxMb: 2048,
    cacheDir: '',
    // 桌面歌词
    dlFont: 'Microsoft YaHei',
    dlSize: 36,
    dlWeight: 'normal',
    dlOutline: true,
    dlLayout: 'row',
    dlAlign: 'center',
    dlPlayedColor: '#e63946',
    dlIdleColor: '#ffffff',
    // 工具栏
    proxyMode: 'none',
    proxyServer: '',
    // 更新提示：跳过到这个版本（含）为止；lastSeenVersion 用来判断"刚更新过"
    updateSkipVersion: '',
    lastSeenVersion: '',
    // 自定义快捷键：动作 -> Electron accelerator
    shortcutMap: {
      playPause: 'CommandOrControl+Alt+P',
      prev: 'CommandOrControl+Alt+Left',
      next: 'CommandOrControl+Alt+Right',
      volumeUp: 'CommandOrControl+Alt+Up',
      volumeDown: 'CommandOrControl+Alt+Down',
      forward: 'CommandOrControl+Alt+]',
      back: 'CommandOrControl+Alt+['
    }
  }),
  actions: {
    apply() {
      const root = document.documentElement
      root.style.setProperty('--accent', this.accent)
      root.style.setProperty('--accent-dark', darken(this.accent, 0.2))
      root.style.setProperty('--accent-weak', toRgba(this.accent, 0.12))
      root.style.setProperty('--on-accent', onAccentFor(this.accent))
      root.style.setProperty('--lyric-size', `${this.lyricSize}px`)
      root.style.setProperty('--trans-size', `${this.transSize}px`)
      // 0-100 不透明度；CSS 里 --glass-card 用它给所有 hb-acrylic 卡片/侧栏/顶栏/底栏加主题底色
      const glass = Math.min(100, Math.max(0, Number(this.glassOpacity) || 0))
      root.style.setProperty('--glass-alpha', String(glass / 100))

      // 主题：auto 跟随系统
      const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches
      const dark = this.theme === 'dark' || (this.theme === 'auto' && prefersDark)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'

      // 界面字体
      const fontMap = {
        system: '',
        yahei: '"Microsoft YaHei", "PingFang SC", sans-serif',
        pingfang: '"PingFang SC", "Microsoft YaHei", sans-serif',
        sourcehan: '"Source Han Sans SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif',
        harmony: '"HarmonyOS Sans SC", "Microsoft YaHei", sans-serif'
      }
      const picked = fontMap[this.uiFont]
      if (picked) document.documentElement.style.setProperty('--font-ui', picked)
      else document.documentElement.style.removeProperty('--font-ui')

      const app = document.getElementById('app')
      if (app) {
        app.classList.toggle('is-plain', !this.grid)
        root.classList.toggle('low-perf', this.lowPerformance)

        if (this.customBg) {
          app.classList.add('has-bg')
          app.style.setProperty('--bg-image', `url("${toFileUrl(this.customBg)}")`)
        } else {
          app.classList.remove('has-bg')
          app.style.removeProperty('--bg-image')
        }
      }
    },

    hydrate(remote) {
      if (!remote) return this.apply()
      if (remote.music?.level) this.quality = remote.music.level
      if (typeof remote.other?.globalShortcuts === 'boolean') this.globalShortcuts = remote.other.globalShortcuts
      if (remote.other?.quitApp) this.quitApp = remote.other.quitApp
      if (typeof remote.other?.rememberWindow === 'boolean') this.rememberWindow = remote.other.rememberWindow
      if (remote.download?.folder) this.downloadFolder = remote.download.folder
      if (remote.download?.concurrency) this.downloadConcurrency = remote.download.concurrency
      this.apply()
    },

    syncRemote() {
      // contextBridge / IPC 不能直接克隆 Vue 的响应式 Proxy（会报
      // "An object could not be cloned"），用 JSON 序列化同时拿到纯对象和去重 key。
      const serialized = JSON.stringify({
        music: { level: this.quality },
        download: { folder: this.downloadFolder, concurrency: this.downloadConcurrency },
        other: {
          autoLaunch: this.autoLaunch,
          autoLaunchMode: this.autoLaunchMode,
          preventSleep: this.preventSleep,
          proxyMode: this.proxyMode,
          proxyServer: this.proxyServer,
          quitApp: this.quitApp,
          globalShortcuts: this.globalShortcuts,
          rememberWindow: this.rememberWindow,
          // 自定义快捷键：主进程注册时优先用它
          shortcuts: this.shortcutMap
        }
      })
      if (serialized === lastRemoteKey) return
      lastRemoteKey = serialized
      api.setSettings(JSON.parse(serialized))
    },

    setAccent(value) {
      if (value === this.accent) return
      this.accent = value
      this.apply()
      this.syncRemote()
    },

    setAccentHsl(hsl) {
      this.setAccent(hslToHex(hsl))
    },

    /** 旧皮肤 → SwiftUI：把历史默认强调色换成 systemBlue（只跑一次） */
    migrateSwiftUI() {
      const legacy = (this.accent || '').toLowerCase()
      if (LEGACY_ACCENTS.includes(legacy)) {
        this.accent = '#6f754d'
        this.apply()
        this.syncRemote()
      }
    },

    update(patch) {
      // 点中已选中的分段 / 重复写入同一值时，不再跑 apply + localStorage + IPC。
      let changed = false
      for (const key of Object.keys(patch)) {
        if (this[key] !== patch[key]) {
          changed = true
          break
        }
      }
      if (!changed) return

      Object.assign(this, patch)
      if ('quality' in patch) usePlayerStore().quality = patch.quality
      this.apply()
      this.syncRemote()
    },

    reset() {
      this.accent = '#6f754d'
      this.theme = 'auto'
      this.customBg = ''
      this.grid = true
      this.lowPerformance = false
      this.quality = 'exhigh'
      this.startVolume = 70
      this.startPlayMode = 1
      this.seekLive = true
      this.crossfade = true
      this.lyricSize = 19
      this.lyricInterlude = 13
      this.transSize = 12
      this.showLyric = true
      this.showTrans = true
      this.showRoma = false
      this.hideCredits = false
      this.downloadFolder = ''
      this.downloadConcurrency = 3
      this.globalShortcuts = true
      this.quitApp = 'minimize'
      this.rememberWindow = true
      // 「恢复默认」要把两个强制彩蛋关掉，但保留连点解锁状态（彩蛋成就不重置）
      this.forceP3r = false
      this.forceMili = false
      this.p3rCutMs = 3400
      this.p3rWordFadeMs = 1200
      this.p3rMenuScale = 1
      this.p3rIntroRate = 2
      this.disableVideoBg = false
      this.limbusCharMs = 100
      this.limbusShowDisc = true
      this.updateSkipVersion = ''
      this.layout = 'side'
      this.uiFont = 'system'
      this.glassOpacity = 0
      this.autoLaunch = false
      this.autoLaunchMode = 'minimized'
      this.gpuAccel = true
      this.disableDpiScale = false
      this.sleepTimerMinutes = 0
      this.sleepTimerPowerOff = false
      this.autoPlayOnStart = false
      this.preventSleep = true
      this.rememberProgress = true
      this.doubleClickMode = 'replace'
      this.smtc = true
      this.downloadQuality = 'exhigh'
      this.namingFormat = 'artist-name'
      this.folderMode = 'flat'
      this.cacheMaxMb = 2048
      this.cacheDir = ''
      this.dlFont = 'Microsoft YaHei'
      this.dlSize = 36
      this.dlWeight = 'normal'
      this.dlOutline = true
      this.dlLayout = 'row'
      this.dlAlign = 'center'
      this.dlPlayedColor = '#e63946'
      this.dlIdleColor = '#ffffff'
      this.proxyMode = 'none'
      this.proxyServer = ''
      usePlayerStore().quality = this.quality
      this.apply()
      this.syncRemote()
    }
  }
})
