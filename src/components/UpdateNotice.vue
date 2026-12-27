<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import MarkdownBlock from './MarkdownBlock.vue'
import { useUiStore } from '../store/uiStore'

const props = defineProps({
  /** available = 发现新版本；updated = 刚刚更新完 */
  mode: { type: String, default: 'available' },
  version: { type: String, default: '' },
  current: { type: String, default: '' },
  body: { type: String, default: '' },
  url: { type: String, default: '' },
  /** 可自动下载安装时传 { name, url, size } */
  asset: { type: Object, default: null }
})

const emit = defineEmits(['update', 'close', 'install'])
const ui = useUiStore()

const skipNext = ref(false)

/* ---- 下载进度 ---- */
const phase = ref('idle') // idle | downloading | done | error
const received = ref(0)
const total = ref(props.asset?.size || 0)
const savedFile = ref('')
const errorText = ref('')
let unsubscribe = null
const starting = ref(false)
const downloadId = ref(null)

const percent = computed(() => {
  if (!total.value) return 0
  return Math.min(100, Math.round((received.value / total.value) * 100))
})

const sizeText = computed(() => {
  const mb = (n) => (n / 1024 / 1024).toFixed(1) + ' MB'
  if (!total.value) return ''
  return `${mb(received.value)} / ${mb(total.value)}`
})

function stopProgress() {
  if (typeof unsubscribe === 'function') unsubscribe()
  unsubscribe = null
}

/** 关闭 / 取消时真正中止主进程的下载，避免关掉浮屏后还在后台拖安装包 */
function cancelDownload() {
  if (phase.value === 'downloading' && downloadId.value) {
    window.windowApi?.cancelUpdate?.(downloadId.value)
  }
  ui.updateDownloading = false
  downloadId.value = null
  stopProgress()
}

function closeNotice(skip = false) {
  if (phase.value === 'downloading') cancelDownload()
  emit('close', { skip: skip === true && skipNext.value })
}

async function startDownload() {
  if (!props.asset || phase.value === 'downloading') return
  if (downloadId.value) {
    window.windowApi?.cancelUpdate?.(downloadId.value)
    downloadId.value = null
  }
  starting.value = true
  phase.value = 'downloading'
  received.value = 0
  total.value = props.asset.size || 0
  ui.updateDownloading = true
  ui.updateDownloadPercent = 0
  stopProgress()
  unsubscribe = window.windowApi?.onUpdateProgress?.((data) => {
    // 只处理当前这次下载，避免旧任务的事件串进来
    if (downloadId.value && data.id && data.id !== downloadId.value) return
    if (data.phase === 'progress') {
      received.value = data.received || 0
      if (data.total) total.value = data.total
      ui.updateDownloadPercent = total.value
        ? Math.min(100, Math.round((received.value / total.value) * 100))
        : 0
    } else if (data.phase === 'done') {
      phase.value = 'done'
      downloadId.value = null
      savedFile.value = data.file || ''
      if (data.total) {
        total.value = data.total
        received.value = data.total
      }
      ui.updateDownloading = false
      ui.updateDownloadPercent = 100
      stopProgress()
    } else if (data.phase === 'error') {
      phase.value = 'error'
      downloadId.value = null
      errorText.value = data.error || '下载失败'
      ui.updateDownloading = false
      stopProgress()
    }
  })
  const res = await window.windowApi?.downloadUpdate?.({ url: props.asset.url, fileName: props.asset.name })
  starting.value = false
  if (res?.ok) {
    downloadId.value = res.id || null
  } else {
    phase.value = 'error'
    errorText.value = res?.error || '下载失败'
    ui.updateDownloading = false
    stopProgress()
  }
}

function installNow() {
  if (phase.value === 'done' && savedFile.value) emit('install', savedFile.value)
}

function openPage() {
  emit('update', { skip: skipNext.value })
}

onBeforeUnmount(() => {
  if (phase.value === 'downloading') cancelDownload()
  ui.updateDownloading = false
  stopProgress()
})

const title = computed(() =>
  props.mode === 'updated' ? '已更新到 ' + props.version : '发现新版本 ' + props.version
)
const subtitle = computed(() =>
  props.mode === 'updated'
    ? '当前版本 ' + props.current + ' · 以下是这个版本的变化'
    : '当前版本 ' + props.current + ' · 更新内容见下'
)
</script>

<template>
  <Transition name="un">
    <aside class="un hb-acrylic" role="dialog" aria-live="polite">
      <header class="un__head">
        <span class="un__cap hb-mono">UPDATE / 更新</span>
        <button class="un__x" aria-label="关闭" @click="closeNotice()">×</button>
      </header>

      <h2 class="un__title">{{ title }}</h2>
      <p class="un__sub hb-mono">{{ subtitle }}</p>

      <div v-if="body" class="un__body">
        <MarkdownBlock :source="body" />
      </div>

      <div v-if="mode === 'available'" class="un__check">
        <label class="un__label">
          <input v-model="skipNext" type="checkbox" />
          <span>下个版本前不再提醒</span>
        </label>
      </div>

      <!-- 下载进度 -->
      <div v-if="phase === 'downloading' || phase === 'done'" class="un__progress">
        <div class="un__bar">
          <span class="un__bar-fill" :style="{ width: (phase === 'done' ? 100 : percent) + '%' }" />
        </div>
        <div class="un__bar-meta hb-mono">
          <span>{{ phase === 'done' ? '下载完成' : percent + '%' }}</span>
          <span>{{ sizeText }}</span>
        </div>
      </div>
      <p v-if="phase === 'error'" class="un__error hb-mono">下载失败：{{ errorText }}</p>
      <button v-if="phase === 'error'" class="un__fallback hb-mono" @click="openPage">
        改用浏览器下载
      </button>

      <div class="un__actions">
        <template v-if="mode === 'available'">
          <button class="un__btn un__btn--ghost hb-mono" @click="closeNotice(true)">
            {{ phase === 'done' ? '稍后' : '取消' }}
          </button>
          <button
            v-if="phase !== 'done'"
            class="un__btn un__btn--primary hb-mono"
            :disabled="!asset || phase === 'downloading'"
            @click="asset ? startDownload() : openPage()"
          >
            {{ phase === 'downloading' ? '下载中…' : asset ? (phase === 'error' ? '重试下载' : '下载并安装') : '前往下载页' }}
          </button>
          <button v-else class="un__btn un__btn--primary hb-mono" @click="installNow">
            立即安装并重启
          </button>
        </template>
        <button v-else class="un__btn un__btn--primary hb-mono" @click="emit('close')">知道了</button>
      </div>
    </aside>
  </Transition>
</template>

<style scoped lang="scss">
/* 无论毛玻璃透明度设置如何，更新提示面板都固定 85% 不透明 */
.un.hb-acrylic {
  background: var(--glass-fixed-85) !important;
}

.un {
  position: fixed;
  right: 22px;
  bottom: 96px;
  z-index: 260;
  width: 380px;
  max-width: calc(100vw - 44px);
  padding: 16px 18px 14px;
  border: 1px solid var(--ink);
  box-shadow: 6px 6px 0 rgba(0, 0, 0, 0.12);
  color: var(--ink);
}

.un__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.un__cap {
  font-size: 9px;
  letter-spacing: 0.16em;
  color: var(--accent);
}

.un__x {
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;

  &:hover {
    color: var(--ink);
  }
}

.un__title {
  margin: 0 0 4px;
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0.01em;
}

.un__sub {
  margin: 0 0 10px;
  font-size: 10px;
  letter-spacing: 0.06em;
  color: var(--muted);
}

.un__body {
  margin: 0 0 12px;
  max-height: 200px;
  overflow: auto;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  padding: 8px 2px;

  :deep(.md__h--1) {
    display: none;
  }
}

.un__check {
  margin-bottom: 12px;
}

.un__label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: var(--muted);
  cursor: pointer;

  input {
    width: 13px;
    height: 13px;
    accent-color: var(--accent);
    cursor: pointer;
  }
}

.un__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.un__btn {
  padding: 7px 14px;
  border: 1px solid var(--ink);
  background: transparent;
  color: var(--ink);
  font-size: 11px;
  letter-spacing: 0.08em;
  cursor: pointer;
  transition: background 0.18s ease, color 0.18s ease;

  &--ghost:hover {
    background: var(--accent-weak);
  }

  &--primary {
    background: var(--ink);
    color: var(--paper);

    &:hover {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--on-accent, #fff);
    }
  }
}

.un__progress {
  margin: 0 0 12px;
}

.un__bar {
  height: 4px;
  background: var(--line);
  overflow: hidden;
}

.un__bar-fill {
  display: block;
  height: 100%;
  background: var(--accent);
  transition: width 0.2s linear;
}

.un__bar-meta {
  display: flex;
  justify-content: space-between;
  margin-top: 5px;
  font-size: 10px;
  color: var(--muted);
  letter-spacing: 0.06em;
}

.un__error {
  margin: 0 0 6px;
  font-size: 11px;
  color: #a93226;
  word-break: break-word;
}

.un__fallback {
  display: inline-block;
  margin: 0 0 10px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  font-size: 9px;
  letter-spacing: 0.08em;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;

  &:hover {
    color: var(--ink);
  }
}

.un__btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.un-enter-active,
.un-leave-active {
  transition: opacity 0.24s ease, transform 0.24s ease;
}

.un-enter-from,
.un-leave-to {
  opacity: 0;
  transform: translateY(10px);
}
</style>
