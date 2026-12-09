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
import { usePlayerStore } from '../store/playerStore'
import { useUiStore } from '../store/uiStore'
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
// 右栏视图：歌词 / 评论
const rightView = ref('lyric')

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
  () =>
    rightView.value === 'lyric' &&
    settings.showLyric &&
    (isMili.value || (settings.forceMili && !settings.forceP3r && !isP3r.value))
)
const showP3r = computed(
  () =>
    rightView.value === 'lyric' &&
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

// T：在评论页时切回歌词；在歌词页时开关歌词
function toggleLyric() {
  if (rightView.value === 'comment') {
    showLyricView()
    return
  }

  // 正在关闭歌词时再点 = 取消关闭，歌词淡回来
  if (rightLeaving.value) {
    if (settings.showLyric) cancelRightTransition(true)
    return
  }

  if (settings.showLyric) {
    // 关闭：歌词先 160ms 模糊退场，之后才切 single 布局并触发 FLIP
    rightReturning.value = false
    rightLeaving.value = true
    rightTimer = setTimeout(() => {
      rightTimer = 0
      rightLeaving.value = false
      settings.update({ showLyric: false })
    }, 180)
    return
  }

  // 打开：布局先动（控件→封面），歌词最后延迟浮现
  settings.update({ showLyric: true })
  playRightEnter()
}

// 评论气泡：再点一次回到歌词
function toggleComment() {
  if (!commentTarget.value) return

  // 正在关闭评论时再点 = 取消关闭，评论淡回来
  if (rightLeaving.value && rightView.value === 'comment') {
    cancelRightTransition(true)
    return
  }
  // 歌词正在退场时点评论：不吞点击，取消退场后直接切到评论
  if (rightLeaving.value) cancelRightTransition(false)

  if (rightView.value === 'comment') {
    // 关闭评论：先虚化，再决定回到歌词还是单栏
    rightReturning.value = false
    rightLeaving.value = true
    rightTimer = setTimeout(() => {
      rightTimer = 0
      rightLeaving.value = false
      rightView.value = 'lyric'
      if (settings.showLyric) playRightEnter()
    }, 180)
    return
  }

  // 打开评论：有歌词时先让歌词退场，再切右栏
  if (settings.showLyric) {
    rightReturning.value = false
    rightLeaving.value = true
    rightTimer = setTimeout(() => {
      rightTimer = 0
      rightLeaving.value = false
      rightView.value = 'comment'
      playRightEnter()
    }, 180)
    return
  }

  rightView.value = 'comment'
  playRightEnter()
}

// 切回歌词视图；若用户此前关掉了歌词显示，顺带打开
function showLyricView() {
  if (rightLeaving.value) {
    // 评论正在关闭时再点 T：先取消关闭，留在评论页；再点一次才切歌词
    if (rightView.value === 'comment') {
      cancelRightTransition(true)
      return
    }
    cancelRightTransition(false)
  }

  if (rightView.value === 'comment') {
    rightReturning.value = false
    rightLeaving.value = true
    rightTimer = setTimeout(() => {
      rightTimer = 0
      rightLeaving.value = false
      rightView.value = 'lyric'
      if (!settings.showLyric) settings.update({ showLyric: true })
      playRightEnter()
    }, 180)
    return
  }

  rightView.value = 'lyric'
  if (!settings.showLyric) settings.update({ showLyric: true })
  playRightEnter()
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
const MORPH_SELECTOR = '.np__cover, .np__panel'
let flipSnapshot = null
let flipAnimations = []
let flipToken = 0
// 布局键：歌词开关与右栏视图（歌词/评论）都会改变封面与控制的位置
let lastLayoutKey = `${rightView.value}|${settings.showLyric}`

onBeforeUpdate(() => {
  const key = `${rightView.value}|${settings.showLyric}`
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
  // 元素回到新布局位置后，新动画再用旧 rect 把第一帧拉回起点，
  // cancel 与 animate 在同一帧完成，所以看不到跳变。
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

  // 关闭歌词后（bare）是「封面先放大、控件再移动」；
  // 打开歌词或进评论时反过来：控件先回位、封面再缩。
  const bare = rightView.value === 'lyric' && !settings.showLyric
  // 用项目统一的 --ease（easeOutQuad）：点击后立刻起步，
  // 中段速度均匀，尾段 100ms 内收干净，不会像 expo-out 那样拖半秒。
  const EASE = 'cubic-bezier(0.22, 0.61, 0.36, 1)'

  // 歌词开启时左栏只有 300px 宽且 overflow-y:auto，FLIP 的封面从
  // 右列尺寸缩回时会被左栏裁掉右侧。动画期间临时放开裁剪。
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
    const isCover = el.classList.contains('np__cover')
    // 非封面元素的宽度变化交给模糊遮罩，只补位移，避免文字被 scale 拉变形
    if (!isCover && Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue

    // 恢复完整 FLIP：面板从旧位置一路飞到新位置，位移/缩放都完整，
    // 这样控件是真的「移动」而不是在目标位置淡入。
    // 代价是穿越封面边缘时会有半透明块掠过，属于这一版的观感。
    const frames = isCover
      ? [
          {
            transform: `translate3d(${dx}px, ${dy}px, 0) scale(${
              after.width ? rect.width / after.width : 1
            }, ${after.height ? rect.height / after.height : 1})`,
            transformOrigin: 'top left',
            filter: 'blur(3px)'
          },
          {
            transform: 'translate3d(0, 0, 0) scale(1, 1)',
            transformOrigin: 'top left',
            filter: 'blur(0px)'
          }
        ]
      : [
          {
            transform: `translate3d(${dx}px, ${dy}px, 0)`,
            opacity: 0.5,
            filter: 'blur(6px)'
          },
          { transform: 'translate3d(0, 0, 0)', opacity: 1, filter: 'blur(0px)' }
        ]

    el.style.willChange = 'transform, opacity, filter'
    // 面板位移距离越长给的时间越多（500–680ms）
    const dist = Math.hypot(dx, dy)
    const duration = isCover
      ? 560
      : Math.round(Math.min(680, Math.max(500, 460 + dist * 0.2)))
    const anim = el.animate(frames, {
      duration,
      // 先动的元素 delay 0，后动的只错开 60ms，避免中间出现「停顿感」
      delay: isCover ? (bare ? 0 : 60) : bare ? 60 : 0,
      easing: EASE,
      // delay 期间保持起始帧，否则控件会先跳到新位置、再弹回旧位置
      fill: 'backwards'
    })
    flipAnimations.push(anim)
    anim.finished
      .then(() => {
        // 只有最后一段动画有权清理 will-change，避免把新动画的图层提示抹掉
        if (token === flipToken) el.style.willChange = ''
      })
      .catch(() => {})
  }
})

onMounted(() => {
  // 中途打开播放页时，先把当前行摆到中间，不要从第一行开始
  if (activeIndex.value >= 0) centerActive(activeIndex.value, false)
  window.addEventListener('resize', onResize)
})

onBeforeUnmount(() => {
  clearRightTimer()
  window.removeEventListener('resize', onResize)
  stopLyricScroll()
})

let resizeTimer = null
function onResize() {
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
    if (rightView.value === 'comment' && !commentTarget.value) rightView.value = 'lyric'
  }
)

function onVolume(event) {
  setVolume(Number(event.target.value))
}
</script>

<template>
  <section
    ref="npRef"
    class="np"
    :class="{ 'np--limbus': showLimbus, 'np--p3r': showP3r }"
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
      <button class="np__exit" title="退出全屏 (Esc)" @click="ui.toggleNowPlaying(false)">
        <Icon name="chevron-left" :size="14" />
        <span class="hb-mono">退出</span>
      </button>

      <span class="hb-label np__badge">NOW PLAYING</span>
    </header>

    <div
      ref="bodyRef"
      class="np__body"
      :class="{ 'np__body--single': rightView === 'lyric' && !settings.showLyric }"
    >
      <div class="np__left">
        <div class="np__cover hb-frame hb-dots">
          <Transition name="coverfade">
            <img v-if="cover" :key="cover" :src="`${cover}?param=600y600`" alt="" />
          </Transition>
          <div v-if="!cover" class="np__cover-empty"><Icon name="disc" :size="48" /></div>
        </div>

        <!-- 信息与控制独立成组：关闭歌词时整组移动到右列，
             封面留在左列，FLIP 记录的就是这一整块的位置 -->
        <div class="np__panel">
          <h1 class="np__title hb-display hb-clamp-2">{{ song?.name || '未在播放' }}</h1>

          <div class="np__meta">
            <span class="np__album hb-clamp-1">{{ song?.al?.name || '—' }}</span>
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

          <PlayerProgress class="np__progress" :progress="player.progress" :duration="player.duration" :live="settings.seekLive" @seek="seek" />

          <div class="np__times hb-mono">
            <span>{{ formatTime(player.progress) }}</span>
            <span>{{ formatTime(player.duration) }}</span>
          </div>

          <div class="np__controls">
            <div class="np__controls-side">
              <button
                class="np__icon"
                :class="{ 'is-active': isLiked(song) }"
                title="喜欢"
                @click="toggleLike(song)"
              >
                <Icon name="heart" :size="16" />
              </button>
              <button class="np__icon" :title="MODE_NAMES[player.playMode]" @click="cyclePlayMode()">
                <Icon :name="MODE_ICONS[player.playMode]" :size="15" />
              </button>
            </div>

            <div class="np__controls-main">
              <button class="np__ctrl" title="上一首" @click="prev()">
                <Icon name="prev" :size="17" />
              </button>
              <button class="np__ctrl np__ctrl--main" :title="player.playing ? '暂停' : '播放'" @click="toggle()">
                <Icon :name="player.playing ? 'pause' : 'play'" :size="20" />
              </button>
              <button class="np__ctrl" title="下一首" @click="next()">
                <Icon name="next" :size="17" />
              </button>
            </div>

            <div class="np__controls-side np__controls-side--end">
              <button class="np__icon" title="下载到本地" @click="downloadSong(song)">
                <Icon name="download" :size="16" />
              </button>
              <button class="np__icon" title="添加到歌单" :disabled="!song" @click="ui.openAddToPlaylist(song)">
                <Icon name="playlist-add" :size="16" />
              </button>
            </div>
          </div>

          <div class="np__volume">
            <span class="hb-mono">VOLUME</span>
            <input
              class="np__volume-range"
              type="range"
              min="0"
              max="1"
              step="0.01"
              :value="player.volume"
              @input="onVolume"
            />
            <span class="hb-mono np__volume-value">{{ Math.round(player.volume * 100) }}</span>
          </div>
        </div>
      </div>

      <div
        v-if="rightView === 'lyric' && settings.showLyric"
        class="np__lyrics"
        :class="{
          'is-leaving': rightLeaving,
          'is-entering': rightEntering,
          'is-returning': rightReturning
        }"
      >
        <div class="np__lyric-head">
          <span class="hb-label hb-label--ghost">LYRIC</span>
          <span class="hb-mono hb-muted">{{ lines.length ? `${lines.length} 行` : '无歌词' }}</span>
        </div>

        <div
          ref="lyricRef"
          class="np__lyric-list hb-scroll"
          @wheel.passive="stopLyricScroll"
          @touchstart.passive="stopLyricScroll"
        >
          <p
            v-for="(line, index) in lines"
            :key="`${line.time}-${index}`"
            class="line"
            :class="{ 'is-active': index === activeIndex }"
            :style="lineDepth(index)"
            @click="seek(line.time)"
          >
            <span class="line__text">{{ line.text }}</span>
            <span v-if="settings.showTrans && line.trans" class="line__trans">{{ line.trans }}</span>
            <span v-if="settings.showRoma && line.roma" class="line__roma">{{ line.roma }}</span>
          </p>

          <!-- 没有歌词时直接留白，只在加载中给一行提示 -->
          <p v-if="!lines.length && player.lyricLoading" class="line line--empty">
            正在载入歌词…
          </p>
        </div>
      </div>

      <div
        v-else-if="rightView === 'comment' && commentTarget"
        class="np__comments hb-scroll"
        :class="{
          'is-leaving': rightLeaving,
          'is-entering': rightEntering,
          'is-returning': rightReturning
        }"
      >
        <CommentPanel :type="commentTarget.type" :id="commentTarget.id" :page-size="15" />
      </div>
    </div>

    <!-- 右下角工具Dock：歌词 T / 翻译 译 / 罗马音 音 / 评论气泡 -->
    <div class="np__tools hb-acrylic">
      <button
        class="np__tool"
        :class="{ 'is-on': rightView === 'lyric' && settings.showLyric }"
        title="歌词开关"
        @click="toggleLyric"
      ><span class="np__tool-glyph">T</span></button>
      <button
        class="np__tool"
        :class="{ 'is-on': rightView === 'lyric' && settings.showTrans }"
        :disabled="rightView !== 'lyric' || !settings.showLyric"
        title="翻译"
        @click="toggleOption('showTrans')"
      ><span class="np__tool-glyph">译</span></button>
      <button
        class="np__tool"
        :class="{ 'is-on': rightView === 'lyric' && settings.showRoma }"
        :disabled="rightView !== 'lyric' || !settings.showLyric"
        title="罗马音"
        @click="toggleOption('showRoma')"
      ><span class="np__tool-glyph">音</span></button>
      <button
        class="np__tool"
        :class="{ 'is-on': rightView === 'comment' }"
        :disabled="!commentTarget"
        :title="commentTarget ? '评论' : '本地歌曲暂无评论'"
        @click="toggleComment"
      ><Icon name="comment" :size="16" /></button>
      <button
        class="np__tool"
        :disabled="!song?.id"
        title="以相似歌曲重建队列"
        @click="playSimi"
      ><Icon name="mode-shuffle" :size="15" /></button>
      <button
        class="np__tool"
        :disabled="!song?.id"
        title="扫码在手机打开"
        @click="ui.openPhoneShare({ type: 'song', id: song?.id, name: song?.name, sub: artists })"
      ><Icon name="phone" :size="15" /></button>
    </div>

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
    height: 72px;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 var(--gutter);
  }

  &__top-right {
    display: flex;
    align-items: center;
    gap: 16px;
  }

  &__body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 420px minmax(0, 1fr);
    /* 行高必须锁死，否则歌词列会被内容撑开、永远不出现滚动条 */
    grid-template-rows: minmax(0, 1fr);
    gap: 64px;
    padding: 6px var(--gutter) 44px;
  }

  /* 左栏：内容整体垂直居中。
     safe center 在内容超出可视区时自动回退到顶部对齐，避免顶部被裁掉滚不到。 */
  &__left {
    display: flex;
    flex-direction: column;
    min-width: 0;
    justify-content: center;
    justify-content: safe center;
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
      width: 100%;
      height: 100%;
      display: grid;
      place-items: center;
      color: var(--faint);
    }
  }

  &__title {
    margin-top: 26px;
    font-size: 30px;
    line-height: 1.2;
    color: var(--ink);
    max-width: 380px;
  }

  &__meta {
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-width: 380px;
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
    margin-top: 22px;
    max-width: 380px;
  }

  &__times {
    display: flex;
    justify-content: space-between;
    max-width: 380px;
    font-size: 9px;
    color: var(--muted);
    margin-top: 2px;
  }

  &__controls {
    margin-top: 22px;
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: 380px;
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
    margin-top: 24px;
    display: flex;
    align-items: center;
    gap: 12px;
    max-width: 380px;
    color: var(--muted);

    &-range {
      -webkit-appearance: none;
      flex: 1;
      height: 12px;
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
        margin-top: -6.5px;
      }
    }

    &-value {
      width: 26px;
      text-align: right;
      font-size: 9px;
    }
  }

  /* 歌词 */
  &__lyrics {
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding-top: 10px;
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
    padding: 26px 12px 40vh 0;
    mask-image: linear-gradient(180deg, transparent 0, #000 8%, #000 82%, transparent 100%);
  }

  /* 评论视图：整块可滚动，隐藏滚动条保持与歌词一致的洁净感 */
  &__comments {
    min-width: 0;
    min-height: 0;
    flex: 1;
    overflow-y: auto;
    padding: 14px 12px 40px 2px;
  }
}

.line {
  position: relative;
  display: block;
  margin: 0 0 16px;
  padding-left: 13px;
  cursor: pointer;
  font-family: var(--font-display), 'PingFang SC', sans-serif;
  color: var(--lyric-idle);
  text-shadow: 0 1px 3px var(--lyric-shadow);
  transition: color 0.2s, transform 0.24s var(--ease);

  &__text {
    display: inline-block;
    font-weight: 400;
    font-size: var(--lyric-size);
    line-height: 1.6;
    padding: 1px 0;
    transition: background 0.18s, color 0.18s;
  }

  /* 罗马音与翻译必须是同一层级：同样的位置（正文下一行）、字号与颜色，
     只是内容不同。以前罗马音用 0.76em + --muted，看起来像挤在中间的另一层。
     注意不能直接用 --faint：全屏背景是封面模糊图，浅色主题下 #b4aea0 会融进背景。 */
  &__trans,
  &__roma {
    display: block;
    font-family: var(--font-text), sans-serif;
    font-weight: 500;
    font-size: var(--trans-size);
    color: var(--lyric-sub);
    text-shadow: 0 1px 2px var(--lyric-shadow);
    padding: 0 6px;
    margin-top: 2px;
    line-height: 1.55;
  }

  &:hover {
    color: var(--lyric-idle-hover);
  }

  &.is-active {
    color: var(--ink);

    .line__text {
      font-weight: 700;
      color: var(--ink);
    }

    &::before {
      content: '';
      position: absolute;
      left: 0;
      top: 7px;
      bottom: 7px;
      width: 2px;
      background: var(--ink);
    }

    .line__trans,
    .line__roma {
      color: var(--lyric-sub-active);
      font-weight: 500;
    }
  }

  &--empty {
    color: var(--faint);
    font-size: 16px;
  }
}
/* ---- 退出按钮 / 歌词开关 / 控件排布（覆盖前面同选择器） ---- */
.np__top {
  justify-content: flex-start;
  gap: 16px;
}

.np__exit {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px 0 6px;
  border: 1px solid var(--line);
  color: var(--ink-soft);
  transition: background 0.16s, color 0.16s, border-color 0.16s;
}

.np__exit:hover {
  background: var(--ink);
  color: var(--paper);
  border-color: var(--ink);
}

.np__badge {
  margin: 0;
}

.np__top-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 16px;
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

/* 控件：三栏网格，播放键严格落在封面中轴上。
   两侧用 minmax(0,1fr) 而不是 1fr：1fr 的最小尺寸是 auto，
   右侧按钮一多就会把列撑宽、把中间组挤偏（曾经偏左约 30px）。
   左「喜欢 + 播放模式」/ 右「下载 + 添加到歌单」各 2 个，左右对称。 */
.np__controls {
  width: 330px;
  max-width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 0;
}

.np__controls-side {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.np__controls-side--end {
  justify-content: flex-end;
}

.np__controls-main {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.np__ctrl {
  width: 42px;
  height: 42px;
}

.np__ctrl--main {
  width: 54px;
  height: 54px;
  margin: 0 3px;
}

.np__icon {
  width: 34px;
  height: 34px;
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

/* ---- 关闭歌词：封面定在左列，信息与控制整组移到右列横向铺开 ----
   左栏变成两列 grid：封面占左列并垂直居中，面板占右列。
   底部多留 96px 给右下角的工具 Dock，避免压住音量条。 */
.np__panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: none;
}

.np__body.np__body--single {
  grid-template-columns: minmax(0, 1fr);
  /* 不再铺满整页：1120px 上限 + 居中，右侧控件不会贴到窗口边缘 */
  max-width: min(1120px, 100%);
  padding-bottom: 96px;
}

.np__body--single .np__left {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(340px, 480px);
  grid-template-rows: minmax(0, 1fr);
  align-items: center;
  justify-content: normal;
  column-gap: clamp(40px, 5vw, 96px);
  overflow: visible;
}

.np__body--single .np__cover {
  grid-column: 1;
  grid-row: 1;
  justify-self: center;
  align-self: center;
  width: min(66vh, 40vw, 520px);
  max-width: 100%;
  height: auto;
  aspect-ratio: 1;
  max-height: 100%;
}

.np__body--single .np__panel {
  grid-column: 2;
  grid-row: 1;
  align-self: center;
  width: 100%;
}

.np__body--single .np__title,
.np__body--single .np__meta,
.np__body--single .np__progress,
.np__body--single .np__times,
.np__body--single .np__controls,
.np__body--single .np__volume {
  width: 100%;
  max-width: none;
}

.np__body--single .np__title {
  margin-top: 0;
  font-size: clamp(28px, 4.2vh, 38px);
  line-height: 1.16;
}

.np__body--single .np__meta {
  margin-top: 10px;
}

.np__body--single .np__progress {
  margin-top: clamp(18px, 4vh, 36px);
}

.np__body--single .np__times {
  margin-top: 4px;
}

.np__body--single .np__controls {
  margin-top: clamp(14px, 3vh, 26px);
}

.np__body--single .np__volume {
  margin-top: clamp(14px, 3.4vh, 30px);
}

/* 极矮窗口：收紧间距，保证六行内容与封面都不被裁 */
@media (max-height: 620px) {
  .np__body.np__body--single {
    padding-bottom: 70px;
  }

  .np__body--single .np__title {
    font-size: 24px;
  }

  .np__body--single .np__progress {
    margin-top: 12px;
  }

  .np__body--single .np__controls {
    margin-top: 8px;
  }

  .np__body--single .np__volume {
    margin-top: 8px;
  }
}

/* 进场 / 退场：交给 Vue 过渡类，不能用 animation + fill:both，
   否则动画会长期占用 opacity，退场过渡被覆盖，视觉上就是“瞬间消失”。

   动效：从下方滑入的同时由虚变实（blur 18px → 0），退出反向加速模糊。
   两条曲线不同才像“真实的运动”：进场 expo-out（快进慢停），
   出场 ease-in（慢起、越走越快）。 */
.np-enter-active {
  transition: opacity 0.32s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.46s cubic-bezier(0.16, 1, 0.3, 1),
    filter 0.46s cubic-bezier(0.16, 1, 0.3, 1);
  will-change: opacity, transform, filter;
}

.np-leave-active {
  transition: opacity 0.3s cubic-bezier(0.4, 0, 0.2, 1),
    transform 0.3s cubic-bezier(0.4, 0, 0.2, 1),
    filter 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  pointer-events: none;
  will-change: opacity, transform, filter;
}

.np-enter-from {
  opacity: 0;
  transform: translateY(28px) scale(0.982);
  filter: blur(18px);
}

.np-leave-to {
  opacity: 0;
  transform: translateY(16px) scale(0.99);
  filter: blur(24px);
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
.np__lyrics,
.np__comments {
  position: relative;
  z-index: 1;
}

.np__lyrics {
  transition: opacity 0.32s cubic-bezier(0.22, 0.61, 0.36, 1) 0.42s,
    filter 0.32s cubic-bezier(0.22, 0.61, 0.36, 1) 0.42s;
}

.np__comments {
  transition: opacity 0.32s cubic-bezier(0.22, 0.61, 0.36, 1) 0.28s,
    filter 0.32s cubic-bezier(0.22, 0.61, 0.36, 1) 0.28s;
}

.np__lyrics.is-entering,
.np__comments.is-entering {
  opacity: 0;
  filter: blur(2px);
  transition: none;
}

.np__lyrics.is-leaving,
.np__comments.is-leaving {
  opacity: 0;
  filter: blur(4px);
  transition: opacity 0.16s var(--ease), filter 0.16s var(--ease);
  pointer-events: none;
}

/* 取消退场：从当前透明度直接淡回来，不重新等 260ms 的进入延迟 */
.np__lyrics.is-returning,
.np__comments.is-returning {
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
  /* 封面和控件压在同层歌词之上：FLIP 期间封面会临时放大溢出到右栏，
     否则会被歌词的文字、分隔线和 mask 边缘切掉一块。 */
  position: relative;
  z-index: 2;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;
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
    padding-bottom: 28px;
  }

  .np__cover {
    width: 300px;
    height: 300px;
  }

  .np__title {
    margin-top: 16px;
    font-size: 26px;
  }

  .np__meta {
    margin-top: 6px;
  }

  .np__progress {
    margin-top: 14px;
  }

  .np__controls {
    width: 300px;
    margin-top: 14px;
  }

  .np__volume {
    margin-top: 12px;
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
  --np-cover: clamp(300px, 34vh, 440px);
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
  grid-template-columns: var(--np-cover) minmax(0, 1fr);
  gap: clamp(40px, 5vw, 96px);
}

.np__cover {
  position: relative;
  width: var(--np-cover);
  height: var(--np-cover);
}

.np__cover img {
  position: absolute;
  inset: 0;
}

.np__controls {
  width: var(--np-cover);
}

.np__lyrics {
  max-width: 1080px;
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

/* ---- 右下角工具 Dock：T / 译 / 音 / 评论 ---- */
.np__tools {
  position: absolute;
  right: var(--gutter);
  bottom: 24px;
  z-index: 3;
  display: flex;
  gap: 6px;
  padding: 6px;
  border: 1px solid var(--line);
  animation: np-rise 0.5s var(--ease) 0.12s both;
}

.np__tool {
  position: relative;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 1px solid var(--line-strong);
  background: transparent;
  color: var(--ink-soft);
  cursor: pointer;
  overflow: hidden;
  transition: background 0.2s var(--ease), border-color 0.2s var(--ease),
    color 0.2s var(--ease), transform 0.2s var(--ease), box-shadow 0.2s var(--ease);

  &:hover:not(:disabled) {
    transform: translateY(-2px);
    border-color: var(--ink);
    color: var(--ink);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12);
  }

  &:active:not(:disabled) {
    transform: translateY(0) scale(0.94);
  }

  &:disabled {
    opacity: 0.32;
    cursor: default;
  }

  &.is-on {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
    animation: tool-pop 0.32s var(--ease);
  }
}

.np__tool-glyph {
  /* 不能用 --font-mono：等宽拉丁字体没有中文字形，「译 / 音」会回退到系统宋体，
     和整套 HarmonyOS Sans 混在一起显得糊。这里显式锁到 HarmonyOS Sans SC。 */
  font-family: var(--font-sans);
  font-weight: 500;
  font-size: 15px;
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

.np--limbus .np__badge {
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
</style>

