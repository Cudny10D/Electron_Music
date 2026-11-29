const { app, BrowserWindow } = require('electron')
const path = require('path')

app.setPath('userData', path.join(__dirname, '..', '.shot-profile'))
app.disableHardwareAcceleration()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const run = (w, c) => w.webContents.executeJavaScript(c, true)

const songSetup = (def) => `(() => {
  const p = window.__player
  p.songList = [${def}]
  p.currentIndex = 0
  p.duration = 227; p.progress = 41; p.playing = true
  p.lyricLoading = false
  p.lyricLines = [{ time: 0, text: 'a lyric line' }]
  return true
})()`

const NORMAL = `{ id: 888001, name: '普通歌曲', ar: [{ id: 1, name: 'Someone' }], al: { id: 1, name: 'X', picUrl: '' }, dt: 227000 }`
const P3R = `{ id: 2123807718, name: 'Color Your Night', ar: [{ id: 1, name: 'Lotus Juice' }], al: { id: 1, name: 'P3R', picUrl: '' }, dt: 227000 }`
const MILI = `{ id: 999001, name: 'world.execute (me) ;', ar: [{ id: 339594, name: 'Mili' }], al: { id: 1, name: 'Mili', picUrl: '' }, dt: 227000 }`

const EGG = `JSON.stringify((() => {
  const np = document.querySelector('.np')
  return {
    limbus: !!np?.classList.contains('np--limbus'),
    p3r: !!np?.classList.contains('np--p3r'),
    limbusLayer: !!document.querySelector('.np__limbus-layer'),
    p3rLayer: !!document.querySelector('.np__p3r-layer')
  }
})())`

async function play(win, def) {
  await run(win, songSetup(def))
  await wait(220)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1300)
}

async function close(win) {
  await run(win, `window.__ui?.toggleNowPlaying(false)`)
  await wait(650)
}

const CASES = [
  { name: '双开 / 普通歌 → 默认 P3R', settings: { forceP3r: true, forceMili: true }, song: NORMAL, expect: 'p3r' },
  { name: '双开 / Mili 歌 → Mili 特殊 UI', settings: { forceP3r: true, forceMili: true }, song: MILI, expect: 'limbus' },
  { name: '双开 / P3R 原声 → P3R', settings: { forceP3r: true, forceMili: true }, song: P3R, expect: 'p3r' },
  { name: '只开 Mili / 普通歌 → Mili', settings: { forceP3r: false, forceMili: true }, song: NORMAL, expect: 'limbus' },
  { name: '只开 P3R / 普通歌 → P3R', settings: { forceP3r: true, forceMili: false }, song: NORMAL, expect: 'p3r' },
  { name: '双关 / 普通歌 → 普通播放器', settings: { forceP3r: false, forceMili: false }, song: NORMAL, expect: 'none' }
]

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true } })
  await win.loadURL('http://localhost:5273/#/')
  await wait(2600)
  await run(win, `window.__settings?.update({ showLyric: true })`)

  let failed = 0
  for (const c of CASES) {
    await run(win, `window.__settings?.update(${JSON.stringify({ ...c.settings, showLyric: true })})`)
    await wait(180)
    await play(win, c.song)
    const state = JSON.parse(await run(win, EGG))
    const actual = state.limbus ? 'limbus' : state.p3r ? 'p3r' : 'none'
    const ok = actual === c.expect && (c.expect === 'none' || (c.expect === 'limbus' ? state.limbusLayer : state.p3rLayer))
    if (!ok) failed += 1
    console.log(`${ok ? 'PASS' : 'FAIL'} ${c.name} | got=${actual} ${JSON.stringify(state)}`)
    await close(win)
  }
  console.log(failed ? `FAILED ${failed}/${CASES.length}` : `ALL PASS ${CASES.length}/${CASES.length}`)
  if (failed) process.exitCode = 1
  app.quit()
})
