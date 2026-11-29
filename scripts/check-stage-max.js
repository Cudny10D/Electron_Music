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
    { time: 30, text: 'Burn my dread' },
    { time: 40, text: 'A new line begins' }
  ]
  return true
})()`

const LAYOUT = `JSON.stringify((() => {
  const val = (s, p) => {
    const el = document.querySelector(s)
    return el ? getComputedStyle(el).getPropertyValue(p).trim() : null
  }
  const items = [...document.querySelectorAll('.p3__item')].map((el) => {
    const r = el.getBoundingClientRect()
    return [r.left, r.top, r.right, r.bottom]
  })
  return {
    vp: [innerWidth, innerHeight],
    menuW: Math.round(document.querySelector('.p3__menu').getBoundingClientRect().width),
    menuTransform: val('.p3__menu', 'transform'),
    ox: val('.p3__item', '--ox'),
    stageW: Math.round(document.querySelector('.p3__stage').getBoundingClientRect().width),
    nowW: Math.round(document.querySelector('.p3__now').getBoundingClientRect().width),
    lyricFont: val('.p3__lyric', 'font-size'),
    nowTitleFont: val('.p3__now-title', 'font-size'),
    maxItemRight: Math.round(Math.max(...items.map((i) => i[2]))),
    maxItemBottom: Math.round(Math.max(...items.map((i) => i[3])))
  }
})())`

const ANIM_MID = `JSON.stringify((() => {
  const info = (el) => el ? {
    cls: el.className,
    op: getComputedStyle(el).opacity,
    tf: getComputedStyle(el).transform,
    filter: getComputedStyle(el).filter
  } : null
  return {
    leave: info(document.querySelector('.p3-stage-leave-active')),
    enter: info(document.querySelector('.p3-stage-enter-active'))
  }
})())`

const ANIM_END = `JSON.stringify({
  leaving: document.querySelectorAll('.p3-stage-leave-active').length,
  entering: document.querySelectorAll('.p3-stage-enter-active').length,
  queueRows: document.querySelectorAll('.p3__queue-row').length,
  active: document.querySelector('.p3__item.is-active')?.textContent?.trim()
})`

async function openP3r(win) {
  await win.loadURL('http://localhost:5273/#/')
  await wait(2600)
  await run(win, `window.__settings?.update({ showLyric: true, forceP3r: false, forceMili: false })`)
  await run(win, SETUP)
  await wait(300)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1700)
}

app.whenReady().then(async () => {
  const SIZES = [[1280, 800], [1920, 1080], [2560, 1440]]
  const wins = []
  let failed = 0

  for (const [w, h] of SIZES) {
    const win = new BrowserWindow({ width: w, height: h, show: false, webPreferences: { offscreen: true } })
    wins.push(win)
    await openP3r(win)
    const L = JSON.parse(await run(win, LAYOUT))
    console.log(`LAYOUT ${w}x${h}`, JSON.stringify(L))
    fs.writeFileSync(path.join(OUT, `p3r-max2-${w}.png`), (await win.webContents.capturePage()).toPNG())

    const px = (v) => parseFloat(v)
    const checks = w === 1280
      ? [
          ['menu 845', L.menuW === 845],
          ['stage 435', L.stageW === 435],
          ['lyric 21px', px(L.lyricFont) === 21]
        ]
      : [
          ['menu 放大', L.menuW > (w === 1920 ? 1100 : 1200)],
          ['stage 放大', L.stageW > (w === 1920 ? 600 : 800)],
          ['lyric 放大', px(L.lyricFont) > (w === 1920 ? 28 : 30)],
          ['now 放大', L.nowW > (w === 1920 ? 480 : 650)],
          ['菜单未越右边界', L.maxItemRight <= w + 40]
        ]
    for (const [name, ok] of checks) {
      if (!ok) failed += 1
      console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}`)
    }

    if (w === 1920) {
      // 切到 QUEUE，检查交叉过渡的中间态
      await run(win, `document.querySelectorAll('.p3__item')[2]?.click()`)
      await wait(110)
      const mid = JSON.parse(await run(win, ANIM_MID))
      const animOk = !!mid.leave && !!mid.enter &&
        (mid.leave.tf !== 'none' || mid.enter.tf !== 'none')
      if (!animOk) failed += 1
      console.log(`  ${animOk ? 'PASS' : 'FAIL'} 面板切换动画中间态`, JSON.stringify(mid))
      fs.writeFileSync(path.join(OUT, 'p3r-stage-anim.png'), (await win.webContents.capturePage()).toPNG())

      await wait(700)
      const end = JSON.parse(await run(win, ANIM_END))
      const endOk = end.leaving === 0 && end.entering === 0 && end.queueRows > 0
      if (!endOk) failed += 1
      console.log(`  ${endOk ? 'PASS' : 'FAIL'} 面板切换落位`, JSON.stringify(end))
      fs.writeFileSync(path.join(OUT, 'p3r-queue-max.png'), (await win.webContents.capturePage()).toPNG())
    }
  }

  console.log(failed ? `FAILED ${failed}` : 'ALL PASS')
  if (failed) process.exitCode = 1
  app.quit()
})
