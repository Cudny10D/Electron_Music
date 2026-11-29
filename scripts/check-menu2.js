/**
 * 新菜单回归：EXIT 高亮样式、CONTROL 视图里 Enter 不被播放键吞掉、深度明暗。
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
    { id: 2123807718, name: 'Color Your Night', ar: [{ id: 1, name: 'Lotus Juice' }], al: { id: 1, name: 'P3R', picUrl: 'https://p4.music.126.net/wV5oF-XNh-RsjrYzmBbe3w==/109951172181637798.jpg' }, dt: 227000 }
  ]
  p.currentIndex = 0; p.songId = 2123807718; p.duration = 227; p.progress = 41; p.playing = true
  p.lyricLoading = false; p.lyricLines = [
    { time: 0, text: 'Color your night' },
    { time: 9, text: '静かな夜に 色を重ねて' },
    { time: 18, text: 'Every little thing you do' }
  ]
  return true
})()`

const key = (win, keyName) =>
  run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(keyName)}, bubbles: true }))`)

const state = (win) =>
  run(win, `JSON.stringify((() => {
    const active = document.querySelector('.p3__item.is-active')
    const label = active?.querySelector('.p3__label')
    const red = active?.querySelector('.p3__label--red')
    const cs = label ? getComputedStyle(label) : null
    const rc = red ? getComputedStyle(red) : null
    return {
      focus: active?.textContent?.trim() || '',
      panel: document.querySelector('.p3__comments') ? 'comments'
        : document.querySelector('.p3__queue') ? 'queue'
        : document.querySelector('.p3__info') ? 'info'
        : document.querySelector('.p3__control') ? 'control' : 'lyrics',
      open: window.__ui?.nowPlayingOpen,
      fill: cs?.fill,
      stroke: cs?.stroke,
      redFill: rc?.fill,
      tones: [...document.querySelectorAll('.p3__label')].map((e) => getComputedStyle(e).fill)
    }
  })())`)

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
  console.log('INIT', await state(win))

  // 进 CONTROL
  for (let i = 0; i < 4; i++) await key(win, 'ArrowDown')
  await key(win, 'Enter')
  await wait(500)
  console.log('CONTROL', await state(win))

  // 焦点上移到 INFO，Enter 应该切视图而不是播放/暂停
  await key(win, 'ArrowUp')
  await wait(150)
  await key(win, 'Enter')
  await wait(500)
  console.log('INFO-ENTER', await state(win))

  // 回 LYRICS
  for (let i = 0; i < 3; i++) await key(win, 'ArrowUp')
  await wait(200)
  await key(win, 'Enter')
  await wait(400)

  // 向上绕到 EXIT，检查高亮样式并截图
  await key(win, 'ArrowUp')
  await wait(600)
  console.log('EXIT-FOCUS', await state(win))
  fs.writeFileSync(path.join(OUT, 'p3r-exit-focus.png'), (await win.webContents.capturePage()).toPNG())

  // Enter 退出全屏
  await key(win, 'Enter')
  await wait(900)
  console.log('EXIT-ENTER', await state(win))

  app.quit()
})
