/**
 * 在渲染进程里按帧采样，避免 capturePage 耗时污染时间轴。
 * 输出点击后 1.5s 内每 ~80ms 的：歌词/评论 opacity、blur、封面宽度与 x。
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
  window.__transition = ''
  const t0 = performance.now()
  const pick = () => {
    const body = document.querySelector('.np__body')
    const right = document.querySelector('.np__lyrics') || document.querySelector('.np__comments')
    const cs = right ? getComputedStyle(right) : null
    const cover = document.querySelector('.np__cover')
    const r = cover ? cover.getBoundingClientRect() : null
    if (cs && !window.__transition) {
      window.__transition = cs.transition + ' | delay=' + cs.transitionDelay
    }
    window.__samples.push({
      t: Math.round(performance.now() - t0),
      single: body ? body.classList.contains('np__body--single') : null,
      right: right ? (right.className.includes('np__comments') ? 'comments' : 'lyrics') : null,
      op: cs ? +cs.opacity : null,
      blur: cs && cs.filter !== 'none' ? cs.filter : null,
      cls: right ? (right.classList.contains('is-leaving') ? 'leave' : right.classList.contains('is-entering') ? 'enter' : '') : null,
      cw: r ? Math.round(r.width) : null,
      cx: r ? Math.round(r.left) : null
    })
    if (performance.now() - t0 < 1600) requestAnimationFrame(pick)
  }
  requestAnimationFrame(pick)
  return true
})()`

function sampleTable(samples) {
  const picked = []
  let last = -100
  for (const s of samples) {
    if (s.t - last >= 80) {
      picked.push(s)
      last = s.t
    }
  }
  return picked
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

  // 关闭歌词
  await run(win, SAMPLER)
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(1800)
  console.log('TRANSITION', await run(win, `window.__transition`))
  console.log('CLOSE', JSON.stringify(sampleTable(await run(win, `window.__samples`))))

  // 打开歌词
  await run(win, SAMPLER)
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(1800)
  console.log('OPEN', JSON.stringify(sampleTable(await run(win, `window.__samples`))))

  // 关闭歌词，稳定后打开评论
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(1600)
  await run(win, SAMPLER)
  await run(win, `document.querySelectorAll('.np__tool')[3]?.click()`)
  await wait(1800)
  console.log('COMMENT-OPEN', JSON.stringify(sampleTable(await run(win, `window.__samples`))))

  // 关闭评论
  await run(win, SAMPLER)
  await run(win, `document.querySelectorAll('.np__tool')[3]?.click()`)
  await wait(1800)
  console.log('COMMENT-CLOSE', JSON.stringify(sampleTable(await run(win, `window.__samples`))))

  app.quit()
})
