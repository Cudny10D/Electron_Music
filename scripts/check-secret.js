/**
 * 隐藏开关回归：设置页连点五次 logo 解锁 → 强制所有歌用 P3R 播放器。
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
  p.songList = [{ id: 1901371647, name: '普通歌曲', ar: [{ id: 1, name: '某歌手' }], al: { id: 1, name: '某专辑', picUrl: '' }, dt: 200000 }]
  p.currentIndex = 0; p.songId = 1901371647; p.duration = 200; p.progress = 30; p.playing = true
  p.lyricLoading = false; p.lyricLines = [{ time: 0, text: '普通歌词第一行' }, { time: 10, text: '第二行' }]
  return true
})()`

async function shot(win, name) {
  const img = await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT, name), img.toPNG())
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true } })
  win.webContents.on('console-message', (e, l, m) => {
    if (l >= 2) console.log('[r]', m)
  })

  await win.loadURL('http://localhost:5273/#/settings')
  await wait(2600)
  await run(win, `window.__settings?.update({ p3rUnlocked: false, forceP3r: false, theme: 'dark' })`)
  await wait(300)
  await run(win, `document.querySelector('.about__name')?.scrollIntoView({ block: 'center' })`)
  await wait(400)

  for (let i = 0; i < 5; i++) {
    await run(win, `document.querySelector('.about__name')?.click()`)
    await wait(120)
  }
  await wait(500)
  console.log('UNLOCK', await run(win, `JSON.stringify({ secret: !!document.querySelector('.row--secret'), unlocked: window.__settings?.p3rUnlocked })`))
  await shot(win, 'settings-secret.png')

  await run(win, `[...document.querySelectorAll('.row--secret button')].find((b) => b.textContent.trim() === '开')?.click()`)
  await wait(400)
  console.log('FLAG', await run(win, `JSON.stringify({ force: window.__settings?.forceP3r })`))

  await win.loadURL('http://localhost:5273/#/')
  await wait(2200)
  await run(win, SETUP)
  await wait(300)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1800)
  console.log('P3R', await run(win, `JSON.stringify({ p3: !!document.querySelector('.p3'), limb: !!document.querySelector('.lb') })`))
  await shot(win, 'p3r-forced.png')

  app.quit()
})
