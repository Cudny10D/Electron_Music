// 用 Electron 自带的 Chromium 把 public/video/loop.webm 重采样成 720p：
//   node_modules/electron/dist/electron.exe scripts/transcode-loop.js
// 只跑一次，产物写 public/video/loop-720.webm。没有 ffmpeg 的机器上这是最省事的办法。
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

app.disableHardwareAcceleration()
app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')

const ROOT = path.join(__dirname, '..')
const PAGE = path.join(ROOT, 'public', 'video', 'transcode.html')
const SRC_NAME = process.argv.find((a) => a.startsWith('--src='))?.slice(6) || 'loop.webm'
const OUT_NAME = process.argv.find((a) => a.startsWith('--out='))?.slice(6) || 'loop-720.webm'
const FROM = process.argv.find((a) => a.startsWith('--from='))?.slice(7) || '0'
const FPS = process.argv.find((a) => a.startsWith('--fps='))?.slice(6) || '60'
const RATE = process.argv.find((a) => a.startsWith('--rate='))?.slice(7) || '1'
const OUT = path.join(ROOT, 'public', 'video', OUT_NAME)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 600,
    webPreferences: { offscreen: false, backgroundThrottling: false }
  })
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) console.log('[page]', message)
  })
  await win.loadFile(PAGE, { query: { src: SRC_NAME, from: FROM, fps: FPS, rate: RATE } })

  let status = 'loading'
  let frames = 0
  for (let i = 0; i < 900; i += 1) {
    status = await win.webContents.executeJavaScript('window.__status')
    frames = await win.webContents.executeJavaScript('window.__frames')
    if (status === 'done' || status.endsWith('error') || status === 'no-recorder') break
    await sleep(1000)
    if (i % 5 === 0) console.log(`status=${status} frames=${frames}`)
  }
  console.log(`final status=${status} frames=${frames}`)

  if (status === 'done') {
    const b64 = await win.webContents.executeJavaScript('window.__b64')
    const buf = Buffer.from(b64, 'base64')
    fs.writeFileSync(OUT, buf)
    console.log(`written ${OUT} ${buf.length} bytes`)
  } else {
    console.error('transcode failed:', status)
  }
  win.destroy()
  app.exit(status === 'done' ? 0 : 1)
})
