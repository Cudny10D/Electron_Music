<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps({
  modelValue: { type: String, default: '#6f754d' }
})
const emit = defineEmits(['update:modelValue', 'change'])

/* ---------- 颜色转换 ---------- */
function hexToRgb(hex) {
  const m = String(hex || '').replace('#', '')
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m.padEnd(6, '0')
  return {
    r: parseInt(full.slice(0, 2), 16) || 0,
    g: parseInt(full.slice(2, 4), 16) || 0,
    b: parseInt(full.slice(4, 6), 16) || 0
  }
}

function rgbToHex(r, g, b) {
  const to = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
  return '#' + to(r) + to(g) + to(b)
}

function rgbToHsv(r, g, b) {
  const rr = r / 255
  const gg = g / 255
  const bb = b / 255
  const max = Math.max(rr, gg, bb)
  const min = Math.min(rr, gg, bb)
  const d = max - min
  let h = 0
  if (d) {
    if (max === rr) h = ((gg - bb) / d) % 6
    else if (max === gg) h = (bb - rr) / d + 2
    else h = (rr - gg) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: max ? d / max : 0, v: max }
}

function hsvToRgb(h, s, v) {
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  let r = 0
  let g = 0
  let b = 0
  if (h < 60) [r, g, b] = [c, x, 0]
  else if (h < 120) [r, g, b] = [x, c, 0]
  else if (h < 180) [r, g, b] = [0, c, x]
  else if (h < 240) [r, g, b] = [0, x, c]
  else if (h < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255)
  }
}

/* ---------- 状态 ---------- */
const hsv = ref(rgbToHsv(hexToRgb(props.modelValue).r, hexToRgb(props.modelValue).g, hexToRgb(props.modelValue).b))
const hex = computed(() => {
  const { r, g, b } = hsvToRgb(hsv.value.h, hsv.value.s, hsv.value.v)
  return rgbToHex(r, g, b)
})
const rgb = computed(() => hsvToRgb(hsv.value.h, hsv.value.s, hsv.value.v))

watch(
  () => props.modelValue,
  (v) => {
    const cur = hex.value
    if (String(v).toLowerCase() === cur.toLowerCase()) return
    const { r, g, b } = hexToRgb(v)
    hsv.value = rgbToHsv(r, g, b)
  }
)

let raf = 0
function emitSoon() {
  cancelAnimationFrame(raf)
  raf = requestAnimationFrame(() => {
    emit('update:modelValue', hex.value)
    emit('change', hex.value)
  })
}

/* ---------- 色板拖动 ---------- */
const boardRef = ref(null)
const dragging = ref(false)

function updateBoard(e) {
  const el = boardRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const s = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
  const v = 1 - Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
  hsv.value = { ...hsv.value, s, v }
  emitSoon()
}

function onBoardDown(e) {
  dragging.value = true
  e.currentTarget.setPointerCapture?.(e.pointerId)
  updateBoard(e)
}

function onBoardMove(e) {
  if (!dragging.value) return
  updateBoard(e)
}

function onBoardUp(e) {
  dragging.value = false
  e.currentTarget.releasePointerCapture?.(e.pointerId)
}

/* ---------- 色相条 ---------- */
const hueRef = ref(null)
const hueDragging = ref(false)

function updateHue(e) {
  const el = hueRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const h = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * 360
  hsv.value = { ...hsv.value, h: h === 360 ? 0 : h }
  emitSoon()
}

/* ---------- RGB 输入 ---------- */
function setChannel(key, value) {
  const n = Math.max(0, Math.min(255, Number(value) || 0))
  const next = { ...rgb.value, [key]: n }
  hsv.value = rgbToHsv(next.r, next.g, next.b)
  emitSoon()
}

function setHex(value) {
  if (!/^#?[0-9a-f]{6}$/i.test(String(value).trim())) return
  const { r, g, b } = hexToRgb(value)
  hsv.value = rgbToHsv(r, g, b)
  emitSoon()
}

/* ---------- 自定义色（最多 3） ---------- */
const MAX_CUSTOM = 3
const custom = ref([])

function loadCustom() {
  try {
    const raw = localStorage.getItem('accent:custom')
    const list = raw ? JSON.parse(raw) : []
    custom.value = Array.isArray(list) ? list.slice(0, MAX_CUSTOM) : []
  } catch (err) {
    custom.value = []
  }
}

function saveCustom(list) {
  custom.value = list.slice(0, MAX_CUSTOM)
  try {
    localStorage.setItem('accent:custom', JSON.stringify(custom.value))
  } catch (err) {
    // 存不下就只在内存里保留
  }
}

function addCustom() {
  const value = hex.value
  const list = custom.value.filter((c) => c.toLowerCase() !== value.toLowerCase())
  list.unshift(value)
  saveCustom(list)
}

function removeCustom(index) {
  const list = custom.value.slice()
  list.splice(index, 1)
  saveCustom(list)
}

function pickCustom(value) {
  const { r, g, b } = hexToRgb(value)
  hsv.value = rgbToHsv(r, g, b)
  emitSoon()
}

loadCustom()
onBeforeUnmount(() => cancelAnimationFrame(raf))
</script>

<template>
  <div class="cp">
    <!-- 饱和度 / 明度色板 -->
    <div
      ref="boardRef"
      class="cp__board"
      :style="{ backgroundColor: `hsl(${hsv.h} 100% 50%)` }"
      @pointerdown="onBoardDown"
      @pointermove="onBoardMove"
      @pointerup="onBoardUp"
      @pointercancel="onBoardUp"
    >
      <span class="cp__white" />
      <span class="cp__black" />
      <span
        class="cp__dot"
        :style="{ left: hsv.s * 100 + '%', top: (1 - hsv.v) * 100 + '%' }"
      />
    </div>

    <!-- 色相 -->
    <div
      ref="hueRef"
      class="cp__hue"
      @pointerdown="(e) => { hueDragging = true; e.currentTarget.setPointerCapture?.(e.pointerId); updateHue(e) }"
      @pointermove="(e) => { if (hueDragging) updateHue(e) }"
      @pointerup="(e) => { hueDragging = false; e.currentTarget.releasePointerCapture?.(e.pointerId) }"
    >
      <span class="cp__hue-dot" :style="{ left: (hsv.h / 360) * 100 + '%' }" />
    </div>

    <!-- 预览 + RGB -->
    <div class="cp__row">
      <span class="cp__preview" :style="{ background: hex }" />
      <label class="cp__field"><input :value="rgb.r" type="number" min="0" max="255" @change="setChannel('r', $event.target.value)" /><span>R</span></label>
      <label class="cp__field"><input :value="rgb.g" type="number" min="0" max="255" @change="setChannel('g', $event.target.value)" /><span>G</span></label>
      <label class="cp__field"><input :value="rgb.b" type="number" min="0" max="255" @change="setChannel('b', $event.target.value)" /><span>B</span></label>
    </div>

    <div class="cp__row cp__row--hex">
      <input class="cp__hex" :value="hex.toUpperCase()" @change="setHex($event.target.value)" />
      <button class="cp__btn" type="button" @click="addCustom">存为常用</button>
    </div>

    <div class="cp__custom">
      <button
        v-for="(c, i) in custom"
        :key="c + i"
        class="cp__chip"
        :style="{ background: c }"
        :title="c + '（右键删除）'"
        @click="pickCustom(c)"
        @contextmenu.prevent="removeCustom(i)"
      />
      <span v-for="n in MAX_CUSTOM - custom.length" :key="'e' + n" class="cp__chip cp__chip--empty" />
    </div>
  </div>
</template>

<style scoped lang="scss">
.cp {
  width: 236px;
  display: grid;
  gap: 8px;
}

.cp__board {
  position: relative;
  width: 100%;
  height: 150px;
  cursor: crosshair;
  touch-action: none;
  overflow: hidden;
}

.cp__white,
.cp__black {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.cp__white {
  background: linear-gradient(to right, #fff, rgba(255, 255, 255, 0));
}

.cp__black {
  background: linear-gradient(to top, #000, rgba(0, 0, 0, 0));
}

.cp__dot {
  position: absolute;
  width: 12px;
  height: 12px;
  margin: -6px 0 0 -6px;
  border-radius: 50%;
  border: 2px solid #fff;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5);
  pointer-events: none;
}

.cp__hue {
  position: relative;
  height: 14px;
  background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);
  cursor: pointer;
  touch-action: none;
}

.cp__hue-dot {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  margin: -6px 0 0 -6px;
  border-radius: 50%;
  border: 2px solid #fff;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5);
  pointer-events: none;
}

.cp__row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.cp__preview {
  width: 34px;
  height: 30px;
  border: 1px solid rgba(0, 0, 0, 0.22);
  flex: none;
}

.cp__field {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--muted);

  input {
    width: 46px;
    height: 22px;
    padding: 0 4px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--ink);
    font-family: var(--font-mono);
    font-size: 11px;
    text-align: center;
    appearance: textfield;
  }
}

.cp__row--hex {
  justify-content: space-between;
}

.cp__hex {
  flex: 1;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--line-strong);
  background: var(--surface-2);
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.04em;
}

.cp__btn {
  height: 26px;
  padding: 0 12px;
  white-space: nowrap;
  flex: none;
  border: 1px solid var(--ink);
  background: transparent;
  color: var(--ink);
  font-size: 11px;
  cursor: pointer;

  &:hover {
    background: var(--accent-weak);
  }
}

.cp__custom {
  display: flex;
  gap: 6px;
}

.cp__chip {
  width: 30px;
  height: 22px;
  border: 1px solid rgba(0, 0, 0, 0.22);
  cursor: pointer;

  &--empty {
    border-style: dashed;
    cursor: default;
    opacity: 0.5;
  }
}
</style>
