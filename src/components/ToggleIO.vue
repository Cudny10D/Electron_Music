<script setup>
/**
 * 统一的二值开关：无文字，OFF 灰色、ON 主题色，旋钮用 transform 滑动。
 * 参考 iOS / 网易云设置里的胶囊开关；颜色跟随 --accent，深浅色主题各有一套灰色。
 */
const props = defineProps({
  value: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  // 只给读屏用，不显示在控件上
  label: { type: String, default: '开关' }
})
const emit = defineEmits(['change'])

function toggle() {
  if (props.disabled) return
  emit('change', !props.value)
}
</script>

<template>
  <button
    type="button"
    class="tio"
    :class="{ 'is-on': value, 'tio--disabled': disabled }"
    role="switch"
    :aria-checked="value"
    :aria-label="label"
    :disabled="disabled"
    @click="toggle"
  >
    <span class="tio__knob" />
  </button>
</template>

<style scoped lang="scss">
.tio {
  --sw-off: #a3a096;

  position: relative;
  flex: none;
  width: 46px;
  height: 26px;
  padding: 0;
  border: 1px solid rgba(23, 22, 15, 0.2);
  border-radius: var(--r-sm);
  background: var(--sw-off);
  box-shadow: inset 0 1px 2px rgba(23, 22, 15, 0.1);
  cursor: pointer;
  transition: background 0.22s var(--ease), border-color 0.22s var(--ease),
    box-shadow 0.22s var(--ease);

  &:hover {
    box-shadow: inset 0 1px 2px rgba(23, 22, 15, 0.1), 0 0 0 3px var(--hover);
  }

  &:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: 2px;
  }

  &.is-on {
    background: var(--accent);
    border-color: var(--accent-dark);
    box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14);
  }
}

/* 旋钮保持直角，和全站直角描边语言一致 */
.tio__knob {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 18px;
  height: 18px;
  border: 1px solid rgba(23, 22, 15, 0.16);
  border-radius: var(--r-sm);
  background: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
  transition: transform 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}

.tio.is-on .tio__knob {
  transform: translateX(20px);
}

.tio--disabled {
  opacity: 0.45;
  cursor: not-allowed;
  pointer-events: none;
}

html[data-theme='dark'] .tio {
  --sw-off: #5f5c54;
  border-color: rgba(236, 232, 220, 0.18);
}

html[data-theme='dark'] .tio__knob {
  border-color: rgba(236, 232, 220, 0.18);
  background: #ece8dc;
}
</style>
