<script setup>
import { defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import TitleBar from './components/TitleBar.vue'
import SideNav from './components/SideNav.vue'
import MiniPlayer from './components/MiniPlayer.vue'
import ToastHost from './components/ToastHost.vue'
import SplashScreen from './components/SplashScreen.vue'
import QueuePanel from './components/QueuePanel.vue'
import DownloadPanel from './components/DownloadPanel.vue'
import ShareToPhone from './components/ShareToPhone.vue'
import AddToPlaylistDialog from './components/AddToPlaylistDialog.vue'
import UpdateNotice from './components/UpdateNotice.vue'
import DownloadOrb from './components/DownloadOrb.vue'
import MvPlayer from './components/MvPlayer.vue'
import MvBackdrop from './components/MvBackdrop.vue'
import { useMvStore } from './store/mvStore'

// 全屏播放器带 P3R / Limbus 两个彩蛋 + 视频组件，体积最大；
// 按需加载，首屏只解析主包。挂载后空闲时预取，点开时没有等待。
const NowPlaying = defineAsyncComponent(() => import('./components/NowPlaying.vue'))
import { useUiStore } from './store/uiStore'
import { usePlayerStore } from './store/playerStore'
import { useSettingsStore } from './store/settingsStore'
import { toggle } from './utils/player'
import api from './utils/windowApi'
import { isCreditLine } from './utils/lyric'
import { compareVersion, fetchLatestRelease, fetchReleaseFor, normalizeVersion, pickInstallerAsset, sectionForVersion } from './utils/updates'
import pkg from '../package.json'

const ui = useUiStore()
const mvStore = useMvStore()
const player = usePlayerStore()
const settings = useSettingsStore()
const route = useRoute()

/* ---- 横板 / 竖版切换：先模糊旧布局，换完再模糊进场 ---- */
// 实际渲染的布局放在 uiStore，settings.layout 只作持久化值；
// 两者错开 170ms，才有「糊掉 → 换骨架 → 清晰回来」的两段动画。
ui.layout = settings.layout === 'top' ? 'top' : 'side'
const layoutPhase = ref('')
let layoutOutTimer = 0
let layoutInTimer = 0

watch(
  () => settings.layout,
  (next) => {
    const target = next === 'top' ? 'top' : 'side'
    clearTimeout(layoutOutTimer)
    clearTimeout(layoutInTimer)
    // 动画中途又切回去：取消这次切换，留在当前布局
    if (target === ui.layout) {
      layoutPhase.value = ''
      return
    }
    layoutPhase.value = 'out'
    layoutOutTimer = window.setTimeout(() => {
      ui.layout = target
      layoutPhase.value = 'in'
      layoutInTimer = window.setTimeout(() => {
        layoutPhase.value = ''
      }, 460)
    }, 170)
  }
)

/* ---- 更新提示 ---- */
const currentVersion = normalizeVersion(pkg.version)
const notice = ref(null) // { mode, version, current, body, url }
let updateTimer = 0

function dismissNotice(payload) {
  if (payload && payload.skip && notice.value) {
    // 勾了"下个版本前不再提醒"：把当前最新版记为已跳过
    settings.update({ updateSkipVersion: notice.value.version })
  }
  notice.value = null
}

function goUpdate(payload) {
  const url = notice.value?.url
  if (payload && payload.skip && notice.value) {
    settings.update({ updateSkipVersion: notice.value.version })
  }
  notice.value = null
  if (url) api.openExternal ? api.openExternal(url) : window.open(url, '_blank')
}

// 开发者面板里的「预览更新浮屏」按钮
function previewNotice() {
  notice.value = {
    mode: 'available',
    version: '9.9.9',
    current: currentVersion,
    body: '## 新增：预览标题\n\n- 真实更新时会显示 **这个版本** 的更新内容\n- 勾选下方选项可跳过到这个版本之前\n- 想关闭直接点 `取消`\n\n## 修复\n\n- 示例条目：编号与实际 release 正文一致即可',
    url: 'https://github.com/Cudny10D/Electron_Music/releases',
    asset: { name: 'Electron Music Setup 9.9.9.exe', url: '', size: 94 * 1024 * 1024 }
  }
}

function installDownloaded(file) {
  api.installUpdate?.(file)
  notice.value = null
}

async function checkUpdateOnStart() {
  // 刚更新完：优先展示"这个版本改了什么"
  const seen = normalizeVersion(settings.lastSeenVersion)
  const jumped = seen ? compareVersion(currentVersion, seen) : 0
  if (seen && jumped > 0) {
    settings.update({ lastSeenVersion: currentVersion })
    try {
      const rel = await fetchReleaseFor(currentVersion)
      notice.value = {
        mode: 'updated',
        version: currentVersion,
        current: currentVersion,
        // 更新后优先展示该版本自己的说明；取不到再退回 latest 正文
        body: sectionForVersion(rel.body, currentVersion) || rel.body || '',
        url: rel.url
      }
      return
    } catch (err) {
      notice.value = { mode: 'updated', version: currentVersion, current: currentVersion, body: '', url: '' }
      return
    }
  }
  if (!seen) settings.update({ lastSeenVersion: currentVersion })

  try {
    const rel = await fetchLatestRelease()
    if (compareVersion(rel.version, currentVersion) <= 0) return
    // 勾过"下个版本前不再提醒"：只有比记录版本更高才继续提醒
    const skip = normalizeVersion(settings.updateSkipVersion)
    if (skip && compareVersion(rel.version, skip) <= 0) return
    notice.value = {
      mode: 'available',
      version: rel.version,
      current: currentVersion,
      body: sectionForVersion(rel.body, rel.version),
      url: rel.url,
      asset: pickInstallerAsset(rel)
    }
  } catch (err) {
    // 网络不通就安静跳过，不打扰
  }
}
const bodyRef = ref(null)
let bounceTimer = 0
let lastBounceAt = 0
let bounceEl = null

// 取滚轮所在的可滚动容器：优先页面内部列表（云盘文件列表、我的音乐资料库等），
// 否则回退到主滚动区 .body，这样几乎每个页面底部的滚动都能回弹。
function pageScroller(target) {
  const root = bodyRef.value
  if (!root) return null
  let el = target instanceof Element ? target : target?.parentElement
  while (el && el !== root) {
    const style = getComputedStyle(el)
    if (
      /(auto|scroll)/.test(style.overflowY) &&
      el.scrollHeight > el.clientHeight + 1
    ) {
      return el
    }
    el = el.parentElement
  }
  return root
}

// 滚轮已经到页面底部还在继续往下滚：让滚动内容轻轻拉起再回弹。
function onBodyWheel(event) {
  const root = bodyRef.value
  if (!root || event.deltaY <= 0) return
  const el = pageScroller(event.target)
  if (!el) return
  if (el.scrollTop + el.clientHeight < el.scrollHeight - 1) return
  const now = performance.now()
  if (now - lastBounceAt < 560) return
  lastBounceAt = now
  if (bounceEl && bounceEl !== el) bounceEl.classList.remove('hb-bottom-bounce')
  el.classList.remove('hb-bottom-bounce')
  // 强制重排，连续触发时也能重新起动画
  void el.offsetWidth
  el.classList.add('hb-bottom-bounce')
  bounceEl = el
  clearTimeout(bounceTimer)
  bounceTimer = window.setTimeout(() => {
    if (bounceEl) bounceEl.classList.remove('hb-bottom-bounce')
    bounceEl = null
    bounceTimer = 0
  }, 620)
}

/* ---- 桌面歌词：把播放状态推给独立浮窗 ---- */
let lyricTimer = null
function pushDesktopLyric() {
  const song = player.currentSong
  const lines = player.lyricLines || []
  // 过滤掉制作人员行再推，保持与全屏播放器一致
  const shown = settings.hideCredits ? lines.filter((l) => !isCreditLine(l.text)) : lines
  // 过滤后索引会偏移：用原当前行的时间反算过滤后的索引
  const activeTime = lines[player.lyricIndex]?.time
  let index = -1
  if (activeTime != null) {
    index = shown.findIndex((l) => l.time === activeTime)
  }
  api.updateDesktopLyric({
    songName: song ? `${song.name}${song.ar?.length ? ' · ' + song.ar.map((a) => a.name).join('/') : ''}` : '',
    lines: shown.map((l) => ({ text: l.text, time: l.time })),
    index,
    // 桌面歌词外观（设置 → 歌词）
    style: {
      fontFamily: settings.dlFont,
      size: settings.dlSize,
      bold: settings.dlWeight === 'bold',
      outline: settings.dlOutline,
      layout: settings.dlLayout,
      align: settings.dlAlign,
      playedColor: settings.dlPlayedColor,
      idleColor: settings.dlIdleColor
    },
    light: document.documentElement.dataset.theme !== 'dark'
  })
}
function scheduleLyricPush() {
  clearTimeout(lyricTimer)
  lyricTimer = setTimeout(pushDesktopLyric, 60)
}
watch(
  () => [player.currentSong?.id, player.lyricLines, player.lyricIndex, settings.hideCredits, settings.theme],
  scheduleLyricPush,
  { deep: false, immediate: true }
)
api.onDesktopLyricRequestState && api.onDesktopLyricRequestState(pushDesktopLyric)

// 滚动复位放在新页面入场前：离场动画还在播时不要突然跳回顶部
function resetScroll() {
  if (bounceEl) bounceEl.classList.remove('hb-bottom-bounce')
  bounceEl = null
  if (bodyRef.value) {
    bodyRef.value.scrollTop = 0
    bodyRef.value.classList.remove('hb-bottom-bounce')
  }
  clearTimeout(bounceTimer)
  bounceTimer = 0
}

// 全屏播放器 / 右侧浮层 / MV / 对话框打开时取消顶栏拖拽区。
// Electron 的 -webkit-app-region: drag 按元素矩形计算，不受 z-index 影响：
// 顶栏那条 64px 的空白/间隙会盖在顶层浮层上面，把关闭按钮和顶部内容点击吃掉。
watch(
  () => [ui.nowPlayingOpen, ui.queueOpen, ui.downloadsOpen, !!mvStore.open, !!ui.addToPlaylistSong],
  ([np, queue, downloads, mv, playlist]) =>
    document.documentElement.classList.toggle('np-open', !!(np || queue || downloads || mv || playlist)),
  { immediate: true }
)

function onKeydown(event) {
  if (event.key === 'Escape') {
    // P3R 彩蛋设置自己处理 ESC（先回上一级，再退出设置），
    // 这里不能直接关掉全屏播放器，否则设置页会停在上一帧。
    if (document.querySelector('.p3__settings')) return
    // 全局弹窗优先级最高，避免按 Esc 时把背后的抽屉一起关掉
    if (ui.addToPlaylistSong) ui.closeAddToPlaylist()
    else if (ui.downloadsOpen) ui.toggleDownloads(false)
    else if (ui.queueOpen) ui.toggleQueue(false)
    else if (ui.nowPlayingOpen) ui.toggleNowPlaying(false)
    return
  }

  const tag = document.activeElement?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return

  if (event.code === 'Space') {
    event.preventDefault()
    toggle()
  }
}

onMounted(() => {
  if (bodyRef.value) bodyRef.value.addEventListener('wheel', onBodyWheel, { passive: true })
  window.addEventListener('em:preview-update', previewNotice)
  window.addEventListener('keydown', onKeydown)
  // 启动 2.5s 后自动查一次更新（不阻塞首屏、失败静默）
  clearTimeout(updateTimer)
  updateTimer = window.setTimeout(checkUpdateOnStart, 2500)

  // 首屏渲染完的空闲时间预取全屏播放器分块（P3R / Limbus），
  // 点击播放时直接命中缓存，不把彩蛋的解析成本压到启动阶段。
  const prefetchNowPlaying = () => import('./components/NowPlaying.vue').catch(() => {})
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(prefetchNowPlaying, { timeout: 3000 })
  } else {
    window.setTimeout(prefetchNowPlaying, 1500)
  }
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  if (bodyRef.value) bodyRef.value.removeEventListener('wheel', onBodyWheel)
  clearTimeout(bounceTimer)
  clearTimeout(layoutOutTimer)
  clearTimeout(layoutInTimer)
})
</script>

<template>
  <div class="shell" :class="ui.layout === 'side' ? 'shell--side' : 'shell--top'">
    <SideNav v-if="ui.layout === 'side'" />

    <div class="shell__main">
      <TitleBar />

      <main ref="bodyRef" class="body hb-scroll">
    <RouterView v-slot="{ Component }">
      <!-- key 用 path 而不是 fullPath：只换 query（例如「我的音乐」切板块、
           搜索页换关键词）时不该触发整页上移 + 模糊过渡，组件内部自己处理局部动画。
           path 变了（换页面 / 换详情 id）仍走完整的 page 过渡。 -->
      <Transition name="page" mode="out-in" @before-enter="resetScroll">
        <component :is="Component" :key="route.path" />
      </Transition>
        </RouterView>
      </main>
    </div>
  </div>

  <!-- 布局切换：整窗盖一层毛玻璃，先把旧布局糊掉，换完骨架再淡出。
       不直接 filter 外壳（Chromium 在整页 filter + backdrop 上会卡死渲染进程），
       用 backdrop-filter 叠层做同样的观感。 -->
  <div
    class="layout-veil"
    :class="{
      'is-active': layoutPhase === 'out',
      'is-revealing': layoutPhase === 'in'
    }"
  />

  <MiniPlayer />

  <Transition name="np">
    <NowPlaying v-if="ui.nowPlayingOpen" />
  </Transition>

  <Transition name="drawer-right">
    <QueuePanel v-if="ui.queueOpen" />
  </Transition>

  <Transition name="drawer-right">
    <DownloadPanel v-if="ui.downloadsOpen" />
  </Transition>

  <Transition name="dlg">
    <AddToPlaylistDialog
      v-if="ui.addToPlaylistSong"
      :song="ui.addToPlaylistSong"
      @close="ui.closeAddToPlaylist()"
    />
  </Transition>

  <ToastHost />
  <DownloadOrb />
  <MvBackdrop />
  <MvPlayer />
  <UpdateNotice
    v-if="notice"
    :mode="notice.mode"
    :version="notice.version"
    :current="notice.current"
    :body="notice.body"
    :url="notice.url"
    :asset="notice.asset || null"
    @close="dismissNotice"
    @update="goUpdate"
    @install="installDownloaded"
  />
  <SplashScreen />
  <ShareToPhone />
</template>

<style scoped>
/* 顶部导航布局：外壳不显示侧栏，顶栏 fixed，内容让出上下边距 */
.shell--top .body {
  padding-top: var(--titlebar);
  padding-bottom: var(--player);
}

/* 浮窗改为浮在右侧内容区内部：shell 不再预留整条底带。
   两侧布局都用 body 的底部内边距让最后一行能滚到浮窗上方，但内容区本身
   可以直接画到窗口底部，不会被裁掉一整行。 */
.shell--side .body {
  padding-bottom: var(--player);
}

.shell--top :deep(.titlebar) {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 40;
}

.shell {
  display: flex;
  height: 100vh;
  overflow: hidden;
  padding-bottom: 0;
}

/* 布局切换的毛玻璃层：盖住整窗，切换瞬间把旧画面糊掉，
   换完骨架后再淡出（避免直接给 .shell 加 filter 导致的渲染进程卡死）。 */
.layout-veil {
  position: fixed;
  inset: 0;
  z-index: 55;
  pointer-events: none;
  opacity: 0;
  background: rgba(239, 237, 232, 0.22);
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
  transition: opacity 0.16s var(--ease);
}

.layout-veil.is-active {
  opacity: 1;
  -webkit-backdrop-filter: blur(13px) saturate(0.9);
  backdrop-filter: blur(13px) saturate(0.9);
  transition: opacity 0.17s var(--ease);
}

.layout-veil.is-revealing {
  opacity: 0;
  -webkit-backdrop-filter: blur(13px) saturate(0.9);
  backdrop-filter: blur(13px) saturate(0.9);
  transition: opacity 0.4s cubic-bezier(0.16, 1, 0.3, 1);
}

html[data-theme='dark'] .layout-veil {
  background: rgba(20, 20, 16, 0.28);
}

.shell__main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  position: relative;
  /* 顶栏在文档流内；底栏 fixed，只在 shell 上留出高度 */
  padding-bottom: 0;
}
</style>
