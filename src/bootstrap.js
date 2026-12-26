import pinia from './store/pinia'
import api from './utils/windowApi'
import { isLogin } from './utils/authority'
import { usePlayerStore } from './store/playerStore'
import { useUserStore } from './store/userStore'
import { useSettingsStore } from './store/settingsStore'
import { useHistoryStore } from './store/historyStore'
import { useSearchStore } from './store/searchStore'
import { useDownloadStore } from './store/downloadStore'
import { useLocalStore } from './store/localStore'
import { attachPersist } from './utils/persist'
import { initSecretStore } from './utils/secretStore'
import { initPlayerBridge, maybeAutoPlayOnStart, restoreLast } from './utils/player'
import { getLikelist, getUserProfile } from './api/user'

let syncDone = false

/**
 * 同步恢复本地持久化并应用主题/布局/字体。
 * 必须在 app.mount() 之前调用：否则 App 先用默认 layout='side' 渲染，
 * 等 bootstrap 异步读完 localStorage 再切回 top，启动时会闪一下侧边栏。
 */
export function syncBootstrap() {
  if (syncDone) return
  syncDone = true

  const settings = useSettingsStore(pinia)
  const player = usePlayerStore(pinia)
  const user = useUserStore(pinia)
  const history = useHistoryStore(pinia)
  const search = useSearchStore(pinia)
  const local = useLocalStore(pinia)

  attachPersist(settings, undefined, { debounce: 0 })
  settings.migrateSwiftUI()
  settings.apply()
  attachPersist(player)
  attachPersist(user)
  attachPersist(history)
  attachPersist(search)
  attachPersist(local)
}

export async function bootstrap() {
  const player = usePlayerStore(pinia)
  const user = useUserStore(pinia)
  const settings = useSettingsStore(pinia)
  const downloads = useDownloadStore(pinia)

  syncBootstrap()

  // 登录态是密文存储的，必须先解密进内存，后面的 store 才读得到 cookie
  await initSecretStore()

  // 主进程的字节进度 -> 队列 store（shim 里是空实现，浏览器环境不会报错）
  api.onDownloadProgress((event, payload) => downloads.onProgress(payload))
  // 下载任务是运行时状态，不落盘；并发数始终跟随设置（启动时 + 设置页改动时）
  downloads.setConcurrency(settings.downloadConcurrency)
  settings.$subscribe(
    (mutation, state) => downloads.setConcurrency(state.downloadConcurrency),
    { detached: true }
  )

  try {
    const remote = await api.getSettings()
    settings.hydrate(remote)
  } catch (err) {
    settings.apply()
  }

  // 音质 / 启动音量 / 启动播放模式都以设置为准
  player.quality = settings.quality
  player.volume = Math.min(1, Math.max(0, settings.startVolume / 100))
  player.playMode = settings.startPlayMode

  // 跟随系统深浅色
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener?.('change', () => settings.apply())
  }

  initPlayerBridge()
  await restoreLast()
  // 代理 / 开机自启 / 防休眠等主进程侧设置，启动时同步一次
  api.setProxy?.({ mode: settings.proxyMode, server: settings.proxyServer })
  api.setAutoLaunch?.({ enabled: settings.autoLaunch, mode: settings.autoLaunchMode })
  maybeAutoPlayOnStart()

  if (isLogin()) {
    try {
      const profile = await getUserProfile()
      user.setUser(profile.profile)
      const likes = await getLikelist(profile.profile.userId)
      user.setLikelist(likes.ids || [])
    } catch (err) {
      // 登录态失效时保持游客状态
    }
  }
}
