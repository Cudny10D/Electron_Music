<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import QRCode from 'qrcode'
import { useUiStore } from '../store/uiStore'
import { shareLink } from '../utils/share'

const ui = useUiStore()
const canvasRef = ref(null)
const error = ref('')

const payload = computed(() => ui.phoneShare)
const url = computed(() => (payload.value ? shareLink(payload.value.type || 'song', payload.value.id) : ''))

// 网易云 App 也能直接吃 orpheus:// 协议，链接兜底更通用
const qrText = computed(() => url.value)

async function draw() {
  if (!canvasRef.value || !qrText.value) return
  try {
    await QRCode.toCanvas(canvasRef.value, qrText.value, {
      width: 248,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#17160f', light: '#ffffff' }
    })
    error.value = ''
  } catch (err) {
    error.value = String(err?.message || err)
  }
}

function close() {
  ui.closePhoneShare()
}

function onKey(ev) {
  if (ev.key === 'Escape') close()
}

watch(() => ui.phoneShare, (v) => {
  if (v) requestAnimationFrame(draw)
})

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Transition name="phonefade">
    <div v-if="payload" class="phone" @click.self="close">
      <div class="phone__card hb-acrylic">
        <button class="phone__x" title="关闭 (Esc)" @click="close">×</button>

        <div class="phone__head">
          <span class="hb-mono">SCAN TO OPEN / 扫码在手机打开</span>
        </div>

        <div class="phone__qr">
          <canvas ref="canvasRef" />
        </div>

        <div class="phone__meta">
          <p class="phone__name hb-clamp-1">{{ payload.name || '未命名' }}</p>
          <p v-if="payload.sub" class="phone__sub hb-clamp-1">{{ payload.sub }}</p>
        </div>

        <p class="phone__hint hb-mono">
          手机网易云音乐 → 右上角「扫一扫」；也可用相机扫描后直接跳转
        </p>

        <p v-if="error" class="phone__err hb-mono">二维码生成失败：{{ error }}</p>

        <div class="phone__link hb-mono">{{ qrText }}</div>
      </div>
    </div>
  </Transition>
</template>

<style scoped lang="scss">
.phone {
  position: fixed;
  inset: 0;
  z-index: 320;
  display: grid;
  place-items: center;
  background: rgba(20, 18, 12, 0.55);
  backdrop-filter: blur(4px);
}

/* 无论毛玻璃透明度设置如何，手机分享面板都固定 85% 不透明 */
.phone__card.hb-acrylic {
  background: var(--glass-fixed-85) !important;
}

.phone__card {
  position: relative;
  width: 340px;
  padding: 20px 22px 16px;
  border: 1px solid var(--ink);
  box-shadow: 6px 6px 0 rgba(0, 0, 0, 0.12);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.phone__x {
  position: absolute;
  right: 10px;
  top: 8px;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;

  &:hover {
    color: var(--ink);
  }
}

.phone__head {
  font-size: 9px;
  letter-spacing: 0.14em;
  color: var(--accent);
  align-self: flex-start;
}

.phone__qr {
  padding: 10px;
  background: #fff;
  border: 1px solid var(--line);

  canvas {
    display: block;
    width: 248px;
    height: 248px;
    image-rendering: pixelated;
  }
}

.phone__meta {
  width: 100%;
  text-align: center;
}

.phone__name {
  font-size: 14px;
  font-weight: 700;
  color: var(--ink);
}

.phone__sub {
  margin-top: 2px;
  font-size: 11px;
  color: var(--muted);
}

.phone__hint {
  font-size: 9px;
  letter-spacing: 0.08em;
  color: var(--muted);
  text-align: center;
  line-height: 1.6;
}

.phone__err {
  font-size: 10px;
  color: var(--danger);
}

.phone__link {
  /* 链接要保留大小写，别被 .hb-mono 的 uppercase 影响 */
  text-transform: none;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--line);
  font-size: 9px;
  color: var(--faint);
  text-align: center;
  word-break: break-all;
}

.phonefade-enter-active,
.phonefade-leave-active {
  transition: opacity 0.18s var(--ease);
}

.phonefade-enter-from,
.phonefade-leave-to {
  opacity: 0;
}
</style>
