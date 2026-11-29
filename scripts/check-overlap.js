/**
 * 排查 FLIP 期间封面被谁遮挡：
 * 输出 cover / lyrics / left 的层叠信息，并在封面溢出区域做 elementFromPoint 采样。
 * 运行前需 npm run dev（5273）。
 */
const { app, BrowserWindow } = require('electron')
const path = require('path')
const fs = require('fs')

app.setPath('userData', path.join(__dirname, '..', '.shot-profile'))
app.disableHardwareAcceleration()

const OUT = path.join(__dirname, '..', 'shots')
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

const INFO = `JSON.stringify((() => {
  const cs = (s) => {
    const e = document.querySelector(s)
    if (!e) return null
    const c = getComputedStyle(e)
    const b = e.getBoundingClientRect()
    return {
      x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height),
      z: c.zIndex, pos: c.position, ov: c.overflow, ovx: c.overflowX, ovy: c.overflowY,
      filter: c.filter, opacity: c.opacity
    }
  }
  const cover = document.querySelector('.np__cover')?.getBoundingClientRect()
  const samples = []
  if (cover) {
    const pts = [
      [cover.right - 8, cover.top + cover.height / 2],
      [cover.right + 10, cover.top + cover.height / 2],
      [cover.right - 8, cover.top + 40],
      [cover.right - 8, cover.bottom - 40]
    ]
    for (const [x, y] of pts) {
      const el = document.elementFromPoint(x, y)
      samples.push({
        x: Math.round(x), y: Math.round(y),
        cls: el ? el.className || el.tagName : null,
        tag: el ? el.tagName : null
      })
    }
  }
  return {
    left: cs('.np__left'), cover: cs('.np__cover'), lyrics: cs('.np__lyrics'),
    leftClass: document.querySelector('.np__left')?.className,
    samples
  }
})())`

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: { offscreen: true }
  })
  win.webContents.on('console-message', (e, l, m) => {
    if (l >= 2) console.log('[renderer]', m)
  })

  await win.loadURL('http://localhost:5273/#/')
  await wait(2800)
  await run(win, `window.__settings?.update({ showLyric: true, theme: 'light' })`)
  await run(win, SETUP)
  await wait(400)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1400)

  // 先关闭歌词
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(1200)

  // 打开歌词，在 FLIP 中途采样
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(60)
  console.log('EARLY', await run(win, INFO))
  const img1 = await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT, 'overlap-early.png'), img1.toPNG())

  await wait(340)
  console.log('MID', await run(win, INFO))
  const img2 = await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT, 'overlap-mid.png'), img2.toPNG())

  await wait(900)
  console.log('END', await run(win, INFO))
  const img3 = await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT, 'overlap-end.png'), img3.toPNG())

  app.quit()
})
