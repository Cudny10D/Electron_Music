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
  p.songList = [{ id: 2123807718, name: 'Color Your Night', ar: [{ id: 159890, name: 'Lotus Juice' }], al: { id: 1, name: 'P3R', picUrl: 'https://p4.music.126.net/wV5oF-XNh-RsjrYzmBbe3w==/109951172181637798.jpg' }, dt: 227000 }]
  p.currentIndex = 0; p.songId = 2123807718; p.duration = 227; p.progress = 41; p.playing = true
  p.lyricLoading = false; p.lyricLines = [{ time: 0, text: 'Color your night' }]
  return true
})()`
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true } })
  win.webContents.on('console-message', (e, l, m) => { if (l >= 2) console.log('[r]', m) })
  await win.loadURL('http://localhost:5273/#/')
  await wait(2600)
  await run(win, `window.__settings?.update({ showLyric: true })`)
  await run(win, SETUP)
  await wait(300)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1800)
  await run(win, `document.querySelectorAll('.p3__item')[1]?.click()`)
  await wait(2200)
  console.log('COMMENTS', await run(win, `JSON.stringify({
    panel: !!document.querySelector('.p3__comments'),
    comments: document.querySelectorAll('.comment').length,
    rect: (() => { const e = document.querySelector('.p3__comments'); const b = e?.getBoundingClientRect(); return b ? [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)] : null })()
  })`))
  fs.writeFileSync(path.join(OUT, 'p3r-comments.png'), (await win.webContents.capturePage()).toPNG())
  app.quit()
})
