const { app, BrowserWindow } = require('electron')
const path = require('path')

app.setPath('userData', path.join(__dirname, '..', '.shot-profile'))
app.disableHardwareAcceleration()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const run = (w, c) => w.webContents.executeJavaScript(c, true)

const SETUP = `(() => {
  const p = window.__player
  p.songList = [{ id: 2123807718, name: 'Color Your Night', ar: [{ id: 1, name: 'Lotus Juice' }], al: { id: 1, name: 'P3R', picUrl: '' }, dt: 227000 }]
  p.currentIndex = 0; p.songId = 2123807718; p.duration = 227; p.progress = 40; p.playing = true
  p.lyricLoading = false; p.lyricLines = [{ time: 0, text: 'Color your night' }]
  return true
})()`

const PROBE = `JSON.stringify((() => {
  const red = document.querySelector('.p3__label--red')
  const black = document.querySelector('.p3__label:not(.p3__label--red)')
  const mask = document.querySelector('mask')
  const g = mask?.querySelector('g')
  const pathEl = mask?.querySelector('path')
  const box = pathEl?.getBBox?.()
  return {
    red: red ? {
      mask: red.getAttribute('mask'),
      fill: getComputedStyle(red).fill,
      bbox: (() => { const b = red.getBBox(); return [b.x, b.y, b.width, b.height].map(Math.round) })(),
      display: getComputedStyle(red).display,
      opacity: getComputedStyle(red).opacity
    } : null,
    black: black ? { fill: getComputedStyle(black).fill } : null,
    maskId: mask?.id,
    maskG: g?.getAttribute('transform'),
    pathBox: box ? [box.x, box.y, box.width, box.height].map(Math.round) : null
  }
})())`

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true } })
  await win.loadURL('http://localhost:5273/#/')
  await wait(2600)
  await run(win, `window.__settings?.update({ showLyric: true })`)
  await run(win, SETUP)
  await wait(300)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1500)
  console.log('PROBE', await run(win, PROBE))
  app.quit()
})
