<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  ACCENTS,
  PLAY_MODES,
  QUALITIES,
  hexToHsl,
  hslToHex,
  useSettingsStore
} from '../store/settingsStore'
import { useHistoryStore } from '../store/historyStore'
import { useUiStore } from '../store/uiStore'
import { useUserStore } from '../store/userStore'
import api from '../utils/windowApi'
import Icon from '../components/Icon.vue'
import MarkdownBlock from '../components/MarkdownBlock.vue'
import pkg from '../../package.json'
import changelogRaw from '../../CHANGELOG.md?raw'

const settings = useSettingsStore()
const history = useHistoryStore()
const ui = useUiStore()
const user = useUserStore()
const router = useRouter()
const showAccounts = ref(false)
const changelogOpen = ref(false)

function switchTo(userId) {
  if (String(userId) === String(user.user?.userId)) return
  if (!user.switchAccount(userId)) return
  ui.toast('已切换账号')
  showAccounts.value = false
  // 切换登录态后重新挂载，避免歌单 / 喜欢列表还停留在上一个账号
  setTimeout(() => window.location.reload(), 450)
}

function removeSavedAccount(userId) {
  user.removeAccount(userId)
  ui.toast('已移除该账号')
}

const SECTIONS = [
  { id: 'appearance', index: '01', title: '外观', en: 'APPEARANCE' },
  { id: 'playback', index: '02', title: '播放', en: 'PLAYBACK' },
  { id: 'lyric', index: '03', title: '歌词', en: 'LYRIC' },
  { id: 'download', index: '04', title: '下载', en: 'DOWNLOAD' },
  { id: 'storage', index: '05', title: '存储', en: 'STORAGE' },
  { id: 'shortcuts', index: '06', title: '快捷键', en: 'SHORTCUTS' },
  { id: 'tools', index: '07', title: '工具', en: 'TOOLS' },
  { id: 'about', index: '08', title: '关于', en: 'ABOUT' }
]

const active = ref('appearance')
const hexInput = ref(settings.accent)
const hsl = ref(hexToHsl(settings.accent))
const downloadDir = ref('')
const query = ref('')
const noMatch = ref(false)
const panelsRef = ref(null)
let observer = null

const version = computed(() => pkg.version)
const devPlatform = computed(() => {
  const p = navigator.userAgentData?.platform || navigator.platform || ''
  return p.replace(/^Win/, 'Windows ')
})
const historyCount = computed(() => history.items.length)

const storageSize = computed(() => {
  let bytes = 0
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i) || ''
      bytes += key.length + (localStorage.getItem(key) || '').length
    }
  } catch (err) {
    return '—'
  }
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
})

function scrollTo(id) {
  active.value = id
  document.getElementById(`sec-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function commit(patch, message) {
  settings.update(patch)
  if (message) ui.toast(message)
}

// 开发者模式：关于页底部 ELECTRON 标连点 7 次切换（持久化，重启后保留，和安卓连点开发者选项一样）
const devClicks = ref(0)
let devTimer = 0

function tapDevEntry() {
  devClicks.value += 1
  clearTimeout(devTimer)
  if (devClicks.value >= 7) {
    devClicks.value = 0
    const next = !settings.devUnlocked
    settings.update({ devUnlocked: next })
    ui.toast(next ? '开发者模式已开启' : '开发者模式已关闭')
    if (next) {
      setTimeout(() => {
        document.querySelector('.dev-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }, 120)
    }
    return
  }
  // 只有连点到 3 次以上才给一点暗示，避免误触
  if (devClicks.value === 4) ui.toast(`再点 ${7 - devClicks.value} 次进入开发者模式`)
  devTimer = setTimeout(() => {
    devClicks.value = 0
  }, 1600)
}

// 日志 / 数据目录
async function openLog() {
  const res = await api.devOpenLog()
  if (res?.ok) ui.toast('已打开日志文件')
  else ui.toast(res?.error || '打开日志失败')
}

async function openDataDir() {
  const res = await api.devOpenDataDir?.()
  if (res?.ok) ui.toast('已打开数据目录')
  else ui.toast(res?.error || '打开数据目录失败')
}

const logText = ref('')
const logOpen = ref(false)
async function toggleLogView() {
  logOpen.value = !logOpen.value
  if (!logOpen.value) return
  const res = await api.devLogTail?.()
  logText.value = res?.ok ? res.text || '（日志为空）' : '（读取失败或无日志）'
}

// 检查更新：GitHub releases
const updateState = ref({ status: 'idle', latest: '', url: '', note: '' })
async function checkUpdate() {
  updateState.value = { status: 'checking', latest: '', url: '', note: '' }
  try {
    const res = await fetch('https://api.github.com/repos/Cudny10D/Electron_Music/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' }
    })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const data = await res.json()
    const latest = String(data.tag_name || '').replace(/^v/i, '')
    const url = data.html_url || 'https://github.com/Cudny10D/Electron_Music/releases'
    const note = (data.name || data.tag_name || '').trim()
    const newer = compareVersion(latest, version.value) > 0
    updateState.value = { status: newer ? 'newer' : 'current', latest, url, note }
    if (!newer) ui.toast('已是最新版本')
  } catch (err) {
    updateState.value = { status: 'error', latest: '', url: '', note: String(err.message || err) }
  }
}

function compareVersion(a, b) {
  const pa = String(a).split(/[.\-]/).map((n) => parseInt(n, 10) || 0)
  const pb = String(b).split(/[.\-]/).map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d
  }
  return 0
}

function openReleasePage(url) {
  if (!url) return
  if (api.openExternal) api.openExternal(url)
  else window.open(url, '_blank')
}

function previewUpdate() {
  window.dispatchEvent(new CustomEvent('em:preview-update'))
}

function resetDevConfig() {
  settings.update({
    p3rCutMs: 3400,
    p3rWordFadeMs: 1200,
    p3rMenuScale: 1,
    p3rIntroRate: 2,
    disableVideoBg: false,
    limbusCharMs: 100,
    limbusShowDisc: true
  })
  ui.toast('已恢复彩蛋默认参数')
}

// 快捷键录制
const SHORTCUT_ACTIONS = [
  ['playPause', '播放 / 暂停'],
  ['prev', '上一首'],
  ['next', '下一首'],
  ['volumeUp', '音量 +'],
  ['volumeDown', '音量 -'],
  ['forward', '快进 3s'],
  ['back', '后退 3s']
]
const recording = ref('')

function prettyAccel(acc) {
  return String(acc || '未设置')
    .replace(/CommandOrControl/gi, 'Ctrl')
    .replace(/\+/g, ' + ')
}

const shortcutConflicts = ref([])
const shortcutStatus = computed(() =>
  shortcutConflicts.value.length
    ? '被占用：' + shortcutConflicts.value.join(' / ')
    : '全部注册成功'
)

async function recheckShortcuts() {
  const res = await api.recheckShortcuts?.()
  shortcutConflicts.value = Array.isArray(res?.failed) ? res.failed : []
  ui.toast(shortcutConflicts.value.length ? '有热键被其它程序占用' : '快捷键已全部注册')
}

function onRecordKey(ev) {
  if (!recording.value) return
  ev.preventDefault()
  const parts = []
  if (ev.ctrlKey || ev.metaKey) parts.push('CommandOrControl')
  if (ev.altKey) parts.push('Alt')
  if (ev.shiftKey) parts.push('Shift')
  const key = ev.key
  if (!key || ['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return
  const named = { ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down' }
  const main = named[key] || (key.length === 1 ? key.toUpperCase() : key)
  parts.push(main)
  const acc = parts.join('+')
  const map = { ...settings.shortcutMap, [recording.value]: acc }
  settings.update({ shortcutMap: map })
  api.registerShortcuts?.()
  recording.value = ''
  ui.toast('快捷键已更新为 ' + prettyAccel(acc))
}

function resetShortcuts() {
  settings.update({
    shortcutMap: {
      playPause: 'CommandOrControl+Alt+P',
      prev: 'CommandOrControl+Alt+Left',
      next: 'CommandOrControl+Alt+Right',
      volumeUp: 'CommandOrControl+Alt+Up',
      volumeDown: 'CommandOrControl+Alt+Down',
      forward: 'CommandOrControl+Alt+]',
      back: 'CommandOrControl+Alt+['
    }
  })
  api.registerShortcuts?.()
  ui.toast('快捷键已恢复默认')
}

const sleepTimerHint = computed(() => {
  if (!settings.sleepTimerMinutes) return '到点自动退出应用；设为 0 关闭'
  return `约 ${sleepTimerLeft.value} 后退出`
})
const sleepTimerLeft = ref('')
let sleepTimerId = 0
let sleepDeadline = 0

function fmtLeft(ms) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h ? `${h} 小时 ${m} 分` : m ? `${m} 分 ${s} 秒` : `${s} 秒`
}

function startSleepTimer(minutes) {
  clearInterval(sleepTimerId)
  sleepTimerId = 0
  sleepTimerLeft.value = ''
  if (!minutes) return
  sleepDeadline = Date.now() + minutes * 60000
  const tick = () => {
    const left = sleepDeadline - Date.now()
    sleepTimerLeft.value = fmtLeft(left)
    if (left <= 0) {
      clearInterval(sleepTimerId)
      ui.toast('定时关闭已触发')
      if (settings.sleepTimerPowerOff) api.powerOff?.()
      else api.quitNow?.()
    }
  }
  tick()
  sleepTimerId = setInterval(tick, 1000)
}

function setSleepTimer(hours, minutes) {
  const h = hours == null ? Math.floor(settings.sleepTimerMinutes / 60) : Math.max(0, Number(hours) || 0)
  const m = minutes == null ? settings.sleepTimerMinutes % 60 : Math.max(0, Number(minutes) || 0)
  const total = h * 60 + m
  settings.update({ sleepTimerMinutes: total })
  startSleepTimer(total)
  ui.toast(total ? '定时关闭已设置' : '定时关闭已取消')
}

onMounted(() => {
  if (settings.sleepTimerMinutes) startSleepTimer(settings.sleepTimerMinutes)
})
onBeforeUnmount(() => clearInterval(sleepTimerId))

const cacheSize = ref(0)
const cacheDirPath = ref('')
const cacheText = computed(() => {
  if (!cacheDirPath.value) return '未知'
  const mb = cacheSize.value / 1024 / 1024
  return `${mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : mb.toFixed(0) + ' MB'} · ${cacheDirPath.value}`
})

async function refreshCache() {
  const res = await api.getCacheInfo?.()
  if (res?.ok) {
    cacheSize.value = res.size || 0
    cacheDirPath.value = res.dir || ''
  }
}

async function clearCache() {
  const res = await api.clearCache?.()
  if (res?.ok) {
    ui.toast('缓存已清除')
    refreshCache()
  } else {
    ui.toast('清除失败', 'error')
  }
}

function applyProxy(mode) {
  settings.update({ proxyMode: mode })
  api.setProxy?.({ mode, server: settings.proxyServer })
  ui.toast('代理已' + (mode === 'none' ? '关闭' : '应用'))
}

function setFont(value) {
  settings.update({ uiFont: value })
  ui.toast('界面字体已切换')
}

function toggleAutoLaunch(enabled) {
  settings.update({ autoLaunch: enabled })
  api.setAutoLaunch?.({ enabled, mode: settings.autoLaunchMode })
}

function setAutoLaunchMode(mode) {
  if (!settings.autoLaunch) return
  settings.update({ autoLaunchMode: mode })
  api.setAutoLaunch?.({ enabled: true, mode })
}

async function pushStartupFlags() {
  await api.setStartupFlags?.({ gpuAccel: settings.gpuAccel, disableDpiScale: settings.disableDpiScale })
}

function toggleGpu(enabled) {
  settings.update({ gpuAccel: enabled })
  pushStartupFlags()
  ui.toast('设置已保存，重启后生效')
}

function toggleDpi(enabled) {
  settings.update({ disableDpiScale: enabled })
  pushStartupFlags()
  ui.toast('设置已保存，重启后生效')
}

function restartApp() {
  api.relaunchApp?.()
}

function pickAccent(value) {
  settings.setAccent(value)
  hsl.value = hexToHsl(value)
  hexInput.value = value
}

function slide(key, value) {
  hsl.value = { ...hsl.value, [key]: Number(value) }
  settings.setAccentHsl(hsl.value)
  hexInput.value = settings.accent
}

function commitHex() {
  const value = hexInput.value.trim()
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) {
    hexInput.value = settings.accent
    ui.toast('色值格式不对，用 #RRGGBB')
    return
  }
  pickAccent(value)
}

function resetAccent() {
  pickAccent('#6f754d')
}

async function chooseDir() {
  const dir = await api.chooseDownloadDir()
  if (!dir) return
  settings.update({ downloadFolder: dir })
  downloadDir.value = dir
  ui.toast('下载目录已更新')
}

function openDir() {
  api.openDir(settings.downloadFolder || downloadDir.value)
}

async function chooseBg() {
  const file = await api.chooseImage()
  if (!file) return
  settings.update({ customBg: file })
  ui.toast('背景已更新')
}

function clearBg() {
  settings.update({ customBg: '' })
  ui.toast('已恢复默认背景')
}

function applyFilter() {
  const container = panelsRef.value
  if (!container) return
  const q = query.value.trim().toLowerCase()

  container.querySelectorAll('.panel').forEach((panel) => {
    const title = (panel.querySelector('.panel__title')?.textContent || '').toLowerCase()
    const titleHit = q && title.includes(q)
    let visible = 0

    panel.querySelectorAll('.row').forEach((row) => {
      const hit = !q || titleHit || (row.textContent || '').toLowerCase().includes(q)
      row.classList.toggle('is-filtered-out', !hit)
      if (hit) visible += 1
    })

    panel.querySelectorAll('.keys, .about').forEach((block) => {
      const hit = !q || titleHit || (block.textContent || '').toLowerCase().includes(q)
      block.classList.toggle('is-filtered-out', !hit)
      if (hit) visible += 1
    })

    panel.classList.toggle('is-filtered-out', !!q && !visible)
    if (!q) panel.classList.remove('is-filtered-out')
  })

  noMatch.value =
    !!q && ![...container.querySelectorAll('.panel')].some((panel) => !panel.classList.contains('is-filtered-out'))
}

function clearHistory() {
  history.clear()
  ui.toast('播放历史已清空')
}

function clearAllData() {
  localStorage.clear()
  ui.toast('本地数据已清空，正在重载…')
  setTimeout(() => window.location.reload(), 700)
}

function resetAll() {
  settings.reset()
  hsl.value = hexToHsl(settings.accent)
  hexInput.value = settings.accent
  ui.toast('已恢复默认设置')
}

watch(query, applyFilter)

watch(
  () => settings.accent,
  (value) => {
    if (hslToHex(hsl.value) !== value.toLowerCase()) hsl.value = hexToHsl(value)
    hexInput.value = value
  }
)

onMounted(async () => {
  refreshCache()
  recheckShortcuts()
  settings.apply()
  try {
    downloadDir.value = settings.downloadFolder || (await api.getDownloadDir())
  } catch (err) {
    downloadDir.value = settings.downloadFolder || ''
  }

  const root = document.querySelector('.body')
  if (!root || typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
      if (visible.length) active.value = visible[0].target.id.replace('sec-', '')
    },
    { root, rootMargin: '-15% 0px -70% 0px', threshold: 0 }
  )
  SECTIONS.forEach((section) => {
    const el = document.getElementById(`sec-${section.id}`)
    if (el) observer.observe(el)
  })
})

onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div class="settings">
    <header class="settings__head">
      <div class="settings__brand">
        <h1 class="settings__title hb-display">设置</h1>
        <div class="settings__sub hb-mono">ELECTRON MUSIC / PREFERENCES · v{{ version }}</div>
      </div>

      <div class="settings__search">
        <Icon name="search" :size="12" />
        <input v-model="query" placeholder="搜索设置项，如 音质 / 主题 / 下载" spellcheck="false" />
        <button v-if="query" class="settings__clear hb-mono" @click="query = ''">CLEAR</button>
      </div>
    </header>

    <!-- 当前账号 / 多用户切换 -->
    <section v-if="user.loggedIn" class="profile hb-acrylic">
      <img class="profile__avatar" :src="`${user.user.avatarUrl}?param=120y120`" alt="" />
      <div class="profile__info">
        <span class="hb-label">ACCOUNT / 当前用户</span>
        <div class="profile__name hb-display">{{ user.user.nickname }}</div>
        <div class="profile__sign">{{ user.user.signature || '这个人很懒，什么都没有留下' }}</div>
        <div class="profile__meta hb-mono">
          <span :class="{ 'is-vip': user.isVip }">{{ user.isVip ? 'VIP' : 'FREE' }}</span>
          <i>·</i>
          <span>{{ user.accounts.length }} ACCOUNTS</span>
        </div>
      </div>
      <div class="profile__actions">
        <button class="hb-btn hb-btn--mini" @click="showAccounts = !showAccounts">
          <Icon name="user" :size="12" /> 切换账号
        </button>
        <Transition name="profile-fade">
          <div v-if="showAccounts" class="profile__list">
            <div
              v-for="account in user.accounts"
              :key="account.userId"
              class="profile__account"
              :class="{ 'is-current': String(account.userId) === String(user.user.userId) }"
              @click="switchTo(account.userId)"
            >
              <img :src="`${account.avatarUrl}?param=60y60`" alt="" />
              <span class="profile__account-name hb-clamp-1">{{ account.nickname }}</span>
              <Icon v-if="String(account.userId) === String(user.user.userId)" name="check" :size="12" />
              <button v-else class="profile__account-del" title="移除账号" @click.stop="removeSavedAccount(account.userId)">×</button>
            </div>
            <button class="profile__add" @click="router.push('/login')">
              <Icon name="plus" :size="11" /> 添加账号
            </button>
          </div>
        </Transition>
      </div>
    </section>

    <section v-else class="profile profile--guest hb-acrylic">
      <div class="profile__guest-icon"><Icon name="user" :size="22" /></div>
      <div class="profile__info">
        <span class="hb-label">ACCOUNT / 当前用户</span>
        <div class="profile__name hb-display">未登录</div>
        <div class="profile__sign">登录后在这里显示头像、昵称与个签</div>
      </div>
      <button class="hb-btn hb-btn--solid" @click="router.push('/login')">扫码登录</button>
    </section>

    <p v-if="noMatch" class="settings__empty">没有匹配「{{ query }}」的设置项</p>

    <div class="settings__layout">
      <aside class="nav">
        <div class="nav__cap hb-mono">SETTINGS / 设置</div>
        <button
          v-for="section in SECTIONS"
          :key="section.id"
          class="nav__item"
          :class="{ 'is-active': active === section.id }"
          @click="scrollTo(section.id)"
        >
          <span class="nav__idx hb-mono">{{ section.index }}</span>
          <span>{{ section.title }}</span>
        </button>

        <button class="nav__reset hb-mono" @click="resetAll">RESET / 恢复默认</button>
      </aside>

      <div class="panels" ref="panelsRef">
        <!-- 01 外观 -->
        <section id="sec-appearance" class="panel">
          <div class="panel__head">
            <h2 class="panel__title">外观</h2>
            <span class="hb-mono">APPEARANCE</span>
          </div>

          <div class="row row--block">
            <div class="row__label">主题色</div>

            <div class="accent">
              <div class="accent__presets">
                <button
                  v-for="accent in ACCENTS"
                  :key="accent.value"
                  class="swatch"
                  :class="{ 'is-active': settings.accent.toLowerCase() === accent.value }"
                  :style="{ background: accent.value }"
                  :title="accent.name"
                  @click="pickAccent(accent.value)"
                />
                <span class="accent__spacer" />
                <input class="hex" v-model="hexInput" spellcheck="false" @change="commitHex" @keyup.enter="commitHex" />
                <button class="accent__reset hb-mono" @click="resetAccent">RESET</button>
              </div>

              <label class="hsl">
                <span class="hsl__cap hb-mono">色相</span>
                <input class="range" type="range" min="0" max="360" :value="hsl.h" @input="slide('h', $event.target.value)" />
                <span class="hsl__val hb-mono">{{ hsl.h }}</span>
              </label>
              <label class="hsl">
                <span class="hsl__cap hb-mono">饱和度</span>
                <input class="range" type="range" min="0" max="100" :value="hsl.s" @input="slide('s', $event.target.value)" />
                <span class="hsl__val hb-mono">{{ hsl.s }}</span>
              </label>
              <label class="hsl">
                <span class="hsl__cap hb-mono">明度</span>
                <input class="range" type="range" min="5" max="95" :value="hsl.l" @input="slide('l', $event.target.value)" />
                <span class="hsl__val hb-mono">{{ hsl.l }}</span>
              </label>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              主题
              <span class="row__note">跟随系统会随 Windows 深浅色自动切换</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.theme === 'auto' }" @click="commit({ theme: 'auto' })">跟随系统</button>
                <button :class="{ 'is-active': settings.theme === 'light' }" @click="commit({ theme: 'light' })">浅色</button>
                <button :class="{ 'is-active': settings.theme === 'dark' }" @click="commit({ theme: 'dark' })">深色</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">背景</div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.grid }" @click="commit({ grid: true })">网格纸</button>
                <button :class="{ 'is-active': !settings.grid }" @click="commit({ grid: false })">纯色</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              低性能模式
              <span class="row__note">关闭模糊、动画与半透明，提升低配设备流畅度</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': !settings.lowPerformance }" @click="commit({ lowPerformance: false })">关闭</button>
                <button :class="{ 'is-active': settings.lowPerformance }" @click="commit({ lowPerformance: true })">开启</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              界面字体
              <span class="row__note">只影响界面文字，不影响桌面歌词</span>
            </div>
            <div class="row__control">
              <select class="sel hb-mono" :value="settings.uiFont" @change="setFont($event.target.value)">
                <option value="system">系统默认</option>
                <option value="harmony">HarmonyOS Sans</option>
                <option value="yahei">微软雅黑</option>
                <option value="pingfang">苹方</option>
                <option value="sourcehan">思源黑体</option>
              </select>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              开机自动运行
              <span class="row__note">登录 Windows 后自动启动</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': !settings.autoLaunch }" @click="toggleAutoLaunch(false)">关</button>
                <button :class="{ 'is-active': settings.autoLaunch }" @click="toggleAutoLaunch(true)">开</button>
              </div>
              <div class="seg" :class="{ 'is-disabled': !settings.autoLaunch }">
                <button :class="{ 'is-active': settings.autoLaunchMode === 'minimized' }" @click="setAutoLaunchMode('minimized')">最小化</button>
                <button :class="{ 'is-active': settings.autoLaunchMode === 'foreground' }" @click="setAutoLaunchMode('foreground')">前台</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              开启 GPU 加速
              <span class="row__note">黑屏 / 花屏时关掉试试，需重启应用</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.gpuAccel }" @click="toggleGpu(true)">开</button>
                <button :class="{ 'is-active': !settings.gpuAccel }" @click="toggleGpu(false)">关</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              禁用系统缩放比例
              <span class="row__note">高 DPI 下界面被放大导致模糊时可开启，需重启</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': !settings.disableDpiScale }" @click="toggleDpi(false)">关</button>
                <button :class="{ 'is-active': settings.disableDpiScale }" @click="toggleDpi(true)">开</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              自定义背景图
              <span class="row__note">铺满窗口并盖一层纸色，保证文字可读</span>
            </div>
            <div class="row__control row__control--wide">
              <span class="path hb-clamp-1">{{ settings.customBg || '未设置' }}</span>
              <button class="hb-btn" @click="chooseBg">选择图片</button>
              <button class="hb-btn" :disabled="!settings.customBg" @click="clearBg">清除</button>
            </div>
          </div>
        </section>

        <!-- 02 播放 -->
        <section id="sec-playback" class="panel">
          <div class="panel__head">
            <h2 class="panel__title">播放</h2>
            <span class="hb-mono">PLAYBACK</span>
          </div>

          <div class="row">
            <div class="row__label">
              音质
              <span class="row__note">会员曲目需要对应等级；风控时自动退回旧接口</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button
                  v-for="option in QUALITIES"
                  :key="option.value"
                  :class="{ 'is-active': settings.quality === option.value }"
                  @click="commit({ quality: option.value }, '音质已更新')"
                >
                  {{ option.label }}
                </button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              启动时自动播放
              <span class="row__note">打开应用后自动续播上一次的歌曲</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': !settings.autoPlayOnStart }" @click="commit({ autoPlayOnStart: false })">关</button>
                <button :class="{ 'is-active': settings.autoPlayOnStart }" @click="commit({ autoPlayOnStart: true })">开</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              播放时阻止休眠 / 熄屏
              <span class="row__note">关闭后系统电源计划照常生效</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': !settings.preventSleep }" @click="commit({ preventSleep: false })">关</button>
                <button :class="{ 'is-active': settings.preventSleep }" @click="commit({ preventSleep: true })">开</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              记住上一次播放进度
              <span class="row__note">续播时从上次停下的位置继续</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': !settings.rememberProgress }" @click="commit({ rememberProgress: false })">关</button>
                <button :class="{ 'is-active': settings.rememberProgress }" @click="commit({ rememberProgress: true })">开</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              双击单曲时
              <span class="row__note">决定双击后播放队列怎么变</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.doubleClickMode === 'replace' }" @click="commit({ doubleClickMode: 'replace' })">替换播放列表</button>
                <button :class="{ 'is-active': settings.doubleClickMode === 'append' }" @click="commit({ doubleClickMode: 'append' })">仅追加单曲</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              系统媒体控制（SMTC）
              <span class="row__note">让 Windows 媒体浮层显示当前歌曲</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': !settings.smtc }" @click="commit({ smtc: false })">关</button>
                <button :class="{ 'is-active': settings.smtc }" @click="commit({ smtc: true })">开</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">启动音量</div>
            <div class="row__control">
              <input
                class="range"
                type="range"
                min="0"
                max="100"
                step="5"
                :value="settings.startVolume"
                @input="settings.update({ startVolume: Number($event.target.value) })"
              />
              <span class="range__value hb-mono">{{ settings.startVolume }}%</span>
            </div>
          </div>

          <div class="row">
            <div class="row__label">启动播放模式</div>
            <div class="row__control">
              <div class="seg">
                <button
                  v-for="mode in PLAY_MODES"
                  :key="mode.value"
                  :class="{ 'is-active': settings.startPlayMode === mode.value }"
                  @click="commit({ startPlayMode: mode.value })"
                >
                  {{ mode.label }}
                </button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              拖动进度条实时跳转
              <span class="row__note">关掉后松手才跳转</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.seekLive }" @click="commit({ seekLive: true })">开</button>
                <button :class="{ 'is-active': !settings.seekLive }" @click="commit({ seekLive: false })">关</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">切歌淡入</div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.crossfade }" @click="commit({ crossfade: true })">开</button>
                <button :class="{ 'is-active': !settings.crossfade }" @click="commit({ crossfade: false })">关</button>
              </div>
            </div>
          </div>
        </section>

        <!-- 03 歌词 -->
        <section id="sec-lyric" class="panel">
          <div class="panel__head">
            <h2 class="panel__title">歌词</h2>
            <span class="hb-mono">LYRIC</span>
          </div>

          <div class="row">
            <div class="row__label">歌词字号</div>
            <div class="row__control">
              <span class="range__cap">A</span>
              <input
                class="range"
                type="range"
                min="14"
                max="30"
                step="1"
                :value="settings.lyricSize"
                @input="settings.update({ lyricSize: Number($event.target.value) })"
              />
              <span class="range__value hb-mono">{{ settings.lyricSize }}px</span>
            </div>
          </div>

          <div class="row">
            <div class="row__label">翻译字号</div>
            <div class="row__control">
              <span class="range__cap">A</span>
              <input
                class="range"
                type="range"
                min="10"
                max="20"
                step="1"
                :value="settings.transSize"
                @input="settings.update({ transSize: Number($event.target.value) })"
              />
              <span class="range__value hb-mono">{{ settings.transSize }}px</span>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              全屏显示歌词
              <span class="row__note">播放页右上角也能临时切换</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.showLyric }" @click="commit({ showLyric: true })">开</button>
                <button :class="{ 'is-active': !settings.showLyric }" @click="commit({ showLyric: false })">关</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              桌面歌词字体
              <span class="row__note">独立于界面字体</span>
            </div>
            <div class="row__control">
              <select class="sel hb-mono" :value="settings.dlFont" @change="commit({ dlFont: $event.target.value })">
                <option value="Microsoft YaHei">微软雅黑</option>
                <option value="PingFang SC">苹方</option>
                <option value="SimHei">黑体</option>
                <option value="KaiTi">楷体</option>
                <option value="HarmonyOS Sans SC">HarmonyOS Sans</option>
              </select>
              <input class="dev-input hb-mono" type="number" min="14" max="96" step="2"
                     :value="settings.dlSize" @change="commit({ dlSize: Number($event.target.value) })" />
              <span class="range__value hb-mono">px</span>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              文字描边
              <span class="row__note">浅色画面下更易读</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': !settings.dlOutline }" @click="commit({ dlOutline: false })">无</button>
                <button :class="{ 'is-active': settings.dlOutline }" @click="commit({ dlOutline: true })">有描边</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              排版
              <span class="row__note">横排 / 双行，以及对齐方式</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.dlLayout === 'row' }" @click="commit({ dlLayout: 'row' })">横排</button>
                <button :class="{ 'is-active': settings.dlLayout === 'stack' }" @click="commit({ dlLayout: 'stack' })">双行</button>
              </div>
              <div class="seg">
                <button :class="{ 'is-active': settings.dlAlign === 'left' }" @click="commit({ dlAlign: 'left' })">左</button>
                <button :class="{ 'is-active': settings.dlAlign === 'center' }" @click="commit({ dlAlign: 'center' })">中</button>
                <button :class="{ 'is-active': settings.dlAlign === 'right' }" @click="commit({ dlAlign: 'right' })">右</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              配色
              <span class="row__note">已播放 / 未播放两段颜色</span>
            </div>
            <div class="row__control">
              <input class="color-mini" type="color" :value="settings.dlPlayedColor" @input="commit({ dlPlayedColor: $event.target.value })" />
              <input class="color-mini" type="color" :value="settings.dlIdleColor" @input="commit({ dlIdleColor: $event.target.value })" />
            </div>
          </div>

          <div class="row">
            <div class="row__label">显示翻译</div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.showTrans }" @click="commit({ showTrans: true })">开</button>
                <button :class="{ 'is-active': !settings.showTrans }" @click="commit({ showTrans: false })">关</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              隐藏制作人员信息
              <span class="row__note">过滤「作词 / 作曲 / 编曲」这类行</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.hideCredits }" @click="commit({ hideCredits: true })">开</button>
                <button :class="{ 'is-active': !settings.hideCredits }" @click="commit({ hideCredits: false })">关</button>
              </div>
            </div>
          </div>
        </section>

        <!-- 04 下载 -->
        <section id="sec-download" class="panel">
          <div class="panel__head">
            <h2 class="panel__title">下载</h2>
            <span class="hb-mono">DOWNLOAD</span>
          </div>

          <div class="row">
            <div class="row__label">
              下载音质
              <span class="row__note">与播放音质分开设置，避免下载时占用带宽</span>
            </div>
            <div class="row__control row__control--wide">
              <div class="seg">
                <button
                  v-for="q in QUALITIES.slice(0, 4)"
                  :key="q.value"
                  :class="{ 'is-active': settings.downloadQuality === q.value }"
                  @click="commit({ downloadQuality: q.value })"
                >{{ q.label }}</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              文件命名格式
              <span class="row__note">下载后写入文件名的规则</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.namingFormat === 'name' }" @click="commit({ namingFormat: 'name' })">歌曲名</button>
                <button :class="{ 'is-active': settings.namingFormat === 'artist-name' }" @click="commit({ namingFormat: 'artist-name' })">歌手 - 歌曲名</button>
                <button :class="{ 'is-active': settings.namingFormat === 'name-artist' }" @click="commit({ namingFormat: 'name-artist' })">歌曲名 - 歌手</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              文件分类方式
              <span class="row__note">下载文件在保存目录里的层级</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.folderMode === 'flat' }" @click="commit({ folderMode: 'flat' })">不分类</button>
                <button :class="{ 'is-active': settings.folderMode === 'artist' }" @click="commit({ folderMode: 'artist' })">按歌手</button>
                <button :class="{ 'is-active': settings.folderMode === 'artist-album' }" @click="commit({ folderMode: 'artist-album' })">按歌手 / 专辑</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              保存目录
              <span class="row__note">留空则用系统音乐目录 / ElectronMusic</span>
            </div>
            <div class="row__control row__control--wide">
              <span class="path hb-clamp-1">{{ settings.downloadFolder || downloadDir || '默认目录' }}</span>
              <button class="hb-btn" @click="chooseDir">选择</button>
              <button class="hb-btn" @click="openDir">打开文件夹</button>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              同时下载
              <span class="row__note">批量下载时最多同时进行几首；在下载队列里也能随时改</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button
                  v-for="n in [1, 2, 3, 4, 5]"
                  :key="n"
                  :class="{ 'is-active': settings.downloadConcurrency === n }"
                  @click="commit({ downloadConcurrency: n }, '并发数已更新')"
                >
                  {{ n }}
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- 05 存储 -->
        <section id="sec-storage" class="panel">
          <div class="panel__head">
            <h2 class="panel__title">存储</h2>
            <span class="hb-mono">STORAGE</span>
          </div>

          <div class="row">
            <div class="row__label">
              缓存占用
              <span class="row__note hb-mono">{{ cacheText }}</span>
            </div>
            <div class="row__control">
              <button class="ghost-btn hb-mono" @click="refreshCache">刷新</button>
              <button class="ghost-btn hb-mono" @click="clearCache">清除缓存</button>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              缓存最大占用
              <span class="row__note">超出后应用会清理旧缓存（重启生效）</span>
            </div>
            <div class="row__control">
              <input class="dev-input hb-mono" type="number" min="256" max="20480" step="256"
                     :value="settings.cacheMaxMb" @change="commit({ cacheMaxMb: Number($event.target.value) })" />
              <span class="range__value hb-mono">MB</span>
            </div>
          </div>

          <div class="row">
            <div class="row__label">播放历史</div>
            <div class="row__control">
              <span class="hb-mono hb-muted">{{ historyCount }} 条</span>
              <button class="hb-btn" :disabled="!historyCount" @click="clearHistory">清空</button>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              本地数据
              <span class="row__note">设置 / 播放队列 / 历史 / 登录状态</span>
            </div>
            <div class="row__control">
              <span class="hb-mono hb-muted">{{ storageSize }}</span>
              <button class="hb-btn hb-btn--danger" @click="clearAllData">全部清空</button>
            </div>
          </div>
        </section>

        <!-- 06 快捷键 -->
        <section id="sec-shortcuts" class="panel">
          <div class="panel__head">
            <h2 class="panel__title">快捷键</h2>
            <span class="hb-mono">SHORTCUTS</span>
          </div>

          <div class="row">
            <div class="row__label">
              全局快捷键
              <span class="row__note">关掉后只在窗口内响应空格播放/暂停</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.globalShortcuts }" @click="commit({ globalShortcuts: true })">开</button>
                <button :class="{ 'is-active': !settings.globalShortcuts }" @click="commit({ globalShortcuts: false })">关</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              热键状态
              <span class="row__note">{{ shortcutStatus }}</span>
            </div>
            <div class="row__control">
              <button class="ghost-btn hb-mono" @click="recheckShortcuts">重新注册</button>
            </div>
          </div>

          <div class="keys">
            <div
              v-for="item in SHORTCUT_ACTIONS"
              :key="item[0]"
              class="keys__row"
            >
              <span class="keys__name">{{ item[1] }}</span>
              <button
                class="keys__combo hb-mono keys__record"
                :class="{ 'is-recording': recording === item[0] }"
                @click="recording = recording === item[0] ? '' : item[0]; $event.target.blur()"
                @keydown="onRecordKey"
              >
                {{ recording === item[0] ? '按下组合键…' : prettyAccel(settings.shortcutMap[item[0]]) }}
              </button>
            </div>
            <div class="keys__row">
              <span class="keys__name">窗口内播放 / 暂停</span>
              <span class="keys__combo hb-mono">Space</span>
            </div>
            <div class="keys__row">
              <span class="keys__name">返回上一页</span>
              <span class="keys__combo hb-mono">Alt + ←</span>
            </div>
          </div>

          <div class="keys__foot">
            <span class="row__note">点右侧组合键后直接按下新的按键即可；组合键需含 Ctrl 或 Alt</span>
            <button class="ghost-btn hb-mono" type="button" @click="resetShortcuts">RESET</button>
          </div>
        </section>

        <!-- 06.5 工具 -->
        <section id="sec-tools" class="panel">
          <div class="panel__head">
            <h2 class="panel__title">工具</h2>
            <span class="hb-mono">TOOLS</span>
          </div>

          <div class="row">
            <div class="row__label">
              HTTP 代理
              <span class="row__note">影响接口与音频请求，改完立即生效</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.proxyMode === 'none' }" @click="applyProxy('none')">不使用</button>
                <button :class="{ 'is-active': settings.proxyMode === 'system' }" @click="applyProxy('system')">系统代理</button>
                <button :class="{ 'is-active': settings.proxyMode === 'custom' }" @click="applyProxy('custom')">自定义</button>
              </div>
            </div>
          </div>

          <div v-if="settings.proxyMode === 'custom'" class="row">
            <div class="row__label">
              代理地址
              <span class="row__note">形如 http://127.0.0.1:7890 或 socks5://127.0.0.1:1080</span>
            </div>
            <div class="row__control row__control--wide">
              <input class="dev-input hb-mono dev-input--wide" type="text" :value="settings.proxyServer"
                     placeholder="http://127.0.0.1:7890"
                     @change="settings.update({ proxyServer: $event.target.value }); applyProxy('custom')" />
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              开发者模式
              <span class="row__note">关于页底部连点 7 次也可切换</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.devUnlocked }" @click="settings.update({ devUnlocked: true })">开</button>
                <button :class="{ 'is-active': !settings.devUnlocked }" @click="settings.update({ devUnlocked: false })">关</button>
              </div>
            </div>
          </div>
        </section>

        <!-- 07 关于 -->
        <section id="sec-about" class="panel">
          <div class="panel__head">
            <h2 class="panel__title">关于</h2>
            <span class="hb-mono">ABOUT</span>
          </div>

          <div class="row">
            <div class="row__label">
              定时关闭
              <span class="row__note">{{ sleepTimerHint }}</span>
            </div>
            <div class="row__control">
              <input class="dev-input hb-mono" type="number" min="0" max="12" step="1"
                     :value="Math.floor(settings.sleepTimerMinutes / 60)"
                     @change="setSleepTimer($event.target.value, null)" />
              <span class="range__value hb-mono">时</span>
              <input class="dev-input hb-mono" type="number" min="0" max="59" step="1"
                     :value="settings.sleepTimerMinutes % 60"
                     @change="setSleepTimer(null, $event.target.value)" />
              <span class="range__value hb-mono">分</span>
              <button v-if="settings.sleepTimerMinutes > 0" class="ghost-btn hb-mono" @click="setSleepTimer(0, 0)">取消</button>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              关闭软件时同时关机
              <span class="row__note">配合定时关闭使用</span>
            </div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': !settings.sleepTimerPowerOff }" @click="commit({ sleepTimerPowerOff: false })">关</button>
                <button :class="{ 'is-active': settings.sleepTimerPowerOff }" @click="commit({ sleepTimerPowerOff: true })">开</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">记住窗口位置与大小</div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.rememberWindow }" @click="commit({ rememberWindow: true })">开</button>
                <button :class="{ 'is-active': !settings.rememberWindow }" @click="commit({ rememberWindow: false })">关</button>
              </div>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              检查更新
              <span class="row__note">从 GitHub Releases 获取最新版本 · 当前 {{ version }}</span>
            </div>
            <div class="row__control dev-update">
              <template v-if="updateState.status === 'newer'">
                <span class="hb-mono dev-update__new">{{ updateState.latest }}</span>
                <button class="ghost-btn hb-mono" @click="openReleasePage(updateState.url)">前往下载</button>
              </template>
              <span v-else-if="updateState.status === 'current'" class="hb-mono">已是最新</span>
              <span v-else-if="updateState.status === 'checking'" class="hb-mono">检查中…</span>
              <span v-else-if="updateState.status === 'error'" class="hb-mono">检查失败</span>
              <button class="ghost-btn hb-mono" @click="checkUpdate">检查</button>
            </div>
          </div>

          <div class="row">
            <div class="row__label">
              更新日志
              <span class="row__note">当前版本都改了什么</span>
            </div>
            <div class="row__control">
              <button class="ghost-btn hb-mono" @click="changelogOpen = !changelogOpen">
                {{ changelogOpen ? '收起' : '查看' }}
              </button>
            </div>
          </div>

          <div v-if="changelogOpen" class="changelog">
            <MarkdownBlock :source="changelogRaw" />
          </div>

          <div class="row">
            <div class="row__label">关闭窗口时</div>
            <div class="row__control">
              <div class="seg">
                <button :class="{ 'is-active': settings.quitApp === 'minimize' }" @click="commit({ quitApp: 'minimize' })">
                  最小化到托盘
                </button>
                <button :class="{ 'is-active': settings.quitApp === 'quit' }" @click="commit({ quitApp: 'quit' })">
                  直接退出
                </button>
              </div>
            </div>
          </div>

          <!-- 开发者面板（关于页底部 ELECTRON 标连点 7 次解锁，持久化） -->
          <Transition name="secret">
            <div v-if="settings.devUnlocked" class="dev-panel">
              <div class="dev-warn hb-mono">
                ⚠ 警告：仅供开发使用，请勿在不熟悉的情况下修改！
              </div>

              <div class="dev-head">
                <span class="dev-head__title">开发者面板</span>
                <div class="dev-head__actions">
                  <button class="ghost-btn hb-mono" @click="settings.update({ devUnlocked: false })">关闭开发者模式</button>
                </div>
              </div>

              <!-- 常规 -->
              <div class="dev-group">
                <div class="dev-group__cap hb-mono">01 / GENERAL · 常规</div>

                <div class="row">
                  <div class="row__label">
                    查看日志
                    <span class="row__note">主进程启动日志与异常栈（crash.log）</span>
                  </div>
                  <div class="row__control">
                    <button class="ghost-btn hb-mono" @click="toggleLogView">{{ logOpen ? '收起' : '查看' }}</button>
                    <button class="ghost-btn hb-mono" @click="openLog">打开文件</button>
                  </div>
                </div>
                <pre v-if="logOpen" class="dev-log hb-mono">{{ logText }}</pre>

                <div class="row">
                  <div class="row__label">
                    数据目录
                    <span class="row__note">账号 / 设置 / 日志都在这里</span>
                  </div>
                  <div class="row__control">
                    <button class="ghost-btn hb-mono" @click="openDataDir">打开</button>
                  </div>
                </div>

                <div class="row">
                  <div class="row__label">
                    检查更新
                    <span class="row__note">来自 GitHub Releases · 当前 {{ version }}</span>
                  </div>
                  <div class="row__control dev-update">
                    <span v-if="updateState.status === 'checking'" class="hb-mono">检查中…</span>
                    <template v-else-if="updateState.status === 'newer'">
                      <span class="hb-mono dev-update__new">有新版本 {{ updateState.latest }}</span>
                      <button class="ghost-btn hb-mono" @click="openReleasePage(updateState.url)">前往下载</button>
                    </template>
                    <span v-else-if="updateState.status === 'current'" class="hb-mono">已是最新</span>
                    <span v-else-if="updateState.status === 'error'" class="hb-mono">检查失败：{{ updateState.note }}</span>
                    <button class="ghost-btn hb-mono" @click="checkUpdate">检查</button>
                  </div>
                </div>

                <div class="row">
                  <div class="row__label">
                    预览更新浮屏
                    <span class="row__note">按真实更新提示的样式弹一次，方便调排版</span>
                  </div>
                  <div class="row__control">
                    <button class="ghost-btn hb-mono" @click="previewUpdate">预览</button>
                  </div>
                </div>

                <div class="row">
                  <div class="row__label">
                    视频背景
                    <span class="row__note">关闭后不播 intro / loop，省性能（P3R 皮肤）</span>
                  </div>
                  <div class="row__control">
                    <div class="seg">
                      <button :class="{ 'is-active': !settings.disableVideoBg }" @click="commit({ disableVideoBg: false })">开</button>
                      <button :class="{ 'is-active': settings.disableVideoBg }" @click="commit({ disableVideoBg: true })">关</button>
                    </div>
                  </div>
                </div>

                <div class="row">
                  <div class="row__label">
                    低性能模式
                    <span class="row__note">等同外观里的开关，排查性能问题时方便</span>
                  </div>
                  <div class="row__control">
                    <div class="seg">
                      <button :class="{ 'is-active': !settings.lowPerformance }" @click="commit({ lowPerformance: false })">关</button>
                      <button :class="{ 'is-active': settings.lowPerformance }" @click="commit({ lowPerformance: true })">开</button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- P3R -->
              <div class="dev-group">
                <div class="dev-group__cap hb-mono">02 / P3R PAUSE MENU · P3R 暂停面板</div>

                <div class="row">
                  <div class="row__label">
                    P3R 彩蛋播放器
                    <span class="row__note">强制所有歌曲使用 P3R 皮肤</span>
                  </div>
                  <div class="row__control">
                    <div class="seg">
                      <button :class="{ 'is-active': settings.forceP3r }" @click="commit({ forceP3r: true })">开</button>
                      <button :class="{ 'is-active': !settings.forceP3r }" @click="commit({ forceP3r: false })">关</button>
                    </div>
                  </div>
                </div>

                <div class="row">
                  <div class="row__label">
                    切场时间
                    <span class="row__note">intro 播到第几毫秒切到 loop（默认 3400）</span>
                  </div>
                  <div class="row__control">
                    <input class="dev-input hb-mono" type="number" min="600" max="12000" step="100" :value="settings.p3rCutMs" @change="settings.update({ p3rCutMs: Number($event.target.value) })" />
                    <span class="range__value hb-mono">ms</span>
                  </div>
                </div>

                <div class="row">
                  <div class="row__label">
                    巨字淡入时长
                    <span class="row__note">01 / MAIN 的淡入时长</span>
                  </div>
                  <div class="row__control">
                    <input class="dev-input hb-mono" type="number" min="200" max="4000" step="100" :value="settings.p3rWordFadeMs" @change="settings.update({ p3rWordFadeMs: Number($event.target.value) })" />
                    <span class="range__value hb-mono">ms</span>
                  </div>
                </div>

                <div class="row">
                  <div class="row__label">
                    intro 播放倍速
                    <span class="row__note">只影响入水镜头的播放速度</span>
                  </div>
                  <div class="row__control">
                    <input class="dev-input hb-mono" type="number" min="1" max="4" step="0.5" :value="settings.p3rIntroRate" @change="settings.update({ p3rIntroRate: Number($event.target.value) })" />
                    <span class="range__value hb-mono">x</span>
                  </div>
                </div>

                <div class="row">
                  <div class="row__label">
                    菜单错位缩放
                    <span class="row__note">菜单各行旋转 / 位移的整体倍率（1 = 默认）</span>
                  </div>
                  <div class="row__control">
                    <input class="dev-input hb-mono" type="number" min="0.5" max="2" step="0.05" :value="settings.p3rMenuScale" @change="settings.update({ p3rMenuScale: Number($event.target.value) })" />
                  </div>
                </div>
              </div>

              <!-- Limbus -->
              <div class="dev-group">
                <div class="dev-group__cap hb-mono">03 / LIMBUS · 边狱巴士播报面板</div>

                <div class="row">
                  <div class="row__label">
                    边狱巴士彩蛋
                    <span class="row__note">强制所有歌曲使用 Limbus Company 歌词皮肤</span>
                  </div>
                  <div class="row__control">
                    <div class="seg">
                      <button :class="{ 'is-active': settings.forceMili }" @click="commit({ forceMili: true })">开</button>
                      <button :class="{ 'is-active': !settings.forceMili }" @click="commit({ forceMili: false })">关</button>
                    </div>
                  </div>
                </div>

                <div class="row">
                  <div class="row__label">
                    逐字间隔
                    <span class="row__note">每个字符出现的间隔（默认 100ms）</span>
                  </div>
                  <div class="row__control">
                    <input class="dev-input hb-mono" type="number" min="20" max="400" step="10" :value="settings.limbusCharMs" @change="settings.update({ limbusCharMs: Number($event.target.value) })" />
                    <span class="range__value hb-mono">ms</span>
                  </div>
                </div>

                <div class="row">
                  <div class="row__label">
                    黑胶唱片
                    <span class="row__note">歌词页左侧的唱片装饰</span>
                  </div>
                  <div class="row__control">
                    <div class="seg">
                      <button :class="{ 'is-active': settings.limbusShowDisc }" @click="commit({ limbusShowDisc: true })">显示</button>
                      <button :class="{ 'is-active': !settings.limbusShowDisc }" @click="commit({ limbusShowDisc: false })">隐藏</button>
                    </div>
                  </div>
                </div>
              </div>

              <div class="dev-foot">
                <span class="row__note">面板由底部 ELECTRON 标连点 7 次打开；开启状态会保存，重启后保留</span>
                <div class="dev-head__actions">
                  <button class="ghost-btn hb-mono" @click="resetDevConfig">恢复彩蛋默认</button>
                  <button class="ghost-btn hb-mono" @click="resetAll">恢复全部设置</button>
                </div>
              </div>
            </div>
          </Transition>

          <div class="about">
            <div class="about__name" @click="tapDevEntry">
              <span class="about__mark hb-wordmark" role="img" aria-label="Electron Music"></span>
              <span class="about__sub hb-mono">MUSIC</span>
            </div>
            <div class="about__ver hb-mono" @click="tapDevEntry">
              VERSION {{ version }} · {{ settings.devUnlocked ? 'DEV MODE' : 'STABLE' }}
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.settings {
  max-width: 1240px;
  margin-inline: auto;
  padding: 28px var(--gutter) 56px;

  &__head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 24px;
    margin-bottom: 26px;
  }

  &__search {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 320px;
    height: 32px;
    padding: 0 10px;
    border: 1px solid var(--line-strong);
    background: var(--field-bg);
    color: var(--muted);
    transition: border-color 0.16s, color 0.16s;

    &:focus-within {
      border-color: var(--ink);
      color: var(--ink);
    }

    input {
      flex: 1;
      min-width: 0;
      font-size: 12px;
      color: var(--ink);

      &::placeholder {
        color: var(--faint);
      }
    }
  }

  &__clear {
    font-size: 8px;
    color: var(--faint);
  }

  &__empty {
    padding: 4px 0 18px;
    color: var(--muted);
    font-size: 12px;
  }

  &__title {
    font-size: 38px;
    line-height: 1.1;
  }

  &__sub {
    margin-top: 4px;
    color: var(--muted);
    font-size: 9px;
  }

  &__layout {
    display: grid;
    grid-template-columns: 176px minmax(0, 1fr);
    gap: 42px;
    align-items: start;
  }
}

.nav {
  position: sticky;
  top: calc(var(--titlebar) + 11px);
  display: flex;
  flex-direction: column;
  gap: 2px;

  &__cap {
    color: var(--faint);
    font-size: 8px;
    padding: 0 0 10px 12px;
  }

  &__item {
    display: flex;
    align-items: baseline;
    gap: 10px;
    padding: 7px 12px;
    text-align: left;
    font-size: 13px;
    color: var(--ink-soft);
    border-left: 2px solid transparent;
    transition: color 0.16s, border-color 0.16s, background 0.16s;

    &:hover {
      color: var(--ink);
      background: var(--hover);
    }

    &.is-active {
      color: var(--ink);
      border-left-color: var(--ink);
      background: var(--hover);
    }
  }

  &__idx {
    font-size: 8px;
    color: var(--faint);
  }

  &__reset {
    margin-top: 18px;
    margin-left: 12px;
    align-self: flex-start;
    padding: 5px 0;
    color: var(--faint);
    border-bottom: 1px solid transparent;

    &:hover {
      color: var(--ink);
      border-bottom-color: var(--line-strong);
    }
  }
}

.panels {
  min-width: 0;
}

.panel {
  background: var(--panel-bg);
  backdrop-filter: blur(20px) saturate(150%);
  -webkit-backdrop-filter: blur(20px) saturate(150%);
  border: 1px solid var(--line);
  padding: 20px 24px 8px;
  margin-bottom: 16px;

  &__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    padding-bottom: 14px;
    margin-bottom: 4px;
    border-bottom: 1px solid var(--line);

    .hb-mono {
      color: var(--faint);
    }
  }

  &__title {
    font-family: var(--font-display);
    font-weight: 700;
    font-size: 18px;
  }
}

/* 搜索过滤：匹配项淡入 + 轻微模糊消散，过滤掉的项平滑折叠 */
.panel,
.row,
.keys,
.about {
  transition: opacity 0.24s var(--ease), filter 0.28s var(--ease),
    transform 0.24s var(--ease), margin 0.24s var(--ease), padding 0.24s var(--ease),
    max-height 0.28s var(--ease), border-color 0.2s;
}

.is-filtered-out {
  opacity: 0;
  filter: blur(6px);
  transform: translateY(-4px);
  max-height: 0 !important;
  overflow: hidden;
  padding-top: 0 !important;
  padding-bottom: 0 !important;
  margin-bottom: 0 !important;
  border-color: transparent !important;
  pointer-events: none;
}

.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 24px;
  align-items: center;
  padding: 15px 0;
  max-height: 400px;
  border-bottom: 1px solid var(--line-soft);

  &:last-child {
    border-bottom: 0;
  }

  &--block {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }

  &__label {
    font-size: 13px;
    color: var(--ink);
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

}
.secret-rows {
  display: grid;
  gap: 8px;
}

.settings__brand {
  cursor: default;
  user-select: none;
}

.dev-panel {
  display: grid;
  gap: 14px;
  margin-top: 6px;
}

.dev-warn {
  padding: 10px 14px;
  border-left: 3px solid #c0392b;
  background: rgba(192, 57, 43, 0.08);
  color: #a93226;
  font-size: 11px;
  letter-spacing: 0.06em;
}

.dev-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line);

  &__title {
    font-size: 15px;
    font-weight: 700;
    color: var(--ink);
  }

  &__actions {
    display: flex;
    gap: 8px;
  }
}

.dev-group {
  display: grid;
  gap: 4px;
  padding: 4px 0 12px;
  border-bottom: 1px dashed var(--line);

  &__cap {
    font-size: 10px;
    letter-spacing: 0.12em;
    color: var(--accent);
    padding: 6px 0 2px;
  }
}

.changelog {
  max-height: 420px;
}

.dev-log {
  max-height: 260px;
  overflow: auto;
  margin: 4px 0 8px;
  padding: 10px 12px;
  background: #14161a;
  color: #d7dbe0;
  font-size: 11px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.dev-update {
  gap: 8px;

  &__new {
    color: var(--accent);
  }
}

.dev-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-top: 6px;
}

.sel {
  padding: 7px 10px;
  border: 1px solid rgba(0, 0, 0, 0.28);
  background: #fff;
  color: var(--ink);
  font-size: 11px;
  letter-spacing: 0.06em;
  cursor: pointer;
  min-width: 132px;
}

.color-mini {
  width: 34px;
  height: 26px;
  padding: 0;
  border: 1px solid rgba(0, 0, 0, 0.28);
  background: #fff;
  cursor: pointer;
}

.dev-input--wide {
  width: 320px;
  text-align: left;
}

.seg.is-disabled {
  opacity: 0.42;
  pointer-events: none;
}

.ghost-btn {
  padding: 6px 12px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--ink);
  font-size: 11px;
  letter-spacing: 0.06em;
  cursor: pointer;
  transition: border-color 0.18s ease, background 0.18s ease;

  &:hover {
    border-color: var(--accent);
    background: var(--accent-weak);
  }
}

.keys__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 10px;
  flex-wrap: wrap;
}

.keys__record {
  border: 1px dashed rgba(0, 0, 0, 0.32);
  background: rgba(255, 255, 255, 0.6);
  cursor: pointer;
  padding: 4px 10px;
  color: var(--ink);
  font: inherit;
  min-width: 168px;
  text-align: center;

  &:hover {
    border-color: var(--accent);
  }

  &.is-recording {
    border-style: solid;
    border-color: var(--accent);
    background: var(--accent-weak);
  }
}

.dev-input {
  width: 96px;
  padding: 7px 10px;
  border: 1px solid rgba(0, 0, 0, 0.28);
  border-radius: 0;
  background: #fff;
  color: var(--ink);
  font-size: 12px;
  text-align: right;
  font-weight: 600;
  appearance: textfield;

  &:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
}

.dev-diag {
  font-size: 11px;
  color: var(--muted);
  letter-spacing: 0.04em;
}

/* 这些原本属于 .row 的嵌套规则，之前被误插到别的块里，导致说明文字字号/颜色和控制区布局全丢 */
.row {
  /* 隐藏开关解锁后才出现，用 accent 竖条点一下「这不是普通设置」 */
  &--secret {
    border-left: 2px solid var(--accent);
    padding-left: 12px;
    background: var(--accent-weak);
  }

  &__sub {
    font-size: 10px;
    letter-spacing: 0.08em;
    color: var(--muted);
  }

  /* 8px + var(--faint) 在暗色亚克力面板上几乎读不出来（截图里糊成一团）；
     说明文字改用正文字体、11px、--muted，中文不再被等宽字距拉散。 */
  &__note {
    font-family: var(--font-text);
    font-size: 11px;
    line-height: 1.5;
    letter-spacing: 0;
    color: var(--muted);
    text-transform: none;
  }

  &__control {
    display: flex;
    align-items: center;
    gap: 10px;
    justify-content: flex-end;

    &--wide {
      max-width: 560px;
    }
  }
}

.seg {
  display: flex;

  button {
    height: 28px;
    padding: 0 12px;
    margin-left: -1px;
    border: 1px solid var(--line-strong);
    font-family: var(--font-mono);
    font-size: 9px;
    letter-spacing: 0.1em;
    color: var(--ink-soft);
    background: transparent;
    transition: background 0.14s, color 0.14s;

    &:first-child {
      margin-left: 0;
    }

    &:hover {
      background: var(--hover);
    }

    &.is-active {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--on-accent);
      position: relative;
      z-index: 1;
    }
  }
}

.accent {
  display: flex;
  flex-direction: column;
  gap: 12px;

  &__presets {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  &__spacer {
    flex: 1;
  }

  &__reset {
    font-size: 8px;
    color: var(--muted);
    border-bottom: 1px solid var(--line-strong);
    padding: 2px 0;
  }
}

.swatch {
  width: 26px;
  height: 26px;
  border: 1px solid var(--line-strong);
  transition: box-shadow 0.16s;

  &.is-active {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }
}

.hex {
  width: 92px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--line-strong);
  background: var(--field-bg);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.08em;
  color: var(--ink-soft);
  background: var(--surface-2);
}

.hsl {
  display: grid;
  grid-template-columns: 46px minmax(0, 1fr) 34px;
  align-items: center;
  gap: 12px;

  &__cap {
    font-size: 8px;
    color: var(--faint);
  }

  &__val {
    font-size: 9px;
    color: var(--muted);
    text-align: right;
  }
}

.range {
  -webkit-appearance: none;
  width: 230px;
  height: 14px;
  background: transparent;
  cursor: pointer;

  &::-webkit-slider-runnable-track {
    height: 1px;
    background: var(--line-strong);
  }

  &::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 4px;
    height: 14px;
    background: var(--ink);
    margin-top: -7px;
  }

  &__cap {
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--faint);
  }

  &__value {
    width: 40px;
    text-align: right;
    font-size: 9px;
    color: var(--muted);
  }
}

.hsl .range {
  width: 100%;
}

.path {
  flex: 1;
  min-width: 0;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.04em;
  color: var(--muted);
  text-align: right;
}

.hb-btn--danger {
  border-color: var(--danger);
  color: var(--danger);

  &:hover {
    background: var(--danger);
    border-color: var(--danger);
    color: var(--paper);
  }
}

.keys {
  padding: 6px 0 12px;
  max-height: 2000px;

  &__row {
    display: flex;
    justify-content: space-between;
    padding: 7px 0;
    border-bottom: 1px solid var(--line-soft);

    &:last-child {
      border-bottom: 0;
    }
  }

  &__name {
    font-size: 12px;
    color: var(--ink-soft);
  }

  &__combo {
    font-size: 9px;
    color: var(--muted);
  }
}

.about {
  padding: 18px 0 20px;
  max-height: 2000px;

  &__name {
    display: flex;
    align-items: center;
    gap: 10px;
    cursor: pointer;
    user-select: none;
    width: fit-content;
  }

  &__ver {
    cursor: pointer;
    user-select: none;
    width: fit-content;
  }

  &__mark {
    height: 24px;
  }

  &__sub {
    color: var(--muted);
    letter-spacing: 0.2em;
  }

  &__ver {
    margin-top: 2px;
    color: var(--muted);
    font-size: 9px;
  }

  &__text {
    margin-top: 14px;
    max-width: 640px;
    font-size: 12px;
    line-height: 1.9;
    color: var(--ink-soft);
  }

  &__meta {
    margin-top: 18px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  &__item {
    display: grid;
    grid-template-columns: 64px minmax(0, 1fr);
    gap: 12px;
    align-items: baseline;
    font-size: 11px;
    color: var(--muted);

    .hb-mono {
      color: var(--faint);
      font-size: 8px;
    }
  }
}

@media (max-width: 1120px) {
  .settings__layout {
    grid-template-columns: 148px minmax(0, 1fr);
    gap: 26px;
  }

  .range {
    width: 160px;
  }
}

/* ---- 当前账号 / 多账号切换 ---- */
.profile {
  position: relative;
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 16px 20px;
  margin-bottom: 24px;
  border-radius: 4px;
}

.profile__avatar {
  width: 54px;
  height: 54px;
  flex: none;
  border-radius: 50%;
  object-fit: cover;
  background: var(--hover);
}

.profile__guest-icon {
  width: 54px;
  height: 54px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 50%;
  color: var(--muted);
}

.profile__info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.profile__name { font-size: 18px; line-height: 1.1; }

.profile__sign {
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.profile__meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 8px;
  letter-spacing: 0.1em;
  color: var(--faint);

  i { font-style: normal; }
  .is-vip { color: var(--accent); }
}

.profile__actions { position: relative; flex: none; }

.profile__list {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 20;
  width: 224px;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: var(--paper);
  -webkit-backdrop-filter: blur(22px) saturate(160%);
  backdrop-filter: blur(22px) saturate(160%);
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.2);
}

.profile__account {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 6px;
  border-radius: 3px;
  cursor: pointer;
  color: var(--ink-soft);
  transition: background 0.15s, color 0.15s;

  &:hover { background: var(--hover); color: var(--ink); }
  &.is-current { color: var(--accent); }

  img {
    width: 26px;
    height: 26px;
    flex: none;
    border-radius: 50%;
    object-fit: cover;
  }
}

.profile__account-name { flex: 1; min-width: 0; font-size: 11px; }

.profile__account-del {
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--faint);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;

  &:hover { background: var(--hover); color: var(--ink); }
}

.profile__add {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  margin-top: 5px;
  padding: 7px 0 4px;
  border: 0;
  border-top: 1px solid var(--line);
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 10px;
  cursor: pointer;

  &:hover { color: var(--accent); }
}

.profile-fade-enter-active,
.profile-fade-leave-active {
  transition: opacity 0.18s, filter 0.18s, transform 0.18s;
}
.profile-fade-enter-from,
.profile-fade-leave-to {
  opacity: 0;
  filter: blur(6px);
  transform: translateY(-4px);
}

/* 连点解锁：隐藏项从上方滑出 */
.secret-enter-active,
.secret-leave-active {
  transition: opacity 0.32s var(--ease), transform 0.32s var(--ease);
}

.secret-enter-from,
.secret-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}
</style>
