const { app, BrowserWindow } = require('electron')
const path = require('path')
const fs = require('fs')
app.setPath('userData', path.join(__dirname, '..', '.shot-profile'))
app.disableHardwareAcceleration()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const run = (w, c) => w.webContents.executeJavaScript(c, true)
const OUT = path.join(__dirname, '..', 'shots')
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
  const setPhase = (t) => run(win, `(() => {
    const a = document.querySelector('.p3__selector')?.getAnimations()[0]
    if (!a) return 'no anim'
    a.pause(); a.currentTime = ${t};
    return 'ok'
  })()`)
  await setPhase(0)
  await wait(120)
  fs.writeFileSync(path.join(OUT, 'p3r-beat-rest.png'), (await win.webContents.capturePage()).toPNG())
  console.log('REST', await run(win, `JSON.stringify((() => { const b = document.querySelector('.p3__selector').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)] })())`))
  await setPhase(110)
  await wait(120)
  fs.writeFileSync(path.join(OUT, 'p3r-beat-peak.png'), (await win.webContents.capturePage()).toPNG())
  console.log('PEAK', await run(win, `JSON.stringify((() => { const b = document.querySelector('.p3__selector').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)] })())`))
  app.quit()
})
