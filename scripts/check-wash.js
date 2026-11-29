/**
 * 背景跟随封面取色：验证换封面时底色变化与交叉淡入。
 * 运行前需 dev server（5273）。
 */
const { app, BrowserWindow } = require('electron')
const path = require('path')
const fs = require('fs')

app.setPath('userData', path.join(__dirname, '..', '.shot-profile'))
app.disableHardwareAcceleration()

const OUT = path.join(__dirname, '..', 'shots')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const run = (w, c) => w.webContents.executeJavaScript(c, true)

const SETUP = `(() => {
  const p = window.__player
  p.songList = [{
    id: 9101,
    name: 'Through Patches of Violet',
    ar: [{ id: 339594, name: 'Mili' }],
    al: { id: 3, name: 'Limbus Company', picUrl: 'http://p4.music.126.net/TnaPKtQVBg_kT3OOpxtH0Q==/109951174269909108.jpg' },
    dt: 216000
  }]
  p.currentIndex = 0
  p.songId = 9101
  p.duration = 216
  p.progress = 39
  p.playing = true
  p.lyricLoading = false
  p.lyricLines = [
    { time: 0, text: 'Goodbye' },
    { time: 8, text: 'waiting' },
    { time: 16, text: "I'm here" },
    { time: 24, text: 'with' },
    { time: 32, text: "Here we are, it's our final chance", trans: '我们最后的机会' },
    { time: 40, text: 'We are the final chance' },
    { time: 48, text: 'Hold on to the light' }
  ]
  return true
})()`

const MAKE_RED = `(() => {
  const c = document.createElement('canvas')
  c.width = c.height = 16
  const x = c.getContext('2d')
  const g = x.createLinearGradient(0, 0, 16, 16)
  g.addColorStop(0, '#d92b4a')
  g.addColorStop(1, '#7a1030')
  x.fillStyle = g
  x.fillRect(0, 0, 16, 16)
  window.__player.songList[0].al.picUrl = c.toDataURL('image/png')
  return true
})()`

const STATE = `JSON.stringify({
  washes: [...document.querySelectorAll('.lb__wash')].map((w) => ({
    top: getComputedStyle(w).getPropertyValue('--lb-top').trim(),
    opacity: Number(getComputedStyle(w).opacity).toFixed(2)
  })),
  bar: getComputedStyle(document.querySelector('.lb__bar')).backgroundColor
})`

const shot = async (win, name) => {
  const img = await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT, name), img.toPNG())
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true } })
  win.webContents.on('console-message', (e, l, m) => {
    if (l >= 2) console.log('[renderer]', m)
  })

  await win.loadURL('http://localhost:5273/#/')
  await wait(2800)
  await run(win, `window.__settings?.update({ showLyric: true, theme: 'light' })`)
  await run(win, SETUP)
  await wait(400)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1600)

  console.log('BLUE', await run(win, STATE))
  await shot(win, 'wash-blue.png')

  await run(win, MAKE_RED)
  await wait(280)
  console.log('MID ', await run(win, STATE))
  await shot(win, 'wash-mid.png')

  await wait(1200)
  console.log('RED ', await run(win, STATE))
  await shot(win, 'wash-red.png')

  app.quit()
})
