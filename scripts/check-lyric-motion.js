/**
 * 歌词开关 / 评论进出的序列动画回归：
 *  关闭歌词：歌词模糊退场 → 封面放大 → 控件移动
 *  打开歌词：控件移动 → 封面缩小 → 歌词模糊浮现
 *  评论在 single 布局下打开/关闭也要有 FLIP + 模糊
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
    id: 3457169400,
    name: 'Hotel California',
    al: { name: 'Hotel California', picUrl: 'http://p4.music.126.net/TnaPKtQVBg_kT3OOpxtH0Q==/109951174269909108.jpg' },
    ar: [{ name: 'Eagles' }],
    dt: 391000
  }]
  p.currentIndex = 0
  p.songId = 3457169400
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
  const right = document.querySelector('.np__lyrics') || document.querySelector('.np__comments')
  const cs = right ? getComputedStyle(right) : null
  return {
    single: !!document.querySelector('.np__body--single'),
    cover: rect('.np__cover'),
    panel: rect('.np__panel'),
    right: right ? rect('.np__lyrics, .np__comments') : null,
    opacity: cs ? +cs.opacity : null,
    filter: cs ? cs.filter : null,
    leaving: right ? right.classList.contains('is-leaving') : null,
    entering: right ? right.classList.contains('is-entering') : null
  }
})())`

async function mark(win, name) {
  await shot(win, name)
  console.log(name, await run(win, MEASURE))
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: { offscreen: true }
  })

  await win.loadURL('http://localhost:5273/#/')
  await wait(2800)
  await run(win, `window.__settings?.update({ showLyric: true, theme: 'light' })`)
  await run(win, SETUP)
  await run(win, `document.documentElement.dataset.theme = 'light'`)
  await wait(400)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1400)
  await mark(win, 'motion-00-on')

  // 关闭歌词
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(80)
  await mark(win, 'motion-01-close-80')
  await wait(140)
  await mark(win, 'motion-02-close-220')
  await wait(150)
  await mark(win, 'motion-03-close-370')
  await wait(650)
  await mark(win, 'motion-04-close-1020')

  // 打开歌词
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(80)
  await mark(win, 'motion-05-open-80')
  await wait(150)
  await mark(win, 'motion-06-open-230')
  await wait(170)
  await mark(win, 'motion-07-open-400')
  await wait(320)
  await mark(win, 'motion-08-open-720')
  await wait(500)
  await mark(win, 'motion-09-open-1220')

  // 关闭歌词后打开评论
  await run(win, `document.querySelectorAll('.np__tool')[0]?.click()`)
  await wait(1000)
  await run(win, `document.querySelectorAll('.np__tool')[3]?.click()`)
  await wait(80)
  await mark(win, 'motion-10-comment-80')
  await wait(220)
  await mark(win, 'motion-11-comment-300')
  await wait(600)
  await mark(win, 'motion-12-comment-900')

  // 关闭评论回到 single
  await run(win, `document.querySelectorAll('.np__tool')[3]?.click()`)
  await wait(80)
  await mark(win, 'motion-13-comment-close-80')
  await wait(220)
  await mark(win, 'motion-14-comment-close-300')
  await wait(600)
  await mark(win, 'motion-15-comment-close-900')

  app.quit()
})
