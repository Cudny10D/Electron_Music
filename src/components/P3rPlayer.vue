<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { usePlayerStore } from '../store/playerStore'
import { ACCENTS, PLAY_MODES, QUALITIES, useSettingsStore } from '../store/settingsStore'
import { useHistoryStore } from '../store/historyStore'
import { useUiStore } from '../store/uiStore'
import api from '../utils/windowApi'
import { next, playAt, prev, seek, toggle } from '../utils/player'
// 背景视频换成参考项目的 loop.webm（水下循环），与 intro.webm 无缝衔接
// 720p 版本由 scripts/transcode-loop.js 生成：4K 在无硬解环境下每秒只能解 10 帧左右
// 2 倍速已经烘焙进素材：解码仍是 30fps，观感是 2 倍速（直接改 playbackRate 会把解码负载翻倍）
// 打包后页面是 file:// 加载，绝对路径 /video/... 会指向磁盘根目录，必须用 BASE_URL
const ASSET_BASE = import.meta.env.BASE_URL || './'
const bgVideo = `${ASSET_BASE}video/loop-2k-2x60.webm`
import navSfx from '../assets/sfx/navigation.wav'
import P3rBackdrop from './P3rBackdrop.vue'
import P3rComments from './P3rComments.vue'
import Icon from './Icon.vue'
import pkg from '../../package.json'

const props = defineProps({
  song: { type: Object, default: null },
  lines: { type: Array, default: () => [] },
  activeIndex: { type: Number, default: -1 },
  progress: { type: Number, default: 0 },
  duration: { type: Number, default: 0 },
  showTrans: { type: Boolean, default: true },
  showRoma: { type: Boolean, default: false }
})

const emit = defineEmits(['exit', 'toggle-trans', 'toggle-roma'])

const player = usePlayerStore()
const settings = useSettingsStore()
const history = useHistoryStore()
const ui = useUiStore()
const version = pkg.version

// 菜单：最后一项是退出；CONTROL 里放上一首 / 暂停 / 下一首
const VIEWS = {
  lyrics: 'LYRICS',
  comments: 'COMMENTS',
  queue: 'QUEUE',
  info: 'INFO',
  control: 'CONTROL',
  settings: 'SETTINGS',
  fullscreen: 'FULL SCREEN',
  exit: 'EXIT'
}
const MENU_KEYS = Object.keys(VIEWS)

// 选择音效：沿用参考项目 p3r-pause-menu-main 的 navigation.wav，音量 0.5。
// 建 4 个实例轮转，快速连按时上一声不会被掐断，也不会堆积出爆音。
const NAV_VOLUME = 0.5
const navPool = Array.from({ length: 4 }, () => {
  const audio = new Audio(navSfx)
  audio.preload = 'auto'
  audio.volume = NAV_VOLUME
  return audio
})
let navCursor = 0

function playNav() {
  const audio = navPool[navCursor]
  navCursor = (navCursor + 1) % navPool.length
  try {
    audio.currentTime = 0
    const playing = audio.play()
    if (playing && typeof playing.catch === 'function') playing.catch(() => {})
  } catch {
    // 播放失败不影响菜单操作
  }
}

const view = ref('lyrics')
// 入场动画：挂载 / 切到设置页时各播一次（模仿参考项目的 stage 淡入 + 菜单逐条滑入）
// HUD 自动隐藏：鼠标一动显示，停 2s 后淡出
const hudVisible = ref(false)
const hudEl = ref(null)
let hudTimer = 0
let hudEnterTimer = 0
let enterTs = 0
// 界面稳定后再亮控件；不排自动隐藏的计时——用户还没操作，先一直亮着
function revealHud(delay = 150) {
  window.setTimeout(() => {
    clearTimeout(hudTimer)
    hudVisible.value = true
  }, delay)
}

// 重播控件的模糊淡入：改 class 后强制重排，动画才会重新跑
function replayHudAnim() {
  const el = hudEl.value || document.querySelector('.p3__now')
  if (!el) return
  el.classList.remove('is-anim')
  void el.offsetWidth
  el.classList.add('is-anim')
}

function pokeHud() {
  hudVisible.value = true
  clearTimeout(hudTimer)
  hudTimer = window.setTimeout(() => { hudVisible.value = false }, 2000)
}
// 入场动画开关：驱动菜单逐条淡入、SYSTEM 逐字滑入。
// 这个 ref 在之前某次重构里被删掉了，导致 playEntrance() 抛 ReferenceError、
// 所有 .is-entering 规则都不生效（表现就是“动画没有”）。
const entering = ref(false)
let enterTimer = 0
function playEntrance(duration = 1100) {
  entering.value = true
  clearTimeout(enterTimer)
  enterTimer = window.setTimeout(() => { entering.value = false }, duration)
}

// 入水 intro：参考项目 assets/video/intro.webm，只有第一次进全屏播放器时播
// 入水开场：和参考项目一样**整段 intro 播完**再接到 loop —— 两段素材是连续拍的，
// intro 最后一帧 = loop 第 0 帧，所以接得上、不位移。
// 为了不让人等 13 秒，这里用倍速压缩，结束时仍然精确落在 loop 第 0 帧。
const INTRO_SRC = `${ASSET_BASE}video/intro-2k.webm`
const INTRO_RATE = 2
const showIntro = ref(false)
// intro 与 loop 里人物的位置本来就不一样，硬切会“跳”一下；用一次淡出把这段差异盖过去
const introFading = ref(false)
const introVideo = ref(null)
const introReady = ref(false)
const backdrop = ref(null)

// 背景 canvas 是「4096×2160 视频里的 3840×2160 画面按 cover 居中」，
// intro 视频是完整的 4096 宽，直接 object-fit: cover 会各算一套取景，
// 于是 intro 播完切到 canvas 时人物会跳一下。这里用同一套公式给 intro 定尺寸。
function syncIntroFrame() {
  const el = introVideo.value
  if (!el) return
  const W = window.innerWidth
  const H = window.innerHeight
  const sv = Math.max(W / 3840, H / 2160)
  // 必须先清掉 CSS 的 inset，再写 left/top —— inset 简写会把刚设的左/上一起重置成 auto，
  // 那样 intro 就落在 0,0，人物比 canvas 左移一个裁切量（≈71px），这就是“左移”的来源。
  el.style.inset = 'auto'
  el.style.width = `${4096 * sv}px`
  el.style.height = `${2160 * sv}px`
  el.style.left = `${(W - 3840 * sv) / 2}px`
  el.style.top = `${(H - 2160 * sv) / 2}px`
  el.style.objectFit = 'fill'
}
let introPlayed = false
let introStartTs = 0
let introTimer = 0
let switchTimer = 0
let introSwitching = false
let introFaded = false
// canvas 是否已经吐过真实帧：没出帧就撤 intro 会闪一帧黑/白
const bgReady = ref(false)
let bgWaitTimer = 0

function onBackdropReady() {
  bgReady.value = true
  if (!introSwitching && showIntro.value && introFaded) finishIntroSwitch()
}
const INTRO_GRACE_MS = 150
// 入水镜头只取开头这一段：1200ms 素材 + 300ms 溶解 = 从点击进播放器算起约 1.5s
const INTRO_CUT_MS = 1200

// 点击进入全屏播放器后 1s 出控件（模糊淡入由 CSS 的 p3-hud-in 负责）
function scheduleHudEnter(delay = 1000) {
  enterTs = performance.now()
  hudVisible.value = false
  window.clearTimeout(hudEnterTimer)
  hudEnterTimer = window.setTimeout(() => {
    clearTimeout(hudTimer)
    hudVisible.value = true
  }, delay)
}

function startIntro() {
  // 已经播过 intro（或不是第一次进播放器）：没有入场遮罩，同样要把控件亮出来
  if (introPlayed) { playEntrance(); scheduleHudEnter(); return }
  if (settings.disableVideoBg) {
    // 开发者面板里关掉视频背景：直接进主界面，不做入水切场
    introPlayed = true
    hudVisible.value = false
    playEntrance(1900)
    scheduleHudEnter()
    return
  }
  introPlayed = true
  introStartTs = performance.now()
  hudVisible.value = false
  introReady.value = false
  showIntro.value = true
  // 菜单 1s 后才开始淡入（0.6s），入场状态要盖住这段
  playEntrance(1900)
  scheduleHudEnter()
  nextTick(() => {
    syncIntroFrame()
    window.addEventListener('resize', syncIntroFrame)
    const el = introVideo.value
    if (!el) { showIntro.value = false; playEntrance(); return }
    el.currentTime = 0
    try { el.playbackRate = Number(settings.p3rIntroRate) || INTRO_RATE } catch {}
    clearTimeout(introTimer)
    // 切场时间可在「设置 → 开发者面板」里调（默认 3.5s）
    const cutMs = Math.max(600, Number(settings.p3rCutMs) || 3400)
    introTimer = window.setTimeout(() => endIntro(), cutMs)
    const p = el.play()
    if (p && typeof p.catch === 'function') {
      p.catch(() => { showIntro.value = false; playEntrance() })
    }
  })
}

// 进播放器那一下的点击/按键会顺带触发跳过，所以前 150ms 不响应
function skipIntro() {
  if (performance.now() - introStartTs < INTRO_GRACE_MS) return
  endIntro()
}

function endIntro() {
  if (introFading.value) return
  clearTimeout(introTimer)
  // 背景视频从挂载起就在播，intro 结束那一刻它可能已播到十几秒，
  // 直接淡出会看到「人物跳到别的位置」。这里把它拉回第 0 帧，
  // 而循环素材的第 0 帧正好接得住 intro 的最后一帧。
  // intro 最后一帧 == loop 第 0 帧，所以这里可以在同一瞬间完成切换，不需要靠溶解遮盖
  // intro 播完正好是 loop 第 0 帧：直接换过去，靠 @ready 保证 canvas 已出帧
  backdrop.value?.start()
  window.removeEventListener('resize', syncIntroFrame)
  introSwitching = true
  // 先让 intro 淡出（0.3s），撤罩之后再开始巨字淡入 —— 否则淡入被遮罩吃掉一半，
  // 撤罩瞬间看起来就是“闪一下”
  // 先等 canvas 真的出帧，再开始淡出遮罩；否则淡出期间底下是空的
  const startFade = () => {
    introFaded = true
    introFading.value = true
    clearTimeout(switchTimer)
    // 0.32s 淡出（与 CSS 一致）+ 一点余量后撤罩
    switchTimer = window.setTimeout(finishIntroSwitch, 360)
  }
  clearTimeout(bgWaitTimer)
  if (bgReady.value) startFade()
  else bgWaitTimer = window.setTimeout(startFade, 900)
}

function finishIntroSwitch() {
  if (!introSwitching) return
  introSwitching = false
  introFaded = false
  clearTimeout(switchTimer)
  clearTimeout(bgWaitTimer)
  showIntro.value = false
  introFading.value = false
  // 切换发生在 loop 的首帧上（此时它是暂停的），切完再恢复播放
  backdrop.value?.resume()
  // 遮罩撤干净后再开始巨字淡入（可在开发者面板里调时长）
  backdrop.value?.revealWord?.(settings.p3rWordFadeMs || 1200)
  // 不在这里重播 playEntrance：那会再闪一次白，正是切 loop 时“白一下/黑一下”的来源
  // 切换瞬间出控件，并重播一次模糊淡入（此刻 intro 已撤，动画才看得见）
  clearTimeout(hudTimer)
  window.setTimeout(() => {
    clearTimeout(hudTimer)
    hudVisible.value = true
    replayHudAnim()
  }, 15)
}
// 键盘/鼠标共用的高亮位置，三角跟着它走，Enter 才真正切换
const focusIndex = ref(0)
const focusKey = computed(() => MENU_KEYS[focusIndex.value])

const ROTATION = { lyrics: -18, comments: -10, queue: 5, info: -6, control: 2, settings: -6, fullscreen: 5, exit: 7 }
const OFFSET = { lyrics: -80, comments: -48, queue: 8, info: -26, control: -84, settings: -90, fullscreen: -98, exit: -34 }
const OFFSET_Y = { lyrics: 16, comments: 10, queue: -22, info: 53, control: 51, settings: 90, fullscreen: 62, exit: 92 }

// 前后关系：层序固定——越往下越暗、z 越低，像一叠压住的卡片；
// 选中的一项临时提到最上层，只换三角和文字颜色，不改变整叠的明暗。
// 八项菜单必须给足八个色阶：少一个会让 EXIT 掉回 fill 的亮色兜底，
// 看起来比 FULL SCREEN 还亮，和其他项的渐暗层序对不上。
const TONES = ['#d8faff', '#a9efff', '#7de0fb', '#5ccbf1', '#3fb3df', '#2a97c4', '#1c7fae', '#146a94']

// 1280×800 是菜单原始构图的基准宽度。窗口最大化后菜单宽度由 CSS 的
// clamp 放大，每项的错位量必须按同一比例放大，否则字变大了、错位没变，
// 七项会挤成一团。resize 时重算，正好覆盖「最大化 / 还原」两种状态。
function calcMenuScale() {
  const width = Math.min(1268, Math.max(845, window.innerWidth * 0.66))
  // 开发者面板里的「菜单错位缩放」按倍率叠加
  const boost = Math.max(0.5, Math.min(2, Number(settings.p3rMenuScale) || 1))
  return (width / 845) * boost
}

// 必须在首次渲染前就按真实窗口算好：如果先给 1 再在 onMounted 改，
// 每个 item 的 transform 会从“默认错位”过渡到“正确错位”，
// 叠加逐条入场动画看就是“逐个跳出时错位”。
const menuScale = ref(calcMenuScale())

function syncMenuScale() {
  menuScale.value = calcMenuScale()
}

function itemStyle(key, i) {
  const active = focusKey.value === key
  const k = menuScale.value
  return {
    '--rot': `${ROTATION[key]}deg`,
    '--ox': `${Math.round(OFFSET[key] * k)}px`,
    '--oy': `${Math.round(OFFSET_Y[key] * k)}px`,
    '--lt': TONES[i],
    '--k': i,
    zIndex: active ? 20 : 16 - i
  }
}

// 三角路径与变换抄自 p3r-pause-menu：
// 小三角形先纵向放大 3 倍，再按名字长度横向拉伸，最后绕 (0,100) 转 8°。
const SHAPE_FG = 'M24.853754,93.31573 135.14625,49.684266 114.14751,97.331142 Z'
const SHAPE_BG = 'M12.7428765,95.50088 144.25712,47.499123 116.75625,95.465764 Z'

// 与主菜单同一套“错落”思路：倾角正负穿插、色阶与透明度交错，
// 不是整齐递减——主菜单的 ROTATION 也是 -18/-10/5/-6/2/-6/5/7 这种穿插。
const SETTING_TILTS = [2, 3.5, 5, 8, 4, 7, 5.5] // 文字倾斜角（正 = 朝右下）：DOWNLOAD 8°、SYSTEM 7° 更明显
const RETURN_TILT_TEXT = 5
const SETTING_TONES = [0, 2, 1, 3, 2, 4, 5] // 色阶顺序穿插
const SETTING_ALPHA = [0.95, 0.72, 0.9, 0.62, 0.84, 0.58, 0.7]
const RETURN_TILT = 6
const RETURN_TONE = 6
const RETURN_ALPHA = 0.82

function shapeTransform(name, tilt = 8) {
  const len = String(name || '').replace(/\s/g, '').length
  // 与 p3r-pause-menu 的 Option.svelte 一致：长度×0.5+1.5 横向拉伸，纵向 3 倍；rotate 用每行自己的角度
  return `translate(-60, -10) rotate(${tilt}, 0, 100) scale(${(len * 0.5 + 1.5).toFixed(2)}, 3)`
}

// 进入设置的两段圆盘转场：先蓝盘盖满并定格视频，1.5s 后第二个圆盘再盖一层，落定后显示设置页
const wipeStage = ref(0) // 0 无 / 1 第一层蓝盘（铺满）
const settingsWiping = ref(false) // 设置页用圆形 clip 从同一点长出来
let wipeTimers = []

function openSettingsTransition() {
  if (view.value === 'settings' || wipeStage.value) return
  backdrop.value?.pause()
  wipeStage.value = 1
  // 从蓝盘开始移动算起 0.15s：设置页挂上并开始圆形展开
  wipeTimers.push(window.setTimeout(() => {
    view.value = 'settings'
    settingsStage.value = 'root'
    settingsGroupIndex.value = 0
    settingsRowIndex.value = 0
    settingsWiping.value = true
    playEntrance(1700)
  }, 150))
  // 0.15s 的 clip 播完就收尾
  wipeTimers.push(window.setTimeout(() => {
    wipeStage.value = 0
    settingsWiping.value = false
  }, 350))
}

function clearWipes() {
  wipeTimers.forEach((t) => clearTimeout(t))
  wipeTimers = []
  wipeStage.value = 0
  settingsWiping.value = false
}

function activate(key = focusKey.value) {
  if (key === 'exit') {
    emit('exit')
    return
  }
  if (key === 'fullscreen') {
    // 再点一次或再按 Enter 退出纯净模式，回到歌词
    if (view.value === 'fullscreen') {
      view.value = 'lyrics'
      focusIndex.value = MENU_KEYS.indexOf('lyrics')
    } else {
      view.value = 'fullscreen'
    }
    return
  }
  if (key === 'settings') {
    openSettingsTransition()
    return
  }
  view.value = key
  // 进入设置面板时，焦点落到第一项，避免残留上次的位置
  if (key === 'settings') {
    settingsStage.value = 'root'
    settingsGroupIndex.value = 0
    settingsRowIndex.value = 0
  }
}

// ---- 设置面板：两级结构。第一级是 CONFIG 三角大字分类；点击进入第二级，
//     第二级按截图做成深蓝数据行 + 蓝色选中块 + 白色编辑区 + 粉色描边。
//     所有开关/滑杆/按钮都只在第二级出现，第一级不再直接改值。 ----
const settingsStage = ref('root') // root | detail
const settingsGroupIndex = ref(0)
const settingsRowIndex = ref(0)

// CONFIG 截图里的 SYSTEM 不是六个各自站开的字母，而是**连成一串**、顺着蓝色圆盘左下弧线
// 沉下去的一条斜带：字顶被弧线咬掉，越往右下字号越小、倾角越平，相邻两字的笔画互相咬合。
// 数值是按参考图逐字对位量出来的（vw：1280 宽时 1 单位 = 12.8px），
// x/y = 字心，size = 字号，rot = 顺时针倾角；改这里就等于改整串字的排版。
// 参考图里越往右下越被“往屏幕外”抻长：每个字再叠一层纵向拉伸 + 斜切（sy/sk/skew 递增）。
// sy = 纵向缩放，sk = 斜切角（度）。
// 位置按“顶端沿弧线”逐字对位；右侧的字再加横向拉伸（sx 递增），
// 让整串字往右下铺开、又不把左边的字挤歪。
// 巨字所在的弧心（与蓝盘同心），用于算每个字沿弧切向的入场位移
const SYSTEM_ARC_C = { x: 80, y: -6.8 }

const SYSTEM_LETTERS = [
  { ch: 'S', x: 26.5, y: 31.2, size: 25.6, rot: 42, sx: 1.06, sy: 1.00, sk: -1 },
  { ch: 'Y', x: 36.5, y: 41.6, size: 24.3, rot: 41, sx: 1.12, sy: 1.04, sk: -2.5 },
  { ch: 'S', x: 47.9, y: 50.5, size: 24.2, rot: 33, sx: 1.18, sy: 1.08, sk: -4 },
  { ch: 'T', x: 61.1, y: 55.5, size: 19.4, rot: 24, sx: 1.24, sy: 1.12, sk: -5 },
  { ch: 'E', x: 74.4, y: 58.2, size: 17.3, rot: 18, sx: 1.30, sy: 1.15, sk: -6 },
  { ch: 'M', x: 88.6, y: 58.7, size: 16.4, rot: 10, sx: 1.36, sy: 1.18, sk: -7 }
].map((l) => {
  // 局部画布：宽度盖住字面，高度留出字身与基线
  const w = +(l.size * 1.55).toFixed(2)
  const h = +(l.size * 1.25).toFixed(2)
  const x0 = +(w * 0.1).toFixed(2)
  const x1 = +(w * 0.9).toFixed(2)
  const yb = +(h * 0.8).toFixed(2) // 基线位置
  const chord = x1 - x0
  const sag = (chord * chord) / (8 * SYSTEM_BEND_R) // 弦高（很小，但足以让字形弯）
  const r = +(((chord * chord) / 4 + sag * sag) / (2 * sag)).toFixed(2)
  // 开页动画：沿“以弧心为圆心的切线”滑入，所以字是顺着弧线划进来的
  const dx = l.x - SYSTEM_ARC_C.x
  const dy = l.y - SYSTEM_ARC_C.y
  const len = Math.hypot(dx, dy) || 1
  const tx = +((-dy / len) * 110).toFixed(1)
  const ty = +((dx / len) * 110).toFixed(1)
  return { ...l, w, h, tx, ty, arc: `M ${x0} ${yb} A ${r} ${r} 0 0 1 ${x1} ${yb}` }
})

// 整串字所在的圆弧半径（vw）：决定每个字被弯多少。参考图里字宽约 20vw、
// 弧半径约 45vw，用这个半径画局部小弧，字就会像贴在圆盘边缘那样微微弯。
const SYSTEM_BEND_R = 45

const SETTING_GROUPS = computed(() => [
  {
    key: 'appearance', label: 'APPEARANCE', cn: '外观', rows: [
      { key: 'theme', label: 'THEME', cn: '主题', kind: 'choice', options: [
        { label: 'AUTO', value: 'auto' }, { label: 'LIGHT', value: 'light' }, { label: 'DARK', value: 'dark' }
      ] },
      { key: 'accent', label: 'ACCENT', cn: '主题色', kind: 'color' },
      { key: 'uiFont', label: 'UI FONT', cn: '界面字体', kind: 'choice', options: [
        { label: 'SYSTEM', value: 'system' }, { label: 'HARMONY', value: 'harmony' },
        { label: 'YAHEI', value: 'yahei' }, { label: 'PINGFANG', value: 'pingfang' },
        { label: 'SOURCEHAN', value: 'sourcehan' }
      ] },
      { key: 'autoLaunch', label: 'AUTO LAUNCH', cn: '开机自启', kind: 'toggle' },
      { key: 'grid', label: 'GRID PAPER', cn: '网格纸', kind: 'toggle' },
      { key: 'lowPerformance', label: 'LOW PERFORMANCE', cn: '低性能模式', kind: 'toggle' },
      { key: 'customBg', label: 'CUSTOM BG', cn: '自定义背景', kind: 'file' }
    ]
  },
  {
    key: 'playback', label: 'PLAYBACK', cn: '播放', rows: [
      { key: 'quality', label: 'QUALITY', cn: '音质', kind: 'choice', options: QUALITIES.map((q) => ({ label: q.label.toUpperCase(), value: q.value })) },
      { key: 'startVolume', label: 'START VOLUME', cn: '启动音量', kind: 'range', min: 0, max: 100, step: 5, unit: '%' },
      { key: 'startPlayMode', label: 'START MODE', cn: '启动播放模式', kind: 'choice', options: PLAY_MODES.map((m) => ({ label: m.label.toUpperCase(), value: m.value })) },
      { key: 'seekLive', label: 'SEEK PREVIEW', cn: '拖动试听', kind: 'toggle' },
      { key: 'crossfade', label: 'CROSSFADE', cn: '切歌渐变', kind: 'toggle' },
      { key: 'autoPlayOnStart', label: 'AUTOPLAY ON START', cn: '启动自动播放', kind: 'toggle' },
      { key: 'preventSleep', label: 'PREVENT SLEEP', cn: '播放时阻止休眠', kind: 'toggle' },
      { key: 'rememberProgress', label: 'REMEMBER PROGRESS', cn: '记住播放进度', kind: 'toggle' },
      { key: 'doubleClickMode', label: 'DOUBLE CLICK', cn: '双击单曲', kind: 'choice', options: [
        { label: 'REPLACE', value: 'replace' }, { label: 'APPEND', value: 'append' }
      ] },
      { key: 'smtc', label: 'SMTC', cn: '系统媒体控制', kind: 'toggle' }
    ]
  },
  {
    key: 'lyric', label: 'LYRIC', cn: '歌词', rows: [
      { key: 'lyricSize', label: 'LYRIC SIZE', cn: '歌词字号', kind: 'range', min: 14, max: 32, step: 1, unit: 'px' },
      { key: 'transSize', label: 'TRANS SIZE', cn: '译文字号', kind: 'range', min: 10, max: 24, step: 1, unit: 'px' },
      { key: 'showLyric', label: 'DISPLAY LYRICS', cn: '显示歌词', kind: 'toggle' },
      { key: 'showTrans', label: 'TRANSLATION', cn: '显示翻译', kind: 'toggle' },
      { key: 'showRoma', label: 'ROMAJI', cn: '显示罗马音', kind: 'toggle' },
      { key: 'hideCredits', label: 'HIDE CREDITS', cn: '隐藏制作名单', kind: 'toggle' }
    ]
  },
  {
    key: 'download', label: 'DOWNLOAD', cn: '下载', rows: [
      { key: 'downloadFolder', label: 'FOLDER', cn: '下载目录', kind: 'file' },
      { key: 'downloadConcurrency', label: 'CONCURRENCY', cn: '并发数', kind: 'choice', options: [1, 2, 3, 4, 6, 8].map((n) => ({ label: String(n), value: n })) },
      { key: 'downloadQuality', label: 'DL QUALITY', cn: '下载音质', kind: 'choice', options: QUALITIES.slice(0, 4).map((q) => ({ label: q.label.toUpperCase(), value: q.value })) },
      { key: 'namingFormat', label: 'FILE NAME', cn: '命名格式', kind: 'choice', options: [
        { label: 'NAME', value: 'name' }, { label: 'ARTIST-NAME', value: 'artist-name' }, { label: 'NAME-ARTIST', value: 'name-artist' }
      ] },
      { key: 'folderMode', label: 'FOLDER MODE', cn: '文件分类', kind: 'choice', options: [
        { label: 'FLAT', value: 'flat' }, { label: 'ARTIST', value: 'artist' }, { label: 'ARTIST/ALBUM', value: 'artist-album' }
      ] }
    ]
  },
  {
    key: 'data', label: 'DATA', cn: '数据', rows: [
      { key: 'clearHistory', label: 'CLEAR HISTORY', cn: '清空播放历史', kind: 'action', hint: 'EXECUTE' },
      { key: 'reset', label: 'RESET SETTINGS', cn: '恢复默认设置', kind: 'action', hint: 'EXECUTE' },
      { key: 'clearAll', label: 'CLEAR ALL DATA', cn: '清空全部本地数据', kind: 'action', hint: 'EXECUTE' }
    ]
  },
  {
    key: 'system', label: 'SYSTEM', cn: '系统', rows: [
      { key: 'globalShortcuts', label: 'GLOBAL SHORTCUTS', cn: '全局快捷键', kind: 'toggle' },
      { key: 'quitApp', label: 'CLOSE ACTION', cn: '关闭行为', kind: 'choice', options: [
        { label: 'MINIMIZE', value: 'minimize' }, { label: 'QUIT', value: 'quit' }
      ] },
      { key: 'rememberWindow', label: 'REMEMBER WINDOW', cn: '记住窗口位置', kind: 'toggle' }
    ]
  },
  {
    key: 'secret', label: 'SECRET', cn: '彩蛋', rows: [
      { key: 'forceP3r', label: 'FORCE P3R', cn: '强制 P3R 播放器', kind: 'toggle' },
      { key: 'forceMili', label: 'FORCE LIMBUS', cn: '强制 Limbus 播放器', kind: 'toggle' }
    ]
  }
])

const activeSettingGroup = computed(() => SETTING_GROUPS.value[settingsGroupIndex.value])
const activeSettingRows = computed(() => activeSettingGroup.value?.rows || [])
const activeSettingRow = computed(() => activeSettingRows.value[settingsRowIndex.value])

function settingValue(row) {
  return row?.key ? settings[row.key] : undefined
}

function settingOptions(row) {
  if (!row) return []
  if (row.kind === 'toggle') return [{ label: 'ON', value: true }, { label: 'OFF', value: false }]
  if (row.kind === 'color') return ACCENTS.map((item) => ({ label: item.name, value: item.value }))
  if (row.kind === 'file') return [{ label: 'SELECT', value: 'select' }, { label: 'CLEAR', value: 'clear' }]
  if (row.kind === 'action') return [{ label: 'EXECUTE', value: 'execute' }]
  return row.options || []
}

function settingDisplay(row) {
  if (!row) return ''
  const value = settingValue(row)
  if (row.kind === 'toggle') return value ? 'ON' : 'OFF'
  if (row.kind === 'range') return `${value}${row.unit || ''}`
  if (row.kind === 'file') return value ? String(value).split(/[\\/]/).pop().slice(0, 16) : 'NONE'
  if (row.kind === 'action') return row.hint || 'EXECUTE'
  const option = settingOptions(row).find((item) => item.value === value)
  return option?.label || String(value ?? '').toUpperCase()
}

function setSettingValue(row, value) {
  if (!row) return
  if (row.kind !== 'range') playNav()
  if (row.kind === 'range') {
    settings.update({ [row.key]: Math.max(row.min, Math.min(row.max, Number(value))) })
  } else if (row.kind === 'color') {
    settings.setAccent(value)
  } else if (row.kind === 'file') {
    chooseSettingFile(row, value)
  } else if (row.kind === 'action') {
    runSettingAction(row)
  } else {
    settings.update({ [row.key]: value })
    // 与主进程联动的项：改完立刻生效，不用回主界面再改一次
    if (row.key === 'autoLaunch') {
      api.setAutoLaunch?.({ enabled: !!value, mode: settings.autoLaunchMode })
    }
    if (row.key === 'preventSleep' && !value) api.setPowerBlock?.(false)
  }
  // 设置面板不复用主菜单的选择音效，避免操作设置时听起来像在主菜单里切换。
}

function adjustSetting(row, delta) {
  if (!row) return
  if (row.kind === 'range') {
    setSettingValue(row, Number(settingValue(row)) + delta * row.step)
    return
  }
  if (row.kind === 'action') {
    if (delta === 0) setSettingValue(row, 'execute')
    return
  }
  if (row.kind === 'file') {
    if (delta === 0) setSettingValue(row, 'select')
    return
  }
  const options = settingOptions(row)
  const current = settingValue(row)
  const at = options.findIndex((item) => item.value === current)
  const nextAt = (at < 0 ? 0 : at + (delta || 1) + options.length) % options.length
  setSettingValue(row, options[nextAt].value)
}

async function chooseSettingFile(row, mode) {
  if (mode === 'clear') {
    settings.update({ [row.key]: '' })
    ui.toast(row.key === 'customBg' ? 'Background restored' : 'Download folder cleared')
    return
  }
  const file = row.key === 'customBg' ? await api.chooseImage() : await api.chooseDownloadDir()
  if (!file) return
  settings.update({ [row.key]: file })
  ui.toast(row.key === 'customBg' ? 'Background updated' : 'Download folder updated')
}

function runSettingAction(row) {
  if (row.key === 'clearHistory') {
    history.clear()
    ui.toast('Playback history cleared')
  } else if (row.key === 'reset') {
    settings.reset()
    ui.toast('Settings restored to defaults')
  } else if (row.key === 'clearAll') {
    if (!window.confirm('Clear all local data and reload? This cannot be undone.')) return
    localStorage.clear()
    setTimeout(() => window.location.reload(), 500)
  }
}

function hoverGroup(i) {
  if (i === settingsGroupIndex.value) return
  settingsGroupIndex.value = i
  playNav()
}

function selectRow(i) {
  if (i === settingsRowIndex.value) return
  settingsRowIndex.value = i
  playNav()
}

function openSettingGroup(index) {
  playNav()
  playEntrance()
  settingsGroupIndex.value = index
  settingsRowIndex.value = 0
  settingsStage.value = 'detail'
}

// 参考图里 CONFIG 第一级底部是 RETURN to TITLE：直接回全屏播放器主界面
// 退出设置：反过来，用两个圆孔把设置页“吃掉”，露出主界面
const exitHoles = ref(false)
let exitTimer = 0

function closeSettingsWithWipe() {
  settingsStage.value = 'root'
  settingsGroupIndex.value = 0
  settingsRowIndex.value = 0
  if (view.value === 'settings') {
    exitHoles.value = true
    window.clearTimeout(exitTimer)
    exitTimer = window.setTimeout(() => { exitHoles.value = false }, 480)
  }
  view.value = 'lyrics'
  focusIndex.value = MENU_KEYS.indexOf('lyrics')
  backdrop.value?.resume()
}

function exitSettings() {
  closeSettingsWithWipe()
}

function settingsBack() {
  if (settingsStage.value === 'detail') {
    settingsStage.value = 'root'
  } else {
    closeSettingsWithWipe()
  }
}

function pick(key, index) {
  focusIndex.value = index
  activate(key)
}

function moveFocus(delta) {
  focusIndex.value = (focusIndex.value + delta + MENU_KEYS.length) % MENU_KEYS.length
  playNav()
}

// 鼠标划过另一项时同样响一声；停在原项上不重复触发
function hoverFocus(index) {
  if (index === focusIndex.value) return
  focusIndex.value = index
  playNav()
}

// 鼠标离开菜单时，三角回到当前正在看的视图，避免「三角停在 EXIT、内容还是歌词」
function syncFocusToView() {
  const idx = MENU_KEYS.indexOf(view.value)
  if (idx >= 0) focusIndex.value = idx
}

function onKeydown(event) {
  // intro 播放中：任意键跳过，直接进 UI
  if (showIntro.value) {
    event.preventDefault()
    skipIntro()
    return
  }
  // 设置里的 ESC 必须在任何 INPUT 焦点判断之前处理，并阻止 App.vue 的全局 ESC
  // 把整个全屏播放器关掉。此监听在子组件挂载时注册，先于 App.vue 的监听。
  if (view.value === 'settings' && (event.key === 'Escape' || event.key === 'Backspace')) {
    event.preventDefault()
    event.stopImmediatePropagation()
    settingsBack()
    return
  }
  const tag = document.activeElement?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return

  // 只有在 CONTROL 项本身被选中时，左右切歌 / Enter 播放暂停才生效；
  // 焦点移到别的项（比如 EXIT）时，Enter 必须执行那一项，不能被播放键吞掉。
  if (view.value === 'control' && focusKey.value === 'control') {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      prev()
      return
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      next()
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      toggle()
      return
    }
  }

  // 设置面板：第一级选分类并进入；第二级选行、左右调值、ESC 退回第一级。
  if (view.value === 'settings') {
    if (settingsStage.value === 'root') {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        settingsGroupIndex.value = Math.min(SETTING_GROUPS.value.length, settingsGroupIndex.value + 1)
        playNav()
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        settingsGroupIndex.value = Math.max(0, settingsGroupIndex.value - 1)
        playNav()
      } else if (event.key === 'Enter') {
        event.preventDefault()
        if (settingsGroupIndex.value === SETTING_GROUPS.value.length) exitSettings()
        else openSettingGroup(settingsGroupIndex.value)
      }
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      settingsRowIndex.value = Math.min(activeSettingRows.value.length - 1, settingsRowIndex.value + 1)
      playNav()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      settingsRowIndex.value = Math.max(0, settingsRowIndex.value - 1)
      playNav()
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Enter') {
      event.preventDefault()
      adjustSetting(activeSettingRow.value, event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0)
    }
    return
  }

  if (event.key === 'ArrowDown') {
    event.preventDefault()
    moveFocus(1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveFocus(-1)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    activate()
  }
}

watch(hudVisible, (v) => {
  if (!v) return
  nextTick(() => replayHudAnim())
})

onMounted(() => {
  startIntro()
  if (introPlayed && !showIntro.value) pokeHud()
  window.addEventListener('mousemove', pokeHud, { passive: true })
  window.addEventListener('keydown', pokeHud)
})

onMounted(() => {
  syncMenuScale()
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', syncMenuScale)
})
onBeforeUnmount(() => {
  clearTimeout(hudTimer)
  window.removeEventListener('mousemove', pokeHud)
  window.removeEventListener('keydown', pokeHud)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', syncMenuScale)
  navPool.forEach((audio) => {
    audio.pause()
    audio.src = ''
  })
})

const cover = computed(() => props.song?.al?.picUrl || '')
const artists = computed(() => (props.song?.ar || []).map((a) => a.name).join(' / '))
const album = computed(() => props.song?.al?.name || '—')
const commentId = computed(
  () => props.song?.neteaseId || props.song?.songId || props.song?.id || null
)

const pct = computed(() => {
  if (!props.duration) return 0
  return Math.min(100, Math.max(0, (props.progress / props.duration) * 100))
})

/* ---- 月相播放控件 ----
   P3R 把「月相」当作时间/进度指示器（右上角日期旁），按
   新月 → 右半月 → 满月 → 左半月 → 新月 循环，蓝白水青配色。
   这里让主播放键随播放进度从近新月渐盈到满月，两侧固定半月
   表示回退 / 前进。亮面用「外半圆弧 + terminator 椭圆弧」围成。 */
const MOON_R = 48
function moonPath(phase) {
  const p = Math.min(1, Math.max(0, phase))
  const th = 2 * Math.PI * p
  const i = (1 - Math.cos(th)) / 2 // 亮面比例：0=朔月，1=满月
  const rx = MOON_R * Math.abs(1 - 2 * i)
  const top = `50 ${50 - MOON_R}`
  const bottom = `50 ${50 + MOON_R}`
  // 上弦前后亮面在右，之后在左
  const outerSweep = p < 0.5 ? 1 : 0
  // 娥眉月时终线与外弧同向（把亮面切细），凸月时反向（把亮面撑满）
  const termSweep = i < 0.5 ? outerSweep : 1 - outerSweep
  const term = rx < 0.5 ? `L ${top}` : `A ${rx.toFixed(2)} ${MOON_R} 0 0 ${termSweep} ${top}`
  return `M ${top} A ${MOON_R} ${MOON_R} 0 0 ${outerSweep} ${bottom} ${term} Z`
}


// 三个可点月相：沿一段弧排开（左上 → 中 → 右下），中间的月相跟随播放进度
const moonItems = computed(() => [
  { key: 'prev', x: 6, y: 10, size: 64, phase: 0.72, icon: 'prev', title: '上一首', act: prev },
  {
    key: 'main',
    x: 118,
    y: 82,
    size: 108,
    phase: 0.08 + 0.42 * (pct.value / 100),
    icon: player.playing ? 'pause' : 'play',
    title: player.playing ? '暂停' : '播放',
    main: true,
    act: toggle
  },
  { key: 'next', x: 252, y: 150, size: 64, phase: 0.28, icon: 'next', title: '下一首', act: next }
])

// 旧的可拖月盘逻辑（保留 moonPath 供上面使用）
// drag ∈ [-1,1]，phase = 亮面比例（0=朔月，1=满月）。
const moonDrag = ref(0)
const moonDragging = ref(false)
const moonHint = ref('')
const moonPhase = computed(() => {
  const d = Math.max(-1, Math.min(1, moonDrag.value))
  // 右滑的月相变化幅度也收窄（0.78 → 0.55），避免一下就滑成很细的月牙
  const p = d < 0 ? 1 + d : 1 - d * 0.55
  return Math.min(1, Math.max(0, p))
})
const moonPathD = computed(() => moonPath(moonPhase.value))

let moonStartX = 0
let moonMoved = false
let moonRaf = 0

function moonDown(e) {
  moonStartX = e.clientX
  moonMoved = false
  moonDragging.value = true
  cancelAnimationFrame(moonRaf)
  try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
  // 兜底：指针在窗口任何地方抬起都要结束拖拽，避免“状态丢失”
  window.addEventListener('pointerup', moonUp, { once: true })
  window.addEventListener('pointercancel', moonUp, { once: true })
}

function moonMove(e) {
  if (!moonDragging.value) return
  let dx = (e.clientX - moonStartX) / 80   // 拖 80px 就到头，不再需要拖一整段
  if (Math.abs(dx) > 0.06) moonMoved = true
  // 超过 ±1 之后只允许 8% 的橡皮筋，越拖越沉，视觉上明确“到位了”
  if (dx > 1) dx = 1 + (dx - 1) * 0.08
  else if (dx < -1) dx = -1 + (dx + 1) * 0.08
  moonDrag.value = dx
  moonHint.value = moonDrag.value < -0.35 ? '上一首' : moonDrag.value > 0.35 ? '下一首' : ''
}

function moonUp() {
  if (!moonDragging.value) return
  moonDragging.value = false
  moonHint.value = ''
  const d = moonDrag.value
  if (d < -0.5) prev()
  else if (d > 0.5) next()
  else if (!moonMoved) toggle()
  // 松手后弹回满月
  const from = d
  const t0 = performance.now()
  const step = (now) => {
    const k = Math.min(1, (now - t0) / 260)
    const eased = 1 - Math.pow(1 - k, 3)
    moonDrag.value = from * (1 - eased)
    if (k < 1) moonRaf = requestAnimationFrame(step)
  }
  moonRaf = requestAnimationFrame(step)
}

function fmt(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

function onSeek(event) {
  if (!props.duration) return
  const rect = event.currentTarget.getBoundingClientRect()
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  seek(ratio * props.duration)
}

// 左侧竖排编号：当前曲目在队列里的位置
const indexLabel = computed(() => String((player.currentIndex ?? 0) + 1).padStart(2, '0'))

// 歌词窗口：一次只显示 3 行（前一行 + 当前行 + 后一行）。
// key 只跟歌词本身走：切行时复用的两行不重建，只有新滚进来的那一行
// 播放入场动画，旧行靠 CSS transition 平滑变色/缩放，不会整组闪一下。
const lyricWindow = computed(() => {
  const idx = props.activeIndex
  if (idx < 0) return []
  const start = Math.max(0, idx - 1)
  return props.lines.slice(start, start + 3).map((line, i) => ({
    ...line,
    key: `${line.time}-${line.text}`,
    pos: i,
    active: start + i === idx
  }))
})

const queue = computed(() => {
  const list = player.songList || []
  const start = Math.max(0, player.currentIndex - 4)
  return list.slice(start, start + 9).map((s, i) => ({ song: s, index: start + i }))
})

function queueArtists(s) {
  return (s?.ar || []).map((a) => a.name).join(' / ')
}
</script>

<template>
  <section
    class="p3"
    :style="{ backgroundImage: `url(${ASSET_BASE}video/poster.jpg)` }"
    :class="{ 'p3--full': view === 'fullscreen', 'p3--settings': view === 'settings', 'is-entering': entering }"
  >
    <!-- 遮罩单独一层：不透明度由父层控制，视频自身的 animation 影响不到它，
         这样"淡出 → 撤罩"一定是渐变而不是硬切 -->
    <div
      v-if="showIntro"
      class="p3__intro-layer"
      :class="{ 'is-fading': introFading }"
      @click="skipIntro"
    >
      <video
        ref="introVideo"
        class="p3__intro"
        :class="{ 'is-ready': introReady }"
        @loadeddata="introReady = true"
        @seeked="introReady = true"
        :src="INTRO_SRC"
        muted
        playsinline
        preload="auto"
        @ended="endIntro"
        @error="endIntro"
      />
    </div>
    <P3rBackdrop
      ref="backdrop"
      class="p3__bg"
      :src="bgVideo"
      :index="indexLabel"
      :auto-start="introPlayed"
      :rate="1"
      @ready="onBackdropReady"
    />


    <!-- 左上：当前曲目 + 细进度线（替代原来右下角整套 Command 控件） -->
    <div ref="hudEl" class="p3__now" :class="{ 'is-hidden': !hudVisible }">
      <p class="p3__now-title hb-clamp-1">{{ song?.name || '未在播放' }}</p>
      <p class="p3__now-artist hb-clamp-1">{{ artists || '—' }}</p>
      <div class="p3__now-line">
        <span class="p3__now-time">{{ fmt(progress) }}</span>
        <div class="p3__track" @click="onSeek">
          <span class="p3__fill" :style="{ width: `${pct}%` }" />
          <i class="p3__knob" :style="{ left: `${pct}%` }" />
        </div>
        <span class="p3__now-time">{{ fmt(duration) }}</span>
      </div>
    </div>

    <!-- 菜单：LYRICS / COMMENTS / QUEUE / INFO / CONTROL / EXIT -->
    <nav class="p3__menu" @mouseleave="syncFocusToView">
      <button
        v-for="(name, key, i) in VIEWS"
        :key="key"
        class="p3__item"
        :class="{
          'is-active': focusKey === key,
          'is-queue': key === 'queue',
          'is-settings': key === 'settings',
          'is-fullscreen': key === 'fullscreen'
        }"
        :style="itemStyle(key, i)"
        @mousemove="hoverFocus(i)"
        @click="pick(key, i)"
      >
        <svg class="p3__svg" viewBox="0 0 950 200" preserveAspectRatio="xMinYMid meet" aria-hidden="true">
          <defs>
            <mask
              :id="`p3-mask-${key}`"
              maskUnits="userSpaceOnUse"
              x="0"
              y="0"
              width="950"
              height="200"
            >
              <rect width="950" height="200" fill="#000" />
              <g :transform="shapeTransform(name)" transform-origin="left center">
                <path :d="SHAPE_FG" fill="#fff" />
              </g>
            </mask>
          </defs>

          <g v-if="focusKey === key" class="p3__selector">
            <g :transform="shapeTransform(name)" transform-origin="left center">
              <path :d="SHAPE_BG" class="p3__shape-bg" />
              <path :d="SHAPE_FG" class="p3__shape-fg" />
            </g>
          </g>

          <text x="150" y="120" class="p3__label">{{ name }}</text>
          <text
            v-if="focusKey === key"
            x="150"
            y="120"
            class="p3__label p3__label--red"
            :mask="`url(#p3-mask-${key})`"
          >{{ name }}</text>

          <!-- 只有文字附近接收鼠标，整条透明按钮会挡住左下评论/队列面板 -->
          <rect class="p3__hit" x="150" y="0" width="610" height="175" />
        </svg>
      </button>
    </nav>

    <!-- 左下：歌词 / 评论 / 队列 / 信息 / 控制。
         切换菜单时整块交叉进出：旧面板斜切虚化退场、新面板从左下滑入。 -->
    <div
      class="p3__stage"
      :class="{ 'p3__stage--wide': view === 'comments', 'p3__stage--list': view === 'queue' || view === 'info' }"
    >
      <Transition name="p3-stage">
        <div :key="view" class="p3__stage-view">
          <div v-if="view === 'lyrics' && lyricWindow.length" class="p3__lyrics">
            <p
              v-for="line in lyricWindow"
              :key="line.key"
              class="p3__lyric"
              :class="{ 'is-active': line.active }"
            >
              {{ line.text }}
            </p>
          </div>

          <template v-else-if="view === 'comments'">
            <div v-if="commentId" class="p3__comments hb-scroll">
              <P3rComments :type="0" :id="commentId" :page-size="15" />
            </div>
            <p v-else class="p3__empty">NO TRACK TO COMMENT</p>
          </template>

          <template v-else-if="view === 'queue'">
            <ul class="p3__queue">
              <li
                v-for="item in queue"
                :key="item.index"
                class="p3__queue-row"
                :class="{ 'is-active': item.index === player.currentIndex }"
                @click="playAt(item.index)"
              >
                <span class="p3__queue-no">{{ String(item.index + 1).padStart(2, '0') }}</span>
                <span class="p3__queue-text">
                  <b class="hb-clamp-1">{{ item.song?.name }}</b>
                  <i class="hb-clamp-1">{{ queueArtists(item.song) }}</i>
                </span>
                <span class="p3__queue-dur">{{ fmt(item.song?.dt ? item.song.dt / 1000 : 0) }}</span>
              </li>
            </ul>
          </template>

          <template v-else-if="view === 'info'">
            <div class="p3__info">
              <div class="p3__cover">
                <img v-if="cover" :src="`${cover}?param=300y300`" alt="" />
                <Icon v-else name="disc" :size="40" />
              </div>
              <dl class="p3__meta">
                <div><dt>ALBUM</dt><dd>{{ album }}</dd></div>
                <div><dt>ARTIST</dt><dd>{{ artists }}</dd></div>
                <div><dt>LENGTH</dt><dd>{{ fmt(duration) }}</dd></div>
              </dl>
            </div>
          </template>

          <template v-else-if="view === 'control'">
            <!-- 月相控件（参考 P3R 的月相语言）：默认满月，
                 左滑变朔月（上一首）、右滑变残月（下一首），松手弹回满月；轻点切换播放/暂停。 -->
            <div class="p3__control">
              <!-- 三个可点的月相沿一段弧排开：左上 = 上一首，中 = 播放/暂停（月相随进度），右下 = 下一首 -->
              <button
                v-for="m in moonItems"
                :key="m.key"
                class="p3__moon-item"
                :class="{ 'p3__moon-item--main': m.main }"
                :style="{ left: m.x + 'px', top: m.y + 'px', width: m.size + 'px', height: m.size + 'px' }"
                :title="m.title"
                @click="m.act()"
              >
                <svg class="p3__moon" viewBox="0 0 100 100" aria-hidden="true">
                  <circle class="p3__moon-shadow" cx="50" cy="50" r="47" />
                  <path class="p3__moon-lit" :d="moonPath(m.phase)" />
                  <circle class="p3__moon-ring" cx="50" cy="50" r="47" />
                </svg>
                <Icon class="p3__ctrl-icon" :name="m.icon" :size="m.main ? 30 : 22" />
              </button>
            </div>
          </template>
        </div>
      </Transition>
    </div>

    <!-- 进入设置的圆盘转场：两层同心圆，从左中位置向外扩满 -->
    <div
      v-if="wipeStage > 0"
      class="p3__wipe"
      :class="{ 'p3__wipe--second': wipeStage === 2 }"
      aria-hidden="true"
    />

    <!-- 退出设置的转场：两个圆形“孔”长大，把设置页盖掉、露出主界面 -->
    <div v-if="exitHoles" class="p3__exit-mask" aria-hidden="true" />

    <!-- 设置：第一级 CONFIG 三角大字分类（右上角）；点击进入第二级数据行，
         深蓝行 + 蓝色选中块 + 白底编辑区 + 粉色描边，参考 DATA LOAD 截图。 -->
    <Transition name="p3-settings">
      <div v-if="view === 'settings'" class="p3__settings" :class="{ 'is-wiping': settingsWiping }">
        <!-- 全屏透明拦截层：设置打开时鼠标事件不会穿到主菜单和左下控件 -->
        <div class="p3__settings-shield" @click.stop @mousedown.stop @mouseup.stop @wheel.stop />
        <template v-if="settingsStage === 'root'">
          <div class="p3__settings-word" aria-hidden="true">
            <!-- 每个字单独一张小 SVG：字沿一小段圆弧（半径 = 整串字所在的大圆弧）排，
                 于是字形本身是弯的；外层的 rotate/skew/scale 负责它在整句里的位置与拉伸。 -->
            <svg
              v-for="(letter, i) in SYSTEM_LETTERS"
              :key="i"
              class="p3__settings-letter"
              :viewBox="`0 0 ${letter.w} ${letter.h}`"
              :style="{
                '--k': i,
                left: letter.x + 'vw',
                top: letter.y + 'vw',
                width: letter.w + 'vw',
                height: letter.h + 'vw',
                '--rot': letter.rot + 'deg',
                '--sy': letter.sy,
                '--sk': letter.sk + 'deg',
                '--sx': letter.sx,
                '--tx': letter.tx + 'px',
                '--ty': letter.ty + 'px'
              }"
            >
              <defs>
                <path :id="`p3-sys-arc-${i}`" :d="letter.arc" />
              </defs>
              <text :font-size="letter.size">
                <textPath :href="`#p3-sys-arc-${i}`" startOffset="50%" text-anchor="middle">{{ letter.ch }}</textPath>
              </text>
            </svg>
          </div>
        </template>

        <div v-if="settingsStage === 'root'" class="p3__settings-panel" @click.stop @mousedown.stop>
          <ul class="p3__settings-list">
            <li
              v-for="(group, i) in SETTING_GROUPS"
              :key="group.key"
              class="p3__setting"
              :class="{ 'is-active': i === settingsGroupIndex }"
              :style="{ '--lt': TONES[SETTING_TONES[i % SETTING_TONES.length]], '--tilt': SETTING_TILTS[i % SETTING_TILTS.length], '--op': SETTING_ALPHA[i % SETTING_ALPHA.length] }"
              @click.stop="openSettingGroup(i)"
              @mouseenter="hoverGroup(i)"
            >
              <svg class="p3__setting-svg" viewBox="0 0 950 200" preserveAspectRatio="xMinYMid meet" aria-hidden="true">
                <defs>
                  <mask
                    :id="`p3-set-mask-${group.key}`"
                    maskUnits="userSpaceOnUse"
                    x="0" y="0" width="950" height="200"
                  >
                    <rect width="950" height="200" fill="#000" />
                    <g :transform="shapeTransform(group.label)" transform-origin="left center">
                      <path :d="SHAPE_FG" fill="#fff" />
                    </g>
                  </mask>
                </defs>
                <g v-if="i === settingsGroupIndex" class="p3__selector">
                  <g :transform="shapeTransform(group.label)" transform-origin="left center">
                    <path :d="SHAPE_BG" class="p3__shape-bg" />
                    <path :d="SHAPE_FG" class="p3__shape-fg" />
                  </g>
                </g>
                <g :transform="`rotate(${SETTING_TILTS[i % SETTING_TILTS.length]} 150 120)`">
                  <text x="150" y="120" class="p3__setting-label">{{ group.label }}</text>
                </g>
                <g :transform="`rotate(${SETTING_TILTS[i % SETTING_TILTS.length]} 150 120)`">
                  <text
                    v-if="i === settingsGroupIndex"
                    x="150" y="120"
                    class="p3__setting-label p3__setting-label--red"
                    :mask="`url(#p3-set-mask-${group.key})`"
                  >{{ group.label }}</text>
                </g>
              </svg>
            </li>
            <!-- 与上面几项同款：三角大字 + 选中变红；点它退出设置回全屏播放器主界面 -->
            <li
              class="p3__setting p3__setting--return"
              :class="{ 'is-active': settingsGroupIndex === SETTING_GROUPS.length }"
              :style="{ '--lt': TONES[RETURN_TONE], '--tilt': RETURN_TILT, '--op': RETURN_ALPHA }"
              @click.stop="exitSettings"
              @mouseenter="hoverGroup(SETTING_GROUPS.length)"
            >
              <svg class="p3__setting-svg" viewBox="0 0 950 200" preserveAspectRatio="xMinYMid meet" aria-hidden="true">
                <defs>
                  <mask
                    id="p3-set-mask-return"
                    maskUnits="userSpaceOnUse"
                    x="0" y="0" width="950" height="200"
                  >
                    <rect width="950" height="200" fill="#000" />
                    <g :transform="shapeTransform('RETURN to TITLE', RETURN_TILT)" transform-origin="left center">
                      <path :d="SHAPE_FG" fill="#fff" />
                    </g>
                  </mask>
                </defs>
                <g v-if="settingsGroupIndex === SETTING_GROUPS.length" class="p3__selector">
                  <g :transform="shapeTransform('RETURN to TITLE', RETURN_TILT)" transform-origin="left center">
                    <path :d="SHAPE_BG" class="p3__shape-bg" />
                    <path :d="SHAPE_FG" class="p3__shape-fg" />
                  </g>
                </g>
                <g :transform="`rotate(${RETURN_TILT_TEXT} 150 120)`">
                  <text x="150" y="120" class="p3__setting-label">RETURN to TITLE</text>
                </g>
                <g :transform="`rotate(${RETURN_TILT_TEXT} 150 120)`">
                  <text
                    v-if="settingsGroupIndex === SETTING_GROUPS.length"
                    x="150" y="120"
                    class="p3__setting-label p3__setting-label--red"
                    mask="url(#p3-set-mask-return)"
                  >RETURN to TITLE</text>
                </g>
              </svg>
            </li>
          </ul>
        </div>

        <div v-else class="p3__cfg" @click.stop @mousedown.stop @wheel.stop>
          <span class="p3__cfg-watermark" aria-hidden="true">CONFIG</span>
          <div class="p3__cfg-rail" aria-hidden="true" />
          <header class="p3__cfg-head">
            <div class="p3__cfg-heading">
              <span class="p3__cfg-title">{{ activeSettingRow?.label || activeSettingGroup.label }}</span>
              <span class="p3__settings-sub">// {{ activeSettingGroup.label }} · CONFIG</span>
            </div>
            <span class="p3__settings-badge">{{ activeSettingGroup.label }}</span>
          </header>
          <div class="p3__cfg-list">
            <!-- 参考实现：选中项不是逐行换底色，而是一条白色滑条整体平移过去（100ms easeOutQuad） -->
            <div
              class="p3__cfg-highlight"
              :style="{ transform: `translateY(${settingsRowIndex * 56}px)` }"
              aria-hidden="true"
            />
            <div
              v-for="(row, i) in activeSettingRows"
              :key="row.key"
              class="p3__cfg-row"
              :class="{ 'is-active': i === settingsRowIndex }"
              @click.stop="selectRow(i)"
              @mouseenter="selectRow(i)"
            >
              <div class="p3__cfg-name">
                {{ row.cn || row.label }}
                <small>{{ row.label }}</small>
              </div>
              <div v-if="i === settingsRowIndex" class="p3__cfg-editor" @click.stop>
                <template v-if="row.kind === 'range'">
                  <input
                    class="p3__cfg-range"
                    type="range"
                    :min="row.min" :max="row.max" :step="row.step"
                    :value="settingValue(row)"
                    @input="setSettingValue(row, $event.target.value)"
                  />
                  <span class="p3__cfg-range-val">{{ settingDisplay(row) }}</span>
                </template>
                <template v-else>
                  <button
                    v-for="option in settingOptions(row)"
                    :key="String(option.value)"
                    class="p3__cfg-option"
                    :class="{ 'is-active': option.value === settingValue(row) }"
                    @click="setSettingValue(row, option.value)"
                  >{{ option.label }}</button>
                </template>
              </div>
              <span v-else class="p3__cfg-current">{{ settingDisplay(row) }}</span>
            </div>
          </div>
        </div>

      </div>
    </Transition>
  </section>
</template>

<style scoped lang="scss">
@font-face {
  font-family: 'P3 Rodin';
  src: url('../assets/fonts/rodin-pro-ub.otf') format('opentype');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'P3 NewRodin';
  src: url('../assets/fonts/newrodin-pro-db.otf') format('opentype');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}

/* 布局照 p3r-pause-menu：视频铺底，菜单在 46vw 处垂直居中，
   左侧竖排编号，右下 Command + 控制，左下歌词 / 评论 / 控制面板。 */
.p3,
.p3 * {
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

.p3 {
  /* canvas 首帧之前用 poster 兜底（就是 loop 首帧那张图），任何空档都不会露出黑底 */
  background-color: #0626b0;
  background-position: center;
  background-size: cover;
  background-repeat: no-repeat;
  position: absolute;
  inset: 0;
  z-index: 2;
  overflow: hidden;
  color: #fff;
  user-select: none;
  isolation: isolate;
}

/* 底部电影感的压暗带：歌词压在白衣服上也读得清，边缘完全虚化 */
.p3::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 36vh;
  z-index: 1;
  background: linear-gradient(
    180deg,
    rgba(2, 10, 42, 0) 0%,
    rgba(2, 10, 42, 0.3) 40%,
    rgba(2, 10, 42, 0.74) 100%
  );
  pointer-events: none;
}

.p3__bg {
  position: absolute;
  inset: 0;
  z-index: -2;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 52%;
  /* 不要给 canvas 底色：首帧之前要透出 .p3 的 poster */
  background: transparent;
}

@property --r1 {
  syntax: '<length>';
  inherits: false;
  initial-value: 0px;
}

@property --r2 {
  syntax: '<length>';
  inherits: false;
  initial-value: 0px;
}

/* 退出设置：一块蓝色遮罩，用 mask 挖出两个圆孔；
   两个孔是同一块遮罩上的两处镂空，所以不会互相盖住（之前两片 box-shadow 叠在一起就成了“两端弧相拼”）。 */
.p3__exit-mask {
  position: absolute;
  inset: 0;
  z-index: 95;
  background: #00058f;
  pointer-events: none;
  -webkit-mask-image:
    radial-gradient(circle at 20% 78%, transparent var(--r1, 0px), #000 calc(var(--r1, 0px) + 2px)),
    radial-gradient(circle at 80% 22%, transparent var(--r2, 0px), #000 calc(var(--r2, 0px) + 2px));
  mask-image:
    radial-gradient(circle at 20% 78%, transparent var(--r1, 0px), #000 calc(var(--r1, 0px) + 2px)),
    radial-gradient(circle at 80% 22%, transparent var(--r2, 0px), #000 calc(var(--r2, 0px) + 2px));
  -webkit-mask-composite: source-in;
  mask-composite: intersect;
  animation: p3-exit-reveal 0.45s cubic-bezier(0.35, 0, 0.2, 1) forwards;
}

@keyframes p3-exit-reveal {
  0% {
    --r1: 0px;
    --r2: 0px;
  }

  100% {
    --r1: 80vmax;
    --r2: 80vmax;
  }
}

.p3__wipe {
  position: absolute;
  left: 42%;
  top: 50%;
  width: 160vmax;
  height: 160vmax;
  margin: -80vmax 0 0 -80vmax;
  border-radius: 50%;
  background: #00058f;
  z-index: 80;
  transform: scale(0);
  animation: p3-wipe-in 0.15s cubic-bezier(0.35, 0, 0.2, 1) forwards;
  will-change: transform;
  pointer-events: none;

  /* 第二层：明显亮一档 + 白色描边，才能看见它从中间“长出来” */
  &--second {
    background: radial-gradient(circle at 42% 46%, #2450e0 0%, #1030b4 45%, #071e8c 100%);
    box-shadow: 0 0 0 4px rgba(255, 255, 255, 0.85), 0 0 80px rgba(0, 0, 0, 0.45);
    /* 第二层慢一点，能看清它从中间长出来 */
    animation-duration: 0.9s;
  }
}

@keyframes p3-wipe-in {
  0% { transform: scale(0); }
  100% { transform: scale(1); }
}

.p3__now {
  transition: opacity 0.2s ease-out, transform 0.2s ease-out;
}

/* 控件出现：模糊 + 上移 + 淡入 */
.p3__now:not(.is-hidden) {
  animation: p3-hud-in 0.45s cubic-bezier(0.2, 0.9, 0.3, 1) both;
}

.p3__now.is-anim {
  animation: p3-hud-in 0.5s cubic-bezier(0.2, 0.9, 0.3, 1) both;
}

@keyframes p3-hud-in {
  0% {
    opacity: 0;
    filter: blur(10px);
    transform: translateY(-10px);
  }

  60% {
    filter: blur(2px);
  }

  100% {
    opacity: 1;
    filter: blur(0);
    transform: none;
  }
}

.p3__now.is-hidden {
  opacity: 0;
  transform: translateY(-6px);
  pointer-events: none;
}



/* ---- 左侧竖排编号（参考 p3r-pause-menu 的 side text） ----
   rotate(90deg) + translateY(-100%) 绕左上角，让旋转后的数字盒正好贴住
   (left, top) 并向右下铺开，两位数字都能完整留在屏内。
   top 用 13vh 而不是 9.5vh：标题/进度条在最大化后按 vw 放大到 ~13vh 高，
   编号必须整体挪到它们下方，否则巨大的 0 会压住进度条、把标题挤走。
   字号仍是参考的 37vh（随视口高度等比，最大化时不会相对变小）。 */



/* ---- 菜单：参考项目的居中叠压排布，越靠前越亮、层级越高 ---- */
.p3__menu {
  position: absolute;
  /* 高于 .p3__intro(70)：入水镜头只是垫在后面的动态背景，菜单从头就能点 */
  z-index: 75;
  left: 78vw;
  top: 54%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  /* 1280×800 的 845px 是构图基准；最大化时随视口放大到 1268px，
     与 JS 里 OFFSET 的 menuScale 用同一条曲线，错位量同步放大 */
  width: clamp(845px, 66vw, 1268px);
  transition: left 0.34s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.34s cubic-bezier(0.22, 1, 0.36, 1),
    width 0.34s cubic-bezier(0.22, 1, 0.36, 1);
}

/* 大屏：菜单放大后仍按 78vw 定位会把右端顶出窗口，
   把整叠往左回收 20% 宽度，右侧留出安全边（1280 不受影响） */
@media (min-width: 1500px) {
  .p3__menu {
    transform: translate(-70%, -50%);
  }
}

/* ---------- 入水 intro ---------- */
.p3__intro-layer {
  position: absolute;
  inset: 0;
  z-index: 70;
  opacity: 1;
  transition: opacity 0.32s ease-out;
  background: #0626b0;
  cursor: pointer;

  /* 淡出由这一层做，视频本身不再改 opacity，避免动画/过渡互相压 */
  &.is-fading {
    opacity: 0;
    pointer-events: none;
  }
}

.p3__intro {
  opacity: 0;
  transition: opacity 0.3s ease-out;

  &.is-ready {
    opacity: 1;
  }
}

.p3__intro {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  background: #0626b0;
}

@keyframes p3-intro-in {
  0% { opacity: 0; }
  100% { opacity: 1; }
}

/* ---------- 入场动画 ---------- */
/* 背景视频从略放大淡入 */
.p3.is-entering .p3__bg {
  animation: p3-bg-in 0.9s cubic-bezier(0.2, 0.9, 0.3, 1) both;
}

@keyframes p3-bg-in {
  0% { opacity: 0; scale: 1.07; }
  100% { opacity: 1; scale: 1; }
}

/* 整块菜单一起淡入：动画直接挂在菜单元素上，组件挂载时自然播一次，
   不依赖 is-entering 的时序；每项的倾斜与错位在渲染时就已排好。 */
.p3__menu {
  animation: p3-menu-in 0.6s cubic-bezier(0.2, 0.9, 0.3, 1) 1s both;
}

@keyframes p3-menu-in {
  0% { opacity: 0; filter: blur(14px); }
  100% { opacity: 1; filter: blur(0); }
}

@keyframes p3-item-in {
  0% { opacity: 0; translate: 34px 22px; filter: blur(12px); }
  60% { opacity: 1; filter: blur(4px); }
  100% { opacity: 1; translate: 0 0; filter: blur(0); }
}

/* SYSTEM 整串当**一个整体**沿弧划入：绕蓝盘圆心（右上角）转一个角度回到位。
   逐字不做动画，所以字与字之间的咬合关系全程不变。 */
.p3.is-entering .p3__settings-word {
  transform-origin: 80vw -6.8vw;
  animation: p3-word-in 0.9s cubic-bezier(0.16, 0.84, 0.24, 1) both;
}

@keyframes p3-word-in {
  0% {
    rotate: 13deg;
  }

  100% {
    rotate: 0deg;
  }
}

@keyframes p3-letter-in {
  0% {
    /* 只做「转 + 沿弧滑入」，不淡入：透明度始终为 1 */
    translate: var(--tx, 0) var(--ty, 0);
    rotate: -16deg;
    scale: 0.9;
  }

  100% {
    translate: 0 0;
    rotate: 0deg;
    scale: 1;
  }
}

.p3__item {
  position: relative;
  width: 100%;
  padding: 0;
  text-align: left;
  pointer-events: none;
  transform: translate3d(var(--ox), var(--oy), 0) rotate(var(--rot));
  transform-origin: left center;
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);

  /* 参考 -space-y-32 的比例（约行高的 64%），保持叠压又不把字压糊 */
  & + & {
    margin-top: -17.2%;
  }

  /* SETTINGS 词较短，用接近 QUEUE 的叠压让上下间距不显松散；
     FULL SCREEN 保持同样收拢，三项读起来是一组 */
  &.is-settings,
  &.is-fullscreen {
    margin-top: -14%;
  }

  &:hover {
    transform: translate3d(calc(var(--ox) + 9px), var(--oy), 0) rotate(var(--rot));
  }
}

.p3__svg {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
  pointer-events: none;
  /* 字体本身没有 italic 字面，浏览器合成的斜体又会被整行旋转抵消；
     这里再补 9° 剪切，让字明显前倾（三角一起斜，mask 仍对齐） */
  transform: skewX(-12deg) scale(1);
  transform-origin: left center;
  transition: transform 0.34s cubic-bezier(0.2, 1.35, 0.4, 1);
}

/* 选中时整个菜单项（三角 + 文字）一起放大，mask 不会错位 */
.p3__item.is-active .p3__svg {
  transform: skewX(-12deg) scale(1.28);
  animation: p3-select-pop 0.46s cubic-bezier(0.22, 1.2, 0.36, 1) both;
}

/* 选中时先冲到 1.36 再略回收，停在 1.28：比单纯的过渡更容易看出「变大」 */
@keyframes p3-select-pop {
  0% {
    transform: skewX(-12deg) scale(1.04);
  }

  55% {
    transform: skewX(-12deg) scale(1.36);
  }

  78% {
    transform: skewX(-12deg) scale(1.25);
  }

  100% {
    transform: skewX(-12deg) scale(1.28);
  }
}

.p3__hit {
  fill: transparent;
  pointer-events: all;
}

/* 黑字打底，红字被三角 mask 裁切；未选中按景深给不同深浅的青蓝 */
.p3__item.is-queue:not(.is-active) .p3__label {
  opacity: 0.62;
}

.p3__label {
  font-family: 'P3 Rodin', 'Arial Black', Arial, sans-serif;
  font-style: italic;
  font-weight: 400;
  font-size: 72px;
  letter-spacing: -0.14em;
  text-rendering: geometricPrecision;
  -webkit-font-smoothing: antialiased;
  fill: var(--lt, #d8f6ff);
  paint-order: stroke fill;
  stroke: rgba(2, 22, 72, 0.42);
  stroke-width: 1.3px;
  stroke-linejoin: round;
  transition: fill 0.08s ease-out, opacity 0.12s ease-out;
}

.p3__item.is-active .p3__label {
  fill: #0c1322;
  /* 三角外的黑字保持纯黑，和参考的套印效果一致 */
  stroke: none;
}

.p3__label--red,
.p3__item.is-active .p3__label.p3__label--red {
  fill: #ff1a1a;
  stroke: none;
}

.p3__selector {
  transform-box: fill-box;
  transform-origin: 12% 90%;
  animation: p3-heartbeat 1.55s cubic-bezier(0.22, 0.61, 0.36, 1) infinite;
  will-change: transform;
}

/* 心跳：两下短促的鼓动，再停一会 */
@keyframes p3-heartbeat {
  0%,
  38%,
  100% {
    transform: scale(1);
  }

  7% {
    transform: scale(1.045);
  }

  14% {
    transform: scale(0.997);
  }

  21% {
    transform: scale(1.026);
  }

  30% {
    transform: scale(1);
  }
}

.p3__shape-bg {
  fill: #fd77d9;
}

.p3__shape-fg {
  fill: #fff;
}

/* ---- 左下：歌词 / 评论 / 队列 / 信息 / 控制 ---- */
.p3__stage {
  position: absolute;
  left: 4.2vw;
  bottom: 5vh;
  /* 固定 px 上限会让最大化后左下角只剩一小块；改成随视口增长的 clamp，
     1280 宽时恰好等于原来的 34vw=435px，构图完全不变 */
  width: clamp(435px, 34vw, 900px);
  max-height: 40vh;
  z-index: 3;
  display: flex;
  flex-direction: column;
  transition: width 0.34s var(--ease), height 0.34s var(--ease),
    max-height 0.34s var(--ease), bottom 0.34s var(--ease),
    opacity 0.3s var(--ease), transform 0.3s var(--ease);

  &--wide {
    width: clamp(448px, 35vw, 940px);
    max-height: none;
    top: auto;
    bottom: 4vh;
    height: 60vh;
  }

  &--list {
    width: clamp(435px, 34vw, 900px);

    &::before {
      display: none;
    }
  }
}

/* 面板切换：旧面板脱离文档流斜切虚化退场，新面板从左下滑入，
   两者交叉进行，中间不会闪出空白 */
.p3__stage-view {
  width: 100%;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  /* 旧面板退场时被裁在自己的矩形里，不会把半透明评论残影留在左下角 */
  contain: paint;
}

.p3__stage--wide .p3__stage-view {
  height: 60vh;
}

.p3-stage-enter-active {
  transition: opacity 0.34s var(--ease),
    transform 0.44s cubic-bezier(0.22, 1, 0.36, 1),
    filter 0.34s var(--ease);
  will-change: opacity, transform, filter;
}

.p3-stage-leave-active {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 0;
  /* 关闭评论时只做快速淡出；模糊/位移会把半透明行拖成一瞬间的残影 */
  transition: opacity 0.12s linear;
  pointer-events: none;
  will-change: opacity;
}

.p3-stage-enter-from {
  opacity: 0;
  transform: translate3d(-32px, 20px, 0) skewX(-7deg) scale(0.97);
  filter: blur(9px);
}

.p3-stage-leave-to {
  opacity: 0;
}

/* 面板里的控件错落进场：按钮、队列行、信息行依次滑入。
   用 backwards 而不是 both，动画结束后 transform 交还给 CSS，
   否则 .is-active 的放大和按钮 :active 的缩放会被动画末帧压住。 */
@keyframes p3-item-in {
  from {
    opacity: 0;
    transform: translate3d(-14px, 12px, 0);
    filter: blur(4px);
  }

  to {
    opacity: 1;
    transform: none;
    filter: blur(0);
  }
}

.p3__stage-view .p3__control-btn,
.p3__stage-view .p3__queue-row,
.p3__stage-view .p3__meta > div,
.p3__stage-view .p3__cover,
.p3__stage-view .p3__setting {
  animation: p3-item-in 0.42s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}

.p3__stage-view .p3__control-btn:nth-child(2),
.p3__stage-view .p3__meta > div:nth-child(2),
.p3__stage-view .p3__queue-row:nth-child(2),
.p3__stage-view .p3__queue-row:nth-child(5),
.p3__stage-view .p3__setting:nth-child(2) {
  animation-delay: 0.07s;
}

.p3__stage-view .p3__control-btn:nth-child(3),
.p3__stage-view .p3__meta > div:nth-child(3),
.p3__stage-view .p3__queue-row:nth-child(3),
.p3__stage-view .p3__queue-row:nth-child(6),
.p3__stage-view .p3__setting:nth-child(3) {
  animation-delay: 0.14s;
}

/* ---- 设置面板：参考 Arise system-screen。
   SYSTEM 白底徽章 + 竖排 cfg-row（半透明白底圆角行 + 左青竖条 + 右 hint，
   选中白底深蓝字 + 粉色 pulse），左侧竖排 SYS、底部 SYSTEM 水印、中间横线。
   设置视图时隐藏左下 stage 和右侧菜单。 ---- */
.p3__settings.is-wiping {
  /* 从同一个圆心（左中）用圆形 clip 长出来，露出的就是设置页本身。
     z-index 必须高于那层铺满的蓝盘（80），否则放大出来的圆会被蓝盘盖住。 */
  z-index: 90;
  animation: p3-settings-reveal 0.15s cubic-bezier(0.35, 0, 0.2, 1) both;
}

@keyframes p3-settings-reveal {
  0% {
    clip-path: circle(0 at 42% 50%);
  }

  100% {
    clip-path: circle(160vmax at 42% 50%);
  }
}

.p3__settings {
  position: absolute;
  inset: 0;
  /* 必须高于菜单(.p3__menu = 75)，否则设置页会被菜单挡住、点击穿到主界面 */
  z-index: 85;
  pointer-events: none;
  isolation: isolate;
  background: #fff;
}

/* 参考 CONFIG 截图：深蓝为从右上压入的大圆（像素测量：圆心约 70.8vw, -4vw，
   半径 47.2vw），其左侧弧线从左上的 23.6vw 扫到右下约 44vw，把白色咬成内凹。 */
.p3__settings::after {
  content: '';
  position: absolute;
  /* 弧线外那圈深蓝 = 一块**半透明实心圆**（不做渐变）：比照片盘大一圈，
     照片盘压在上面，露出来的就是一圈等宽的深蓝边。 */
  left: 25.6vw;
  top: -61.5vw;
  width: 108.8vw;
  height: 108.8vw;
  z-index: 2;
  border-radius: 50%;
  background: rgba(0, 3, 70, 0.94);
  pointer-events: none;
}

.p3__settings::before {
  content: '';
  position: absolute;
  /* 照片盘比深蓝圆小一圈（半径 44.6vw、圆心略低），两者差值就是那圈深蓝边 */
  left: 35.4vw;
  top: -37.5vw;
  width: 89.2vw;
  height: 89.2vw;
  z-index: 3;
  border-radius: 50%;
  /* 参考图里整块圆盘是饱和的宝蓝（取样 rgb(0,5,145)），教室照片只作为很淡的明暗结构透出来。
     做法：底色 #00058f + 照片用 luminosity 混合（只取明暗、色相仍取底色），
     再压一层同色薄纱把照片收淡——而不是以前那种深藏青叠灰照片，那样会发灰发闷。 */
  background-color: #00058f;
  background-image: linear-gradient(rgba(0, 5, 143, 0.86), rgba(0, 5, 143, 0.86)),
    url('../assets/p3r-classroom.jpg');
  /* 圆盘比视口大得多：cover 会把教室照片放到只剩色块，100vw auto 又会在圆盘里平铺出“多一块”。
     所以照片按视口 1:1 贴（background-attachment: fixed），不重复；叠色薄纱仍留在圆盘内。 */
  background-size: auto, 100vw 100vh;
  background-position: 0 0, 0 0;
  background-repeat: no-repeat, no-repeat;
  background-attachment: scroll, fixed;
  background-blend-mode: normal, luminosity;
  pointer-events: none;
}

.p3__settings-shield {
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: auto;
  background: transparent;
}

/* 图层关系：圆盘（::after / ::before）盖在字母上面，弧线把字顶切掉 */
.p3__settings-word {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
}

.p3__settings-letter {
  position: absolute;
  display: block;
  overflow: visible;
  /* 位置 / 旋转 / 斜切 / 整体拉伸由容器负责；具体“上半身更宽”交给里面的切片 */
  transform: translate(-50%, -50%) rotate(var(--rot)) skewY(var(--sk, 0deg)) scale(var(--sx, 1.06), var(--sy, 1));
  transform-origin: 50% 50%;
}

.p3__settings-letter text {
  fill: #000;
  /* 参考图是粗黑体；Rodin UB 更像，但字号收小一档后重量感才不会压过画面 */
  font-family: 'P3 Rodin', 'Arial Black', sans-serif;
  font-style: italic;
  font-weight: 900;
}

/* 参考截图：菜单整体靠右上角并向上倾斜，各行长短错落。 */
.p3__settings-panel {
  position: absolute;
  right: clamp(1rem, 3vw, 3rem);
  top: clamp(2rem, 7vh, 5rem);
  width: clamp(420px, 46vw, 720px);
  transform: rotate(-6deg);
  transform-origin: top right;
  pointer-events: auto;
  z-index: 4;
}

.p3__settings-head {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 1rem;
  margin-bottom: clamp(0.5rem, 1.2vh, 0.9rem);
}

.p3__settings-badge {
  background: #fff;
  color: #015fcc;
  font-family: 'P3 Rodin', 'Arial Black', sans-serif;
  font-style: italic;
  font-weight: 900;
  font-size: clamp(1.4rem, 2.6vw, 2.2rem);
  letter-spacing: -0.04em;
  line-height: 1;
  padding: 0.28rem 1rem;
  border-radius: 0.3rem;
  transform: rotate(-1deg);
  display: inline-block;
}

.p3__settings-sub {
  font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
  font-size: clamp(0.66rem, 0.72vw, 0.8rem);
  letter-spacing: 0.2em;
  color: #7de6fd;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
}

/* 设置项 = 主界面同款三角大字：SVG mask + 粉边白三角 + 红字选中态。
   每行是一张 950x200 的画布，字号/三角/心跳全部复用主菜单参数。 */
.p3__settings-list {
  list-style: none;
  margin: 0;
  padding: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}

/* 七行文字长短错落，模仿截图里 TUTORIAL / CONFIG / DATA SAVE 的参差右缘 */
.p3__setting {
  position: relative;
  display: flex;
  align-items: center;
  width: clamp(280px, 32vw, 500px);
  cursor: pointer;
  pointer-events: auto;
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);

  & + & {
    margin-top: -10%;
  }

  &:nth-child(1) { width: 74%; margin-right: 18%; }
  &:nth-child(2) { width: 84%; margin-right: 10%; }
  &:nth-child(3) { width: 92%; margin-right: 4%; }
  &:nth-child(4) { width: 80%; margin-right: 14%; }
  &:nth-child(5) { width: 98%; margin-right: 0; }
  &:nth-child(6) { width: 86%; margin-right: 8%; }
  &:nth-child(7) { width: 70%; margin-right: 22%; }

  &:hover {
    transform: translateX(8px);
  }
}

.p3__setting-svg {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
  pointer-events: none;
  /* 与主菜单完全相同的 -12deg 前倾和放大节奏；原点在左中，
     放大时向右侧（三角宽的一边）撑开，不会把字推到左边去 */
  transform: skewX(-12deg) scale(1);
  transform-origin: left center;
  transition: transform 0.34s cubic-bezier(0.2, 1.35, 0.4, 1);
}

.p3__setting.is-active .p3__setting-svg {
  transform: skewX(-12deg) scale(1.28);
  animation: p3-select-pop 0.46s cubic-bezier(0.22, 1.2, 0.36, 1) both;
}

.p3__setting-label {
  font-family: 'P3 Rodin', 'Arial Black', Arial, sans-serif;
  font-style: italic;
  font-weight: 400;
  font-size: 72px;
  letter-spacing: -0.14em;
  text-rendering: geometricPrecision;
  -webkit-font-smoothing: antialiased;
  fill: var(--lt, #d8f6ff);
  paint-order: stroke fill;
  stroke: rgba(2, 22, 72, 0.42);
  stroke-width: 1.3px;
  stroke-linejoin: round;
  transition: fill 0.08s ease-out, opacity 0.12s ease-out;
}

.p3__setting:not(.is-active) .p3__setting-label {
  /* 透明度按“层叠错落”给，不是整齐递减 */
  opacity: var(--op, 0.8);
}

.p3__setting.is-active .p3__setting-label {
  fill: #0c1322;
  stroke: none;
}

/* 选中瞬间“向右放大弹出”：transform-origin 在文字左侧 25%（与参考实现一致），
   先弹到 1.5 倍再回落，所以看起来是朝右撑开而不是原地变大。 */
.p3__setting.is-active .p3__setting-label {
  transform-box: fill-box;
  transform-origin: 25% 50%; /* 参考实现 transform-origin="25% center" */
  /* 参考 anime.js：spring(bounce 0.5, stiffness 300)，100ms 冲到 1.5、再 100ms 回落到 1，
     带一点过冲，所以看起来是“弹”出去而不是线性放大 */
  animation: p3-label-pop 0.2s cubic-bezier(0.28, 1.85, 0.42, 0.94) both;
}

@keyframes p3-label-pop {
  0% { transform: scale(1); }
  50% { transform: scale(1.5); }
  75% { transform: scale(1.42); }
  100% { transform: scale(1); }
}

.p3__setting-label--red,
.p3__setting.is-active .p3__setting-label.p3__setting-label--red {
  fill: #ff1a1a;
  stroke: none;
}

.p3__setting .p3__selector {
  transform-box: fill-box;
  transform-origin: 12% 90%;
  animation: p3-heartbeat 1.55s cubic-bezier(0.22, 0.61, 0.36, 1) infinite;
  will-change: transform;
}

/* 参考截图里每行没有额外提示文字 */
.p3__setting-hint {
  display: none;
}

.p3__settings-info {
  display: none;
}

.p3__settings-chip {
  background: rgba(22, 207, 251, 0.08);
  border: 1px solid rgba(22, 207, 251, 0.2);
  border-radius: 0.3rem;
  font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
  font-size: clamp(0.62rem, 0.68vw, 0.72rem);
  color: #7de6fd;
  padding: 0.22rem 0.7rem;
  letter-spacing: 0.1em;
}

/* ---- 第二级：参考 P3R CONFIG 设置页。深蓝面板 + 青色标签 + 胶囊 ON/OFF，
       当前行整行白底 + 粉红描边；左下角巨型 CONFIG 水印和左侧竖条。 ---- */
.p3__cfg {
  position: absolute;
  left: 48%;
  top: clamp(3rem, 7vh, 5rem);
  transform: translateX(-50%);
  width: clamp(680px, 74vw, 1020px);
  max-height: 76vh;
  padding: 1.1rem 2rem 1.6rem 2.8rem;
  background: linear-gradient(135deg, rgba(4, 9, 44, 0.94), rgba(8, 20, 72, 0.9));
  border: 1px solid rgba(88, 154, 255, 0.35);
  box-shadow: 0 18px 60px rgba(0, 0, 0, 0.45);
  clip-path: polygon(0 0, calc(100% - 24px) 0, 100% 24px, 100% 100%, 0 100%);
  pointer-events: auto;
  z-index: 3;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.65) transparent;

  &::-webkit-scrollbar {
    width: 5px;
  }
  &::-webkit-scrollbar-thumb {
    background: rgba(255, 255, 255, 0.65);
  }
}

.p3__cfg-watermark {
  position: absolute;
  left: -1vw;
  bottom: -2.2rem;
  font-family: 'P3 Rodin', 'Arial Black', sans-serif;
  font-style: italic;
  font-weight: 900;
  font-size: clamp(130px, 18vw, 260px);
  line-height: 0.8;
  letter-spacing: -0.08em;
  color: rgba(190, 196, 215, 0.16);
  pointer-events: none;
  white-space: nowrap;
  z-index: 0;
}

.p3__cfg-rail {
  position: absolute;
  left: 1.1rem;
  top: 28%;
  width: 3px;
  height: 38%;
  background: #fff;
  box-shadow: 0 0 10px rgba(255, 255, 255, 0.4);
  z-index: 2;
}

.p3__cfg-head {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 0.9rem;
}

.p3__cfg-heading {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.p3__cfg-title {
  font-family: 'P3 Rodin', 'Arial Black', sans-serif;
  font-style: italic;
  font-size: clamp(1.4rem, 2.1vw, 2.1rem);
  line-height: 1;
  color: #7de6fd;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
}

.p3__cfg-list {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  /* 行高固定 56px 且不留间距：白色滑条的 translateY(index*56) 才能精确对行 */
  gap: 0;
}

.p3__cfg-highlight {
  position: absolute;
  left: -2.8rem;
  right: -2rem;
  top: 0;
  height: 56px;
  z-index: 0;
  background: #fff;
  border-top: 2px solid #ff2d55;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
  /* 与参考实现的 100ms easeOutQuad 一致 */
  transition: transform 0.1s cubic-bezier(0.25, 0.46, 0.45, 0.94);
  pointer-events: none;
}

.p3__cfg-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: center;
  position: relative;
  z-index: 1;
  height: 56px;
  padding: 0 1.8rem;
  background: transparent;
  border: 0;
  border-radius: 0;
  transform: none;
  cursor: pointer;

  > * {
    transform: none;
  }
}

.p3__cfg-name {
  justify-self: end;
  padding-right: 1.4rem;
  font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
  font-style: italic;
  font-weight: 700;
  font-size: clamp(0.95rem, 1.5vw, 1.45rem);
  line-height: 1.05;
  letter-spacing: 0.02em;
  color: #00e5ff;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.6);

  small {
    margin-left: 0.5em;
    font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
    font-style: normal;
    font-size: 0.52em;
    letter-spacing: 0.1em;
    color: rgba(125, 230, 253, 0.55);
  }
}

.p3__cfg-row.is-active .p3__cfg-name {
  color: #0b1430;
  text-shadow: none;

  small {
    color: rgba(11, 20, 48, 0.55);
  }
}

.p3__cfg-current {
  font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
  font-size: 0.82rem;
  letter-spacing: 0.1em;
  color: #7de6fd;
  opacity: 0.8;
}

.p3__cfg-editor {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  /* 行高固定 56px：选项必须排成一行，换行会顶出白色高亮条 */
  flex-wrap: nowrap;
  overflow: hidden;
}

.p3__cfg-option {
  min-width: 0;
  flex: 0 0 auto;
  white-space: nowrap;
  background: #0b1446;
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-radius: 999px;
  color: #7de6fd;
  font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
  font-size: 0.8rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  padding: 0.2rem 0.7rem;
  font-size: 0.72rem;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;

  &.is-active {
    background: #fff;
    border-color: #fff;
    color: #0b1430;
  }

  &:hover {
    border-color: #ff2f6d;
    color: #ff2f6d;
  }

  .p3__cfg-row.is-active &:not(.is-active) {
    background: #0b1446;
    border-color: rgba(11, 20, 48, 0.45);
    color: #7de6fd;
  }

  .p3__cfg-row.is-active &.is-active {
    background: #fff;
    border-color: #0b1430;
    color: #0b1430;
  }
}

.p3__cfg-range {
  flex: 1;
  min-width: 120px;
  accent-color: #00e5ff;
  cursor: pointer;
}

.p3__cfg-range-val {
  font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
  font-size: 0.86rem;
  font-weight: 700;
  color: #7de6fd;
}

.p3__cfg-row.is-active .p3__cfg-range-val {
  color: #0b1430;
}

/* RETURN to TITLE：和上面七项同一套三角大字，只在底部多留一点间距。
   鼠标不能选它（不参与 hover 高亮、点击也不触发），只用键盘 ↓ + Enter。 */
.p3__setting--return {
  width: 100% !important;
  margin-right: 0 !important;
  margin-top: 1.6rem;
  padding-top: 0.6rem;
  border-top: 1px solid rgba(11, 20, 48, 0.12);
}



/* 设置面板进出场 */
.p3-settings-enter-active,
.p3-settings-leave-active {
  transition: opacity 0.28s var(--ease);
  will-change: opacity;
}

.p3-settings-enter-from,
.p3-settings-leave-to {
  opacity: 0;
}

/* 歌词：行距压到比字号还小，形成参考菜单那种叠压 */
.p3__lyrics {
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.p3__lyric {
  margin: 0;
  padding-left: 9px;
  border-left: 3px solid transparent;
  font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
  font-style: italic;
  font-weight: 700;
  /* 1280 宽时 1.64vw=21px，与原来一致；最大化后歌词跟着放大 */
  font-size: clamp(21px, 1.64vw, 32px);
  line-height: 1.2;
  color: rgba(168, 236, 255, 0.72);
  -webkit-text-stroke: 0.5px rgba(3, 16, 58, 0.42);
  text-shadow: 0 1px 8px rgba(0, 10, 44, 0.85);
  transform-origin: left center;
  transition: color 0.25s, transform 0.28s cubic-bezier(0.22, 1, 0.36, 1),
    border-color 0.25s;
  /* backwards：结束后 transform 交还给 CSS，.is-active 的放大才生效 */
  animation: p3-lyric-in 0.42s cubic-bezier(0.22, 1, 0.36, 1) backwards;

  & + & {
    margin-top: -2px;
  }

  &.is-active {
    border-left-color: #ff1a1a;
    color: #fff;
    -webkit-text-stroke: 0.8px rgba(3, 14, 52, 0.5);
    transform: scale(1.1);
    transform-origin: left center;
    text-shadow: 0 2px 14px rgba(0, 10, 44, 0.95);
  }
}

@keyframes p3-lyric-in {
  from {
    opacity: 0;
    transform: translateY(18px);
  }

  to {
    opacity: 1;
    transform: none;
  }
}

/* 三行歌词错落进场；切行时复用的行不重建，只有新行播放 */
.p3__stage-view .p3__lyric:nth-child(2) { animation-delay: 0.06s; }
.p3__stage-view .p3__lyric:nth-child(3) { animation-delay: 0.12s; }

.p3__empty {
  margin: 0;
  font-size: clamp(14px, 1.1vw, 21px);
  color: rgba(220, 238, 255, 0.6);
}

/* 评论：半透明深蓝、无毛玻璃；内部 UI 全部由 P3rComments 自己渲染，
   不再复用通用 CommentPanel + 一长串 :deep() 覆盖 */
.p3__comments {
  flex: 1;
  min-height: 0;
  height: 60vh;
  max-height: 60vh;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 10px 14px;
  background: linear-gradient(180deg, rgba(4, 18, 66, 0.44), rgba(4, 18, 66, 0.24));
  border-left: 1.5px solid rgba(255, 255, 255, 0.28);
  /* 只要透明，不要毛玻璃：背后画面保持清晰 */
  backdrop-filter: none;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.04);
  text-shadow: 0 1px 4px rgba(2, 10, 42, 0.78);
}

/* 队列 */
.p3__queue {
  margin: 0;
  padding: 8px 10px;
  list-style: none;
  max-height: 44vh;
  overflow-y: auto;
  scrollbar-width: none;
  background: transparent;
  border-left: 0;

  &::-webkit-scrollbar {
    display: none;
  }
}

.p3__queue-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px;
  cursor: pointer;
  border-left: 2px solid transparent;

  &:hover {
    background: rgba(255, 255, 255, 0.08);
  }

  &.is-active {
    border-left-color: #ff1a1a;
    background: rgba(255, 255, 255, 0.07);

    .p3__queue-text b,
    .p3__queue-no {
      color: #fff;
    }
  }
}

.p3__queue-no {
  flex: none;
  width: clamp(22px, 1.72vw, 34px);
  font-family: 'P3 NewRodin', monospace;
  font-size: clamp(12px, 0.94vw, 18px);
  color: rgba(224, 240, 255, 0.9);
  -webkit-text-stroke: 0.3px rgba(2, 10, 42, 0.4);
  text-shadow: 0 1px 4px rgba(2, 10, 42, 0.85);
}

.p3__queue-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;

  b {
    font-size: clamp(14px, 1.1vw, 21px);
    font-weight: 700;
    color: rgba(240, 248, 255, 0.98);
    -webkit-text-stroke: 0.4px rgba(2, 10, 42, 0.5);
    text-shadow: 0 1px 5px rgba(2, 10, 42, 0.9);
  }

  i {
    font-style: normal;
    font-size: clamp(11px, 0.86vw, 17px);
    color: rgba(206, 230, 255, 0.82);
    -webkit-text-stroke: 0.3px rgba(2, 10, 42, 0.42);
    text-shadow: 0 1px 4px rgba(2, 10, 42, 0.85);
  }
}

.p3__queue-dur {
  flex: none;
  font-family: 'P3 NewRodin', monospace;
  font-size: clamp(11px, 0.86vw, 17px);
  color: rgba(216, 238, 255, 0.8);
  -webkit-text-stroke: 0.3px rgba(2, 10, 42, 0.4);
  text-shadow: 0 1px 4px rgba(2, 10, 42, 0.85);
}

/* 信息 */
.p3__info {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 12px 14px;
}

/* stage 的过渡（含面板宽高）已在前面定义，这里只补左上曲目卡；
   若再写一条 .p3__stage 的 transition 会把宽高过渡覆盖掉 */

@keyframes p3-wipe-in {
  0% { transform: scale(0); }
  100% { transform: scale(1); }
}

.p3__now {
  transition: opacity 0.3s var(--ease), transform 0.3s var(--ease);
}

/* FULL SCREEN：只留背景、编号和菜单 */
.p3--full .p3__now,
.p3--full .p3__stage,
.p3--settings .p3__now,
.p3--settings .p3__stage {
  opacity: 0;
  transform: translateY(-10px);
  pointer-events: none;
}

/* 设置视图：独立 CONFIG 界面，隐藏右侧菜单让圆盘独占中央，ESC 返回 */
.p3--settings .p3__menu {
  opacity: 0;
  pointer-events: none;
}

.p3__cover {
  flex: none;
  width: clamp(116px, 9vw, 174px);
  height: clamp(116px, 9vw, 174px);
  display: grid;
  place-items: center;
  background: rgba(255, 255, 255, 0.14);
  border: 1.5px solid rgba(255, 255, 255, 0.75);
  color: rgba(255, 255, 255, 0.6);

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

.p3__meta {
  min-width: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;

  dt {
    font-family: 'P3 NewRodin', monospace;
    font-size: clamp(9px, 0.7vw, 14px);
    letter-spacing: 0.2em;
    color: rgba(214, 236, 255, 0.92);
    -webkit-text-stroke: 0.35px rgba(2, 10, 42, 0.45);
    text-shadow: 0 1px 4px rgba(2, 10, 42, 0.85);
  }

  dd {
    margin: 2px 0 0;
    font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
    font-size: clamp(13px, 1vw, 20px);
    line-height: 1.3;
    color: rgba(255, 255, 255, 0.97);
    -webkit-text-stroke: 0.45px rgba(2, 10, 42, 0.55);
    text-shadow: 0 1px 5px rgba(2, 10, 42, 0.9);
  }
}

/* 播放控件 = 月相盘。参考图4：白外环 + 右半白/左半灰的简洁半月，
   无渐变、无粉色投影、无文字标签。两侧固定半月，主盘随播放进度
   从近新月渐盈到满月，播放时心跳脉动。 */
.p3__moon-dial {
  position: relative;
  width: clamp(130px, 14vw, 190px);
  height: clamp(130px, 14vw, 190px);
  display: grid;
  place-items: center;
  cursor: grab;
  touch-action: none;
  user-select: none;

  &.is-dragging {
    cursor: grabbing;
  }

  /* 月面配色沿用 P3R 的灰暗面 / 纯白亮面；这几条原本写在旧的按钮作用域里，新结构要重新给 */
  .p3__moon-shadow {
    fill: #8b93a3;
  }

  .p3__moon-lit {
    fill: #ffffff;
  }

  .p3__moon-ring {
    fill: none;
    /* 白盘 + 白描边等于没有边界，用淡蓝描边把轮廓勾出来 */
    stroke: rgba(190, 225, 255, 0.95);
    stroke-width: 2.2;
    filter: drop-shadow(0 0 6px rgba(4, 18, 66, 0.55));
  }
}

.p3__moon--big {
  width: 100%;
  height: 100%;
}

/* 只让里面的月亮跟手轻微位移，外层容器不动，避免被舞台裁掉一角 */
.p3__moon-dial .p3__moon--big {
  transform: translateX(var(--moon-x, 0px));
  transition: transform 0.18s ease-out;
}

.p3__moon-dial.is-dragging .p3__moon--big {
  transition: none;
}

.p3__ctrl-icon--center {
  position: absolute;
  inset: 0;
  margin: auto;
  pointer-events: none;
  /* 满月是纯白盘：图标必须用深蓝，否则白上白看不见 */
  color: #0b2b6b;
  filter: drop-shadow(0 0 2px rgba(255, 255, 255, 0.95))
    drop-shadow(0 1px 3px rgba(4, 18, 66, 0.7));
}

.p3__moon-hint {
  position: absolute;
  left: 50%;
  top: -1.9rem;
  transform: translateX(-50%);
  font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
  font-style: italic;
  font-size: clamp(0.72rem, 1vw, 0.95rem);
  letter-spacing: 0.14em;
  color: #ff2f6d;
  text-shadow: 0 1px 3px rgba(4, 18, 66, 0.75);
  white-space: nowrap;
  opacity: 0.95;
}

/* 三个可点月相：容器固定 360×230，按钮按弧线坐标绝对定位 */
.p3__control {
  position: relative;
  width: 360px;
  height: 230px;
  margin-bottom: 8px;
}

.p3__moon-item {
  position: absolute;
  padding: 0;
  border: 0;
  background: transparent;
  border-radius: 50%;
  cursor: pointer;
  transition: transform 0.2s cubic-bezier(0.2, 1.2, 0.4, 1), filter 0.2s ease;
  filter: drop-shadow(0 4px 10px rgba(4, 16, 60, 0.35));

  &:hover {
    transform: scale(1.08);
    filter: drop-shadow(0 6px 14px rgba(4, 16, 60, 0.45)) brightness(1.05);
  }

  &:active {
    transform: scale(0.94);
  }

  .p3__moon {
    width: 100%;
    height: 100%;
    overflow: visible;
  }

  .p3__moon-shadow {
    fill: #7f8aa6;
  }

  .p3__moon-lit {
    fill: #ffffff;
  }

  .p3__moon-ring {
    fill: none;
    stroke: rgba(190, 225, 255, 0.9);
    stroke-width: 2.2;
  }

  :deep(.p3__ctrl-icon) {
    position: absolute;
    inset: 0;
    margin: auto;
    color: #0b2b6b;
    filter: drop-shadow(0 0 2px rgba(255, 255, 255, 0.95));
    pointer-events: none;
  }

  &--main {
    z-index: 2;
  }
}

.p3__control-btn {
  position: relative;
  flex: 0 0 auto;
  width: clamp(78px, 7vw, 118px);
  height: clamp(78px, 7vw, 118px);
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  transition: transform 0.24s var(--ease), filter 0.24s var(--ease);

  .p3__moon {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }

  /* 暗面：中灰（图4 的阴影半），亮面：纯白 */
  .p3__moon-shadow {
    fill: #8b93a3;
  }

  .p3__moon-lit {
    fill: #ffffff;
  }

  .p3__moon-ring {
    fill: none;
    stroke: #ffffff;
    stroke-width: 2;
  }

  /* 图标绝对居中，压在灰白交界处用深蓝描边保证可读 */
  :deep(.p3__ctrl-icon) {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: clamp(26px, 2.2vw, 42px);
    height: clamp(26px, 2.2vw, 42px);
    color: #0b2b6b;
    filter: drop-shadow(0 0 2px rgba(255, 255, 255, 0.95))
      drop-shadow(0 1px 3px rgba(4, 18, 66, 0.7));
    pointer-events: none;
  }

  &:hover {
    transform: translateY(-4px) scale(1.06);
    filter: brightness(1.08);
  }

  &:active {
    transform: scale(0.93);
  }

  &--main {
    width: clamp(96px, 8.6vw, 146px);
    height: clamp(96px, 8.6vw, 146px);

    .p3__moon-ring {
      stroke-width: 2.6;
    }

    :deep(.p3__ctrl-icon) {
      width: clamp(30px, 2.6vw, 50px);
      height: clamp(30px, 2.6vw, 50px);
    }

    /* 播放时满月心跳：复用菜单选中那组双下鼓动 */
    &.is-playing .p3__moon {
      animation: p3-heartbeat 1.55s cubic-bezier(0.22, 0.61, 0.36, 1) infinite;
    }
  }
}

/* ---- 左上：曲目信息 + 细进度线 ---- */

@keyframes p3-wipe-in {
  0% { transform: scale(0); }
  100% { transform: scale(1); }
}

.p3__now {
  position: absolute;
  /* 高于 .p3__intro(70)：控件在 1s 出现时压在入水画面上，但不会打断视频播放 */
  z-index: 75;
  left: 4vw;
  top: 3.6vh;
  /* 1280 宽时 27vw=346px，与原来 min(27vw,400px) 一致；大屏继续放大 */
  width: clamp(346px, 27vw, 700px);
  z-index: 6;
}

.p3__now-title {
  margin: 0;
  font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
  font-style: italic;
  font-weight: 700;
  font-size: clamp(22px, 1.72vw, 34px);
  line-height: 1.2;
  color: #fff;
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.6), 0 -1px 6px rgba(0, 0, 0, 0.4);
}

.p3__now-artist {
  margin: 3px 0 0;
  font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
  font-style: italic;
  font-size: clamp(11px, 0.86vw, 17px);
  letter-spacing: 0.08em;
  color: rgba(228, 246, 255, 0.86);
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.55);
}

.p3__now-line {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}

.p3__now-time {
  flex: none;
  font-family: 'P3 NewRodin', monospace;
  font-size: clamp(10px, 0.78vw, 15px);
  letter-spacing: 0.04em;
  color: rgba(230, 244, 255, 0.82);
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.55);
}

.p3__track {
  position: relative;
  flex: 1;
  height: 2px;
  background: rgba(255, 255, 255, 0.5);
  box-shadow: 0 0 0 1px rgba(2, 16, 60, 0.3), 0 1px 4px rgba(2, 16, 60, 0.45);
  cursor: pointer;

  &::after {
    content: '';
    position: absolute;
    inset: -8px 0;
  }
}

.p3__fill {
  position: absolute;
  left: 0;
  top: 0;
  height: 100%;
  background: #fff;
  box-shadow: 0 0 10px rgba(255, 255, 255, 0.5);
}

.p3__knob {
  position: absolute;
  top: 50%;
  width: 0;
  height: 0;
  border-left: 8px solid #fff;
  border-top: 5px solid transparent;
  border-bottom: 5px solid transparent;
  transform: translate(-1px, -50%);
  filter: drop-shadow(0 0 4px rgba(0, 20, 90, 0.5));
}

@media (max-width: 1100px) {
  .p3__menu {
    left: 78vw;
    width: min(760px, 60vw);
  }

  .p3__stage {
    width: 36vw;

    &--wide {
      width: 34vw;
    }
  }

  
@keyframes p3-wipe-in {
  0% { transform: scale(0); }
  100% { transform: scale(1); }
}

.p3__now {
    width: 32vw;
  }
}
</style>
