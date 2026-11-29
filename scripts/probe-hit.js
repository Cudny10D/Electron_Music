const { app, BrowserWindow } = require('electron')
const path = require('path')
app.setPath('userData', path.join(__dirname, '..', '.shot-profile'))
app.disableHardwareAcceleration()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const run = (w, c) => w.webContents.executeJavaScript(c, true)
const SETUP = `(() => {
  const p = window.__player
  p.songList = [{ id: 2123807718, name: 'Color Your Night', ar: [{ id: 1, name: 'Lotus Juice' }], al: { id: 1, name: 'P3R', picUrl: '' }, dt: 227000 }]
  p.currentIndex = 0; p.songId = 2123807718; p.duration = 227; p.progress = 41; p.playing = true
  p.lyricLoading = false; p.lyricLines = [{ time: 0, text: 'Color your night' }]
  return true
})()`
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true } })
  await win.loadURL('http://localhost:5273/#/')
  await wait(2600)
  await run(win, `window.__settings?.update({ showLyric: true })`)
  await run(win, SETUP)
  await wait(300)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1800)
  console.log('HIT', await run(win, `JSON.stringify((() => {
    const labels = [...document.querySelectorAll('.p3__label')]
    const info = (el) => {
      const b = el.getBoundingClientRect()
      const x = Math.round(b.left + b.width / 2)
      const y = Math.round(b.top + b.height / 2)
      const hit = document.elementFromPoint(x, y)
      return { text: el.textContent, x, y, hit: hit?.tagName + '.' + (hit?.getAttribute('class') || '') }
    }
    return { lyrics: info(labels[0]), comments: info(labels[2]), commentsLabelRect: (() => { const b = labels[2].getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)] })() }
  })())`))
  // 点击 COMMENTS 文字中心
  await run(win, `(() => {
    const el = [...document.querySelectorAll('.p3__label')][2]
    const b = el.getBoundingClientRect()
    const hit = document.elementFromPoint(Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2))
    hit?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    return true
  })()`)
  await wait(600)
  console.log('AFTER', await run(win, `JSON.stringify({ comments: !!document.querySelector('.p3__comments'), active: document.querySelector('.p3__item.is-active')?.textContent })`))
  app.quit()
})
