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
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true } })
  await win.loadURL('http://localhost:5273/#/')
  await wait(2600)
  await run(win, `window.__settings?.update({ showLyric: true })`)
  await run(win, SETUP)
  await wait(300)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1800)
  console.log('FONT', await run(win, `JSON.stringify((() => {
    const el = document.querySelector('.p3__label')
    const cs = getComputedStyle(el)
    return {
      style: cs.fontStyle,
      family: cs.fontFamily,
      weight: cs.fontWeight,
      size: cs.fontSize,
      fontsStatus: document.fonts.status,
      rodin: document.fonts.check('italic 78px "P3 Rodin"'),
      rodinNormal: document.fonts.check('78px "P3 Rodin"'),
      list: [...document.fonts].map((f) => [f.family, f.style, f.weight, f.status])
    }
  })())`))
  app.quit()
})
