<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import TitleBar from './components/TitleBar.vue'
import MiniPlayer from './components/MiniPlayer.vue'
import NowPlaying from './components/NowPlaying.vue'
import QueuePanel from './components/QueuePanel.vue'
import DownloadPanel from './components/DownloadPanel.vue'
import ToastHost from './components/ToastHost.vue'
import UpdateNotice from './components/UpdateNotice.vue'
import AddToPlaylistDialog from './components/AddToPlaylistDialog.vue'
import { useUiStore } from './store/uiStore'
import { usePlayerStore } from './store/playerStore'
import { useSettingsStore } from './store/settingsStore'
import { toggle } from './utils/player'
import api from './utils/windowApi'
import { isCreditLine } from './utils/lyric'
import { compareVersion, fetchLatestRelease, fetchReleaseFor, normalizeVersion, pickInstallerAsset, sectionForVersion } from './utils/updates'
import pkg from '../package.json'

const ui = useUiStore()
const player = usePlayerStore()
const settings = useSettingsStore()
const route = useRoute()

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
  { deep: false }
)
api.onDesktopLyricRequestState && api.onDesktopLyricRequestState(pushDesktopLyric)

// 滚动复位放在新页面入场前：离场动画还在播时不要突然跳回顶部
function resetScroll() {
  if (bodyRef.value) bodyRef.value.scrollTop = 0
}

// 全屏播放器打开时取消顶栏拖拽区。
// Electron 的 -webkit-app-region: drag 按元素矩形计算，不受 z-index 影响：
// 顶栏那条 64px 的空白/间隙会盖在播放器上面，把「退出」和歌词/翻译开关的点击吃掉。
watch(
  () => ui.nowPlayingOpen,
  (open) => document.documentElement.classList.toggle('np-open', open),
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
  window.addEventListener('em:preview-update', previewNotice)
  window.addEventListener('keydown', onKeydown)
  // 启动 2.5s 后自动查一次更新（不阻塞首屏、失败静默）
  clearTimeout(updateTimer)
  updateTimer = window.setTimeout(checkUpdateOnStart, 2500)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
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

  <MiniPlayer />

  <Transition name="np">
    <NowPlaying v-if="ui.nowPlayingOpen" />
  </Transition>

  <Transition name="fade">
    <QueuePanel v-if="ui.queueOpen" />
  </Transition>

  <Transition name="fade">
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
</template>

<style scoped>
.body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  position: relative;
  /* 顶栏 / 底栏是 fixed 的，内容从它们下面穿过，靠这里留出可视区 */
  padding-top: var(--titlebar);
  padding-bottom: var(--player);
}
</style>
