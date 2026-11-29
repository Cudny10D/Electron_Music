<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import wordFontUrl from '../assets/fonts/chivo-black-italic.woff'

/**
 * P3R 全屏菜单背景：把「01 / MAIN」两个巨型字压在**人物后、水面里**。
 *
 * 参考项目（3809596633）的做法：视频是 4096×2160，左侧 3840px 是画面，
 * 右侧 256px 是人物遮罩（白=人物，两段 512×1080 上下叠放），
 * 用 WebGL 片元着色器按遮罩决定哪里画字，于是字会被人物挡住。
 * 这里把同一套着色器与字画布（Chivo Black Italic）搬过来。
 */
const props = defineProps({
  src: { type: String, required: true },
  index: { type: String, default: '01' },
  word: { type: String, default: 'MAIN' },
  // false = 先不播，等外部 start()（用于开头有 intro 的情况，避免背景提前空转）
  autoStart: { type: Boolean, default: true },
  // 播放倍速：2 = 两倍速
  rate: { type: Number, default: 1 }
})

const emit = defineEmits(['ready'])
const cv = ref(null)
let signalReady = false

const VW = 3840
const VH = 2160
const TW = 4096
const MW = 1024

// 400px 字形的画布矩阵（含 90° 旋转），与参考项目一致
const NUM_M = [0, 1.9536, -2.64, -0.1544, -171, 55.1]
const NUM_GAP = 184
const MAIN_M = [-0.0023, 1.6027, -2.0475, -0.1192, -30.3, 501.4]

const VS = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }'
const FS = `precision highp float;
  uniform sampler2D uVid, uWord;
  uniform float uH, uS, uShow;
  uniform vec2 uO, uWordO;
  const vec2 TS = vec2(${TW}., ${VH}.);
  void main() {
    vec2 v = (vec2(gl_FragCoord.x, uH - gl_FragCoord.y) - uO) / uS;
    vec3 c = texture2D(uVid, clamp(v, vec2(.5), vec2(${VW}. - .5, ${VH}. - .5)) / TS).rgb;
    vec2 w = (v - uWordO) / vec2(${MW}., ${VH}.);
    if (v.x < ${MW}. && w.x >= 0. && w.x <= 1. && w.y >= 0. && w.y <= 1.) {
      vec4 t = texture2D(uWord, w);
      float h = step(512., v.x);
      vec2 m = vec2(${VW}. + clamp((v.x - 512. * h) * .5, .5, 255.5), clamp(v.y * .5, .5, 1079.5) + 1080. * h);
      float k = uShow * (1. - dot(texture2D(uVid, m / TS).rgb, vec3(.2126, .7152, .0722)));
      c = c * (1. - t.a * k) + t.rgb * k;
    }
    gl_FragColor = vec4(c, 1.);
  }`

let gl = null
let prog = null
let U = {}
let video = null
let raf = 0
let sv = 1
let ox = 0
let oy = 0
let wordCanvas = null
let vidCanvas = null
let vidCtx = null
const TEX_W = 2560
const TEX_H = 1350
let newFrame = false
let wordCtx = null
let fontReady = false
let num = '01'
let showT0 = -1
let shown = 0
let fadeMs = 1200
let dirty = true
let hasFrame = false
let stopped = false

function drawWord() {
  if (!wordCtx) return
  wordCtx.setTransform(1, 0, 0, 1, 0, 0)
  wordCtx.clearRect(0, 0, MW, VH)
  if (!fontReady) return
  wordCtx.font = '400px WordFont'
  wordCtx.textBaseline = 'alphabetic'
  wordCtx.setTransform(...NUM_M)
  wordCtx.fillStyle = '#727472'
  wordCtx.fillText(num[0], -NUM_GAP, 0)
  wordCtx.fillText(num[1], 0, 0)
  wordCtx.setTransform(...MAIN_M)
  wordCtx.fillStyle = '#000'
  wordCtx.fillText(props.word, 0, 0)
}

function uploadWord() {
  if (!gl || !wordCanvas) return
  gl.activeTexture(gl.TEXTURE1)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, wordCanvas)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  dirty = true
}

function fit() {
  const W = window.innerWidth
  const H = window.innerHeight
  sv = Math.max(W / VW, H / VH)
  ox = (W - VW * sv) / 2
  oy = (H - VH * sv) / 2
  if (!gl || !cv.value) return
  const d = window.devicePixelRatio || 1
  cv.value.width = Math.round(W * d)
  cv.value.height = Math.round(H * d)
  gl.viewport(0, 0, cv.value.width, cv.value.height)
  gl.uniform1f(U.uH, cv.value.height)
  gl.uniform1f(U.uS, sv * d)
  gl.uniform2f(U.uO, ox * d, oy * d)
  gl.uniform2f(U.uWordO, -ox / sv, -oy / sv)
  dirty = true
}

function initGL() {
  const canvas = cv.value
  // alpha:true —— 首帧到达之前画布保持透明，露出 .p3 的 poster 兜底图，不会闪黑
  gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false })
  if (!gl) return false
  const sh = (type, src) => {
    const s = gl.createShader(type)
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
    return s
  }
  prog = gl.createProgram()
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS))
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS))
  gl.linkProgram(prog)
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  for (const n of ['uVid', 'uWord', 'uH', 'uS', 'uShow', 'uO', 'uWordO']) U[n] = gl.getUniformLocation(prog, n)
  const tex = (unit) => {
    const t = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, t)
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
    ]) gl.texParameteri(gl.TEXTURE_2D, k, v)
    return t
  }
  tex(0)
  tex(1)
  gl.uniform1i(U.uVid, 0)
  gl.uniform1i(U.uWord, 1)
  return true
}

let lastDraw = 0
function frame(ms) {
  if (stopped) return
  raf = requestAnimationFrame(frame)
  if (document.hidden) return
  if (!gl) return
  // 30fps 上限
  if (ms - lastDraw < 33) return
  lastDraw = ms
  // 只有解码出新帧才上传（requestVideoFrameCallback 回调里置位）
  // currentTime > 0 才算真的解出了画面；否则第一帧可能是解码器给的空白/黑帧
  if (newFrame && video.readyState >= 2 && video.currentTime > 0.02) {
    newFrame = false
    try {
      vidCtx.drawImage(video, 0, 0, TEX_W, TEX_H)
      gl.activeTexture(gl.TEXTURE0)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, vidCanvas)
    } catch {
      gl = null
      return
    }
    hasFrame = true
    dirty = true
    if (signalReady) {
      signalReady = false
      emit('ready')
    }
  }
  if (showT0 >= 0 && shown < 1) {
    // 二次曲线缓入：前半段几乎看不见，后半段才明显浮现
    const t = (ms - showT0) / fadeMs
    const clamped = Math.max(0, Math.min(1, t))
    shown = clamped * clamped
    dirty = true
  }
  if (!dirty || !hasFrame) return
  dirty = false
  gl.uniform1f(U.uShow, shown)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
}

onMounted(async () => {
  wordCanvas = document.createElement('canvas')
  wordCanvas.width = MW
  wordCanvas.height = VH
  wordCtx = wordCanvas.getContext('2d')
  num = props.index

  video = document.createElement('video')
  video.src = props.src
  video.muted = true
  video.loop = true
  video.playsInline = true
  video.crossOrigin = 'anonymous'
  video.style.display = 'none'
  video.playbackRate = props.rate
  video.addEventListener('loadeddata', () => { video.playbackRate = props.rate })
  document.body.appendChild(video)
  if (props.autoStart) video.play().catch(() => {})

  vidCanvas = document.createElement('canvas')
  vidCanvas.width = TEX_W
  vidCanvas.height = TEX_H
  vidCtx = vidCanvas.getContext('2d', { alpha: false, desynchronized: true })

  const markFrame = () => {
    newFrame = true
    if (!stopped && typeof video.requestVideoFrameCallback === 'function') {
      video.requestVideoFrameCallback(markFrame)
    }
  }
  if (typeof video.requestVideoFrameCallback === 'function') {
    video.requestVideoFrameCallback(markFrame)
  } else {
    setInterval(() => { newFrame = true }, 33)
  }

  document.addEventListener('visibilitychange', onVisibility)

  const ok = (() => {
    try {
      return initGL()
    } catch {
      return false
    }
  })()

  if (ok) {
    fit()
    window.addEventListener('resize', fit)
    // 字体就绪后再把字画进画布并上传
    try {
      await document.fonts.load('400px WordFont')
    } catch {
      // 没有该字体就退化为系统字体
    }
    fontReady = true
    drawWord()
    uploadWord()
    // 先保持隐藏（shown=0），由 start() 决定何时开始渐显
    dirty = true
    raf = requestAnimationFrame(frame)
  }
})

function onVisibility() {
  if (!video || stopped) return
  if (document.hidden) video.pause()
  else video.play().catch(() => {})
}

// intro 结束时调用：此时背景还没播过（autoStart=false），直接从第 0 帧开始播，
// 循环素材的第 0 帧正好接住 intro 的最后一帧。不 seek——MediaRecorder 产出的 webm
// 没有 duration，seek 会停在黑帧上。
function start() {
  if (!video) return
  dirty = true
  // 先让解码器真正吐出一帧，再置位；frame() 里还要 currentTime > 0 才会真的上传/回调
  signalReady = true
  const kick = () => { newFrame = true }
  if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(kick)
  if (video.paused) video.play().catch(() => {})
  newFrame = true
}

// 切过去之后再恢复播放
function resume() {
  if (!video) return
  video.play().catch(() => {})
  newFrame = true
}

// 设置转场时把背景定格
function pause() {
  if (video) video.pause()
}

// 巨字的淡入由外层在「intro 撤干净之后」触发，否则淡入大半被遮罩挡住，
// 撤罩那一瞬间看起来就是“闪一下”。
function revealWord(ms = 1200) {
  fadeMs = Math.max(200, Number(ms) || 1200)
  showT0 = performance.now()
  shown = 0
  dirty = true
}

defineExpose({ start, resume, pause, revealWord })

// 歌在播放列表里的序号变了 → 重画「01 / 02 …」并重新上传纹理
watch(() => props.index, (v) => {
  const n = String(v || '01').padStart(2, '0')
  if (n === num) return
  num = n
  if (!wordCtx) return
  drawWord()
  uploadWord()
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibility)
  stopped = true
  cancelAnimationFrame(raf)
  window.removeEventListener('resize', fit)
  if (video) {
    video.pause()
    video.remove()
  }
  gl = null
})
</script>

<template>
  <canvas ref="cv" class="p3gl" aria-hidden="true" />
</template>

<style scoped>
@font-face {
  font-family: 'WordFont';
  src: url('../assets/fonts/chivo-black-italic.woff') format('woff');
  font-weight: 400;
  font-style: italic;
  font-display: block;
}

.p3gl {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 0;
  pointer-events: none;
  display: block;
}
</style>
