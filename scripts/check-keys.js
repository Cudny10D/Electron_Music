/**
 * 键盘导航 + CONTROL 视图 + 新菜单布局回归。
 */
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
  p.songList = [
    { id: 2123807718, name: 'Color Your Night', ar: [{ id: 1, name: 'Lotus Juice' }], al: { id: 1, name: 'P3R', picUrl: 'https://p4.music.126.net/wV5oF-XNh-RsjrYzmBbe3w==/109951172181637798.jpg' }, dt: 227000 },
    { id: 2123802242, name: "It's Going Down Now", ar: [{ id: 2, name: '高橋あず美' }], al: { id: 1, name: 'P3R', picUrl: '' }, dt: 198000 }
  ]
  p.currentIndex = 0; p.songId = 2123807718; p.duration = 227; p.progress = 40; p.playing = true
  p.lyricLoading = false
  p.lyricLines = [
    { time: 0, text: 'You know you leave me in a trance' },
    { time: 10, text: 'It means everything to me' },
    { time: 20, text: 'Looking at the world below' },
    { time: 30, text: 'The one I used to find' },
    { time: 40, text: 'No matter where you might go' },
    { time: 50, text: "Remember you'll be on my mind" }
  ]
  return true
})()`

const key = (win, keyName) =>
  run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(keyName)}, bubbles: true }))`)

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true } })
  win.webContents.on('console-message', (e, l, m) => {
    if (l >= 2) console.log('[r]', m)
  })
  await win.loadURL('http://localhost:5273/#/')
  await wait(2600)
  await run(win, `window.__settings?.update({ showLyric: true, forceP3r: false })`)
  await run(win, SETUP)
  await wait(300)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1800)

  const state = () =>
    run(win, `JSON.stringify({
      focus: document.querySelector('.p3__item.is-active')?.textContent?.trim() || '',
      panel: !!document.querySelector('.p3__comments') ? 'comments'
        : !!document.querySelector('.p3__queue') ? 'queue'
        : !!document.querySelector('.p3__info') ? 'info'
        : !!document.querySelector('.p3__control') ? 'control' : 'lyrics',
      song: window.__player.songList[window.__player.currentIndex]?.name
    })`)

  console.log('INIT', await state())
  await key(win, 'ArrowDown')
  await key(win, 'ArrowDown')
  await wait(200)
  console.log('DOWN2', await state())
  await key(win, 'Enter')
  await wait(600)
  console.log('ENTER', await state())

  for (let i = 0; i < 2; i++) await key(win, 'ArrowDown')
  await wait(200)
  await key(win, 'Enter')
  await wait(700)
  console.log('CONTROL', await state())
  fs.writeFileSync(path.join(OUT, 'p3r-control.png'), (await win.webContents.capturePage()).toPNG())

  await key(win, 'ArrowRight')
  await wait(1200)
  console.log('NEXT', await state())

  await key(win, 'ArrowUp')
  await wait(200)
  console.log('UP', await state())

  app.quit()
})
