/**
 * 抽取参考视频的关键帧，确认画面内容与色调。
 * 用法：electron scripts/probe-video.js
 */
const { app, BrowserWindow } = require('electron')
const path = require('path')
const fs = require('fs')

const OUT = path.join(__dirname, '..', 'shots')
const SRC = 'file:///C:/Users/Cudny/Downloads/p3r%E6%97%A0%E5%AD%97ui%E5%88%86%E4%BA%AB.1445306008.mp4'

const HTML = `<!doctype html><meta charset="utf-8">
<style>html,body{margin:0;background:#000;overflow:hidden}video{width:100vw;height:100vh;object-fit:contain}</style>
<video id="v" src="${SRC}" muted playsinline preload="auto"></video>`
const PAGE = path.join(OUT, 'probe-video.html')
fs.writeFileSync(PAGE, HTML)

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 720, show: false, webPreferences: { offscreen: true } })
  await win.loadFile(PAGE)
  await new Promise((r) => setTimeout(r, 1200))

  const meta = await win.webContents.executeJavaScript(
    `(() => { const v = document.getElementById('v'); return { d: v.duration, w: v.videoWidth, h: v.videoHeight, ready: v.readyState } })()`,
    true
  )
  console.log('META', JSON.stringify(meta))

  const times = [0.2, meta.d * 0.25, meta.d * 0.5, meta.d * 0.75, Math.max(0.2, meta.d - 0.3)]
  for (let i = 0; i < times.length; i++) {
    const t = times[i]
    await win.webContents.executeJavaScript(
      `new Promise((res) => { const v = document.getElementById('v'); v.currentTime = ${t}; v.onseeked = () => res(true); setTimeout(() => res(false), 2500) })`,
      true
    )
    await new Promise((r) => setTimeout(r, 260))
    const img = await win.webContents.capturePage()
    fs.writeFileSync(path.join(OUT, `p3r-frame-${i}.png`), img.toPNG())
  }
  console.log('DONE')
  app.quit()
})
