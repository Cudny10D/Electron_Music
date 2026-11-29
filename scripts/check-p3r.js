/**
 * P3R 彩蛋验证：伪造 P3R 原声歌曲，检查视频背景、菜单与三个视图。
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
  [0, 'Color your night'],
  [9, '静かな夜に 色を重ねて'],
  [18, 'Every little thing you do'],
  [27, 'I feel the blue sinking in'],
  [36, 'Color your night, color your dream'],
  [45, 'まだ見ぬ朝へ'],
  [54, 'Hold on to the light'],
  [63, 'Nothing left to lose']
]

const SETUP = `(() => {
  const p = window.__player
  p.songList = [
    {
      id: 2123807718,
      name: 'Color Your Night',
      ar: [{ id: 159890, name: 'Lotus Juice' }, { id: 12325162, name: '高橋あず美' }],
      al: { id: 185074291, name: 'ペルソナ3 リロード オリジナル・サウンドトラック', picUrl: 'https://p4.music.126.net/wV5oF-XNh-RsjrYzmBbe3w==/109951172181637798.jpg' },
      dt: 227240,
      no: 16
    },
    {
      id: 2123802242,
      name: "It's Going Down Now",
      ar: [{ id: 12325162, name: '高橋あず美' }],
      al: { id: 185074291, name: 'ペルソナ3 リロード オリジナル・サウンドトラック', picUrl: '' },
      dt: 198000
    }
  ]
  p.currentIndex = 0
  p.songId = 2123807718
  p.duration = 227
  p.progress = 41
  p.playing = true
  p.lyricLoading = false
  p.lyricLines = ${JSON.stringify(
    LYRICS.map(([time, text], i) => ({ time, text, trans: i === 1 ? '在这寂静的夜里 层层叠上色彩' : '' }))
  )}
  return true
})()`

const INFO = `JSON.stringify((() => {
  const v = document.querySelector('.p3__bg')
  const menu = [...document.querySelectorAll('.p3__item')].map((e) => ({
    text: e.textContent.trim(),
    active: e.classList.contains('is-active')
  }))
  return {
    p3: !!document.querySelector('.p3'),
    video: v ? { w: v.videoWidth, t: Number(v.currentTime.toFixed(1)), paused: v.paused } : null,
    menu,
    lines: document.querySelectorAll('.p3__lyric').length,
    activeLine: document.querySelector('.p3__lyric.is-active')?.textContent?.trim() || ''
  }
})())`

async function shot(win, name) {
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
  await wait(2200)

  console.log('INFO', await run(win, INFO))
  await shot(win, 'p3r-lyrics.png')

  await run(win, `document.querySelectorAll('.p3__item')[2]?.click()`)
  await wait(600)
  await shot(win, 'p3r-queue.png')
  console.log('QUEUE', await run(win, `document.querySelectorAll('.p3__queue-row').length`))

  await run(win, `document.querySelectorAll('.p3__item')[3]?.click()`)
  await wait(600)
  await shot(win, 'p3r-info.png')

  await run(win, `document.querySelectorAll('.p3__item')[0]?.click()`)
  await wait(600)
  console.log('FINAL', await run(win, INFO))

  app.quit()
})
