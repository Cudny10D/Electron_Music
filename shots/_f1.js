(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms))
  const st = window.__settings
  if (st) st.update({ forceP3r: true, forceMili: false })
  const p = window.__player
  if (p) {
    p.songList = [{ id: 1, name: 'Color Your Night', ar: [{ id: 159890, name: 'Lotus Juice' }], al: { id: 1, name: 'P3R', picUrl: 'https://p4.music.126.net/wV5oF-XNh-RsjrYzmBbe3w==/109951172181637798.jpg' }, dt: 227000 }]
    p.currentIndex = 0; p.songId = 1; p.duration = 227; p.progress = 41; p.playing = true; p.lyricLoading = false
    p.lyricLines = [{ time: 0, text: 'Color your night' }]
  }
  await sleep(400)
  document.querySelector('.player__song')?.click()
  const log = []
  for (let i = 0; i < 22; i++) {
    await sleep(200)
    const layer = document.querySelector('.p3__intro-layer')
    const op = layer ? getComputedStyle(layer).opacity : null
    log.push(`${(i + 1) * 200}:${layer ? 'L' + (+op).toFixed(2) : '--'}`)
  }
  return JSON.stringify({ hasPlayer: !!p, log: log.join(' ') })
})()
