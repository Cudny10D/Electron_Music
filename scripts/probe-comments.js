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
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true } })
  await win.loadURL('http://localhost:5273/#/')
  await wait(2500)
  await run(win, `window.__settings?.update({ showLyric: true })`)
  await run(win, SETUP)
  await wait(300)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1500)
  await run(win, `document.querySelectorAll('.p3__item')[1]?.click()`)
  await wait(1500)
  console.log(
    'PROBE',
    await run(
      win,
      `JSON.stringify((() => {
        const c = document.querySelector('.comment__content')
        const b = document.querySelector('.p3__comments')
        return {
          contentColor: c ? getComputedStyle(c).color : null,
          contentFont: c ? getComputedStyle(c).fontFamily.slice(0, 46) : null,
          panelBg: b ? getComputedStyle(b).backgroundColor : null,
          panelImg: b ? getComputedStyle(b).backgroundImage.slice(0, 90) : null,
          panelFilter: b ? getComputedStyle(b).backdropFilter : null,
          panelRect: b ? [Math.round(b.getBoundingClientRect().left), Math.round(b.getBoundingClientRect().top), Math.round(b.getBoundingClientRect().width)] : null
        }
      })())`
    )
  )
  app.quit()
})
