const { app, BrowserWindow } = require('electron')
const path = require('path')
app.setPath('userData', path.join(__dirname, '..', '.shot-profile'))
app.disableHardwareAcceleration()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const run = (w, c) => w.webContents.executeJavaScript(c, true)
const SETUP = `(() => {
  const p = window.__player
  p.songList = [{ id: 2123807718, name: 'Color Your Night', ar: [{ id: 1, name: 'Lotus Juice' }], al: { id: 1, name: 'P3R', picUrl: '' }, dt: 227000 }]
  p.currentIndex = 0; p.songId = 2123807718; p.duration = 227; p.progress = 41; p.playing = true
  p.lyricLoading = false; p.lyricLines = [{ time: 0, text: 'Color your night' }]
  return true
})()`
const SAMPLE = `(() => {
  const el = document.querySelector('.p3__selector')
  if (!el) return 'no selector'
  const b = el.getBoundingClientRect()
  const cs = getComputedStyle(el)
  return JSON.stringify({ w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10, anim: cs.animationName, dur: cs.animationDuration, origin: cs.transformOrigin })
})()`
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true } })
  await win.loadURL('http://localhost:5273/#/')
  await wait(2600)
  await run(win, `window.__settings?.update({ showLyric: true })`)
  await run(win, SETUP)
  await wait(300)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1600)
  for (let i = 0; i < 8; i++) {
    console.log('T' + i * 180, await run(win, SAMPLE))
    await wait(180)
  }
  app.quit()
})
