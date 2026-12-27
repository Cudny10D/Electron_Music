<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { usePlayerStore } from '../store/playerStore'
import { useSettingsStore } from '../store/settingsStore'
import { useUiStore } from '../store/uiStore'
import {
  cyclePlayMode,
  isLiked,
  next,
  prev,
  seek,
  setVolume,
  toggle,
  toggleLike
} from '../utils/player'
import Icon from './Icon.vue'

const props = defineProps({
  song: { type: Object, default: null },
  lines: { type: Array, default: () => [] },
  activeIndex: { type: Number, default: -1 },
  progress: { type: Number, default: 0 },
  duration: { type: Number, default: 0 },
  showTrans: { type: Boolean, default: true },
  showRoma: { type: Boolean, default: false },
  showLyric: { type: Boolean, default: true }
})

const emit = defineEmits(['toggle-lyric', 'toggle-trans', 'toggle-roma', 'toggle-comment'])

const player = usePlayerStore()
const settings = useSettingsStore()
const charStep = computed(() => Math.max(0.02, (Number(settings.limbusCharMs) || 100) / 1000))
const ui = useUiStore()

// 底部栏的静音键：记住上一次音量，再点恢复
const lastVolume = ref(0.7)
const muted = computed(() => player.volume <= 0.001)
function toggleMute() {
  if (muted.value) {
    setVolume(lastVolume.value || 0.7)
    return
  }
  lastVolume.value = player.volume
  setVolume(0)
}

const liked = computed(() => isLiked(props.song))
function onLike() {
  toggleLike(props.song)
}

const MODE_ICONS = ['mode-sequential', 'mode-loop', 'mode-one', 'mode-shuffle']
const MODE_NAMES = ['顺序播放', '列表循环', '单曲循环', '随机播放']

const cover = computed(() => props.song?.al?.picUrl || '')
const currentLine = computed(() => props.lines[props.activeIndex] || null)
const artistLabel = computed(() => {
  const list = props.song?.ar || []
  const mili = list.find((a) => /^mili$/i.test((a.name || '').trim()))
  return mili?.name || list[0]?.name || 'Mili'
})

const currentText = computed(
  () => currentLine.value?.text || props.song?.name || ''
)

/* ---- 背景取色：舞台底色跟随当前专辑封面 ----
   取色走 canvas：封面 CDN 带 Access-Control-Allow-Origin: *，
   加 crossOrigin 后不会被 taint；本地封面取色失败就退回默认紫。 */
const DEFAULT_WASH = {
  '--lb-top': '#261c69',
  '--lb-mid': '#1b1250',
  '--lb-deep': '#130e37',
  '--lb-glow': 'rgba(86, 66, 178, 0.3)',
  '--lb-halo': 'rgba(124, 58, 237, 0.35)',
  '--lb-bar': 'rgba(11, 7, 30, 0.92)'
}

const palette = ref(null)
let colorToken = 0

function withSize(url, size) {
  if (!url) return ''
  // data:/file: 这类地址拼参数会直接坏掉，原样使用
  if (!/^https?:/i.test(url)) return url
  return `${url}${url.includes('?') ? '&' : '?'}param=${size}y${size}`
}

function hslToRgb(h, s, l) {
  s /= 100
  l /= 100
  const k = (n) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0) * 255, f(8) * 255, f(4) * 255]
}

function relLuminance(h, s, l) {
  const [r, g, b] = hslToRgb(h, s, l).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// 反算一个色相的 L，使其感知亮度落在目标值：二分 18 次足够精确
function toneFor(h, s, target) {
  let lo = 1
  let hi = 45
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2
    if (relLuminance(h, s, mid) > target) hi = mid
    else lo = mid
  }
  return ((lo + hi) / 2).toFixed(1)
}

function pickPalette(img) {
  const size = 28
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, size, size)

  let { data } = ctx.getImageData(0, 0, size, size)
  let hx = 0
  let hy = 0
  let satSum = 0
  let weight = 0

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255
    const g = data[i + 1] / 255
    const b = data[i + 2] / 255
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const lum = (max + min) / 2
    const d = max - min
    // 丢掉近黑、近白和灰像素：它们对「这张封面是什么颜色」没有代表性
    if (lum < 0.08 || lum > 0.94 || d < 0.03) continue

    const sat = d / (1 - Math.abs(2 * lum - 1) || 1)
    // 权重：越饱和越有代表性，过亮/过暗的权重降一点
    const w = Math.pow(sat, 1.35) * (1 - Math.abs(lum - 0.5) * 0.7) + 0.01
    let hue
    if (max === r) hue = ((g - b) / d) % 6
    else if (max === g) hue = (b - r) / d + 2
    else hue = (r - g) / d + 4
    const rad = ((hue * 60) * Math.PI) / 180
    // 色相是环形的，用向量累加，避免红/品红之间取平均跑成青色
    hx += Math.cos(rad) * w
    hy += Math.sin(rad) * w
    satSum += sat * w
    weight += w
  }

  if (weight < 0.4) return null
  let hue = (Math.atan2(hy, hx) * 180) / Math.PI
  if (hue < 0) hue += 360
  const sat = satSum / weight
  // 黑白/灰阶封面不硬染，保留默认紫
  if (sat < 0.12) return null

  const H = Math.round(hue)
  // 上限压住饱和度：太荧光会抢掉白字和金色投影，也失去「深色舞台」的质感
  const S = Math.round(Math.min(60, Math.max(30, sat * 100)))
  return {
    // 同样的 HSL 亮度，黄绿比蓝紫亮得多；按感知亮度反算 L，
    // 保证任何封面的舞台底色暗度一致、白字对比稳定
    '--lb-top': `hsl(${H} ${S}% ${toneFor(H, S, 0.042)}%)`,
    '--lb-mid': `hsl(${H} ${Math.min(72, S + 6)}% ${toneFor(H, Math.min(72, S + 6), 0.022)}%)`,
    '--lb-deep': `hsl(${H} ${Math.min(78, S + 10)}% ${toneFor(H, Math.min(78, S + 10), 0.011)}%)`,
    '--lb-glow': `hsla(${H} ${Math.min(75, S + 8)}% 52% / 0.26)`,
    '--lb-halo': `hsla(${H} ${Math.min(78, S + 12)}% 56% / 0.32)`,
    '--lb-bar': `hsla(${H} ${Math.min(80, S + 10)}% 7% / 0.92)`
  }
}

watch(
  () => cover.value,
  (url) => {
    const token = ++colorToken
    if (!url) {
      palette.value = null
      return
    }
    const img = new Image()
    if (/^https?:/i.test(url)) img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    img.onload = () => {
      if (token !== colorToken) return
      try {
        palette.value = pickPalette(img)
      } catch {
        // 跨域/本地文件 taint 时取不到像素，保持默认色
        palette.value = null
      }
    }
    img.onerror = () => {
      if (token === colorToken) palette.value = null
    }
    img.src = withSize(url, 140)
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  // 让未完成的取色回调失效
  colorToken += 1
})

const washStyle = computed(() => palette.value || DEFAULT_WASH)
const washKey = computed(() => (palette.value ? palette.value['--lb-top'] : 'default'))

// 完全按参考 Limbuslikelrc 的节奏：每个字符独立按 0.1s 间隔出现，
// 出现时从下方跳出并带一点回弹，之后持续 ±1.5px 的随机抖动。
function pseudo(n) {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453
  return x - Math.floor(x)
}

function makeChars(text, line, keyPrefix, forceOn = false) {
  return Array.from(String(text || '')).map((char, i) => {
    const appear = (line?.time ?? 0) - 0.2 + i * charStep.value
    const r1 = pseudo(i * 7.31 + (line?.time ?? 0) * 13.7 + 1)
    const r2 = pseudo(i * 3.97 + (line?.time ?? 0) * 7.9 + 2)
    const r3 = pseudo(i * 5.13 + (line?.time ?? 0) * 11.3 + 3)
    return {
      key: `${keyPrefix}-${i}`,
      char,
      on: forceOn || props.progress >= appear,
      style: {
        '--sx': `${(r1 * 3 - 1.5).toFixed(1)}px`,
        '--sy': `${(r2 * 3 - 1.5).toFixed(1)}px`,
        '--shake-delay': `-${(r3 * 0.6).toFixed(2)}s`
      }
    }
  })
}

const currentChars = computed(() => {
  const line = currentLine.value
  if (!line) return []
  return makeChars(line.text, line, `${line.time}`)
})

const currentTransChars = computed(() => {
  const line = currentLine.value
  if (!props.showTrans || !line?.trans) return []
  return makeChars(line.trans, line, `${line.time}-t`)
})

// 环绕句的字符：已经全部出现，只保留抖动
function makeStaticChars(text, seed) {
  return Array.from(String(text || '')).map((char, i) => {
    const r1 = pseudo(i * 7.31 + seed * 13.7 + 1)
    const r2 = pseudo(i * 3.97 + seed * 7.9 + 2)
    const r3 = pseudo(i * 5.13 + seed * 11.3 + 3)
    return {
      char,
      style: {
        '--sx': `${(r1 * 3 - 1.5).toFixed(1)}px`,
        '--sy': `${(r2 * 3 - 1.5).toFixed(1)}px`,
        '--shake-delay': `-${(r3 * 0.6).toFixed(2)}s`
      }
    }
  })
}

// 环绕唱片散落的歌词：前 2 行 + 后 2 行，按参考图的四个位置落位
const SLOTS = [
  { x: 35, y: 19, rot: -7, scale: 0.95 },
  { x: 70, y: 17, rot: 5, scale: 0.95 },
  { x: 20, y: 47, rot: -8, scale: 0.95 },
  { x: 73, y: 56, rot: 6, scale: 0.95 }
]

function clip(text) {
  const chars = Array.from(String(text || '').replace(/\s+/g, ' ').trim())
  return chars.length > 16 ? `${chars.slice(0, 16).join('')}…` : chars.join('')
}

const orbitLines = computed(() => {
  const out = []
  const lines = props.lines
  const idx = props.activeIndex
  if (idx < 0) return out

  for (let d = 1; d <= 2; d++) {
    for (const i of [idx - d, idx + d]) {
      const line = lines[i]
      if (!line?.text) continue
      const text = clip(line.text)
      if (!text) continue
      if (out.some((w) => w.text === text)) continue
      out.push({ key: `${line.time}-${i}`, text, time: line.time })
      if (out.length === 4) break
    }
    if (out.length === 4) break
  }

  return out.map((w, i) => ({
    ...w,
    ...SLOTS[i],
    chars: makeStaticChars(w.text, w.time)
  }))
})

const progressPct = computed(() => {
  if (!props.duration) return 0
  return Math.min(100, Math.max(0, (props.progress / props.duration) * 100))
})

function onBarClick(event) {
  if (!props.duration) return
  const rect = event.currentTarget.getBoundingClientRect()
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  seek(ratio * props.duration)
}
</script>

<template>
  <section class="lb" :class="{ 'is-playing': player.playing }" :style="washStyle">
    <!-- 背景底色跟随封面：换色时两层交叉淡入，避免渐变直接跳变 -->
    <Transition name="lbwash">
      <div :key="washKey" class="lb__wash" :style="washStyle" />
    </Transition>

    <div v-if="settings.limbusShowDisc" class="lb__disc">
      <div class="lb__vinyl">
        <div class="lb__label">
          <img v-if="cover" :src="withSize(cover, 500)" alt="" />
          <Icon v-else name="disc" :size="54" />
        </div>
      </div>

      <svg class="lb__arm" viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
        <path
          d="M52 4 C 49.5 17, 63 27, 79 33"
          fill="none"
          stroke="#f4efe2"
          stroke-width="2.5"
          stroke-linecap="round"
        />
        <circle cx="52" cy="4" r="3.4" fill="#f4efe2" />
        <circle cx="79" cy="33" r="2.6" fill="#f4efe2" />
      </svg>
    </div>

    <template v-if="showLyric">
    <p
      v-for="w in orbitLines"
      :key="w.key"
      class="lb__word"
      :style="{
        left: `${w.x}%`,
        top: `${w.y}%`,
        '--rot': `${w.rot}deg`,
        '--scale': w.scale
      }"
    ><span
      v-for="(c, i) in w.chars"
      :key="i"
      class="lb-char lb-char--static"
    ><span class="lb-char__in" :style="c.style">{{ c.char }}</span></span></p>

    <div class="lb__current">
      <p class="lb__current-text">
        <template v-if="currentLine">
          <span
            v-for="c in currentChars"
            :key="c.key"
            class="lb-char"
            :class="{ 'is-on': c.on }"
            :style="c.style"
          ><span class="lb-char__in">{{ c.char }}</span></span>
        </template>
        <template v-else>{{ currentText }}</template>
      </p>
      <p class="lb__song">{{ song?.name }}</p>
      <p class="lb__artist">{{ artistLabel }}</p>
      <p v-if="currentTransChars.length" class="lb__trans">
        <span
          v-for="c in currentTransChars"
          :key="c.key"
          class="lb-char lb-char--trans"
          :class="{ 'is-on': c.on }"
          :style="c.style"
        ><span class="lb-char__in">{{ c.char }}</span></span>
      </p>
    </div>

    </template>

    <footer class="lb__bar">
      <div class="lb__progress" @click="onBarClick">
        <span class="lb__progress-fill" :style="{ width: `${progressPct}%` }">
          <i class="lb__progress-knob" />
        </span>
      </div>

      <div class="lb__bar-inner">
        <div class="lb__now">
          <div class="lb__now-text">
            <span class="lb__now-title">{{ song?.name || '未在播放' }}</span>
            <span class="lb__now-artist">{{ artistLabel }}</span>
          </div>
          <button
            class="lb__like"
            :class="{ 'is-on': liked }"
            :title="liked ? '取消喜欢' : '喜欢'"
            @click="onLike"
          >
            <Icon name="heart" :size="18" />
          </button>
          <button class="lb__icon-btn" title="评论" @click="emit('toggle-comment')">
            <Icon name="comment" :size="17" />
          </button>
        </div>

        <div class="lb__controls">
          <button
            class="lb__ctrl lb__ctrl--minor"
            :title="MODE_NAMES[player.playMode]"
            @click="cyclePlayMode()"
          >
            <Icon :name="MODE_ICONS[player.playMode]" :size="16" />
          </button>
          <button class="lb__ctrl lb__ctrl--skip" title="上一首" @click="prev()">
            <Icon name="prev" :size="18" />
          </button>
          <button
            class="lb__ctrl lb__ctrl--main"
            :title="player.playing ? '暂停' : '播放'"
            @click="toggle()"
          >
            <Icon :name="player.playing ? 'pause' : 'play'" :size="17" />
          </button>
          <button class="lb__ctrl lb__ctrl--skip" title="下一首" @click="next()">
            <Icon name="next" :size="18" />
          </button>
          <button class="lb__ctrl lb__ctrl--minor" title="播放队列" @click="ui.toggleQueue()">
            <Icon name="queue" :size="16" />
          </button>
        </div>

        <div class="lb__tools">
          <button class="lb__tool" :class="{ 'is-on': showLyric }" title="歌词" @click="emit('toggle-lyric')">T</button>
          <button class="lb__tool" :class="{ 'is-on': showTrans }" title="翻译" @click="emit('toggle-trans')">译</button>
          <button class="lb__tool" :class="{ 'is-on': showRoma }" title="罗马音" @click="emit('toggle-roma')">音</button>
          <button
            class="lb__icon-btn"
            :title="muted ? '取消静音' : '静音'"
            @click="toggleMute"
          >
            <Icon :name="muted ? 'mute' : 'volume'" :size="18" />
          </button>
        </div>
      </div>
    </footer>
  </section>
</template>

<style scoped lang="scss">
/* Limbus Company 风格彩蛋：参考 Limbuslikelrc 的深紫舞台 */
.lb {
  --lb-word: clamp(23px, 3.15vw, 42px);
  position: absolute;
  inset: 0;
  z-index: 2;
  overflow: hidden;
  /* 底色由 .lb__wash 提供，这里只做兜底，防止交叉淡入的空档透出下层 */
  background: #0b0818;
  color: #fff;
  user-select: none;
  isolation: isolate;
}

.lb__wash {
  position: absolute;
  inset: 0;
  z-index: -1;
  background:
    /* 暗角：把视线收进唱片，四周压暗也保证散落歌词的对比 */
    radial-gradient(120% 92% at 50% 45%, transparent 40%, rgba(0, 0, 0, 0.42) 100%),
    radial-gradient(95% 70% at 50% 40%, var(--lb-glow, rgba(86, 66, 178, 0.3)), transparent 72%),
    linear-gradient(
      180deg,
      var(--lb-top, #261c69) 0%,
      var(--lb-mid, #1b1250) 55%,
      var(--lb-deep, #130e37) 100%
    );
}

/* 换歌换色：新旧两层同时存在，一层淡出一层淡入。
   用 animation 而不是 transition——元素插入即可播放，
   不必等下一帧先绘制 opacity:0 的起始态。 */
.lbwash-enter-active,
.lbwash-leave-active {
  animation-duration: 0.9s;
  animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
  animation-fill-mode: both;
}

.lbwash-enter-active {
  animation-name: lbwash-in;
}

.lbwash-leave-active {
  animation-name: lbwash-out;
}

@keyframes lbwash-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes lbwash-out {
  from { opacity: 1; }
  to { opacity: 0; }
}

/* ---- 黑胶唱片 ---- */
.lb__disc {
  position: absolute;
  left: 50%;
  top: 44%;
  width: clamp(250px, 26vw, 360px);
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
}

.lb__vinyl {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background:
    radial-gradient(circle at 50% 50%, #221d2e 0 30.5%, transparent 31%),
    repeating-radial-gradient(
      circle at 50% 50%,
      #0e0c15 0 2px,
      #1d1a27 2px 3px,
      #13111b 3px 5px
    );
  box-shadow:
    0 34px 90px rgba(0, 0, 0, 0.6),
    inset 0 0 0 1px rgba(255, 255, 255, 0.07),
    inset 0 0 44px rgba(0, 0, 0, 0.65);
}

.lb__label {
  position: absolute;
  inset: 20%;
  border-radius: 50%;
  overflow: hidden;
  display: grid;
  place-items: center;
  color: rgba(255, 255, 255, 0.5);
  box-shadow: 0 0 26px var(--lb-halo, rgba(124, 58, 237, 0.35));

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

.lb__arm {
  position: absolute;
  left: 0;
  top: -18%;
  width: 100%;
  height: 60%;
  overflow: visible;
  z-index: 3;
  filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.45));
  transform-origin: 52% 7%;
  transform: rotate(0deg);
}

.lb.is-playing .lb__arm {
  animation: lb-arm 7s ease-in-out infinite alternate;
}

@keyframes lb-arm {
  from { transform: rotate(-1.2deg); }
  to { transform: rotate(1.2deg); }
}

/* ---- 环绕歌词 ---- */
.lb__word {
  position: absolute;
  z-index: 4;
  max-width: 32vw;
  font-family: var(--font-text), sans-serif;
  font-weight: 800;
  font-size: calc(var(--lb-word) * var(--scale, 1));
  line-height: 1.12;
  letter-spacing: 0.01em;
  color: #fffeef;
  white-space: nowrap;
  transform: translate(-50%, -50%) rotate(var(--rot, 0deg));
  animation: lb-word-in 0.5s cubic-bezier(0.22, 0.61, 0.36, 1) both;
}

@keyframes lb-word-in {
  from { opacity: 0; transform: translate(-50%, -50%) rotate(var(--rot, 0deg)) scale(0.94); }
  to { opacity: 1; transform: translate(-50%, -50%) rotate(var(--rot, 0deg)) scale(1); }
}

/* ---- 当前行 + 歌名 / 歌手 / 翻译 ---- */
.lb__current {
  position: absolute;
  left: 50%;
  bottom: 13.5%;
  width: 86%;
  transform: translateX(-50%);
  text-align: center;
}

.lb__current-text {
  margin: 0;
  font-family: var(--font-text), sans-serif;
  font-weight: 800;
  font-size: clamp(26px, 3.8vw, 50px);
  line-height: 1.12;
  letter-spacing: 0.025em;
  color: #fffeef;
  white-space: pre-wrap;
  word-break: break-word;
}

/* 逐字符：每个字按 0.1s 间隔独立跳出，落位后持续轻微抖动 */
.lb-char {
  display: inline-block;
  white-space: pre;
  opacity: 0;
}

.lb-char.is-on {
  animation: lb-char-pop 0.3s cubic-bezier(0.18, 1.4, 0.32, 1) both;
}

.lb-char--static {
  opacity: 1;
}

.lb-char__in {
  display: inline-block;
  color: inherit;
  /* 四向 1px 深色轮廓 + 3px 金色实心投影，避免 stroke 吃掉白色填充 */
  text-shadow:
    -1.5px -1.5px 0 #1d180f,
    1.5px -1.5px 0 #1d180f,
    -1.5px 1.5px 0 #1d180f,
    1.5px 1.5px 0 #1d180f,
    3.5px 3.5px 0 #d8a523;
  animation: lb-shake 0.62s ease-in-out infinite;
  animation-delay: var(--shake-delay, 0s);
}

.lb__current-text .lb-char__in {
  text-shadow:
    -2px -2px 0 #1d180f,
    2px -2px 0 #1d180f,
    -2px 2px 0 #1d180f,
    2px 2px 0 #1d180f,
    4.5px 4.5px 0 #d8a523;
}

.lb-char--trans .lb-char__in {
  text-shadow:
    -1px -1px 0 #1d180f,
    1px -1px 0 #1d180f,
    -1px 1px 0 #1d180f,
    1px 1px 0 #1d180f,
    2px 2px 0 #b8901c;
}

@keyframes lb-char-pop {
  0% { opacity: 0; transform: translateY(12px) scale(0.3); }
  60% { opacity: 1; transform: translateY(-3px) scale(1.12); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}

@keyframes lb-shake {
  0%, 100% { transform: translate(0, 0); }
  25% { transform: translate(var(--sx, 1px), var(--sy, 1px)); }
  50% { transform: translate(calc(var(--sx, 1px) * -1), var(--sy, 1px)); }
  75% { transform: translate(var(--sx, 1px), calc(var(--sy, 1px) * -1)); }
}

.lb__song {
  margin: 7px 0 0;
  font-family: var(--font-text), sans-serif;
  font-size: clamp(13px, 1.35vw, 18px);
  font-weight: 600;
  color: #e8d7a6;
  letter-spacing: 0.01em;
}

.lb__artist {
  margin: 2px 0 0;
  font-family: var(--font-mono), monospace;
  font-size: 9px;
  letter-spacing: 0.14em;
  color: rgba(190, 170, 120, 0.82);
}

.lb__trans {
  margin: 10px 0 0;
  font-size: clamp(11px, 1.05vw, 14px);
  font-weight: 500;
  color: rgba(219, 203, 160, 0.92);
}

/* ---- 底部播放栏 ---- */
.lb__bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 3;
  height: 68px;
  background: var(--lb-bar, rgba(11, 7, 30, 0.92));
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(16px);
  transition: background-color 0.9s cubic-bezier(0.22, 1, 0.36, 1);
}

/* 进度条：细线 + 已播放亮色 + 末端菱形标记（参考播放栏的做法） */
.lb__progress {
  position: absolute;
  top: -1px;
  left: 0;
  right: 0;
  height: 3px;
  background: rgba(255, 255, 255, 0.1);
  cursor: pointer;

  &::after {
    content: '';
    position: absolute;
    inset: -8px 0;
  }
}

.lb__progress-fill {
  position: relative;
  display: block;
  height: 100%;
  background: linear-gradient(90deg, rgba(216, 165, 35, 0.5), #e8c766);
  box-shadow: 0 0 10px rgba(216, 165, 35, 0.5);
}

.lb__progress-knob {
  position: absolute;
  right: -3px;
  top: 50%;
  width: 6px;
  height: 6px;
  background: #ffeaa6;
  transform: translateY(-50%) rotate(45deg);
  box-shadow: 0 0 8px rgba(255, 234, 166, 0.9);
}

.lb__bar-inner {
  position: relative;
  height: 100%;
  display: flex;
  align-items: center;
  padding: 0 24px;
}

.lb__now {
  width: 27%;
  min-width: 180px;
  display: flex;
  align-items: center;
  gap: 8px;
  overflow: hidden;
}

.lb__now-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.lb__now-title {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: rgba(255, 255, 255, 0.94);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lb__now-artist {
  font-size: 11.5px;
  color: rgba(190, 170, 120, 0.62);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lb__like {
  width: 24px;
  height: 24px;
  flex: none;
  display: grid;
  place-items: center;
  color: rgba(255, 255, 255, 0.5);
  transition: color 0.16s, transform 0.16s;

  &:hover {
    color: #ff7a8c;
  }

  &:active {
    transform: scale(0.9);
  }

  &.is-on {
    color: #ff3b5c;

    /* 已喜欢时把线框心形填实 */
    :deep(svg) {
      fill: currentColor;
      stroke: none;
    }
  }
}

/* 中间：模式、上一首、圆形主按钮、下一首、队列 */
.lb__controls {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  gap: 20px;
}

.lb__ctrl {
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: rgba(255, 255, 255, 0.74);
  transition: background 0.16s, color 0.16s, transform 0.16s;

  &:hover {
    background: rgba(255, 255, 255, 0.08);
    color: #fff;
  }

  &:active {
    transform: scale(0.94);
  }

  /* 循环、队列这类次要功能更暗，避免和切歌键抢注意力 */
  &--minor {
    color: rgba(255, 255, 255, 0.46);

    &:hover {
      color: rgba(255, 255, 255, 0.92);
    }
  }

  /* 主按钮：半透明浅圆 + 白色实心图标，不是实心白底 */
  &--main {
    width: 48px;
    height: 48px;
    background: rgba(255, 255, 255, 0.13);
    color: #fff;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);

    &:hover {
      background: rgba(255, 255, 255, 0.2);
      color: #fff;
    }

    &:active {
      transform: scale(0.96);
    }
  }
}

/* 右侧：极简文字标签与图标，默认无底色 */
.lb__tools {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 16px;
}

.lb__tool {
  height: 26px;
  padding: 0 8px;
  display: grid;
  place-items: center;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: rgba(230, 226, 245, 0.48);
  font-family: var(--font-sans);
  font-size: 12px;
  transition: color 0.16s, border-color 0.16s, background 0.16s;

  &:hover {
    border-color: rgba(255, 255, 255, 0.18);
    color: rgba(255, 255, 255, 0.92);
  }

  &.is-on {
    border-color: transparent;
    color: #e8c766;
    text-shadow: 0 0 10px rgba(216, 165, 35, 0.35);

    &:hover {
      border-color: rgba(216, 165, 35, 0.32);
    }
  }
}

.lb__icon-btn {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  color: rgba(230, 226, 245, 0.5);
  transition: color 0.16s;

  &:hover {
    color: rgba(255, 255, 255, 0.95);
  }
}

@media (max-width: 900px) {
  .lb__bar-inner {
    padding: 0 16px;
  }

  .lb__now {
    width: 30%;
    min-width: 0;
  }

  .lb__controls {
    gap: 12px;
  }

  .lb__tools {
    gap: 6px;
  }
}
</style>

<style lang="scss">
/* 彩蛋页里点播放队列时，抽屉（z-index 60）要压在播放页（z-index 80）之上。
   QueuePanel 的 .queue[data-v-x] 优先级同为 0,2,0，这里再加一个 .queue 提权。 */
body:has(.np--limbus) .player {
  visibility: hidden;
  pointer-events: none;
}

.np--limbus ~ .queue.queue {
  z-index: 90;
  /* 彩蛋的底部栏是 68px，不是主界面的 --player，抽屉要让开它 */
  bottom: 68px;
}
</style>
