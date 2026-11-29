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

const STATE = `JSON.stringify((() => {
  const stage = document.querySelector('.p3__stage')
  const now = document.querySelector('.p3__now')
  const cs = (el) => el ? { op: getComputedStyle(el).opacity, pe: getComputedStyle(el).pointerEvents } : null
  return {
    full: document.querySelector('.p3')?.classList.contains('p3--full'),
    stage: cs(stage),
    now: cs(now),
    active: document.querySelector('.p3__item.is-active')?.textContent?.trim(),
    index: document.querySelector('.p3__index')?.textContent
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

  // 选中 FULL SCREEN（第 6 项）
  await run(win, `document.querySelectorAll('.p3__item')[5]?.click()`)
  await wait(800)
  console.log('FULL-ON', await run(win, STATE))
  fs.writeFileSync(path.join(OUT, 'p3r-fullscreen.png'), (await win.webContents.capturePage()).toPNG())

  // 再点一次退出
  await run(win, `document.querySelectorAll('.p3__item')[5]?.click()`)
  await wait(800)
  console.log('FULL-OFF', await run(win, STATE))
  fs.writeFileSync(path.join(OUT, 'p3r-fullscreen-off.png'), (await win.webContents.capturePage()).toPNG())
  app.quit()
})
