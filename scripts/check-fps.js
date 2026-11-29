/**
 * 用真实（非 offscreen）隐藏窗口测动画帧率：
 * rAF 间隔 >20ms 记为掉帧，>33ms 记为明显卡顿。
 * 运行前需 npm run dev（5273）。
 */
const { app, BrowserWindow } = require('electron')
const path = require('path')

app.setPath('userData', path.join(__dirname, '..', '.shot-profile'))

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

const FPS = `(() => {
  window.__frames = []
  let last = performance.now()
  const t0 = last
  const tick = (now) => {
    window.__frames.push(Math.round((now - last) * 100) / 100)
    last = now
    if (now - t0 < 1800) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  return true
})()`

function stats(frames) {
  const sorted = [...frames].sort((a, b) => a - b)
  const sum = frames.reduce((a, b) => a + b, 0)
  const avg = sum / frames.length
  return {
    frames: frames.length,
    fps: +(1000 / avg).toFixed(1),
    avg: +avg.toFixed(1),
    p50: +sorted[Math.floor(frames.length * 0.5)].toFixed(1),
    p95: +sorted[Math.floor(frames.length * 0.95)].toFixed(1),
    max: +Math.max(...frames).toFixed(1),
    over20: frames.filter((d) => d > 20).length,
    over33: frames.filter((d) => d > 33).length
  }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: { backgroundThrottling: false }
  })

  await win.loadURL('http://localhost:5273/#/')
  await wait(2800)
  await run(win, `window.__settings?.update({ showLyric: true, theme: 'light' })`)
  await run(win, SETUP)
  await wait(400)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1400)

  await run(win, FPS)
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(1900)
  console.log('CLOSE', JSON.stringify(stats(await run(win, `window.__frames`))))

  await run(win, FPS)
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(1900)
  console.log('OPEN', JSON.stringify(stats(await run(win, `window.__frames`))))

  app.quit()
})
