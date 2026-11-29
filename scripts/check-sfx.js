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

// 在所有 Audio.play 上挂钩，记录调用与 promise 结果
const HOOK = `(() => {
  if (window.__sfx) return 'already'
  const rec = { plays: [], errors: [] }
  window.__sfx = rec
  const orig = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function patched() {
    const item = { src: String(this.src || ''), ok: false, err: '', t: Date.now() }
    rec.plays.push(item)
    let p
    try {
      p = orig.call(this)
    } catch (e) {
      item.err = String(e)
      rec.errors.push(String(e))
      throw e
    }
    if (p && typeof p.then === 'function') {
      p.then(() => { item.ok = true }).catch((e) => {
        item.err = String(e && e.name || e)
        rec.errors.push(item.err)
      })
    }
    return p
  }
  return 'hooked'
})()`

const READ = `JSON.stringify({
  sfx: window.__sfx,
  resources: performance.getEntriesByType('resource')
    .filter((e) => /navigation\\.wav/.test(e.name))
    .map((e) => ({ name: e.name.split('/').pop(), size: e.transferSize, dur: Math.round(e.duration) }))
})`

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: { offscreen: true }
  })
  win.webContents.on('console-message', (e, level, msg) => {
    if (level >= 2) console.log('[r]', msg.slice(0, 160))
  })
  await win.loadURL('http://localhost:5273/#/')
  await wait(2600)
  console.log('HOOK', await run(win, HOOK))
  await run(win, `window.__settings?.update({ showLyric: true })`)
  await run(win, SETUP)
  await wait(300)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1800)

  await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`)
  await wait(220)
  await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`)
  await wait(500)
  console.log('AFTER-KEYS', await run(win, READ))

  // 鼠标悬停另一项也应触发
  await run(win, `(() => {
    const el = document.querySelectorAll('.p3__item')[4]
    el?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    return true
  })()`)
  await wait(500)
  console.log('AFTER-HOVER', await run(win, READ))
  app.quit()
})
