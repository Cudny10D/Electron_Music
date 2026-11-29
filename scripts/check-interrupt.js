/**
 * 动画打断回归：按帧记录 cover 宽度 / 歌词评论透明度 / 布局状态。
 *  A. 关闭歌词 150ms 内再点 T → 取消关闭，布局不变，歌词淡回
 *  B. 关闭歌词 420ms（FLIP 中）再点 T → 从当前视觉位置连续反向，不跳
 *  C. 关闭评论 100ms 内再点评论 → 取消关闭，评论淡回
 * 运行前需 npm run dev（5273）。
 */
const { app, BrowserWindow } = require('electron')
const path = require('path')

app.setPath('userData', path.join(__dirname, '..', '.shot-profile'))
app.disableHardwareAcceleration()

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const run = (w, c) => w.webContents.executeJavaScript(c, true)

const SETUP = `(() => {
  const p = window.__player
  p.songList = [{
    id: 3457169400,
    name: 'Hotel California',
    al: { name: 'Hotel California', picUrl: 'http://p4.music.126.net/TnaPKtQVBg_kT3OOpxtH0Q==/109951174269909108.jpg' },
    ar: [{ name: 'Eagles' }],
    dt: 391000
  }]
  p.currentIndex = 0
  p.songId = 3457169400
  p.duration = 391
  p.progress = 5
  p.playing = false
  p.lyricLoading = false
  p.lyricLines = Array.from({ length: 20 }, (_, i) => ({ time: i * 9, text: 'LYRIC LINE ' + (i + 1), trans: '' }))
  return true
})()`

const SAMPLER = `(() => {
  window.__samples = []
  const token = (window.__samplerToken || 0) + 1
  window.__samplerToken = token
  const t0 = performance.now()
  const pick = () => {
    if (window.__samplerToken !== token) return
    const body = document.querySelector('.np__body')
    const right = document.querySelector('.np__lyrics') || document.querySelector('.np__comments')
    const cs = right ? getComputedStyle(right) : null
    const cover = document.querySelector('.np__cover')
    const r = cover ? cover.getBoundingClientRect() : null
    window.__samples.push({
      t: Math.round(performance.now() - t0),
      single: body ? body.classList.contains('np__body--single') : null,
      right: right ? (right.className.includes('np__comments') ? 'c' : 'l') : null,
      op: cs ? +cs.opacity : null,
      leave: right ? right.classList.contains('is-leaving') : null,
      ret: right ? right.classList.contains('is-returning') : null,
      cw: r ? Math.round(r.width) : null
    })
    if (performance.now() - t0 < 2600) requestAnimationFrame(pick)
  }
  requestAnimationFrame(pick)
  return true
})()`

function compress(samples) {
  const picked = []
  let last = -100
  for (const s of samples) {
    if (s.t - last >= 60) {
      picked.push(s)
      last = s.t
    }
  }
  return picked
}

function jumps(samples) {
  let max = 0
  for (let i = 1; i < samples.length; i++) {
    max = Math.max(max, Math.abs(samples[i].cw - samples[i - 1].cw))
  }
  return max
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: { offscreen: true }
  })

  await win.loadURL('http://localhost:5273/#/')
  await wait(2800)
  await run(win, `window.__settings?.update({ showLyric: true, theme: 'light' })`)
  await run(win, SETUP)
  await wait(400)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1400)

  const T = `document.querySelectorAll('.np__tool')[0]?.click()`
  const C = `document.querySelectorAll('.np__tool')[3]?.click()`

  // A. 关闭歌词 150ms 内取消
  await run(win, SAMPLER)
  await run(win, T)
  await wait(150)
  await run(win, T)
  await wait(1300)
  let s = await run(win, `window.__samples`)
  console.log('A-CANCEL', JSON.stringify({ jumps: jumps(s), tail: compress(s).slice(-6) }))

  // B. FLIP 中打断反向
  await run(win, SAMPLER)
  await run(win, T)
  await wait(420)
  await run(win, T)
  await wait(1300)
  s = await run(win, `window.__samples`)
  console.log('B-INTERRUPT', JSON.stringify({ jumps: jumps(s), len: s.length, mid: compress(s).filter((x) => x.t > 350 && x.t < 900) }))

  // C. 关闭评论 100ms 内取消
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(1300)
  await run(win, C)
  await wait(700)
  await run(win, SAMPLER)
  await run(win, C)
  await wait(100)
  await run(win, C)
  await wait(1000)
  s = await run(win, `window.__samples`)
  console.log('C-COMMENT-CANCEL', JSON.stringify({ len: s.length, all: compress(s) }))

  app.quit()
})
