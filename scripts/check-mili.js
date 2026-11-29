/**
 * Mili 彩蛋回归：伪造 artist id=339594 的歌曲，打开播放页截图。
 * 运行前需 npm run dev（5273）。
 */
const { app, BrowserWindow } = require('electron')
const path = require('path')
const fs = require('fs')

app.setPath('userData', path.join(__dirname, '..', '.shot-profile'))
app.disableHardwareAcceleration()

const OUT = path.join(__dirname, '..', 'shots')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const run = (w, c) => w.webContents.executeJavaScript(c, true)

const LYRICS = [
  'Goodbye',
  'waiting',
  "I'm here",
  'with',
  "Here we are, it's our final chance",
  'Through Patches of Violet',
  'We are the final chance',
  'Hold on to the light',
  'Nothing left to lose'
]

const SETUP = `(() => {
  const p = window.__player
  p.songList = [{
    id: 9002,
    name: 'Through Patches of Violet',
    ar: [{ id: 339594, name: 'Mili' }],
    al: { id: 3, name: 'Limbus Company', picUrl: 'http://p4.music.126.net/TnaPKtQVBg_kT3OOpxtH0Q==/109951174269909108.jpg' },
    dt: 216000
  }]
  p.currentIndex = 0
  p.songId = 9002
  p.duration = 216
  p.progress = 39
  p.playing = true
  p.lyricLoading = false
  p.lyricLines = ${JSON.stringify(
    LYRICS.map((text, i) => ({ time: i * 8, text, trans: i === 4 ? '我们最后的机会' : '' }))
  )}
  return true
})()`

const INFO = `JSON.stringify((() => {
  const lb = document.querySelector('.lb')
  const wash = document.querySelector('.lb__wash')
  return {
    hasLimbus: !!lb,
    words: [...document.querySelectorAll('.lb__word')].map((e) => e.textContent),
    current: document.querySelector('.lb__current-text')?.textContent || '',
    artist: document.querySelector('.lb__artist')?.textContent || '',
    disc: !!document.querySelector('.lb__disc'),
    arm: !!document.querySelector('.lb__arm'),
    footer: !!document.querySelector('.lb__bar'),
    top: wash ? getComputedStyle(wash).getPropertyValue('--lb-top').trim() : '',
    mid: wash ? getComputedStyle(wash).getPropertyValue('--lb-mid').trim() : '',
    bg: wash ? getComputedStyle(wash).backgroundImage.slice(0, 90) : '',
    washes: document.querySelectorAll('.lb__wash').length
  }
})())`

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: { offscreen: true }
  })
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

  console.log('INFO', await run(win, INFO))
  const img = await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT, 'mili-easter.png'), img.toPNG())

  // 切到普通歌手，彩蛋应退出
  await run(win, `(() => {
    const p = window.__player
    p.songList[0].ar = [{ id: 1, name: 'Eagles' }]
    p.songId = 9003
    return true
  })()`)
  await wait(700)
  console.log('AFTER', await run(win, INFO))

  app.quit()
})
