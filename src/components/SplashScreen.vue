<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * 启动动画：
 *   0.0s 居中显示 ELECTRON 字标 + 进度条
 *   2.3s 字标非线性缩小并平移进左上角标题栏，同时遮罩淡出
 *   3.0s 移除遮罩，主界面可交互
 */
const HOLD_MS = 2300
const TOTAL_MS = 3000

const visible = ref(true)
const docking = ref(false)
const fading = ref(false)
const progress = ref(0)
const logoStyle = ref({})

let raf = 0
let timers = []

function measure() {
  const logo = document.querySelector('.splash__logo')
  const target = document.querySelector('.titlebar .brand__mark')
  if (!logo || !target) return
  const a = logo.getBoundingClientRect()
  const b = target.getBoundingClientRect()
  // 目标点 - 当前点（字标中心对齐标题栏字标中心）
  const dx = b.left + b.width / 2 - (a.left + a.width / 2)
  const dy = b.top + b.height / 2 - (a.top + a.height / 2)
  const scale = Math.max(0.18, b.width / a.width)
  logoStyle.value = {
    '--dx': `${dx.toFixed(1)}px`,
    '--dy': `${dy.toFixed(1)}px`,
    '--scale': scale.toFixed(3)
  }
}

function tick(start) {
  const t = Math.min(1, (performance.now() - start) / TOTAL_MS)
  // 进度条三段式：前段快、中段缓、尾段收束
  progress.value = Math.round((1 - Math.pow(1 - t, 2.2)) * 100)
  if (t < 1) raf = requestAnimationFrame(() => tick(start))
}

onMounted(() => {
  measure()
  timers.push(setTimeout(() => measure(), 120))
  const start = performance.now()
  raf = requestAnimationFrame(() => tick(start))

  timers.push(
    setTimeout(() => {
      measure()
      docking.value = true
    }, HOLD_MS)
  )
  timers.push(setTimeout(() => (fading.value = true), HOLD_MS + 420))
  timers.push(setTimeout(() => (visible.value = false), TOTAL_MS))
  window.addEventListener('resize', measure)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  timers.forEach((t) => clearTimeout(t))
  window.removeEventListener('resize', measure)
})
</script>

<template>
  <div
    v-if="visible"
    class="splash"
    :class="{ 'is-docking': docking, 'is-fading': fading }"
  >
    <div class="splash__stage">
      <span class="splash__logo hb-wordmark" :style="logoStyle" />
      <div class="splash__bar">
        <span class="splash__fill" :style="{ width: progress + '%' }" />
      </div>
      <div class="splash__meta hb-mono">
        <span>ELECTRON MUSIC</span>
        <span>{{ progress }}%</span>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.splash {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: grid;
  place-items: center;
  background: var(--paper);
  transition: opacity 0.5s var(--ease);
  pointer-events: all;
}

.splash.is-fading {
  opacity: 0;
  pointer-events: none;
}

.splash__stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 18px;
  width: min(320px, 56vw);
}

/* 字标：先居中，再滑到标题栏（位移与缩放由 JS 量出来） */
.splash__logo {
  height: 44px;
  color: var(--ink);
  transform: translate3d(0, 0, 0) scale(1);
  transform-origin: center center;
  transition: transform 0.72s cubic-bezier(0.16, 1, 0.3, 1);
  will-change: transform;
}

.splash.is-docking .splash__logo {
  transform: translate3d(var(--dx, 0), var(--dy, 0), 0) scale(var(--scale, 0.3));
}

.splash__bar {
  width: 100%;
  height: 2px;
  background: var(--track);
  overflow: hidden;
  transition: opacity 0.3s var(--ease);
}

.splash.is-docking .splash__bar {
  opacity: 0;
}

.splash__fill {
  display: block;
  height: 100%;
  background: var(--accent);
  transition: width 0.1s linear;
}

.splash__meta {
  display: flex;
  justify-content: space-between;
  width: 100%;
  font-size: 9px;
  letter-spacing: 0.16em;
  color: var(--faint);
  transition: opacity 0.3s var(--ease);
}

.splash.is-docking .splash__meta {
  opacity: 0;
}

/* 低性能模式直接跳过动画（全局已禁用 transition） */
html.low-perf .splash__logo,
html.low-perf .splash__fill {
  transition: none;
}
</style>
