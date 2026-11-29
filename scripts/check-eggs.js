const { app, BrowserWindow } = require('electron')
const path = require('path')

app.setPath('userData', path.join(__dirname, '..', '.shot-profile'))
app.disableHardwareAcceleration()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const run = (w, c) => w.webContents.executeJavaScript(c, true)

const setup = (song) => `(() => {
  const p = window.__player
  p.songList = [${song}]
  p.currentIndex = 0
  p.duration = 227; p.progress = 41; p.playing = true
  p.lyricLoading = false; p.lyricLines = [{ time: 0, text: 'Color your night' }]
  return true
})()`

const NORMAL = `{ id: 888001, name: '普通歌曲', ar: [{ id: 1, name: 'Someone' }], al: { id: 1, name: 'X', picUrl: '' }, dt: 227000 }`
const P3R = `{ id: 2123807718, name: 'Color Your Night', ar: [{ id: 1, name: 'Lotus Juice' }], al: { id: 1, name: 'P3R', picUrl: '' }, dt: 227000 }`
const MILI = `{ id: 999001, name: 'world.execute (me) ;', ar: [{ id: 339594, name: 'Mili' }], al: { id: 1, name: 'Mili', picUrl: '' }, dt: 227000 }`

const STATE = `JSON.stringify({
  lb: !!document.querySelector('.lb'),
  p3: !!document.querySelector('.p3'),
  forceP3r: window.__settings?.forceP3r,
  forceMili: window.__settings?.forceMili
})`

async function play(win, def) {
  await run(win, setup(def))
  await wait(250)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1500)
}

async function close(win) {
  await run(win, `document.querySelector('.np__exit')?.click()`)
  await wait(700)
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true } })
  await win.loadURL('http://localhost:5273/#/')
  await wait(2600)
  await run(win, `window.__settings?.update({ showLyric: true, forceP3r: true, forceMili: true })`)
  await wait(300)

  await play(win, NORMAL)
  console.log('BOTH-NORMAL', await run(win, STATE))
  await close(win)

  await play(win, P3R)
  console.log('BOTH-P3R', await run(win, STATE))
  await close(win)

  await play(win, MILI)
  console.log('BOTH-MILI', await run(win, STATE))
  await close(win)

  await run(win, `window.__settings?.update({ forceMili: false, forceP3r: true })`)
  await wait(200)
  await play(win, NORMAL)
  console.log('P3R-ONLY-NORMAL', await run(win, STATE))
  app.quit()
})
