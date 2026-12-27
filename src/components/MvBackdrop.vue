<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { usePlayerStore } from '../store/playerStore'
import { useUiStore } from '../store/uiStore'
import { useMvStore } from '../store/mvStore'
import { next, prev, toggle } from '../utils/player'
import Icon from './Icon.vue'

const player = usePlayerStore()
const ui = useUiStore()
const mv = useMvStore()

const videoRef = ref(null)
const controlsVisible = ref(false)
const pipActive = ref(false)
const videoError = ref('')
let hideTimer = 0

const song = computed(() => player.currentSong)
const songKey = computed(() => {
  const s = song.value
  return s ? String(s.id ?? s.name ?? '') : ''
})
const bg = computed(() => (songKey.value ? mv.backgrounds[songKey.value] || null : null))
const visible = computed(() => !!bg.value && ui.nowPlayingOpen)
const showControls = computed(() => controlsVisible.value || !!videoError.value)
const artists = computed(() =>
  (song.value?.ar || song.value?.artists || []).map((a) => a.name).filter(Boolean).join(' / ')
)
const shouldPlay = computed(() => !!bg.value && player.playing && (visible.value || pipActive.value))

function targetTime() {
  const v = videoRef.value
  const progress = Number(player.progress) || 0
  const offset = Math.max(0, Number(bg.value?.offset) || 0)
  const duration = v?.duration
  if (!Number.isFinite(duration) || duration <= 0.1) return Math.max(0, progress + offset)
  const start = Math.min(offset, Math.max(0, duration - 0.05))
  const span = Math.max(0.05, duration - start)
  return start + (((progress % span) + span) % span)
}

function syncVideo(force = false) {
  const v = videoRef.value
  if (!v || !bg.value) return
  try { v.muted = true } catch (_) {}
  const target = targetTime()
  if (force || Math.abs(Number(v.currentTime) - target) > 0.8) {
    try { v.currentTime = target } catch (_) {}
  }
  if (shouldPlay.value) {
    if (v.paused) v.play().catch(() => {})
  } else if (!v.paused) {
    v.pause()
  }
}

function onLoadedMetadata() {
  syncVideo(true)
}

function onVideoError() {
  videoError.value = '背景视频加载失败'
  controlsVisible.value = true
  try { videoRef.value?.pause() } catch (_) {}
}

function onEnterPip() {
  pipActive.value = true
  syncVideo(true)
}

function onLeavePip() {
  pipActive.value = false
  nextTick(() => syncVideo(true))
}

function onMouseMove(event) {
  if (!visible.value) return
  // 只有靠近右下角的热区才显示控制条
  const near = event.clientX >= innerWidth - 360 && event.clientY >= innerHeight - 210
  clearTimeout(hideTimer)
  if (near) {
    controlsVisible.value = true
  } else if (controlsVisible.value) {
    hideTimer = setTimeout(() => {
      controlsVisible.value = false
    }, 550)
  }
}

function onMouseLeave() {
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    controlsVisible.value = false
  }, 350)
}

async function togglePip() {
  const v = videoRef.value
  if (!v) return
  try {
    if (document.pictureInPictureElement === v) {
      await document.exitPictureInPicture()
    } else {
      if (v.readyState < 1) {
        ui.toast('视频还没准备好，请稍后再试')
        return
      }
      await v.requestPictureInPicture()
    }
  } catch (err) {
    ui.toast(`画中画不可用：${err?.message || err}`)
  }
}

async function closeMv() {
  clearTimeout(hideTimer)
  controlsVisible.value = false
  try {
    if (document.pictureInPictureElement === videoRef.value) await document.exitPictureInPicture()
  } catch (_) {}
  mv.clearBackground(songKey.value)
}

async function exitPipIfAny() {
  try {
    if (document.pictureInPictureElement === videoRef.value) await document.exitPictureInPicture()
  } catch (_) {}
}

watch(
  () => player.progress,
  () => syncVideo(false)
)
watch(
  () => player.playing,
  () => syncVideo(false)
)
watch(
  () => bg.value,
  async (value) => {
    videoError.value = ''
    controlsVisible.value = false
    if (!value) {
      pipActive.value = false
      try {
        if (document.pictureInPictureElement === videoRef.value) await document.exitPictureInPicture()
      } catch (_) {}
      return
    }
    await nextTick()
    const v = videoRef.value
    if (!v) return
    try { v.pause() } catch (_) {}
    try { v.load() } catch (_) {}
    // 等 metadata 后再定位；部分源可能在 load 后立刻可用
    nextTick(() => syncVideo(true))
  }
)
watch(
  () => visible.value,
  async (isVisible) => {
    controlsVisible.value = false
    if (isVisible) {
      // 返回全屏时先退出画中画，展示全屏背景并按歌曲进度重新同步
      await exitPipIfAny()
      await nextTick()
      syncVideo(true)
    } else if (!pipActive.value) {
      try { videoRef.value?.pause() } catch (_) {}
    }
  }
)

onMounted(() => {
  nextTick(() => syncVideo(true))
})

onBeforeUnmount(() => {
  clearTimeout(hideTimer)
  try { videoRef.value?.pause() } catch (_) {}
})
</script>

<template>
  <Transition name="mvbgfade">
    <div
      v-if="bg"
      class="mvbg"
      :class="{ 'is-visible': visible, 'is-controls': showControls, 'has-error': !!videoError }"
      @mousemove="onMouseMove"
      @mouseleave="onMouseLeave"
    >
      <video
        ref="videoRef"
        class="mvbg__video"
        :src="bg.url"
        muted
        playsinline
        preload="auto"
        @loadedmetadata="onLoadedMetadata"
        @error="onVideoError"
        @enterpictureinpicture="onEnterPip"
        @leavepictureinpicture="onLeavePip"
      />

      <div class="mvbg__shade" />

      <div v-if="videoError" class="mvbg__error">
        <Icon name="video" :size="34" />
        <p>{{ videoError }}</p>
        <span>移动鼠标到右下角关闭 MV</span>
      </div>

      <div class="mvbg__meta">
        <h1 class="mvbg__title hb-clamp-1">{{ song?.name || '' }}</h1>
        <p v-if="artists" class="mvbg__artist hb-clamp-1">{{ artists }}</p>
      </div>

      <div class="mvbg__controls">
        <button class="mvbg__btn" title="上一首" @click="prev()">
          <Icon name="prev" :size="19" />
        </button>
        <button class="mvbg__btn mvbg__btn--main" :title="player.playing ? '暂停' : '播放'" @click="toggle()">
          <Icon :name="player.playing ? 'pause' : 'play'" :size="19" />
        </button>
        <button class="mvbg__btn" title="下一首" @click="next()">
          <Icon name="next" :size="19" />
        </button>
        <span class="mvbg__sep" />
        <button
          class="mvbg__btn"
          :class="{ 'is-active': pipActive }"
          :title="pipActive ? '退出画中画' : '画中画看 MV'"
          @click="togglePip"
        >
          <Icon name="picture-in-picture" :size="18" />
        </button>
        <button class="mvbg__btn mvbg__btn--mv" title="关闭 MV 背景" @click="closeMv">
          MV<Icon name="close" :size="14" />
        </button>
      </div>
    </div>
  </Transition>
</template>

<style scoped lang="scss">
.mvbg {
  position: fixed;
  inset: 0;
  z-index: 105;
  background: #000;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.25s ease;

  &.is-visible {
    opacity: 1;
    pointer-events: auto;
  }
}

.mvbg__video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #000;
  transition: transform 0.58s cubic-bezier(0.16, 1, 0.3, 1);
}

.mvbg__shade {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.22s ease;
  background:
    linear-gradient(to bottom, rgba(0, 0, 0, 0.55) 0%, rgba(0, 0, 0, 0) 26%),
    linear-gradient(to top, rgba(0, 0, 0, 0.62) 0%, rgba(0, 0, 0, 0) 32%);
}

.mvbg.is-controls .mvbg__shade {
  opacity: 1;
}

.mvbg__meta {
  position: absolute;
  top: 28px;
  left: 32px;
  right: 32px;
  pointer-events: none;
  color: #fff;
  opacity: 0;
  transform: translateY(-6px);
  transition: opacity 0.24s ease, transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
  text-shadow: 0 2px 18px rgba(0, 0, 0, 0.55);
}

.mvbg.is-controls .mvbg__meta {
  opacity: 1;
  transform: translateY(0);
}

.mvbg__title {
  margin: 0;
  max-width: 72vw;
  font-family: var(--font-display), 'PingFang SC', sans-serif;
  font-size: clamp(22px, 2.2vw, 32px);
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.02em;
  color: #fff;
}

.mvbg__artist {
  margin: 7px 0 0;
  font-size: 12px;
  letter-spacing: 0.03em;
  color: rgba(255, 255, 255, 0.68);
}

.mvbg__controls {
  position: absolute;
  right: 28px;
  bottom: 26px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 10px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(10, 12, 16, 0.58);
  backdrop-filter: blur(18px) saturate(1.1);
  -webkit-backdrop-filter: blur(18px) saturate(1.1);
  box-shadow: 0 10px 35px rgba(0, 0, 0, 0.32);
  opacity: 0;
  pointer-events: none;
  transform: translateY(8px);
  transition: opacity 0.22s ease, transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
}

.mvbg.is-controls .mvbg__controls {
  opacity: 1;
  pointer-events: auto;
  transform: translateY(0);
}

.mvbg__btn {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  color: rgba(255, 255, 255, 0.78);
  border: 1px solid transparent;
  background: transparent;
  transition: color 0.16s ease, background 0.16s ease, border-color 0.16s ease;
  cursor: pointer;

  &:hover {
    color: #fff;
    background: rgba(255, 255, 255, 0.11);
  }

  &.is-active {
    color: var(--accent);
    background: rgba(255, 255, 255, 0.12);
  }
}

.mvbg__btn--main {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border-color: rgba(255, 255, 255, 0.34);
  color: #fff;
}

.mvbg__sep {
  width: 1px;
  height: 22px;
  margin: 0 2px;
  background: rgba(255, 255, 255, 0.16);
}

.mvbg__btn--mv {
  width: auto;
  padding: 0 8px;
  display: flex;
  align-items: center;
  gap: 5px;
  font-family: var(--font-mono), monospace;
  font-size: 10px;
  letter-spacing: 0.08em;
  color: rgba(255, 255, 255, 0.7);
}

.mvbg__error {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: rgba(255, 255, 255, 0.7);
  text-align: center;

  p { margin: 0; font-size: 13px; }
  span { font-size: 11px; color: rgba(255, 255, 255, 0.42); }
}

.mvbgfade-enter-active,
.mvbgfade-leave-active {
  transition: opacity 0.34s ease;
}

.mvbg.mvbgfade-enter-from,
.mvbg.mvbgfade-leave-to {
  opacity: 0;
}

/* 开启 MV：画面轻微推近淡入 */
.mvbgfade-enter-active .mvbg__video {
  transition: transform 0.58s cubic-bezier(0.16, 1, 0.3, 1);
}

.mvbgfade-enter-from .mvbg__video {
  transform: scale(1.045);
}

/* 关闭 MV：画面略放大淡出，露出原播放器 */
.mvbgfade-leave-to .mvbg__video {
  transform: scale(1.025);
}
</style>
