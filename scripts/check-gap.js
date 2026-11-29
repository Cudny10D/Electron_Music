/**
 * 扫描封面与歌词之间的 gap（窗口 1280 下约 x340-404），
 * 看动画过程中有没有 panel / lyrics 元素伸进这个区域。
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

const SCAN = `JSON.stringify((() => {
  const tally = {}
  for (let x = 342; x <= 402; x += 12) {
    for (let y = 100; y <= 700; y += 40) {
      const el = document.elementFromPoint(x, y)
      const cls = el ? String(el.className || el.tagName) : 'none'
      tally[cls] = (tally[cls] || 0) + 1
    }
  }
  const cover = document.querySelector('.np__cover')?.getBoundingClientRect()
  const panel = document.querySelector('.np__panel')?.getBoundingClientRect()
  return {
    tally,
    cover: cover ? { x: Math.round(cover.left), r: Math.round(cover.right), w: Math.round(cover.width) } : null,
    panel: panel ? { x: Math.round(panel.left), r: Math.round(panel.right), w: Math.round(panel.width) } : null
  }
})())`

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

  // 关闭歌词，稳定后再打开
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(1200)
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)

  await wait(120)
  console.log('GAP-120', await run(win, SCAN))
  await wait(180)
  console.log('GAP-300', await run(win, SCAN))
  await wait(200)
  console.log('GAP-500', await run(win, SCAN))

  app.quit()
})
