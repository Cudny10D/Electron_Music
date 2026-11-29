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
  p.lyricLoading = false
  p.lyricLines = [
    { time: 0, text: 'Color your night' },
    { time: 10, text: 'It is going down now' },
    { time: 20, text: 'Mass Destruction' },
    { time: 30, text: 'Burn my dread' }
  ]
  return true
})()`

const PROBE = `JSON.stringify((() => {
  const box = (s) => {
    const el = document.querySelector(s)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]
  }
  const items = [...document.querySelectorAll('.p3__item')].map((el) => {
    const r = el.getBoundingClientRect()
    return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]
  })
  return {
    vp: [innerWidth, innerHeight],
    menu: box('.p3__menu'), stage: box('.p3__stage'), now: box('.p3__now'), index: box('.p3__index'),
    first: items[0], last: items[items.length - 1],
    maxRight: Math.max(...items.map((i) => i[2])),
    maxBottom: Math.max(...items.map((i) => i[3])),
    label: getComputedStyle(document.querySelector('.p3__label')).fontSize,
    lyric: getComputedStyle(document.querySelector('.p3__lyric')).fontSize
  }
})())`

const SIZES = [
  [1280, 800],
  [1920, 1080],
  [2560, 1440]
]

app.whenReady().then(async () => {
  const wins = []
  for (const [w, h] of SIZES) {
    const win = new BrowserWindow({ width: w, height: h, show: false, webPreferences: { offscreen: true } })
    wins.push(win)
    await win.loadURL('http://localhost:5273/#/')
    await wait(2600)
    await run(win, `window.__settings?.update({ showLyric: true, forceP3r: false, forceMili: false })`)
    await run(win, SETUP)
    await wait(300)
    await run(win, `document.querySelector('.player__song')?.click()`)
    await wait(1800)
    console.log(`${w}x${h}`, await run(win, PROBE))
    fs.writeFileSync(path.join(OUT, `p3r-max-${w}.png`), (await win.webContents.capturePage()).toPNG())
  }
  app.quit()
})
