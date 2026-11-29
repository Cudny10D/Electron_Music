/**
 * 彩蛋底部栏交互：队列按钮能否把抽屉抬到播放页之上。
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
    id: 9201,
    name: 'Through Patches of Violet',
    ar: [{ id: 339594, name: 'Mili' }],
    al: { id: 3, name: 'Limbus Company', picUrl: 'http://p4.music.126.net/TnaPKtQVBg_kT3OOpxtH0Q==/109951174269909108.jpg' },
    dt: 216000
  }]
  p.currentIndex = 0
  p.songId = 9201
  p.duration = 216
  p.progress = 39
  p.playing = true
  p.lyricLoading = false
  p.lyricLines = [{ time: 32, text: "Here we are, it's our final chance", trans: '我们最后的机会' }]
  return true
})()`

const CHECK = `JSON.stringify((() => {
  const q = document.querySelector('.queue')
  if (!q) return { queue: false }
  const r = q.getBoundingClientRect()
  const cs = getComputedStyle(q)
  const probe = document.elementFromPoint(Math.min(window.innerWidth - 8, r.left + r.width / 2), r.top + 24)
  return {
    queue: true,
    rect: [Math.round(r.left), Math.round(r.right), Math.round(r.width)],
    z: cs.zIndex,
    topEl: probe ? probe.className || probe.tagName : ''
  }
})())`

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
  await wait(1500)

  // 中间第 5 个是队列按钮
  await run(win, `document.querySelectorAll('.lb__ctrl')[4]?.click()`)
  await wait(700)
  console.log('QUEUE', await run(win, CHECK))

  const img = await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT, 'bar-queue.png'), img.toPNG())

  await run(win, `document.querySelectorAll('.lb__ctrl')[4]?.click()`)
  await wait(500)
  console.log('CLOSED', await run(win, `document.querySelectorAll('.queue').length`))

  app.quit()
})
