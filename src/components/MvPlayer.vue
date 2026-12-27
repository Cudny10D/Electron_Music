<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import QRCode from 'qrcode'
import { useMvStore } from '../store/mvStore'
import { usePlayerStore } from '../store/playerStore'
import { useUiStore } from '../store/uiStore'
import { toggle } from '../utils/player'
import { getMVDetail, getMVUrl } from '../api/mv'
import api from '../utils/windowApi'
import Icon from './Icon.vue'

const mv = useMvStore()
const player = usePlayerStore()
const ui = useUiStore()

const source = ref({
  type: '', // official | local | network | bilibili
  url: '',
  title: '',
  artist: '',
  path: '',
  bvid: '',
  quality: '',
  loading: false,
  error: '',
  progress: 0
})
const input = ref('')
const resolveError = ref('')
const resolving = ref(false)
const offset = ref(0)
const videoEl = ref(null)

const biliAuth = ref(null)
const biliLogin = ref(false)
const biliQr = ref({ img: '', status: '', key: '' })
let biliTimer = 0

let resumeMusic = false
let officialToken = 0
let cacheUnsub = null

const song = computed(() => player.currentSong)
const songKey = computed(() => {
  const s = song.value
  return s ? String(s.id ?? s.name ?? '') : ''
})
const songArtists = computed(() =>
  (song.value?.ar || song.value?.artists || []).map((a) => a.name).filter(Boolean).join(' / ')
)
const canApply = computed(() => !!source.value.url && !!song.value)
const previewTitle = computed(() => source.value.title || song.value?.name || 'MV')
const previewArtist = computed(() => source.value.artist || songArtists.value)
const showBiliLogin = computed(() => source.value.type === 'bilibili' || /(?:bv[0-9a-z]{10})|(?:bilibili)|(?:b23\.tv)|(?:bili2233)/i.test(input.value))

function resetSource(keepInput = false) {
  source.value = { type: '', url: '', title: '', artist: '', path: '', bvid: '', quality: '', loading: false, error: '', progress: 0 }
  if (!keepInput) input.value = ''
}

async function refreshBiliAuth() {
  try {
    const auth = await api.biliAuthGet?.()
    biliAuth.value = auth && auth.cookie ? auth : null
  } catch (_) {
    biliAuth.value = null
  }
}

function stopBiliLoginTimer() {
  if (biliTimer) {
    clearInterval(biliTimer)
    biliTimer = 0
  }
}

async function startBiliLogin() {
  stopBiliLoginTimer()
  biliLogin.value = true
  biliQr.value = { img: '', status: '正在生成二维码…', key: '' }
  const res = await api.biliLoginQr?.()
  if (!res?.ok) {
    biliQr.value.status = res?.error || '生成二维码失败'
    return
  }
  biliQr.value.key = res.key || ''
  biliQr.value.status = '请用 Bilibili 手机 App 扫码登录'
  try {
    biliQr.value.img = await QRCode.toDataURL(res.url, { width: 148, margin: 1, errorCorrectionLevel: 'M' })
  } catch (_) {}
  biliTimer = setInterval(async () => {
    if (!biliLogin.value || !biliQr.value.key) return
    const poll = await api.biliLoginPoll?.(biliQr.value.key)
    if (!biliLogin.value) return
    if (!poll?.ok) {
      biliQr.value.status = poll?.error || '查询登录状态失败'
      return
    }
    if (poll.status === 86101) biliQr.value.status = '等待扫码…'
    else if (poll.status === 86090) biliQr.value.status = '已扫码，请在手机上确认'
    else if (poll.status === 86038) {
      stopBiliLoginTimer()
      biliQr.value.status = '二维码已失效，请刷新'
    } else if (poll.status === 0) {
      stopBiliLoginTimer()
      if (!poll.saved) {
        biliQr.value.status = poll.error || '登录凭证保存失败，请重试'
        return
      }
      await refreshBiliAuth()
      biliLogin.value = false
      ui.toast('Bilibili 登录成功')
      if (source.value.type === 'bilibili' && input.value.trim()) resolveInput()
    } else {
      biliQr.value.status = poll.message || '等待扫码…'
    }
  }, 1500)
}

async function logoutBili() {
  stopBiliLoginTimer()
  await api.biliAuthClear?.()
  biliAuth.value = null
  biliLogin.value = false
  biliQr.value = { img: '', status: '', key: '' }
  ui.toast('已退出 Bilibili 登录')
}

function hostOf(url) {
  try { return new URL(url).host } catch (_) { return '网络视频' }
}

async function loadOfficial() {
  const token = ++officialToken
  if (!mv.id) {
    source.value = { type: 'official', url: '', title: '', artist: '', error: '当前歌曲没有官方 MV，可粘贴视频链接或本地路径', loading: false, progress: 0 }
    return
  }
  source.value = { type: 'official', url: '', title: '', artist: '', loading: true, error: '', progress: 0 }
  try {
    const info = await getMVDetail(mv.id)
    if (token !== officialToken) return
    const data = info?.data || null
    const brs = [...(data?.brs || [])].sort((a, b) => Number(b.br || 0) - Number(a.br || 0))
    const br = Number(brs[0]?.br) || 1080
    const res = await getMVUrl(mv.id, br)
    if (token !== officialToken) return
    const src = res?.data?.url || ''
    if (!src) throw new Error('暂无可用播放地址')
    source.value = {
      type: 'official',
      url: src,
      title: data?.name || mv.name || '官方 MV',
      artist: (data?.artists || []).map((a) => a.name).filter(Boolean).join(' / ') || '官方 MV',
      path: '',
      bvid: '',
      quality: '',
      loading: false,
      error: '',
      progress: 0
    }
  } catch (err) {
    if (token !== officialToken) return
    source.value = { type: 'official', url: '', title: '', artist: '', loading: false, error: err?.message || '官方 MV 加载失败', progress: 0 }
  }
}

async function loadBilibili(rawUrl) {
  const raw = String(rawUrl || input.value || '').trim()
  if (!raw) return
  input.value = raw
  source.value = { type: 'bilibili', url: '', title: '', artist: '', loading: true, error: '', progress: 0 }
  resolving.value = false
  resolveError.value = ''
  try {
    const res = await api.resolveBilibili?.(raw, { useAuth: !!biliAuth.value })
    if (!res?.ok) {
      source.value = { type: 'bilibili', url: '', title: '', artist: '', loading: false, error: res?.error || 'B 站视频解析失败', progress: 0 }
      return
    }
    source.value = {
      type: 'bilibili',
      url: res.url || '',
      title: res.title || 'Bilibili 视频',
      artist: res.artist || 'Bilibili',
      path: res.path || '',
      bvid: res.bvid || '',
      quality: res.qualityLabel || '',
      loading: false,
      error: '',
      progress: 100
    }
  } catch (err) {
    source.value = { type: 'bilibili', url: '', title: '', artist: '', loading: false, error: err?.message || 'B 站视频解析失败', progress: 0 }
  }
}

async function resolveInput() {
  const raw = input.value.trim()
  if (!raw) {
    resolveError.value = '请输入视频链接或本地路径'
    return
  }
  resolving.value = true
  resolveError.value = ''
  try {
    const res = await api.resolveVideoSource?.(raw)
    if (!res?.ok) {
      resolveError.value = res?.error || '无法识别这个来源'
      return
    }
    if (res.type === 'local') {
      source.value = { type: 'local', url: res.url || '', title: res.name || '本地视频', artist: '本地视频', path: res.path || '', loading: false, error: '', progress: 0 }
      return
    }
    if (res.type === 'network') {
      source.value = { type: 'network', url: res.url || '', title: res.name || '网络视频', artist: hostOf(res.url || ''), loading: false, error: '', progress: 0 }
      return
    }
    if (res.type === 'bilibili') {
      input.value = res.url || raw
      await loadBilibili(input.value)
      return
    }
    resolveError.value = '没有识别出本地视频或网络链接'
  } catch (err) {
    resolveError.value = err?.message || '无法识别这个来源'
  } finally {
    resolving.value = false
  }
}

async function pickLocal() {
  resolveError.value = ''
  try {
    const filePath = await api.chooseVideoFile?.()
    if (!filePath) return
    const name = String(filePath).split(/[\\/]/).pop() || '本地视频'
    const res = await api.resolveVideoSource?.(filePath)
    if (res?.ok && res.type === 'local') {
      input.value = res.path || filePath
      source.value = { type: 'local', url: res.url || '', title: res.name || name, artist: '本地视频', path: res.path || filePath, loading: false, error: '', progress: 0 }
    } else {
      resolveError.value = res?.error || '无法读取本地视频'
    }
  } catch (err) {
    resolveError.value = err?.message || '无法读取本地视频'
  }
}

function onInputPaste() {
  nextTick(() => setTimeout(() => resolveInput(), 0))
}

function onVideoError() {
  source.value.url = ''
  source.value.error = source.value.type === 'official'
    ? '官方 MV 加载失败，请检查网络'
    : source.value.type === 'bilibili'
      ? 'B 站缓存视频无法播放'
      : '视频无法播放，请换一个文件或地址'
}

function enterFullscreen() {
  const el = videoEl.value
  if (!el) return
  if (el.requestFullscreen) el.requestFullscreen().catch(() => {})
  else el.webkitRequestFullscreen?.()
}

function close() {
  mv.closeMv()
}

async function applyBackground() {
  if (!source.value.url) return
  if (!song.value) {
    ui.toast('请先播放一首歌，再使用背景视频')
    return
  }
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture()
  } catch (_) {}
  const ok = mv.setBackground(songKey.value, {
    url: source.value.url,
    source: source.value.type,
    offset: Number(offset.value) || 0,
    videoTitle: source.value.title,
    videoArtist: source.value.artist,
    bvid: source.value.bvid || '',
    quality: source.value.quality || ''
  })
  if (!ok) {
    ui.toast('无法使用这个视频作为背景')
    return
  }
  mv.closeMv()
  if (!ui.nowPlayingOpen) ui.toggleNowPlaying(true)
}

function onKeydown(event) {
  if (event.key === 'Escape') {
    if (!mv.open) return
    if (document.fullscreenElement) return
    if (biliLogin.value) {
      biliLogin.value = false
      stopBiliLoginTimer()
      return
    }
    close()
  }
}

function resetPicker() {
  stopBiliLoginTimer()
  biliLogin.value = false
  biliQr.value = { img: '', status: '', key: '' }
  source.value = { type: '', url: '', title: '', artist: '', path: '', bvid: '', quality: '', loading: false, error: '', progress: 0 }
  input.value = ''
  resolveError.value = ''
  resolving.value = false
  offset.value = 0
}

async function handleOpen(open) {
  if (open) {
    resetPicker()
    await refreshBiliAuth()
    const existing = songKey.value ? mv.backgrounds[songKey.value] : null
    if (existing) offset.value = Number(existing.offset) || 0
    if (player.playing) {
      resumeMusic = true
      toggle()
    } else {
      resumeMusic = false
    }
    loadOfficial()
  } else {
    stopBiliLoginTimer()
    biliLogin.value = false
    try { videoEl.value?.pause() } catch (_) {}
    if (resumeMusic && !player.playing) toggle()
    resumeMusic = false
  }
}

onMounted(async () => {
  cacheUnsub = api.onMvCacheProgress?.((data) => {
    if (source.value.type === 'bilibili' && source.value.loading) {
      source.value.progress = Math.max(0, Math.min(100, Number(data?.percent) || 0))
    }
  })
  window.addEventListener('keydown', onKeydown)
  await refreshBiliAuth()
  if (mv.open) await handleOpen(true)
})

onBeforeUnmount(() => {
  officialToken++
  stopBiliLoginTimer()
  window.removeEventListener('keydown', onKeydown)
  try { cacheUnsub?.() } catch (_) {}
  try { videoEl.value?.pause() } catch (_) {}
  if (resumeMusic && !player.playing) toggle()
  resumeMusic = false
})

watch(
  () => mv.open,
  (open) => handleOpen(open)
)
</script>

<template>
  <Teleport to="body">
    <Transition name="mvfade" appear>
      <div v-if="mv.open" class="mvp" role="dialog" aria-modal="true" :aria-label="`${previewTitle} MV`">
        <div class="mvp__win">
          <header class="mvp__head">
            <div class="mvp__info">
              <span class="mvp__label hb-mono">MUSIC VIDEO</span>
              <h2 class="mvp__title hb-clamp-1">{{ previewTitle }}</h2>
              <p v-if="previewArtist" class="mvp__sub hb-clamp-1">{{ previewArtist }}</p>
            </div>
            <div class="mvp__tools">
              <button class="mvp__tool" title="全屏预览" :disabled="!source.url" @click="enterFullscreen">
                <Icon name="maximize" :size="17" />
              </button>
              <button class="mvp__tool" title="关闭 (Esc)" @click="close">
                <Icon name="close" :size="17" />
              </button>
            </div>
          </header>

          <div class="mvp__body">
            <div class="mvp__stage">
              <video
                v-if="source.url"
                :key="source.url"
                ref="videoEl"
                class="mvp__video"
                :src="source.url"
                controls
                autoplay
                playsinline
                @error="onVideoError"
              />
              <div v-else-if="source.loading || resolving" class="mvp__state">
                <span class="mvp__spinner" />
                <p>{{ source.type === 'bilibili' && source.progress ? `正在缓存 B 站视频 ${source.progress}%…` : '正在加载视频…' }}</p>
                <div v-if="source.type === 'bilibili' && source.progress" class="mvp__progress">
                  <span :style="{ width: `${source.progress}%` }" />
                </div>
              </div>
              <div v-else class="mvp__state mvp__state--error">
                <Icon name="video" :size="34" />
                <p>{{ source.error || '粘贴视频链接或本地路径，选择视频后设为全屏背景' }}</p>
              </div>
            </div>

            <aside class="mvp__side">
              <div class="mvp__panel">
                <p class="mvp__panel-title">MV 背景</p>
                <p class="mvp__note">粘贴任意视频链接或本地路径，自动识别官方 MV / 本地 / 网络 / Bilibili；也可直接选本地视频。</p>
                <input
                  v-model="input"
                  class="mvp__input"
                  type="text"
                  placeholder="视频链接 / B 站链接 / 本地路径"
                  @keyup.enter="resolveInput"
                  @paste="onInputPaste"
                />
                <div class="mvp__row">
                  <button class="mvp__btn" :disabled="resolving" @click="resolveInput">
                    {{ resolving ? '识别中…' : '载入' }}
                  </button>
                  <button class="mvp__btn mvp__btn--ghost" @click="pickLocal">选择本地视频</button>
                  <button class="mvp__btn mvp__btn--ghost" @click="loadOfficial">官方 MV</button>
                </div>
                <p v-if="resolveError || source.error" class="mvp__note mvp__note--error">{{ resolveError || source.error }}</p>

                <div v-if="showBiliLogin" class="mvp__auth" :class="{ 'mvp__auth--logged': !!biliAuth }">
                  <template v-if="biliAuth">
                    <img v-if="biliAuth.user?.face" class="mvp__avatar" :src="biliAuth.user.face" alt="" />
                    <div class="mvp__user">
                      <b class="hb-clamp-1">{{ biliAuth.user?.uname || '已登录 Bilibili' }}</b>
                      <span>{{ biliAuth.user?.vipStatus ? '大会员 · 高清可用' : '已登录 · 高清可用' }}</span>
                    </div>
                    <button class="mvp__link" @click="logoutBili">退出</button>
                  </template>
                  <template v-else>
                    <button class="mvp__link mvp__link--accent" @click="startBiliLogin">登录 Bilibili，获取高清视频</button>
                  </template>
                </div>
                <div v-if="biliLogin" class="mvp__qr">
                  <img v-if="biliQr.img" :src="biliQr.img" alt="Bilibili 登录二维码" />
                  <span v-else class="mvp__spinner mvp__spinner--small" />
                  <p>{{ biliQr.status }}</p>
                  <button class="mvp__link" @click="startBiliLogin">刷新二维码</button>
                </div>
                <p v-if="source.type === 'bilibili' && source.title" class="mvp__meta-line hb-clamp-1">
                  {{ source.title }}{{ source.quality ? ` · ${source.quality}` : '' }}
                </p>
              </div>

              <div class="mvp__apply">
                <label class="mvp__offset">
                  <span>同步偏移</span>
                  <input v-model.number="offset" type="number" min="0" step="0.5" />
                  <small>秒</small>
                </label>
                <button class="mvp__apply-btn" :disabled="!canApply" @click="applyBackground">
                  设为全屏背景
                </button>
                <p v-if="!song" class="mvp__note mvp__note--error">请先播放一首歌，才能使用全屏背景视频</p>
              </div>
            </aside>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="scss">
/* 扁平、跟随主题变量：与主应用的纸面/墨色/细线一致 */
.mvp {
  position: fixed;
  inset: 0;
  z-index: 500;
  display: grid;
  place-items: center;
  padding: 22px;
  background: rgba(20, 18, 12, 0.55);

  .mvp__win {
    width: min(1080px, 96vw);
    height: min(640px, calc(100vh - 44px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--line-strong);
  }
}

.mvp__head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 14px 16px 12px 20px;
  background: var(--surface);
  border-bottom: 1px solid var(--line);
}

.mvp__info {
  min-width: 0;
  flex: 1;
}

.mvp__label {
  display: block;
  margin-bottom: 4px;
  font-size: 9px;
  letter-spacing: 0.18em;
  color: var(--accent);
}

.mvp__title {
  margin: 0;
  font-family: var(--font-display), 'PingFang SC', sans-serif;
  font-size: 19px;
  line-height: 1.15;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.mvp__sub {
  margin: 4px 0 0;
  font-size: 11px;
  color: var(--muted);
}

.mvp__tools {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}

.mvp__tool {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  color: var(--ink-soft);
  border: 1px solid transparent;
  background: transparent;
  transition: color 0.16s ease, background 0.16s ease;
  cursor: pointer;

  &:hover:not(:disabled) {
    color: var(--ink);
    background: var(--hover);
  }

  &:disabled {
    opacity: 0.3;
    cursor: default;
  }
}

.mvp__body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
}

.mvp__stage {
  position: relative;
  min-width: 0;
  min-height: 0;
  display: grid;
  place-items: center;
  background: #000;
  overflow: hidden;
}

.mvp__video {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: contain;
  background: #000;
}

.mvp__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 24px;
  color: rgba(255, 255, 255, 0.64);
  font-size: 12px;
  text-align: center;

  p { margin: 0; }
}

.mvp__state--error {
  color: rgba(255, 255, 255, 0.72);
}

.mvp__spinner {
  width: 24px;
  height: 24px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-top-color: rgba(255, 255, 255, 0.86);
  border-radius: 50%;
  animation: mvp-spin 0.8s linear infinite;
}

.mvp__spinner--small {
  width: 20px;
  height: 20px;
}

.mvp__progress {
  width: min(240px, 80%);
  height: 2px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.16);

  span {
    display: block;
    height: 100%;
    background: rgba(255, 255, 255, 0.78);
    transition: width 0.2s ease;
  }
}

.mvp__side {
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  overflow-y: auto;
  background: var(--paper-2);
  border-left: 1px solid var(--line);
  color: var(--ink);

  > * {
    flex: none;
  }
}

.mvp__panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

.mvp__panel-title {
  margin: 0;
  font-family: var(--font-display), 'PingFang SC', sans-serif;
  font-size: 14px;
  font-weight: 700;
  color: var(--ink);
}

.mvp__note {
  margin: 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--muted);
}

.mvp__note--error {
  color: var(--danger);
}

.mvp__meta-line {
  margin: 0;
  font-size: 10px;
  color: var(--accent);
}

.mvp__input {
  width: 100%;
  height: 34px;
  padding: 0 10px;
  font-size: 11px;
  color: var(--ink);
  border: 1px solid var(--line-strong);
  background: var(--field-bg);
  outline: none;

  &::placeholder { color: var(--faint); }
  &:focus { border-color: var(--accent); }
}

.mvp__row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.mvp__btn {
  height: 30px;
  padding: 0 10px;
  font-size: 11px;
  color: var(--ink);
  border: 1px solid var(--line-strong);
  background: transparent;
  cursor: pointer;
  transition: background 0.16s ease, color 0.16s ease;

  &:hover:not(:disabled) {
    background: var(--hover);
  }

  &:disabled {
    opacity: 0.4;
    cursor: default;
  }
}

.mvp__btn--ghost {
  color: var(--ink-soft);
  border-color: var(--line);
}

.mvp__auth {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--line);
  background: transparent;

  &.mvp__auth--logged {
    border-color: var(--line);
  }
}

.mvp__avatar {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  object-fit: cover;
  flex: none;
  border: 1px solid var(--line);
}

.mvp__user {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;

  b {
    font-size: 11px;
    font-weight: 600;
    color: var(--ink);
  }

  span {
    font-size: 9px;
    color: var(--accent);
  }
}

.mvp__link {
  flex: none;
  padding: 0;
  font-size: 10px;
  color: var(--accent);
  border: none;
  background: transparent;
  cursor: pointer;

  &:hover { color: var(--ink); }
}

.mvp__link--accent {
  font-size: 11px;
}

.mvp__qr {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  padding: 10px;
  border: 1px solid var(--line);
  background: var(--surface);

  img {
    width: 142px;
    height: 142px;
    background: #fff;
  }

  p {
    margin: 0;
    font-size: 10px;
    line-height: 1.4;
    text-align: center;
    color: var(--muted);
  }
}

.mvp__apply {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.mvp__offset {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 10px;
  color: var(--muted);

  input {
    width: 58px;
    height: 26px;
    padding: 0 6px;
    font-family: var(--font-mono), monospace;
    font-size: 11px;
    color: var(--ink);
    border: 1px solid var(--line);
    background: var(--field-bg);
    outline: none;
  }

  small {
    font-size: 9px;
    color: var(--faint);
  }
}

.mvp__apply-btn {
  width: 100%;
  height: 38px;
  font-family: var(--font-display), 'PingFang SC', sans-serif;
  font-size: 13px;
  font-weight: 700;
  color: var(--on-accent);
  border: 1px solid var(--accent-dark);
  background: var(--accent);
  cursor: pointer;
  transition: filter 0.16s ease, opacity 0.16s ease;

  &:hover:not(:disabled) { filter: brightness(1.06); }
  &:disabled { opacity: 0.35; cursor: default; }
}

@keyframes mvp-spin {
  to { transform: rotate(360deg); }
}

/* 选源浮屏进出：遮罩淡入 + 面板轻微下沉，保持与全站一致的克制动效 */
.mvfade-enter-active,
.mvfade-leave-active {
  transition: opacity 0.24s ease;
}

.mvfade-enter-from,
.mvfade-leave-to {
  opacity: 0;
}

.mvfade-enter-active .mvp__win,
.mvfade-leave-active .mvp__win {
  transition: transform 0.36s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.24s ease;
}

.mvfade-enter-from .mvp__win,
.mvfade-leave-to .mvp__win {
  transform: translateY(14px) scale(0.985);
  opacity: 0;
}

@media (max-width: 860px) {
  .mvp__body {
    grid-template-columns: minmax(0, 1fr) 250px;
  }
}
</style>
