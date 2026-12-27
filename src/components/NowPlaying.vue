<script setup>
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onBeforeUpdate,
  onMounted,
  onUpdated,
  ref,
  watch
} from 'vue'
import { useRouter } from 'vue-router'
import api from '../utils/windowApi'
import { usePlayerStore } from '../store/playerStore'
import { useUiStore } from '../store/uiStore'
import { useMvStore } from '../store/mvStore'
import { useSettingsStore } from '../store/settingsStore'
import { cyclePlayMode, isLiked, next, playList, prev, seek, setVolume, toggle, toggleLike } from '../utils/player'
import { formatTime } from '../utils/format'
import { findLyricIndex, isCreditLine } from '../utils/lyric'
import { downloadSong } from '../utils/download'
import { COMMENT_TYPE } from '../api/comment'
import { getSimiSong } from '../api/song'
import Icon from './Icon.vue'
import PlayerProgress from './PlayerProgress.vue'
import CommentPanel from './CommentPanel.vue'
import LimbusLyrics from './LimbusLyrics.vue'
import P3rPlayer from './P3rPlayer.vue'

const player = usePlayerStore()
const ui = useUiStore()
const mvStore = useMvStore()
const settings = useSettingsStore()
const router = useRouter()

const lyricRef = ref(null)

/** 用「相似歌曲」重建队列：把当前歌放在第一位，后面接推荐 */
async function playSimi() {
  const id = song.value?.id
  if (!id) return ui.toast('这首歌没有可用的网易云 ID', 'error')
  try {
    const res = await getSimiSong(id)
    const list = (res?.songs || []).filter((item) => item && item.id)
    if (!list.length) return ui.toast('没有找到相似歌曲')
    playList([song.value, ...list], 0, { name: '相似歌曲', type: 'simi' })
    ui.toast(`已用 ${list.length} 首相似歌曲建立队列`)
  } catch (err) {
    ui.toast('获取相似歌曲失败', 'error')
  }
}

/** 当前行到这一行的距离，用来做 Apple Music 那种「越远越糊」 */
function lineDepth(index) {
  const d = Math.abs(index - (activeIndex.value ?? 0))
  return { '--d': Math.min(d, 8) }
}
// 整页容器 / 舞台：切换歌词布局时做 FLIP 与模糊收敛
const npRef = ref(null)
const bodyRef = ref(null)
// 关闭歌词时进入单栏布局；此时标题要移到控制区上方（参考 Mass）
const singleLayout = computed(() => !settings.showLyric)
// 评论区从右侧滑出，作为侧边栏，不再占用歌词位置
const commentsOpen = ref(false)
// 顶栏的窗口拖动区在 Electron 里按几何矩形计算、不受 z-index 影响；
// 评论抽屉/MV/队列等浮层盖在顶栏上时，必须临时关闭拖动区，否则浮层的关闭按钮会被当成拖拽。
const overlayOpen = computed(() =>
  commentsOpen.value ||
  !!mvStore.open ||
  !!ui.queueOpen ||
  !!ui.downloadsOpen ||
  !!ui.addToPlaylistSong ||
  !!ui.phoneShare
)
// 首次进入的 Hydrogen 式分阶段入场动画
const booting = ref(true)
const npScale = ref(1)
let bootTimer = 0
// 右上角「更多」折叠菜单：随机推荐 / 扫码分享
const moreOpen = ref(false)
function runMore(action) {
  moreOpen.value = false
  if (action === 'simi') playSimi()
  else if (action === 'share' && song.value?.id) {
    ui.openPhoneShare({ type: 'song', id: song.value.id, name: song.value.name, sub: artists.value })
  }
}
function onDocPointerDown(event) {
  if (moreOpen.value && !event.target?.closest?.('.np__fold-wrap')) moreOpen.value = false
  if (commentsOpen.value && !event.target?.closest?.('.np__comment-drawer, .np__comment-toggle')) {
    commentsOpen.value = false
  }
}

const song = computed(() => player.currentSong)
// 只有在线歌曲（网易云 id）才有评论；本地歌曲没有 threadId
const commentTarget = computed(() => {
  // 下载到本地的歌带 neteaseId（下载时登记的网易云 songId），
  // 本地播放时也能看这首歌的评论区。
  const id = song.value?.local
    ? (song.value?.neteaseId || song.value?.songId)
    : song.value?.id
  if (!id) return null
  return { type: COMMENT_TYPE.SONG, id }
})

const albumId = computed(() => song.value?.al?.id || song.value?.album?.id || null)
function openAlbum() {
  const id = albumId.value
  if (!id) return
  ui.toggleNowPlaying(false)
  router.push({ name: 'album', params: { id } })
}

function openMv() {
  if (!song.value) return
  mvStore.openMv({ id: song.value.mv || null, name: song.value.name })
}
const cover = computed(() => song.value?.al?.picUrl || '')
// 彩蛋：Mili（网易云 artist id 339594，或下载到本地后只剩名字）
const isMili = computed(() => {
  const list = song.value?.ar || []
  return list.some((a) => a.id === 339594 || /^mili$/i.test((a.name || '').trim()))
})
// P3R 彩蛋：Color Your Night / It's Going Down Now / Mass Destruction -Reload-
// 三首 P3R 原声整页换成 Persona 3 Reload 风格（蓝色水波视频 + 粗斜体菜单）
const P3R_IDS = new Set([2123807718, 2123802242, 2123802233])
const P3R_TITLES = [/^color your night$/i, /^it's going down now$/i, /^mass destruction/i]
const isP3r = computed(() => {
  // 在线是 id，下载到本地后只剩 neteaseId / songId
  const id = Number(song.value?.neteaseId || song.value?.songId || song.value?.id)
  if (P3R_IDS.has(id)) return true
  const title = (song.value?.name || '').trim()
  return P3R_TITLES.some((re) => re.test(title))
})

// 两套彩蛋的优先级：
//   1. Mili 的歌永远走 Limbus，P3R 三首原声永远走 P3R；
//   2. 只开 Mili 开关：所有非 P3R 歌强制 Limbus；
//   3. 只开 P3R 开关：所有歌默认 P3R；
//   4. 两个开关同时打开：默认全部 P3R，只有 Mili 的歌切到 Limbus。
//      即「默认 P3R，Mili 优先」，两个开关不会互相吞掉，
//      也不会像以前那样把普通歌全部变成 Mili。
const showLimbus = computed(
  () => isMili.value || (settings.forceMili && !settings.forceP3r && !isP3r.value)
)
const showP3r = computed(
  () =>
    !showLimbus.value &&
    (isP3r.value || settings.forceP3r)
)
const artistList = computed(() => song.value?.ar || [])
const artists = computed(() => artistList.value.map((a) => a.name).join(' / '))
// A / B / C 各自带自己的 id：点击哪一位就跳哪一位，而不是统一跳第一个
const artistLinks = computed(() =>
  artistList.value.map((a) => ({
    name: a.name || '',
    id: a.id && !song.value?.local ? a.id : null
  }))
)
const hasArtistLink = computed(() => artistLinks.value.some((a) => a.id))
function goArtist(id) {
  if (!id) return
  ui.toggleNowPlaying(false)
  router.push(`/artist/${id}`)
}
// 制作人员信息（作词/作曲/编曲…）可在设置里隐藏
const lines = computed(() =>
  settings.hideCredits
    ? player.lyricLines.filter((line) => !isCreditLine(line.text))
    : player.lyricLines
)

// 过滤后索引会变，用时间反算当前行
const activeIndex = computed(() => findLyricIndex(lines.value, player.progress))

// 间奏等待：下一句歌词还很远时，在当前行后显示「MUSIC INTERLUDE」与倒计时。
// 阈值对应设置里的「间奏等待时间」（默认 13s，与 Hydrogen Music 一致）。
const interludeAfter = computed(() => {
  const idx = activeIndex.value
  if (idx < 0 || idx >= lines.value.length - 1) return -1
  const current = lines.value[idx]
  const next = lines.value[idx + 1]
  const threshold = Math.max(1, Number(settings.lyricInterlude) || 13)
  // 用「当前行到下一行的总间隔」判断是否算长间奏；不能用剩余时间，
  // 否则倒计时从 14 掉到 13（低于阈值）时提示会突然消失。
  return next.time - current.time >= threshold ? idx : -1
})
const interludeRemaining = computed(() => {
  const idx = interludeAfter.value
  if (idx < 0) return 0
  const next = lines.value[idx + 1]
  return next ? Math.max(0, Math.ceil(next.time - player.progress)) : 0
})

const MODE_ICONS = ['mode-sequential', 'mode-loop', 'mode-one', 'mode-shuffle']
const MODE_NAMES = ['顺序播放', '列表循环', '单曲循环', '随机播放']

function toggleOption(key) {
  settings.update({ [key]: !settings[key] })
}

// 右栏内容（歌词/评论）的进出节奏：
// 关闭时先让内容模糊退场，再切布局；打开时先让控件/封面动，内容延迟浮现。
// 所有过渡都能被下一次点击打断：取消退场会从当前透明度淡回来，
// 而不是把点击吞掉、等 180ms 走完再说。
const rightLeaving = ref(false)
const rightEntering = ref(false)
const rightReturning = ref(false)
let rightTimer = 0
let enterToken = 0

// 关闭/打开歌词时先收起左侧的标题与控件；等白框与封面飞到位后再滑入。
// 若中途反向打断，立即恢复，避免控件长时间不可见。
const leftControlsHidden = ref(false)
let leftRevealTimer = 0
let leftRevealToken = 0

function stopLeftReveal() {
  clearTimeout(leftRevealTimer)
  leftRevealTimer = 0
  leftRevealToken++
}

function hideLeftControls() {
  stopLeftReveal()
  if (settings.lowPerformance) {
    leftControlsHidden.value = false
    return
  }
  leftControlsHidden.value = true
}

function showLeftControlsNow() {
  stopLeftReveal()
  leftControlsHidden.value = false
}

function revealLeftControlsAfter(delay = 480) {
  if (settings.lowPerformance) {
    leftControlsHidden.value = false
    return
  }
  const token = ++leftRevealToken
  clearTimeout(leftRevealTimer)
  leftRevealTimer = setTimeout(() => {
    if (token !== leftRevealToken) return
    leftRevealTimer = 0
    leftControlsHidden.value = false
  }, delay)
}

function playRightEnter() {
  const token = ++enterToken
  rightEntering.value = true
  rightReturning.value = false
  nextTick(() => {
    // 双 rAF：先让 is-entering 的初始态落到一帧，再移除触发过渡
    requestAnimationFrame(() => {
      if (token !== enterToken) return
      requestAnimationFrame(() => {
        if (token === enterToken) rightEntering.value = false
      })
    })
  })
}

function clearRightTimer() {
  clearTimeout(rightTimer)
  rightTimer = 0
}

// 打断进行中的退场：resume=true 让当前内容从当前透明度淡回来，
// 跳过重新进入的 260ms 延迟；resume=false 表示马上要换成别的内容。
function cancelRightTransition(resume) {
  clearRightTimer()
  enterToken++
  rightEntering.value = false
  const wasLeaving = rightLeaving.value
  rightLeaving.value = false
  if (resume && wasLeaving) {
    rightReturning.value = true
    rightTimer = setTimeout(() => {
      rightTimer = 0
      rightReturning.value = false
    }, 240)
  }
}

// T：开关歌词
// 关闭：歌词淡出 + 收起控件 → 白框外框带着封面拉伸到中间 → 标题/进度/控件滑入。
// 打开：反向运行同一套动作，最后歌词延迟浮现。
function toggleLyric() {
  // 歌词切换优先于入场动画：取消还没播放完的入场阶段，避免两段动画抢 opacity/transform
  if (booting.value) {
    booting.value = false
    clearTimeout(bootTimer)
  }
  // 正在关闭歌词时再点 = 取消关闭，歌词与控件都淡回来
  if (rightLeaving.value) {
    if (settings.showLyric) {
      cancelRightTransition(true)
      showLeftControlsNow()
    }
    return
  }

  if (settings.showLyric) {
    rightReturning.value = false
    rightLeaving.value = true
    hideLeftControls()
    rightTimer = setTimeout(() => {
      rightTimer = 0
      rightLeaving.value = false
      settings.update({ showLyric: false })
      revealLeftControlsAfter(480)
    }, 180)
    return
  }

  hideLeftControls()
  settings.update({ showLyric: true })
  playRightEnter()
  revealLeftControlsAfter(480)
}

// 评论气泡：打开/关闭右侧评论侧栏（不动歌词区）
function toggleComment() {
  if (!commentTarget.value) return
  commentsOpen.value = !commentsOpen.value
}

let lyricRaf = 0

function stopLyricScroll() {
  if (lyricRaf) cancelAnimationFrame(lyricRaf)
  lyricRaf = 0
}

// 自己用 rAF 滚，不用 behavior:'smooth'：
// 原生平滑滚动在每行重新触发时会打断自己，看起来一顿一顿的。
// 曲线是三次缓出（起步快、收尾轻），时长随距离增长，最多 680ms。
function scrollLyricTo(box, target) {
  stopLyricScroll()
  const from = box.scrollTop
  const delta = target - from
  if (Math.abs(delta) < 0.5) return

  const duration = Math.min(680, 260 + Math.abs(delta) * 1.1)
  const start = performance.now()
  const ease = (t) => 1 - Math.pow(1 - t, 3)

  const step = (now) => {
    const t = Math.min(1, (now - start) / duration)
    box.scrollTop = from + delta * ease(t)
    lyricRaf = t < 1 ? requestAnimationFrame(step) : 0
  }
  lyricRaf = requestAnimationFrame(step)
}

async function centerActive(index, smooth = true) {
  await nextTick()
  const box = lyricRef.value
  if (!box || index < 0) return
  const line = box.querySelectorAll('.line')[index]
  if (!line) return
  const target = Math.max(0, line.offsetTop - box.clientHeight / 2 + line.clientHeight / 2)
  if (!smooth) {
    stopLyricScroll()
    box.scrollTop = target
    return
  }
  scrollLyricTo(box, target)
}

// 歌词是异步到达的：切歌先清空（0 行），网络返回后一次性填入几十行。
// 用「行数从 0 变成正数」这个确定性信号判断歌词刚出现，做瞬时定位——
// 绝不能靠时间窗口：歌词到达时间取决于网络，固定毫秒盖不住，一旦过期
// 就会启动最长 680ms 的平滑滚动，在歌词 DOM 突变的那一刻表现为「抖一下」。
let prevLineCount = lines.value.length
watch([activeIndex, () => lines.value.length], ([index, count]) => {
  const lyricJustArrived = prevLineCount === 0 && count > 0
  prevLineCount = count
  centerActive(index, !lyricJustArrived)
})

/* ---- 歌词开关：两套布局之间的「飞位 + 虚化对焦」转场 ----
   grid 位置变化没有可动画的 CSS 属性，所以用 FLIP：
   更新前记录封面/面板的 rect，更新后反推位移/缩放，再归零。
   动画进行中再次点击时，先取消旧动画、按当前视觉位置重新起一段，
   因此可以随时反向打断，既不会排队，也不会跳一下。 */
const MORPH_SELECTOR = '.np__frame, .np__cover'
let flipSnapshot = null
let flipAnimations = []
let flipToken = 0
// 布局键：歌词开关会改变封面与控制的位置
let lastLayoutKey = `${settings.showLyric}`

onBeforeUpdate(() => {
  const key = `${settings.showLyric}`
  if (key === lastLayoutKey) return
  lastLayoutKey = key
  const root = npRef.value
  if (!root) return
  flipSnapshot = Array.from(root.querySelectorAll(MORPH_SELECTOR)).map((el) => ({
    el,
    rect: el.getBoundingClientRect()
  }))
})

onUpdated(() => {
  if (!flipSnapshot) return
  const snapshot = flipSnapshot
  flipSnapshot = null
  // 低性能模式全局禁用动画与滤镜，直接落位
  if (settings.lowPerformance) return

  // 打断上一段 FLIP：先取消旧动画、清掉 will-change。
  for (const anim of flipAnimations) {
    try {
      anim.cancel()
    } catch {}
  }
  flipAnimations = []
  const token = ++flipToken
  if (npRef.value) {
    for (const el of npRef.value.querySelectorAll(MORPH_SELECTOR)) {
      el.style.willChange = ''
    }
  }

  const EASE = 'cubic-bezier(0.33, 1, 0.68, 1)'

  // 动画期间临时放开左栏裁剪
  const left = npRef.value?.querySelector('.np__left')
  if (left) {
    left.classList.add('is-flipping')
    setTimeout(() => left.classList.remove('is-flipping'), 720)
  }

  for (const { el, rect } of snapshot) {
    if (!el.isConnected) continue
    const after = el.getBoundingClientRect()
    const dx = rect.left - after.left
    const dy = rect.top - after.top
    const sx = after.width ? rect.width / after.width : 1
    const sy = after.height ? rect.height / after.height : 1
    if (
      Math.abs(dx) < 0.5 &&
      Math.abs(dy) < 0.5 &&
      Math.abs(sx - 1) < 0.001 &&
      Math.abs(sy - 1) < 0.001
    ) {
      continue
    }
    // 白色矩形外框与封面用同一段 460ms 的移动/拉伸，封面始终跟着外框走。
    // 标题/进度/控件在动画结束后再由 is-controls-hidden 解除滑入。
    el.style.willChange = 'transform'
    const frames = [
      {
        transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
        transformOrigin: 'top left'
      },
      { transform: 'translate3d(0, 0, 0) scale(1, 1)', transformOrigin: 'top left' }
    ]
    const anim = el.animate(frames, {
      duration: 460,
      easing: EASE,
      fill: 'backwards'
    })
    flipAnimations.push(anim)
    anim.finished
      .then(() => {
        if (token === flipToken) el.style.willChange = ''
      })
      .catch(() => {})
  }
})

onMounted(() => {
  updatePlayerScale()
  // 从底栏浮窗的「评论」按钮进入时，打开后直接展开评论侧栏
  if (ui.consumeNowPlayingCommentRequest()) commentsOpen.value = true
  // 中途打开播放页时，先把当前行摆到中间，不要从第一行开始
  if (activeIndex.value >= 0) centerActive(activeIndex.value, false)
  window.addEventListener('resize', onResize)
  document.addEventListener('pointerdown', onDocPointerDown)
  bootTimer = setTimeout(() => {
    booting.value = false
  }, 1400)
})

onBeforeUnmount(() => {
  clearRightTimer()
  stopLeftReveal()
  clearTimeout(bootTimer)
  window.removeEventListener('resize', onResize)
  document.removeEventListener('pointerdown', onDocPointerDown)
  stopLyricScroll()
})

let resizeTimer = null
// 全播放器统一缩放：750px 高为基准，白色外框/封面/控件/标题/歌词都用 --np-scale。
// 这样窗口变化时所有元素的相对比例保持不变，而不只是按钮。
function updatePlayerScale() {
  const h = window.innerHeight || 750
  const next = Math.min(3, Math.max(0.9, h / 750))
  npScale.value = Math.round(next * 1000) / 1000
}
function onResize() {
  updatePlayerScale()
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => centerActive(activeIndex.value, false), 160)
}

// 切歌时只重置歌词状态。这里不要再往左栏/歌词区挂 animation class：
// 左栏的进场 animation 已移除，布局切换动画统一交给 FLIP；
// 切歌的模糊感由背景 .npbg 与封面 .coverfade 的 transition 提供即可。
watch(
  () => song.value?.id,
  () => {
    stopLyricScroll()
    player.lyricIndex = -1
    if (lyricRef.value) lyricRef.value.scrollTop = 0
    moreOpen.value = false
    commentsOpen.value = false
  }
)

watch(commentTarget, (target) => {
  if (!target) commentsOpen.value = false
})

watch([showLimbus, showP3r], ([limbus, p3r]) => {
  if (limbus || p3r) commentsOpen.value = false
})

// 操作条在白色外框右侧（绝对定位），不能只靠 `.np__left:hover`：
// 指针从左栏跨过外框与操作条之间的空隙时 :hover 会断掉，按钮就点不到。
// 这里按真实 rect 判断指针是否在左栏 / 外框间隙 / 操作条上，跨区时保持显示。
const sideOpen = ref(false)
function setSideOpen(value) {
  if (sideOpen.value !== value) sideOpen.value = value
}
function onNpMove(event) {
  if (leftControlsHidden.value) {
    setSideOpen(false)
    return
  }
  const root = npRef.value
  if (!root) return
  const leftEl = root.querySelector('.np__left')
  const sideEl = root.querySelector('.np__side')
  if (!leftEl || !sideEl) return
  const lr = leftEl.getBoundingClientRect()
  const sr = sideEl.getBoundingClientRect()
  const x = event.clientX
  const y = event.clientY
  const inLeft = x >= lr.left && x <= lr.right && y >= lr.top && y <= lr.bottom
  const inSide = x >= sr.left - 6 && x <= sr.right + 6 && y >= sr.top - 6 && y <= sr.bottom + 6
  const inGap = x >= lr.right && x <= sr.left && y >= Math.min(lr.top, sr.top) && y <= Math.max(lr.bottom, sr.bottom)
  setSideOpen(inLeft || inSide || inGap)
}
function onNpLeave() {
  setSideOpen(false)
}

function onVolume(event) {
  setVolume(Number(event.target.value))
}
</script>

<template>
  <section
    ref="npRef"
    class="np"
    :class="{ 'np--limbus': showLimbus, 'np--p3r': showP3r, 'np--enter': booting, 'is-overlay-open': overlayOpen }"
    :style="{ '--np-scale': npScale }"
    @mousemove="onNpMove"
    @mouseleave="onNpLeave"
  >
    <Transition name="npbg">
      <div
        :key="cover"
        class="np__bg"
        :style="cover ? { backgroundImage: `url(${cover}?param=600y600)` } : null"
      />
    </Transition>
    <div class="np__veil" />

    <header class="np__top">
      <button class="np__exit" title="收起播放器 (Esc)" aria-label="收起全屏播放器" @click="ui.toggleNowPlaying(false)">
        <Icon name="chevron-down" :size="18" />
      </button>

      <div class="np__top-right">
        <div class="np__tools">
          <button
            class="np__tool"
            :class="{ 'is-on': settings.showLyric }"
            title="歌词开关"
            @click="toggleLyric"
          ><span class="np__tool-glyph">词</span></button>
          <button
            class="np__tool"
            :class="{ 'is-on': settings.showTrans }"
            :disabled="!settings.showLyric"
            title="翻译"
            @click="toggleOption('showTrans')"
          ><span class="np__tool-glyph">译</span></button>
          <button
            class="np__tool"
            :class="{ 'is-on': settings.showRoma }"
            :disabled="!settings.showLyric"
            title="罗马音"
            @click="toggleOption('showRoma')"
          ><span class="np__tool-glyph">音</span></button>
          <button
            class="np__tool np__comment-toggle"
            :class="{ 'is-on': commentsOpen }"
            :disabled="!commentTarget"
            :title="commentTarget ? '评论' : '本地歌曲暂无评论'"
            @click="toggleComment"
          ><Icon name="comment" :size="16" /></button>
          <div class="np__fold-wrap">
            <div class="np__fold" :class="{ 'is-open': moreOpen }" :aria-hidden="!moreOpen">
              <button
                class="np__tool np__fold-item"
                title="随机推荐"
                :tabindex="moreOpen ? 0 : -1"
                :disabled="!song?.id"
                @click="runMore('simi')"
              ><Icon name="mode-shuffle" :size="15" /></button>
              <button
                class="np__tool np__fold-item"
                title="扫码分享"
                :tabindex="moreOpen ? 0 : -1"
                :disabled="!song?.id"
                @click="runMore('share')"
              ><Icon name="phone" :size="15" /></button>
            </div>
            <button
              class="np__tool np__fold-toggle"
              :class="{ 'is-on': moreOpen }"
              title="更多操作"
              aria-haspopup="menu"
              :aria-expanded="moreOpen"
              @click="moreOpen = !moreOpen"
            ><Icon name="more" :size="16" /></button>
          </div>
        </div>

        <div class="np__win">
          <button class="np__win-btn" title="最小化" @click="api.windowMin()">
            <Icon name="min" :size="14" />
          </button>
          <button class="np__win-btn" title="最大化" @click="api.windowMax()">
            <Icon name="max" :size="12" />
          </button>
          <button class="np__win-btn np__win-btn--close" title="关闭窗口" @click="api.windowClose()">
            <Icon name="close" :size="14" />
          </button>
        </div>
      </div>
    </header>

    <div
      ref="bodyRef"
      class="np__body"
      :class="{ 'np__body--single': singleLayout }"
    >
      <div class="np__left" :class="{ 'is-controls-hidden': leftControlsHidden, 'is-side-open': sideOpen }">
        <div class="np__frame" aria-hidden="true" />
        <div class="np__cover-wrap">
          <div class="np__cover">
            <Transition name="coverfade">
              <img v-if="cover" :key="cover" :src="`${cover}?param=600y600`" alt="" />
            </Transition>
            <div v-if="!cover" class="np__cover-empty"><Icon name="disc" :size="48" /></div>
            <span class="np__corner np__corner--tl" />
            <span class="np__corner np__corner--tr" />
            <span class="np__corner np__corner--bl" />
            <span class="np__corner np__corner--br" />
          </div>
        </div>

        <!-- 信息与控制独立成组：关闭歌词时整组移动到右列，
             封面留在左列，FLIP 记录的就是这一整块的位置 -->
        <Transition name="np-title" :duration="{ enter: 220, leave: 0 }">
        <div class="np__headline">
          <h1 class="np__title hb-display hb-clamp-1" :title="song?.name || ''">{{ song?.name || '未在播放' }}</h1>
          <div class="np__meta">
            <div v-if="song && hasArtistLink" class="np__artists hb-clamp-1 artist-links">
              <template v-for="(a, i) in artistLinks" :key="a.id || `local-${i}`">
                <span v-if="i" class="artist-links__sep"> / </span>
                <button
                  v-if="a.id"
                  class="artist-links__btn"
                  :title="`前往 ${a.name} 的主页`"
                  @click="goArtist(a.id)"
                >{{ a.name }}</button>
                <span v-else>{{ a.name }}</span>
              </template>
            </div>
            <span v-else class="np__artists hb-clamp-1">{{ artists }}</span>
          </div>
        </div>
        </Transition>

        <div class="np__panel">
          <div class="np__timeline">
            <div class="np__times hb-mono">
              <span>{{ formatTime(player.progress) }}</span>
              <span>{{ formatTime(player.duration) }}</span>
            </div>

            <PlayerProgress class="np__progress" :progress="player.progress" :duration="player.duration" :live="settings.seekLive" @seek="seek" />
          </div>

          <div class="np__controls">
            <button class="np__ctrl" title="上一首" @click="prev()">
              <svg class="np__transport" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M16 4 8 12l8 8" />
              </svg>
            </button>
            <button class="np__ctrl np__ctrl--main" :title="player.playing ? '暂停' : '播放'" @click="toggle()">
              <svg v-if="player.playing" class="np__transport" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M8 5v14M16 5v14" />
              </svg>
              <svg v-else class="np__transport" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6.5 5v14l11-7z" />
              </svg>
            </button>
            <button class="np__ctrl" title="下一首" @click="next()">
              <svg class="np__transport" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M8 4l8 8-8 8" />
              </svg>
            </button>
          </div>

          <div class="np__volume">
            <input
              class="np__volume-range"
              type="range"
              min="0"
              max="1"
              step="0.01"
              :value="player.volume"
              :style="{ '--vol': `${Math.round(player.volume * 100)}%` }"
              @input="onVolume"
            />
            <div class="np__volume-meta">
              <span class="hb-mono">VOLUME</span>
              <span class="hb-mono np__volume-value">{{ Math.round(player.volume * 100) }}</span>
            </div>
          </div>
        </div>
          <div class="np__side">
            <button
              class="np__icon np__side-btn"
              :class="{ 'is-active': isLiked(song) }"
              title="喜欢"
              @click="toggleLike(song)"
            ><Icon name="heart" :size="16" /></button>
            <button
              class="np__icon np__side-btn"
              :class="{ 'is-active': settings.showTrans }"
              title="翻译"
              :disabled="!settings.showLyric"
              @click="toggleOption('showTrans')"
            ><span class="np__side-glyph">译</span></button>
            <button
              class="np__icon np__side-btn"
              :class="{ 'is-active': settings.showRoma }"
              title="罗马音"
              :disabled="!settings.showLyric"
              @click="toggleOption('showRoma')"
            ><span class="np__side-glyph">音</span></button>
            <button class="np__icon np__side-btn" title="下载到本地" @click="downloadSong(song)">
              <Icon name="download" :size="16" />
            </button>
            <button class="np__icon np__side-btn" title="查看专辑" :disabled="!albumId" @click="openAlbum">
              <Icon name="album" :size="16" />
            </button>
            <button class="np__icon np__side-btn" :title="MODE_NAMES[player.playMode]" @click="cyclePlayMode()">
              <Icon :name="MODE_ICONS[player.playMode]" :size="15" />
            </button>
            <button class="np__icon np__side-btn" title="添加到歌单" :disabled="!song" @click="ui.openAddToPlaylist(song)">
              <Icon name="playlist-add" :size="16" />
            </button>
            <button
              class="np__icon np__side-btn"
              title="MV / 背景视频"
              :disabled="!song"
              @click="openMv"
            ><Icon name="video" :size="16" /></button>
            <button
              class="np__icon np__side-btn np__comment-toggle"
              :class="{ 'is-active': commentsOpen }"
              :disabled="!commentTarget"
              :title="commentTarget ? '评论' : '本地歌曲暂无评论'"
              @click="toggleComment"
            ><Icon name="comment" :size="16" /></button>
            <button
              class="np__icon np__side-btn"
              title="扫码分享"
              :disabled="!song?.id"
              @click="runMore('share')"
            ><Icon name="phone" :size="15" /></button>
          </div>
      </div>

      <div
        v-if="settings.showLyric"
        class="np__lyrics"
        :class="{
          'is-leaving': rightLeaving,
          'is-entering': rightEntering,
          'is-returning': rightReturning
        }"
      >
        <div
          ref="lyricRef"
          class="np__lyric-list hb-scroll"
          @wheel.passive="stopLyricScroll"
          @touchstart.passive="stopLyricScroll"
        >
          <template v-for="(line, index) in lines" :key="`${line.time}-${index}`">
            <p
              class="line"
              :class="{ 'is-active': index === activeIndex }"
              :style="lineDepth(index)"
              @click="seek(line.time)"
            >
              <span class="line__text">{{ line.text }}</span>
              <span v-if="settings.showTrans && line.trans" class="line__trans">{{ line.trans }}</span>
              <span v-if="settings.showRoma && line.roma" class="line__roma">{{ line.roma }}</span>
            </p>
            <div
              v-if="interludeAfter === index"
              class="np__interlude"
              role="status"
              :aria-label="`间奏，剩余 ${interludeRemaining} 秒`"
            >
              <span class="np__interlude-dots" aria-hidden="true"><i /><i /><i /></span>
              <span class="np__interlude-count hb-mono">{{ interludeRemaining }}</span>
            </div>
          </template>

          <!-- 没有歌词时直接留白，只在加载中给一行提示 -->
          <p v-if="!lines.length && player.lyricLoading" class="line line--empty">
            正在载入歌词…
          </p>
        </div>
      </div>
    </div>

    <!-- 评论区：从右侧滑出的侧边栏，不再占歌词的位置 -->
    <Transition name="np-drawer">
      <aside v-if="commentsOpen && commentTarget" class="np__comment-drawer" aria-label="评论">
        <header class="np__comment-drawer__head">
          <span class="hb-label">COMMENTS</span>
          <h2 class="np__comment-drawer__title hb-display">评论</h2>
          <span class="np__comment-drawer__line" />
          <button class="np__drawer-close" title="关闭评论" @click="commentsOpen = false">
            <Icon name="close" :size="15" />
          </button>
        </header>
        <div class="np__comment-drawer__body hb-scroll">
          <CommentPanel
            :type="commentTarget.type"
            :id="commentTarget.id"
            :page-size="15"
            hide-head
          />
        </div>
      </aside>
    </Transition>

    <!-- 彩蛋：Mili 的歌把全屏歌词换成 Limbus Company 风格。
         放在 body 之外，才能连顶栏一起铺满深色舞台。 -->
    <Transition name="lb">
      <div v-if="showLimbus" class="np__limbus-layer">
        <LimbusLyrics
          :song="song"
          :lines="lines"
          :active-index="activeIndex"
          :progress="player.progress"
          :duration="player.duration"
          :show-trans="settings.showTrans"
          :show-roma="settings.showRoma"
          :show-lyric="settings.showLyric"
          @toggle-lyric="toggleLyric"
          @toggle-trans="toggleOption('showTrans')"
          @toggle-roma="toggleOption('showRoma')"
          @toggle-comment="toggleComment"
        />
      </div>
    </Transition>

    <!-- P3R 彩蛋：整页换成 Persona 3 Reload 的蓝白水波 UI -->
    <Transition name="p3">
      <div v-if="showP3r" class="np__p3r-layer">
        <P3rPlayer
          :song="song"
          :lines="lines"
          :active-index="activeIndex"
          :progress="player.progress"
          :duration="player.duration"
          :show-trans="settings.showTrans"
          :show-roma="settings.showRoma"
          @exit="ui.toggleNowPlaying(false)"
          @toggle-trans="toggleOption('showTrans')"
          @toggle-roma="toggleOption('showRoma')"
        />
      </div>
    </Transition>
  </section>
</template>

<style scoped lang="scss">
.np {
  position: fixed;
  inset: 0;
  z-index: 80;
  background-color: var(--paper);
  background-image:
    linear-gradient(var(--grid) 1px, transparent 1px),
    linear-gradient(90deg, var(--grid) 1px, transparent 1px);
  background-size: 24px 24px;
  overflow: hidden;
  display: flex;
  flex-direction: column;

  &__bg {
    display: none;
  }

  &::after {
    content: none;
  }

  > * {
    position: relative;
    z-index: 1;
  }

  &__top {
    height: 56px;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 var(--gutter);
  }

  &__top-right {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  &__body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 420px minmax(0, 1fr);
    /* 行高必须锁死，否则歌词列会被内容撑开、永远不出现滚动条 */
    grid-template-rows: minmax(0, 1fr);
    gap: 32px;
    padding: 8px var(--gutter) 14px;
  }

  /* 左栏：内容整体垂直居中。
     safe center 在内容超出可视区时自动回退到顶部对齐，避免顶部被裁掉滚不到。 */
  &__left {
    display: flex;
    flex-direction: column;
    min-width: 0;
    justify-content: flex-start;
    padding-top: 0;
  }

  &__cover {
    width: 330px;
    height: 330px;
    background: var(--surface);
    flex: none;

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    &-empty {
      position: absolute;
      inset: 12px;
      display: grid;
      place-items: center;
      color: var(--faint);
    }
  }

  &__title {
    color: var(--ink);
  }

  &__meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  &__album {
    font-family: var(--font-mono), monospace;
    font-size: 9px;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--muted);
  }

  &__artists {
    font-size: 12px;
    color: var(--ink-soft);

    &--link {
      display: block;
      width: fit-content;
      max-width: 100%;
      padding: 0;
      border: 0;
      background: transparent;
      font: inherit;
      font-size: 12px;
      text-align: left;
      cursor: pointer;
      transition: color 0.16s;

      &:hover {
        color: var(--accent);
        text-decoration: underline;
        text-underline-offset: 2px;
      }
    }
  }

  &__progress {
    margin-top: 0;
  }

  &__times {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 600;
    color: var(--ink);
    margin-top: 0;
    margin-bottom: 2px;
  }

  &__controls {
    margin-top: 6px;
    display: flex;
    align-items: center;
    gap: 10px;
  }

  &__ctrl {
    width: 52px;
    height: 52px;
    display: grid;
    place-items: center;
    color: var(--ink);
    transition: background 0.16s, color 0.16s;

    &:hover {
      background: var(--hover);
    }

    &--main {
      width: 56px;
      height: 56px;
      border-radius: 50%;
      background: var(--accent);
      color: var(--on-accent);

      &:hover {
        background: var(--accent-dark);
        color: var(--on-accent);
      }
    }
  }

  &__mode {
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
    color: var(--muted);
    margin-left: 4px;

    &:hover {
      color: var(--ink);
    }

    &.is-active {
      color: var(--accent);
    }
  }

  &__volume {
    margin-top: 4px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    color: var(--ink);

    &-range {
      -webkit-appearance: none;
      width: 100%;
      flex: none;
      height: 12px;
      background: transparent;
      cursor: pointer;

      &::-webkit-slider-runnable-track {
        height: 2px;
        background: linear-gradient(
          to right,
          var(--ink) 0 var(--vol, 0%),
          var(--line-strong) var(--vol, 0%) 100%
        );
      }

      &::-webkit-slider-thumb {
        -webkit-appearance: none;
        width: 0;
        height: 0;
        background: transparent;
        margin-top: 0;
      }
    }

    &-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 10px;
      font-weight: 700;
    }

    &-value {
      font-size: 10px;
    }
  }

  /* 歌词 */
  &__lyrics {
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding-top: 0;
  }

  &__lyric-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--line);
  }

  &__lyric-list {
    position: relative;
    flex: 1;
    min-height: 0;
    padding: 0 0 30vh 0;
    mask-image: linear-gradient(180deg, transparent 0, #000 7%, #000 85%, transparent 100%);
  }

}

.line {
  position: relative;
  isolation: isolate;
  display: block;
  margin: 0 0 6px;
  padding: 8px 96px 8px 22px;
  overflow: hidden;
  cursor: pointer;
  font-family: var(--font-display), 'PingFang SC', sans-serif;
  color: var(--ink);
  text-shadow: 0 1px 3px var(--lyric-shadow);
  transition: color 0.2s;

  /* 当前行：整行反色条从左滑入（Hydrogen 的高亮方式） */
  &::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    background: var(--ink);
    transform: translateX(-101%);
    transition: transform 0.5s cubic-bezier(0.3, 0, 0.12, 1);
  }

  &__text {
    display: inline-block;
    font-weight: 600;
    font-size: var(--lyric-size);
    line-height: 1.3;
    padding: 1px 0;
    transform-origin: left center;
    transition: background 0.18s, color 0.18s, font-size 0.22s var(--ease),
      transform 0.22s var(--ease);
  }

  &__trans,
  &__roma {
    display: block;
    font-family: var(--font-text), sans-serif;
    font-weight: 600;
    font-size: var(--trans-size);
    color: var(--ink);
    opacity: 0.62;
    text-shadow: 0 1px 2px var(--lyric-shadow);
    padding: 0 2px;
    margin-top: 1px;
    line-height: 1.35;
  }

  &:hover {
    color: var(--accent);
  }

  &.is-active {
    color: var(--paper);
    text-shadow: none;

    &::before {
      transform: translateX(0);
    }

    .line__text {
      font-weight: 700;
      color: var(--paper);
      transform: scale(1.15) translateX(20px);
    }

    .line__trans,
    .line__roma {
      color: var(--paper);
      opacity: 0.82;
      font-weight: 600;
      text-shadow: none;
      /* 当前强调行正文右移 20px 并放大 1.15 倍；译文/罗马音按视觉位移对齐正文左缘 */
      transform: translateX(22px);
    }
  }

  &--empty {
    color: var(--faint);
    font-size: 16px;
  }
}

/* 间奏等待：三个跳动的点 + 剩余秒数，紧跟在当前歌词行后 */
.np__interlude {
  margin: 0 96px 10px 22px;
  min-height: 30px;
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--accent);

  &-dots {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 18px;

    i {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: currentColor;
      opacity: 0.42;
      animation: np-interlude-dot 1.15s infinite ease-in-out;

      &:nth-child(2) { animation-delay: 0.16s; }
      &:nth-child(3) { animation-delay: 0.32s; }
    }
  }

  &-count {
    font-size: 13px;
    line-height: 1;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: var(--ink);
    min-width: 18px;
  }
}

@keyframes np-interlude-dot {
  0%, 60%, 100% { transform: translateY(0); opacity: 0.42; }
  30% { transform: translateY(-5px); opacity: 1; }
}

/* ---- 顶栏：左标题/艺人，右工具与关闭（参考 Mass FullPlayer） ---- */
.np__top {
  z-index: 6;
  justify-content: flex-start;
  gap: 16px;
}

.np__headline {
  flex: none;
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  /* 标题/歌手/控制与封面之间留更大的间距（原先 10px） */
  margin-top: 28px;
  padding: 0 12px;
}

.np__headline .np__title {
  position: relative;
  margin: 0;
  padding-left: 11px;
  font-size: clamp(22px, 2.7vh, 32px);
  font-weight: 700;
  line-height: 1.2;
  max-width: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.np__headline .np__title::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0.18em;
  bottom: 0.18em;
  width: 3px;
  background: var(--ink);
}

.np__headline .np__meta {
  margin: 0;
  flex-direction: row;
  align-items: center;
  gap: 4px;
  max-width: none;
  min-width: 0;
}

.np__headline .np__meta::before {
  content: '';
  width: 5px;
  height: 5px;
  flex: none;
  border: 1px solid var(--muted);
}

.np__headline .np__artists {
  font-size: 11px;
  color: var(--muted);
}

.np__brand {
  flex: none;
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--ink);
  cursor: pointer;
  transition: opacity 0.16s;
}

.np__brand:hover {
  opacity: 0.72;
}

.np__brand-mark {
  height: 24px;
}

/* Hydrogen 式顶栏搜索框：四角短线框 */
.np__search {
  position: relative;
  flex: none;
  width: 148px;
  height: 24px;
  margin-left: clamp(12px, 2.2vw, 30px);
  display: flex;
  align-items: center;
  background:
    linear-gradient(var(--ink), var(--ink)) left top / 8px 1.5px no-repeat,
    linear-gradient(var(--ink), var(--ink)) left top / 1.5px 8px no-repeat,
    linear-gradient(var(--ink), var(--ink)) right top / 8px 1.5px no-repeat,
    linear-gradient(var(--ink), var(--ink)) right top / 1.5px 8px no-repeat,
    linear-gradient(var(--ink), var(--ink)) left bottom / 8px 1.5px no-repeat,
    linear-gradient(var(--ink), var(--ink)) left bottom / 1.5px 8px no-repeat,
    linear-gradient(var(--ink), var(--ink)) right bottom / 8px 1.5px no-repeat,
    linear-gradient(var(--ink), var(--ink)) right bottom / 1.5px 8px no-repeat;
  transition: background-color 0.16s;

  &:focus-within {
    background-color: var(--hover);
  }

  input {
    width: 100%;
    height: 100%;
    padding: 0 12px;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--ink);
    text-align: center;
    font-family: var(--font-mono);
    font-size: 10px;
    letter-spacing: 0.12em;

    &::placeholder {
      color: var(--ink);
      opacity: 0.72;
    }
  }
}

/* 顶栏窗口键（与 Hydrogen 参考的 titlebar 一致） */
.np__win {
  display: flex;
  align-items: center;
  margin-left: 2px;
  padding-left: 2px;
  border-left: 1px solid var(--line);
}

.np__win-btn {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 0;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  transition: color 0.16s, background 0.16s;
}

.np__win-btn:hover {
  color: var(--ink);
  background: var(--hover);
}

.np__win-btn--close:hover {
  color: var(--on-accent);
  background: var(--accent);
}

@media (max-width: 1020px) {
  .np__search {
    display: none;
  }
}

.np__brand-sub {
  margin-left: 6px;
  color: var(--muted);
  font-size: 9px;
  letter-spacing: 0.2em;
}

.np__top-right {
  flex: none;
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}

.np__exit {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ink-soft);
  cursor: pointer;
  transition: color 0.16s, background 0.16s;
}

.np__exit:hover {
  color: var(--ink);
  background: var(--hover);
}

.np__fold-wrap {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
}

/* 两个额外操作从「更多」按钮左侧滑出：宽度 + 透明度 + 轻微位移一起过渡 */
.np__fold {
  display: flex;
  align-items: center;
  gap: 2px;
  width: 0;
  overflow: hidden;
  opacity: 0;
  transform: translateX(10px);
  pointer-events: none;
  transition: width 0.24s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.18s ease,
    transform 0.24s cubic-bezier(0.16, 1, 0.3, 1);

  &.is-open {
    width: 50px;
    opacity: 1;
    transform: none;
    pointer-events: auto;
  }
}

.np__fold-item {
  flex: none;
}

.np__badge {
  display: none;
}

.np__toggle {
  display: flex;
}

.np__toggle button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px;
  margin-left: -1px;
  border: 1px solid var(--line-strong);
  font-size: 11px;
  color: var(--ink-soft);
  transition: background 0.14s, color 0.14s;
}

.np__toggle button:first-child {
  margin-left: 0;
}

.np__toggle button:hover {
  background: var(--hover);
}

.np__toggle button.is-on {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--on-accent);
}

.np__toggle-state {
  font-size: 8px;
  opacity: 0.85;
}

/* 控件：Hydrogen 式——只有上一首 / 播放暂停 / 下一首，三个大号线框图标。
   喜欢 / 播放模式 / 下载 / 歌单收进封面右侧悬浮条。 */
.np__controls {
  width: 100%;
  max-width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-evenly;
  gap: 0;
}

.np__ctrl {
  width: 56px;
  height: 56px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--ink);
  transition: color 0.16s, transform 0.16s;
}

.np__ctrl:hover {
  color: var(--accent);
  background: transparent;
}

.np__ctrl:active {
  transform: scale(0.92);
}

.np__ctrl--main {
  width: 64px;
  height: 64px;
  margin: 0;
  border-radius: 0;
  background: transparent;
  color: var(--ink);
}

.np__ctrl--main:hover {
  background: transparent;
  color: var(--accent);
}

.np__transport {
  width: clamp(30px, 5.6vh, 48px);
  height: clamp(30px, 5.6vh, 48px);
  fill: none;
  stroke: currentColor;
  stroke-width: 1.1;
  stroke-linecap: square;
  stroke-linejoin: miter;
}


.np__icon {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  color: var(--muted);
  transition: color 0.16s, background 0.16s;
}

.np__icon:hover {
  color: var(--ink);
  background: var(--hover);
}

.np__icon.is-active {
  color: var(--accent);
}

.np__progress :deep(.bar__track),
.np__progress :deep(.bar__fill) {
  height: 4px;
}

.np__progress :deep(.bar__knob) {
  width: 10px;
  height: 10px;
}

/* ---- 关闭歌词：封面定在左列，信息与控制整组移到右列横向铺开 ----
   左栏变成两列 grid：封面占左列并垂直居中，面板占右列。
   底部多留 96px 给右下角的工具 Dock，避免压住音量条。 */
.np__panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: none;
  width: 100%;
  max-width: 100%;
  margin: 10px auto 0;
  transition: opacity 0.22s ease;
}

.np__headline,
.np__panel {
  transition: opacity 0.34s var(--ease), transform 0.42s var(--ease);
}

.np__panel {
  transition-delay: 0.06s;
}

/* 歌词切换时先收起标题/进度/控件；等白框+封面飞到位后解除，控件从下方滑入 */
.np__left.is-controls-hidden .np__headline,
.np__left.is-controls-hidden .np__panel {
  opacity: 0;
  transform: translateY(26px);
  pointer-events: none;
  /* 关闭歌词时立即收掉旧位置的控件，避免残影/滑出；解除隐藏时才走滑入过渡 */
  transition: none;
}

.np__left.is-controls-hidden .np__side {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}

/* 歌词打开时左栏是 Hydrogen 式的整列：封面/信息在上，下面 32% 高的控制块，
   进度/控制/音量在控制块内均匀铺开；控制块贴底，左栏不留空洞。 */
.np__body:not(.np__body--single) .np__left {
  /* 左侧封面/歌曲信息/控制整体下移，给顶栏留出呼吸空间 */
  padding: 22px 14px 0;
}

/* 白色矩形外框：真实元素，便于在歌词开关时用 FLIP 拉伸/移动到目标位置。
   底色透出毛玻璃，四角保留 Hydrogen 式小方块。 */
.np__frame {
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background:
    linear-gradient(var(--ink), var(--ink)) left top / calc(6px * var(--np-scale)) calc(6px * var(--np-scale)) no-repeat,
    linear-gradient(var(--ink), var(--ink)) right top / calc(6px * var(--np-scale)) calc(6px * var(--np-scale)) no-repeat,
    linear-gradient(var(--ink), var(--ink)) left bottom / calc(6px * var(--np-scale)) calc(6px * var(--np-scale)) no-repeat,
    linear-gradient(var(--ink), var(--ink)) right bottom / calc(6px * var(--np-scale)) calc(6px * var(--np-scale)) no-repeat,
    var(--glass-panel);
}

.np__body .np__panel {
  flex: 0 0 32%;
  min-height: 0;
  margin-top: 0;
  padding: 0 12px;
  justify-content: space-between;
}

.np__timeline {
  flex: none;
}

.np__body--single .np__timeline {
  width: 100%;
  max-width: none;
}

.np__body.np__body--single {
  grid-template-columns: minmax(0, 1fr);
  max-width: var(--page-max);
  padding-bottom: 10px;
}

/* 关闭歌词后的横向播放器：左侧封面，右侧标题/歌手/进度/控制/音量。
   白色矩形外框不再撑满整屏，而是包住内容（从底部减少高度）；
   右侧控制列加宽，音量条随之变宽。 */
.np__body--single .np__left {
  display: grid;
  grid-template-columns: var(--np-cover) minmax(280px, 400px);
  grid-template-rows: auto auto;
  justify-content: center;
  align-content: center;
  align-items: start;
  column-gap: clamp(28px, 4vw, 56px);
  row-gap: 18px;
  width: min(860px, 100%);
  height: auto;
  align-self: center;
  justify-self: center;
  margin: 0 auto;
  padding: 28px 28px 26px;
  overflow: visible;
}

.np__body--single .np__cover-wrap {
  grid-column: 1;
  grid-row: 1 / span 2;
  align-self: center;
  justify-self: center;
  max-width: 100%;
}

.np__body--single .np__headline,
.np__body--single .np__panel {
  grid-column: 2;
  align-self: start;
  width: 100%;
  max-width: 100%;
}

.np__body--single .np__headline {
  grid-row: 1;
  margin-top: 0;
}

.np__body--single .np__panel {
  grid-row: 2;
  margin-top: 0;
  flex: none;
  justify-content: flex-start;
  gap: 16px;
}

/* 关闭歌词后，控件从封面一侧（左）滑到右侧 */
.np__body--single .np__left.is-controls-hidden .np__headline,
.np__body--single .np__left.is-controls-hidden .np__panel {
  transform: translateX(-44px);
}

@media (max-height: 650px) {
  .np__body--single .np__left {
    align-content: start;
  }
}

@media (max-height: 620px) {
  .np__body.np__body--single {
    padding-bottom: 14px;
  }
}

/* 进场 / 退场：交给 Vue 过渡类，不能用 animation + fill:both，
   否则动画会长期占用 opacity，退场过渡被覆盖，视觉上就是“瞬间消失”。

   动效：从下方滑入的同时由虚变实（blur 18px → 0），退出反向加速模糊。
   两条曲线不同才像“真实的运动”：进场 expo-out（快进慢停），
   出场 ease-in（慢起、越走越快）。 */
.np-enter-active,
.np-leave-active {
  transition: transform 0.5s cubic-bezier(0.14, 0.91, 0.58, 1);
  will-change: transform;
}

.np-leave-active {
  pointer-events: none;
}

.np-enter-from,
.np-leave-to {
  transform: translateY(100%);
}

/* Hydrogen 式入场：整页先自下而上滑入，随后左栏横向展开，
   封面、歌曲信息、进度、控制、音量与歌词依次浮现。 */
@keyframes np-panelEnter {
  0% {
    clip-path: inset(0 100% 0 0);
    opacity: 0;
  }
  40% {
    clip-path: inset(0 0 0 0);
    opacity: 1;
  }
  100% {
    clip-path: inset(0 0 0 0);
    opacity: 1;
  }
}

@keyframes np-lyricsEnter {
  0% {
    opacity: 0;
    transform: translateY(24px);
  }
  100% {
    opacity: 1;
    transform: none;
  }
}

@keyframes np-coverEnter {
  0% {
    opacity: 0;
    transform: scale(1.04);
  }
  100% {
    opacity: 1;
    transform: none;
  }
}

@keyframes np-infoEnter {
  0% {
    opacity: 0;
    transform: translateY(10px);
  }
  100% {
    opacity: 1;
    transform: none;
  }
}

.np--enter .np__left {
  animation: np-panelEnter 0.72s 0.22s cubic-bezier(0.4, 0, 0.12, 1) both;
}

.np--enter .np__lyrics {
  animation: np-lyricsEnter 0.6s 0.38s cubic-bezier(0.14, 0.91, 0.58, 1) both;
}

.np--enter .np__cover {
  animation: np-coverEnter 0.5s 0.65s cubic-bezier(0.4, 0, 0.12, 1) both;
}

.np--enter .np__headline,
.np--enter .np__panel-head {
  animation: np-infoEnter 0.45s 0.45s cubic-bezier(0.4, 0, 0.12, 1) both;
}

.np--enter .np__timeline {
  animation: np-infoEnter 0.45s 0.55s cubic-bezier(0.4, 0, 0.12, 1) both;
}

.np--enter .np__controls {
  animation: np-infoEnter 0.45s 0.65s cubic-bezier(0.4, 0, 0.12, 1) both;
}

.np--enter .np__volume {
  animation: np-infoEnter 0.45s 0.75s cubic-bezier(0.4, 0, 0.12, 1) both;
}

/* 左栏不再单独挂 animation：
   关闭歌词会把它从 flex 换成两列 grid，若 animation 仍绑在这里，
   切回时浏览器可能重播一遍 np-rise，和 FLIP 叠加就是「控件又抖一下」。
   整页进场已经由 .np 的过渡承担。 */
.np__left {
  will-change: auto;
}

/* FLIP 期间放开裁剪：封面从关闭歌词的大尺寸缩回 300px 左栏时，
   overflow-y:auto 会把超出的右侧直接切掉，看起来像被压扁。 */
.np__left.is-flipping {
  overflow: visible;
}

/* 右栏内容进出：关闭时先 160ms 模糊退场，布局重排后才换内容；
   打开时新内容带 is-entering 初始虚化，移除后走带 delay 的过渡。
   只动 opacity/filter，不做位移，减少大面积合成层重绘。 */
/* 右栏低于左栏（封面/控件 z-index: 2），溢出时不会盖住主体 */
.np__lyrics {
  position: relative;
  z-index: 1;
}

.np__lyrics {
  transition: opacity 0.32s cubic-bezier(0.22, 0.61, 0.36, 1) 0.42s,
    filter 0.32s cubic-bezier(0.22, 0.61, 0.36, 1) 0.42s;
}

.np__lyrics.is-entering {
  opacity: 0;
  filter: blur(2px);
  transition: none;
}

.np__lyrics.is-leaving {
  opacity: 0;
  filter: blur(4px);
  transition: opacity 0.2s var(--ease), filter 0.2s var(--ease);
  pointer-events: none;
}

/* 取消退场：从当前透明度直接淡回来，不重新等进入延迟 */
.np__lyrics.is-returning {
  transition: opacity 0.2s var(--ease), filter 0.2s var(--ease);
}

@keyframes np-rise {
  from { opacity: 0; transform: translateY(18px); }
  to { opacity: 1; transform: none; }
}
/* 歌词/翻译开关：等宽 + 等长，避免两个按钮长度不一 */
.np__toggle {
  gap: 6px;
}

.np__toggle button {
  min-width: 96px;
  justify-content: space-between;
  margin-left: 0;
  font-family: var(--font-mono);
  letter-spacing: 0.06em;
}
/* ---- 左栏高度约束 ----
   网格行锁死之后，左栏的超高内容会把 flex 子项压扁（标题会塌成 3px）。
   固定尺寸的元素一律禁止收缩，矮窗口再用媒体查询收紧间距。 */
.np__cover,
.np__title,
.np__meta,
.np__progress,
.np__times,
.np__controls,
.np__volume {
  flex: none;
}

.np__left {
  /* 封面和控件压在同层歌词之上；右侧悬浮操作条需要溢出可见。 */
  position: relative;
  z-index: 2;
  min-height: 0;
  overflow: visible;
  scrollbar-width: none;
}

@media (max-height: 650px) {
  .np__left {
    overflow-y: auto;
  }

  .np__side {
    display: none;
  }
}

.np__left::-webkit-scrollbar {
  display: none;
}

/* 同一左栏内，封面要压在控制面板之上：
   FLIP 时面板会横穿封面区域飞回左栏，否则标题/控件会从封面上面划过去。 */
.np__cover {
  z-index: 2;
}

.np__panel {
  position: relative;
  z-index: 1;
}

@media (max-height: 760px) {
  .np__body {
    padding-bottom: 10px;
  }

  .np__progress {
    margin-top: 0;
  }

  .np__controls {
    margin-top: 8px;
  }

  .np__volume {
    margin-top: 8px;
  }
}
/* ---- 背景：当前封面模糊放大 + 纸色薄雾 ----
   .np > * 会把所有直接子元素设成 relative/z-index:1，
   所以这几个覆盖必须写在最后，靠顺序赢过它。 */
.np__bg {
  position: absolute;
  inset: -14%;
  z-index: 0;
  display: block;
  background-size: cover;
  background-position: center;
  filter: blur(90px) saturate(150%);
  transform: scale(1.16);
  opacity: 1;
}

.np__veil {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background: var(--np-wash);
}

.np__top,
.np__body {
  z-index: 2;
}
/* ---- 最大化适配：内容与顶栏同宽居中，封面随视口高度缩放 ---- */
.np {
  --np-header-h: 56px;
  /* 全屏播放器内部布局也按同一比例；不要改全局 --page-max/--gutter */
  --page-max: calc(1760px * var(--np-scale));
  --gutter: calc(40px * var(--np-scale));
  /* 统一由 --np-scale 推导：基准 1280×750 下外框 315、封面 287 */
  --np-col: calc(315px * var(--np-scale));
  --np-cover: calc(287px * var(--np-scale));
  --np-scale: 1;
}

.np__top {
  width: 100%;
  max-width: var(--page-max);
  margin-inline: auto;
}

.np__body {
  width: 100%;
  max-width: var(--page-max);
  margin-inline: auto;
  /* 左栏保持原宽度（封面在白色框内居中）；悬浮操作条绝对定位在框外，
     右栏起始位置再由歌词自身的 margin-left 留出空间。 */
  grid-template-columns: var(--np-col) minmax(0, 1fr);
  gap: clamp(24px, 3vw, 48px);
}

.np__cover-wrap {
  position: relative;
  flex: none;
  width: var(--np-cover);
  height: var(--np-cover);
}

.np__cover {
  position: relative;
  width: 100%;
  height: 100%;
  padding: 12px;
  background: transparent;
}

/* Hydrogen 式四角框线 */
.np__corner {
  position: absolute;
  z-index: 3;
  width: clamp(16px, 2.4vh, 26px);
  height: clamp(16px, 2.4vh, 26px);
  border: 0 solid var(--ink);
  pointer-events: none;
}

.np__corner--tl {
  top: -7px;
  left: -7px;
  border-top-width: 2px;
  border-left-width: 2px;
}

.np__corner--tr {
  top: -7px;
  right: -7px;
  border-top-width: 2px;
  border-right-width: 2px;
}

.np__corner--bl {
  bottom: -7px;
  left: -7px;
  border-bottom-width: 2px;
  border-left-width: 2px;
}

.np__corner--br {
  bottom: -7px;
  right: -7px;
  border-bottom-width: 2px;
  border-right-width: 2px;
}

/* 左侧悬浮操作条（Hydrogen 的 song-control）：整体移到白色外框右侧之外，
   不再压在框线/文字上；hover 左栏时展开，给主内容留出右侧呼吸空间。 */
.np__side {
  position: absolute;
  bottom: 8px;
  /* 外框右侧留 8px，再放 28px 操作条；与右栏间距 48px 下仍有足够空隙 */
  right: -36px;
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.18s ease;
}

.np__left:hover .np__side,
.np__left.is-side-open:not(.is-controls-hidden) .np__side,
.np__side:focus-within {
  opacity: 1;
  pointer-events: auto;
}

.np__side-btn {
  width: 28px;
  height: 28px;
  border: 0;
  background: transparent;
  color: var(--ink);
  display: grid;
  place-items: center;
  transition: color 0.16s, background 0.16s;
}

.np__side-glyph {
  font-family: var(--font-display), serif;
  font-size: 15px;
  font-weight: 700;
  line-height: 1;
}

.np__side-btn:hover {
  color: var(--accent);
  background: var(--hover);
}

.np__side-btn.is-active {
  color: var(--accent);
}

.np__side-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

.np__cover img {
  position: absolute;
  inset: 12px;
  width: calc(100% - 24px);
  height: calc(100% - 24px);
}

.np__controls {
  width: 100%;
}

.np__lyrics {
  /* 歌词板块收窄但靠左：左缘回到原位置附近，右侧留白 */
  width: min(720px, 100%);
  max-width: 720px;
  justify-self: start;
  margin-left: 40px;
  background:
    linear-gradient(var(--ink), var(--ink)) left top / calc(6px * var(--np-scale)) calc(6px * var(--np-scale)) no-repeat,
    linear-gradient(var(--ink), var(--ink)) right top / calc(6px * var(--np-scale)) calc(6px * var(--np-scale)) no-repeat,
    linear-gradient(var(--ink), var(--ink)) left bottom / calc(6px * var(--np-scale)) calc(6px * var(--np-scale)) no-repeat,
    linear-gradient(var(--ink), var(--ink)) right bottom / calc(6px * var(--np-scale)) calc(6px * var(--np-scale)) no-repeat;
}

/* ---- 换歌：背景整层交叉淡入，同时从重度模糊收敛到常态 ---- */
.npbg-enter-active {
  transition: opacity 0.9s ease, filter 1s ease;
}

.npbg-leave-active {
  transition: opacity 0.9s ease;
}

.npbg-enter-from {
  opacity: 0;
  filter: blur(120px) saturate(150%);
}

.npbg-leave-to {
  opacity: 0;
}

/* 封面切歌只做 opacity + blur，不做 scale 位移：
   scale(1.05→1) 会让封面在淡入时轻微缩放，与背景模糊叠加就是「控件动一下」。 */
.coverfade-enter-active {
  transition: opacity 0.55s cubic-bezier(0.16, 1, 0.3, 1),
    filter 0.55s cubic-bezier(0.16, 1, 0.3, 1);
}

.coverfade-leave-active {
  transition: opacity 0.4s ease;
}

.coverfade-enter-from {
  opacity: 0;
  filter: blur(18px);
}

.coverfade-leave-to {
  opacity: 0;
  filter: blur(12px);
}

/* 多位歌手各自可点：A / B / C 分别跳各自的歌手页 */
.np__meta .artist-links {
  max-width: 100%;
  white-space: nowrap;

  &__sep { color: var(--faint); }

  &__btn {
    display: inline;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
    transition: color 0.16s;

    &:hover {
      color: var(--accent);
      text-decoration: underline;
      text-underline-offset: 2px;
    }
  }
}

/* ---- 顶栏工具行：词 / 译 / 音 / 评论 / 相似 / 扫码 ---- */
.np__tools {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 0;
  border: 0;
  background: transparent;
}

.np__tool {
  position: relative;
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  border: 0;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  transition: color 0.16s, background 0.16s;

  &:hover:not(:disabled) {
    color: var(--ink);
    background: var(--hover);
  }

  &:active:not(:disabled) {
    transform: scale(0.94);
  }

  &:disabled {
    opacity: 0.3;
    cursor: default;
  }

  &.is-on {
    color: var(--accent);
    animation: tool-pop 0.32s var(--ease);

    &::after {
      content: '';
      position: absolute;
      left: 7px;
      right: 7px;
      bottom: 2px;
      height: 1px;
      background: var(--accent);
    }
  }
}

.np__tool-glyph {
  /* 不能用 --font-mono：等宽拉丁字体没有中文字形，「译 / 音」会回退到系统宋体，
     和整套 HarmonyOS Sans 混在一起显得糊。这里显式锁到 HarmonyOS Sans SC。 */
  font-family: var(--font-sans);
  font-weight: 500;
  font-size: 13px;
  letter-spacing: 0;
  line-height: 1;
  -webkit-font-smoothing: antialiased;
  transition: transform 0.2s var(--ease);
}

.np__tool:hover .np__tool-glyph {
  transform: scale(1.12);
}

@keyframes tool-pop {
  0% { transform: scale(0.86); filter: blur(4px); }
  55% { transform: scale(1.08); filter: blur(0); }
  100% { transform: scale(1); }
}

/* ---- 评论区侧边抽屉：从右侧滑出，不再占歌词位置 ---- */
.np__comment-drawer {
  position: absolute;
  /* 置于顶栏之上并铺满整高，避免评论浮层的顶部被顶栏遮住 */
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 100;
  display: flex;
  flex-direction: column;
  width: min(420px, 92vw);
  background: var(--paper);
  border-left: 1px solid var(--line-strong);
  box-shadow: -24px 0 60px rgba(0, 0, 0, 0.3);
}

.np__comment-drawer__head {
  flex: none;
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 16px 16px 10px 18px;
  border-bottom: 1px solid var(--line);
}

.np__comment-drawer__title {
  font-size: 18px;
  font-weight: 700;
}

.np__comment-drawer__line {
  flex: 1;
  height: 0;
}

.np__drawer-close {
  flex: none;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 0;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  transition: color 0.16s, background 0.16s;

  &:hover {
    color: var(--ink);
    background: var(--hover);
  }
}

.np__comment-drawer__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px 16px 24px;
}

.np-drawer-enter-active,
.np-drawer-leave-active {
  transition: transform 0.34s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.22s ease;
}

.np-drawer-enter-from,
.np-drawer-leave-to {
  transform: translateX(100%);
  opacity: 0;
}

/* 标题在顶栏/单栏控制区之间切换时淡入淡出 */
.np-title-enter-active {
  transition: opacity 0.2s ease, transform 0.2s var(--ease);
}

.np-title-leave-active {
  transition: none;
}

.np-title-enter-from,
.np-title-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

/* ---- 彩蛋模式：深色舞台铺满整页，顶栏和工具切成浅色 ---- */
.np--limbus {
  /* 与彩蛋层的兜底底色一致，避免换色淡入的瞬间闪出原主题紫 */
  background: #0b0818;
}

.np--limbus .np__top {
  z-index: 4;
}

.np--limbus .np__exit {
  width: 34px;
  height: 34px;
  padding: 0;
  justify-content: center;
  border-color: transparent;
  /* 深色舞台下给返回键一点底，避免白线在亮色封面底上消失 */
  background: rgba(8, 10, 20, 0.22);
  color: rgba(255, 255, 255, 0.82);
}

.np--limbus .np__exit span {
  display: none;
}

.np--limbus .np__exit:hover {
  background: rgba(255, 255, 255, 0.1);
  border-color: transparent;
  color: #fff;
}

.np--limbus .np__badge,
.np--limbus .np__brand,
.np--limbus .np__search,
.np--limbus .np__win,
.np--limbus .np__headline {
  display: none;
}

/* 彩蛋的播放控制与歌词开关都收进底部栏，原来的浮动 Dock 隐藏 */
.np--limbus .np__tools {
  display: none;
}

/* 彩蛋层盖住 body 里的封面/歌词，但仍低于顶栏和工具 Dock */
.np > .np__limbus-layer {
  position: absolute;
  inset: 0;
  z-index: 2;
}

/* ---- P3R 彩蛋：整页接管 ---- */
.np--p3r {
  background: #0a2a86;
}

/* 顶栏与浮动工具坞都收进 P3R 自己的界面 */
.np--p3r .np__top,
.np--p3r .np__tools {
  display: none;
}

.np > .np__p3r-layer {
  position: absolute;
  inset: 0;
  z-index: 3;
}

.p3-enter-active,
.p3-leave-active {
  transition: opacity 0.5s var(--ease), filter 0.5s var(--ease),
    transform 0.5s var(--ease);
}

.p3-enter-from,
.p3-leave-to {
  opacity: 0;
  filter: blur(10px);
  transform: scale(1.03);
}

/* ---- Mili 彩蛋层：整体虚化放大进场，退场反向虚化 ---- */
.lb-enter-active {
  transition: opacity 0.5s var(--ease), transform 0.5s var(--ease),
    filter 0.5s var(--ease);
  will-change: opacity, transform, filter;
}

.lb-leave-active {
  transition: opacity 0.34s ease, filter 0.34s ease;
  pointer-events: none;
  will-change: opacity, filter;
}

.lb-enter-from {
  opacity: 0;
  transform: scale(0.985);
  filter: blur(10px);
}

.lb-leave-to {
  opacity: 0;
  filter: blur(12px);
}
/* ---- 控件随窗口尺寸同步放大/缩小（与封面保持同一设计比例） ---- */
.np__top {
  height: calc(56px * var(--np-scale));
}

.np__top-right {
  gap: calc(8px * var(--np-scale));
}

.np__tools {
  gap: calc(2px * var(--np-scale));
}

.np__tool {
  width: calc(24px * var(--np-scale));
  height: calc(24px * var(--np-scale));
}

.np__tool-glyph {
  font-size: calc(13px * var(--np-scale));
}

.np__tool.is-on::after {
  left: calc(7px * var(--np-scale));
  right: calc(7px * var(--np-scale));
  bottom: calc(2px * var(--np-scale));
  height: calc(1px * var(--np-scale));
}

.np__fold {
  gap: calc(2px * var(--np-scale));
}

.np__fold.is-open {
  width: calc(50px * var(--np-scale));
}

.np__toggle button {
  height: calc(26px * var(--np-scale));
  padding: 0 calc(9px * var(--np-scale));
  margin-left: calc(-1px * var(--np-scale));
  gap: calc(5px * var(--np-scale));
  font-size: calc(11px * var(--np-scale));
}

.np__toggle-state {
  font-size: calc(8px * var(--np-scale));
}

.np__exit {
  width: calc(30px * var(--np-scale));
  height: calc(30px * var(--np-scale));
}

.np__win {
  margin-left: calc(2px * var(--np-scale));
  padding-left: calc(2px * var(--np-scale));
}

.np__win-btn {
  width: calc(26px * var(--np-scale));
  height: calc(26px * var(--np-scale));
}

.np__headline {
  gap: calc(3px * var(--np-scale));
  margin-top: calc(28px * var(--np-scale));
}

.np__headline .np__title {
  font-size: calc(22px * var(--np-scale));
}

.np__headline .np__title::before {
  width: calc(3px * var(--np-scale));
}

.np__headline .np__meta {
  gap: calc(4px * var(--np-scale));
}

.np__headline .np__meta::before {
  width: calc(5px * var(--np-scale));
  height: calc(5px * var(--np-scale));
}

.np__headline .np__artists {
  font-size: calc(11px * var(--np-scale));
}

.np__times {
  font-size: calc(11px * var(--np-scale));
}

.np__ctrl {
  width: calc(56px * var(--np-scale));
  height: calc(56px * var(--np-scale));
}

.np__ctrl--main {
  width: calc(64px * var(--np-scale));
  height: calc(64px * var(--np-scale));
}

.np__transport {
  width: calc(42px * var(--np-scale));
  height: calc(42px * var(--np-scale));
}

.np__progress :deep(.bar) {
  height: calc(14px * var(--np-scale));
}

.np__progress :deep(.bar__track),
.np__progress :deep(.bar__fill) {
  height: calc(4px * var(--np-scale));
}

.np__progress :deep(.bar__knob) {
  width: calc(10px * var(--np-scale));
  height: calc(10px * var(--np-scale));
}

.np__volume {
  gap: calc(4px * var(--np-scale));
}

.np__volume-range {
  height: calc(12px * var(--np-scale));
}

.np__volume-range::-webkit-slider-runnable-track {
  height: calc(2px * var(--np-scale));
}

.np__volume-meta,
.np__volume-value {
  font-size: calc(10px * var(--np-scale));
}

.np__side {
  bottom: calc(8px * var(--np-scale));
  right: calc(-36px * var(--np-scale));
  gap: calc(10px * var(--np-scale));
}

.np__side-btn {
  width: calc(28px * var(--np-scale));
  height: calc(28px * var(--np-scale));
}

.np__side-glyph {
  font-size: calc(15px * var(--np-scale));
}

/* Icon 组件用 SVG width/height 固定尺寸，这里按同一比例做视觉缩放 */
.np__top :deep(.hb-icon),
.np__side :deep(.hb-icon) {
  transform: scale(var(--np-scale));
}

/* 单栏（关闭歌词）同样随窗口放大：控制区整体宽度与内部间距一起放大 */
.np__body--single .np__left {
  width: min(calc(860px * var(--np-scale)), 100%);
  grid-template-columns: var(--np-cover) minmax(calc(280px * var(--np-scale)), calc(400px * var(--np-scale)));
}

.np__body--single .np__panel {
  gap: calc(16px * var(--np-scale));
}


/* ---- 同一缩放因子覆盖非按钮部分：白框内边距/封面/标题/歌词 ---- */
.np__body:not(.np__body--single) .np__left {
  padding: calc(22px * var(--np-scale)) calc(14px * var(--np-scale)) 0;
}

.np__cover {
  padding: calc(12px * var(--np-scale));
}

.np__cover img {
  inset: calc(12px * var(--np-scale));
  width: calc(100% - 24px * var(--np-scale));
  height: calc(100% - 24px * var(--np-scale));
}

.np__cover-empty {
  inset: calc(12px * var(--np-scale));
}

.np__cover-empty :deep(.hb-icon) {
  transform: scale(var(--np-scale));
}

.np__headline {
  padding: 0 calc(12px * var(--np-scale));
}

.np__headline .np__title {
  padding-left: calc(11px * var(--np-scale));
}

.np__body .np__panel {
  padding: 0 calc(12px * var(--np-scale));
}

.np__corner {
  width: calc(18px * var(--np-scale));
  height: calc(18px * var(--np-scale));
}

.np__corner--tl {
  top: calc(-7px * var(--np-scale));
  left: calc(-7px * var(--np-scale));
}

.np__corner--tr {
  top: calc(-7px * var(--np-scale));
  right: calc(-7px * var(--np-scale));
}

.np__corner--bl {
  bottom: calc(-7px * var(--np-scale));
  left: calc(-7px * var(--np-scale));
}

.np__corner--br {
  bottom: calc(-7px * var(--np-scale));
  right: calc(-7px * var(--np-scale));
}

.np__body--single .np__left {
  padding: calc(28px * var(--np-scale)) calc(28px * var(--np-scale)) calc(26px * var(--np-scale));
  column-gap: calc(clamp(28px, 4vw, 56px) * var(--np-scale));
  row-gap: calc(18px * var(--np-scale));
}

/* 歌词区块：宽度、左右间距、字号、行距全部随 --np-scale */
.np__lyrics {
  width: min(calc(720px * var(--np-scale)), calc(100% - 40px * var(--np-scale)));
  max-width: calc(720px * var(--np-scale));
  margin-left: calc(40px * var(--np-scale));
}

.line {
  margin-bottom: calc(6px * var(--np-scale));
  padding: calc(8px * var(--np-scale)) calc(96px * var(--np-scale)) calc(8px * var(--np-scale)) calc(22px * var(--np-scale));
}

.line__text {
  font-size: calc(var(--lyric-size) * var(--np-scale));
  padding: calc(1px * var(--np-scale)) 0;
}

.line__trans,
.line__roma {
  font-size: calc(var(--trans-size) * var(--np-scale));
  padding: 0 calc(2px * var(--np-scale));
  margin-top: calc(1px * var(--np-scale));
}

.line.is-active .line__text {
  transform: scale(1.15) translateX(calc(20px * var(--np-scale)));
}

.line.is-active .line__trans,
.line.is-active .line__roma {
  transform: translateX(calc(22px * var(--np-scale)));
}

.line--empty {
  font-size: calc(16px * var(--np-scale));
}

.np__interlude {
  margin: 0 calc(96px * var(--np-scale)) calc(10px * var(--np-scale)) calc(22px * var(--np-scale));
  min-height: calc(30px * var(--np-scale));
  gap: calc(12px * var(--np-scale));
}

.np__interlude-dots {
  gap: calc(6px * var(--np-scale));
  height: calc(18px * var(--np-scale));
}

.np__interlude-dots i {
  width: calc(7px * var(--np-scale));
  height: calc(7px * var(--np-scale));
}

.np__interlude-count {
  font-size: calc(13px * var(--np-scale));
  min-width: calc(18px * var(--np-scale));
}


/* ---- 顶栏空白区域可拖动窗口；所有可点击控件保持 no-drag ---- */
.np__top {
  padding: 0 var(--gutter);
  -webkit-app-region: drag;
}

/* 顶层浮层打开时关闭拖动区；否则评论抽屉的关闭按钮、MV 关闭键等
   会落在顶栏拖动矩形内被吃掉。 */
.np.is-overlay-open .np__top {
  -webkit-app-region: no-drag;
}

.np__top .np__exit,
.np__top .np__top-right,
.np__top .np__tools,
.np__top .np__win,
.np__top button {
  -webkit-app-region: no-drag;
}

.np__top-right,
.np__tools,
.np__win {
  -webkit-app-region: no-drag;
}

.np__body {
  padding: calc(8px * var(--np-scale)) var(--gutter) calc(14px * var(--np-scale));
  gap: calc(clamp(24px, 3vw, 48px) * var(--np-scale));
}

</style>

