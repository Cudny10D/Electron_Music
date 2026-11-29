// 在 Edge headless 里把应用开到 P3R 设置页第一级，供 cdp-shot.py 截图。
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const waitFor = async (sel, ms = 8000) => {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      const el = document.querySelector(sel)
      if (el) return el
      await sleep(120)
    }
    return null
  }
  const log = []
  if (!window.__player) return 'no __player'
  const p = window.__player
  p.songList = [{ id: 2123807718, name: 'Color Your Night', ar: [{ id: 159890, name: 'Lotus Juice' }], al: { id: 1, name: 'P3R', picUrl: 'https://p4.music.126.net/wV5oF-XNh-RsjrYzmBbe3w==/109951172181637798.jpg' }, dt: 227000 }]
  p.currentIndex = 0
  p.songId = 2123807718
  p.duration = 227
  p.progress = 41
  p.playing = true
  p.lyricLoading = false
  p.lyricLines = [{ time: 0, text: 'Color your night' }]
  window.__settings?.update({ showLyric: true, forceP3r: false, forceMili: false })
  await sleep(300)
  document.querySelector('.player__song')?.click()
  await sleep(1500)
  log.push('np=' + !!document.querySelector('.np'))
  window.__settings?.update({ forceP3r: true })
  await sleep(1200)
  if (!document.querySelector('.p3')) {
    document.querySelector('.player__song')?.click()
    await sleep(1400)
  }
  log.push('p3=' + !!document.querySelector('.p3'))
  const item = document.querySelectorAll('.p3__item')[5]
  item?.click()
  const panel = await waitFor('.p3__settings', 4000)
  log.push('settings=' + !!panel)
  await sleep(700)
  const letters = [...document.querySelectorAll('.p3__settings-letter')].map((t) => {
    const r = t.getBoundingClientRect()
    const m = new DOMMatrix(getComputedStyle(t).transform === 'none' ? '' : getComputedStyle(t).transform)
    return {
      ch: t.textContent.trim(),
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      font: t.style.fontSize, tf: t.getAttribute('transform')
    }
  })
  return JSON.stringify({
    log,
    vw: innerWidth, vh: innerHeight,
    settings: !!panel,
    letters,
    view: window.__player ? 'ok' : 'x'
  })
})()
