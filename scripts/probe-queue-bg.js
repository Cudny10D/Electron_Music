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

const READ = `JSON.stringify((() => {
  const stage = document.querySelector('.p3__stage')
  const q = document.querySelector('.p3__queue')
  const row = document.querySelector('.p3__queue-row')
  const before = stage ? getComputedStyle(stage, '::before') : null
  return {
    stageClass: stage?.className,
    beforeDisplay: before?.display,
    beforeBg: before?.backgroundImage?.slice(0, 120),
    queueBg: q ? getComputedStyle(q).backgroundColor : null,
    queueBgImg: q ? getComputedStyle(q).backgroundImage?.slice(0, 80) : null,
    rowBg: row ? getComputedStyle(row).backgroundColor : null,
    rowClass: row?.className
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
  await wait(1800)
  await run(win, `document.querySelectorAll('.p3__item')[2]?.click()`)
  await wait(700)
  console.log('PROBE', await run(win, READ))
  app.quit()
})
