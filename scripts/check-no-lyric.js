/**
 * 关闭歌词布局回归：
 *  - 歌词开启：封面 + 面板在同一列（原布局），右栏是歌词
 *  - 歌词关闭：封面居中在左列，面板整体移到右列
 *  - 同时输出两态的 rect，便于量化「控件是否真的移过去了」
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
const shot = async (w, name) => {
  const img = await w.webContents.capturePage()
  fs.writeFileSync(path.join(OUT, name), img.toPNG())
}

const SETUP = `(() => {
  const p = window.__player
  p.songList = [{
    id: 1,
    name: 'Hotel California',
    al: { name: 'Hotel California', picUrl: 'http://p4.music.126.net/TnaPKtQVBg_kT3OOpxtH0Q==/109951174269909108.jpg' },
    ar: [{ name: 'Eagles' }],
    dt: 391000
  }]
  p.currentIndex = 0
  p.songId = 1
  p.duration = 391
  p.progress = 5
  p.playing = false
  p.lyricLoading = false
  p.lyricLines = Array.from({ length: 20 }, (_, i) => ({
    time: i * 9,
    text: 'LYRIC LINE ' + (i + 1),
    trans: ''
  }))
  return true
})()`

const MEASURE = `JSON.stringify((() => {
  const rect = (s) => {
    const e = document.querySelector(s)
    if (!e) return null
    const b = e.getBoundingClientRect()
    return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }
  }
  const body = document.querySelector('.np__body')
  const cs = getComputedStyle(body)
  return {
    single: body.classList.contains('np__body--single'),
    grid: cs.gridTemplateColumns,
    body: rect('.np__body'),
    left: rect('.np__left'),
    cover: rect('.np__cover'),
    panel: rect('.np__panel'),
    title: rect('.np__title'),
    controls: rect('.np__controls'),
    volume: rect('.np__volume'),
    lyrics: rect('.np__lyrics')
  }
})())`

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: { offscreen: true }
  })

  await win.loadURL('http://localhost:5273/#/')
  await wait(2800)
  // 从「歌词开启」开始，验证用户实际点击 T 关闭的路径
  await run(win, `window.__settings?.update({ showLyric: true, theme: 'light' })`)
  await run(win, SETUP)
  await run(win, `document.documentElement.dataset.theme = 'light'`)
  await wait(400)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1400)

  await shot(win, 'np-lyric-on.png')
  console.log('ON ', await run(win, MEASURE))

  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(90)
  await shot(win, 'np-lyric-morph.png')
  console.log(
    'ANIM',
    await run(
      win,
      `JSON.stringify(document.getAnimations().map((a) => ({
        target: a.effect?.target?.className || '',
        duration: a.effect?.getTiming().duration,
        state: a.playState
      })))`
    )
  )
  await wait(900)
  await shot(win, 'np-lyric-off.png')
  console.log('OFF', await run(win, MEASURE))

  app.quit()
})
