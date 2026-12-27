<script setup>
import { computed } from 'vue'
import { useDownloadStore } from '../store/downloadStore'
import { useUiStore } from '../store/uiStore'
import Icon from './Icon.vue'

const downloads = useDownloadStore()
const ui = useUiStore()

const clamp = (v) => Math.max(0, Math.min(100, Number(v) || 0))
const updateActive = computed(() => !!ui.updateDownloading)
const active = computed(() => updateActive.value || downloads.hasActive)
const percent = computed(() => {
  if (updateActive.value) return clamp(ui.updateDownloadPercent)
  if (downloads.hasActive) return clamp(downloads.overallPercent)
  return 0
})
const label = computed(() => (updateActive.value ? '正在下载新版本' : '正在下载歌曲'))
</script>

<template>
  <Transition name="dl-orb">
    <div
      v-if="active"
      class="dl-orb-wrap"
      :title="label"
      :aria-label="`${label} ${Math.round(percent)}%`"
      role="status"
    >
      <div class="dl-orb hb-acrylic" :style="{ '--orb-fill': `${Math.round(percent)}%` }">
        <span class="dl-orb__fill" />
        <span class="dl-orb__icon"><Icon name="download" :size="21" /></span>
        <span class="dl-orb__pct hb-mono">{{ Math.round(percent) }}%</span>
      </div>
    </div>
  </Transition>
</template>

<style scoped lang="scss">
/* 右下角下载悬浮球：毛玻璃方块 + 主题色填充占比表示进度 */
.dl-orb-wrap {
  position: fixed;
  right: 22px;
  bottom: 22px;
  z-index: 150;
}

.dl-orb {
  position: relative;
  width: 56px;
  height: 56px;
  display: grid;
  place-items: center;
  border: 1px solid var(--line-strong);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.22);
  overflow: hidden;
  color: var(--ink);
  isolation: isolate;
}

.dl-orb__fill {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: var(--orb-fill, 0%);
  background: var(--accent);
  opacity: 0.82;
  transition: height 0.22s ease;
  z-index: 0;
}

.dl-orb__icon,
.dl-orb__pct {
  position: relative;
  z-index: 1;
}

.dl-orb__icon {
  display: grid;
  place-items: center;
  margin-top: -8px;
}

.dl-orb__pct {
  position: absolute;
  bottom: 6px;
  left: 0;
  right: 0;
  text-align: center;
  font-size: 8px;
  line-height: 1;
  letter-spacing: 0.04em;
}

.dl-orb-enter-active,
.dl-orb-leave-active {
  transition: opacity 0.2s ease, transform 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}

.dl-orb-enter-from,
.dl-orb-leave-to {
  opacity: 0;
  transform: scale(0.78) translateY(8px);
}
</style>
