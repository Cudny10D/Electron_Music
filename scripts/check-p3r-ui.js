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
  p.songList = [{ id: 2123807718, name: 'Color Your Night', ar: [{ id: 159890, name: 'Lotus Juice' }], al: { id: 1, name: 'P3R', picUrl: 'https://p4.music.126.net/wV5oF-XNh-RsjrYzmBbe3w==/109951172181637798.jpg' }, dt: 227000 }]
  p.currentIndex = 0; p.songId = 2123807718; p.duration = 227; p.progress = 41; p.playing = true
  p.lyricLoading = false
  p.lyricLines = [
    { time: 0, text: 'Color your night' },
    { time: 10, text: 'It is going down now' },
    { time: 20, text: 'Mass Destruction' }
  ]
  return true
})()`

// 评论面板：Persona3Portfolio about-row 风格断言
const COMMENTS = `JSON.stringify((() => {
  const cs = (s, p) => {
    const el = document.querySelector(s)
    return el ? getComputedStyle(el).getPropertyValue(p).trim() : null
  }
  const row = document.querySelector('.p3c__row')
  return {
    panel: !!document.querySelector('.p3c'),
    title: document.querySelector('.p3c__title')?.textContent?.trim() || null,
    headDot: cs('.p3c__head-dot', 'background-color'),
    sortActiveBg: (() => { const a = document.querySelector('.p3c__sort.is-active'); return a ? getComputedStyle(a).backgroundColor : null })(),
    sendBg: cs('.p3c__send', 'background-color'),
    items: document.querySelectorAll('.p3c__item').length,
    rowSkew: row ? getComputedStyle(row).transform : null,
    rowBg: row ? getComputedStyle(row, '::before').backgroundColor : null,
    rowBeforeBg: row ? getComputedStyle(row, '::before').backgroundColor : null,
    labelColor: cs('.p3c__label', 'color'),
    valueColor: cs('.p3c__value', 'color'),
    metaColor: cs('.p3c__meta', 'color'),
    state: document.querySelector('.p3c__state')?.textContent?.trim() || null,
    scrollable: (() => { const el = document.querySelector('.p3__comments'); return el ? el.scrollHeight > el.clientHeight : false })(),
    overflowY: cs('.p3__comments', 'overflow-y'),
    stageContain: cs('.p3__stage-view', 'contain')
  }
})())`

// 月相盘：简洁灰白半月断言
const CONTROL = `JSON.stringify((() => {
  const btns = [...document.querySelectorAll('.p3__control-btn')]
  const discs = btns.map((b) => {
    const moon = b.querySelector('svg.p3__moon')
    const lit = b.querySelector('.p3__moon-lit')
    const shadow = b.querySelector('.p3__moon-shadow')
    const ring = b.querySelector('.p3__moon-ring')
    const icon = b.querySelector('.p3__ctrl-icon')
    const label = b.querySelector('.p3__moon-label')
    const br = b.getBoundingClientRect()
    const ir = icon && icon.getBoundingClientRect()
    return {
      hasMoon: !!moon,
      litD: lit ? lit.getAttribute('d') : null,
      litFill: lit ? getComputedStyle(lit).fill : null,
      shadowFill: shadow ? getComputedStyle(shadow).fill : null,
      ringStroke: ring ? getComputedStyle(ring).stroke : null,
      moonFilter: moon ? getComputedStyle(moon).filter : null,
      label: label ? label.textContent.trim() : null,
      iconColor: icon ? getComputedStyle(icon).color : null,
      iconOffset: ir ? Math.round(Math.abs((ir.left + ir.width / 2) - (br.left + br.width / 2))) : null,
      iconInside: ir ? (ir.left >= br.left - 1 && ir.right <= br.right + 1 && ir.top >= br.top - 1 && ir.bottom <= br.bottom + 1) : null,
      playing: b.classList.contains('is-playing'),
      animated: moon ? getComputedStyle(moon).animationName : null
    }
  })
  return { buttons: btns.length, discs }
})())`

// 设置第一级：CONFIG 三角大字分类
const SETTINGS_ROOT = `JSON.stringify((() => {
  const rows = [...document.querySelectorAll('.p3__setting')]
  const active = document.querySelector('.p3__setting.is-active')
  const cs = (s, p) => { const el = document.querySelector(s); return el ? getComputedStyle(el).getPropertyValue(p).trim() : null }
  const panel = document.querySelector('.p3__settings-panel')
  const box = panel?.getBoundingClientRect()
  return {
    panel: !!panel,
    panelBox: box ? { x: box.x, y: box.y, w: box.width, h: box.height, vw: innerWidth, vh: innerHeight } : null,
    panelTransform: cs('.p3__settings-panel', 'transform'),
    rowRights: rows.map((r) => Math.round(r.getBoundingClientRect().right)),
    rowTops: rows.map((r) => Math.round(r.getBoundingClientRect().top)),
    systemLetters: [...document.querySelectorAll('.p3__settings-letter')].map((t) => t.textContent.trim()).join(''),
    letterPositions: [...document.querySelectorAll('.p3__settings-letter')].map((t) => {
      const r = t.getBoundingClientRect()
      return { x: Math.round(r.x), y: Math.round(r.y) }
    }),
    letterColor: cs('.p3__settings-letter', 'color'),
    badge: document.querySelector('.p3__settings-badge')?.textContent?.trim() || null,
    badgeBg: cs('.p3__settings-badge', 'background-color'),
    badgeColor: cs('.p3__settings-badge', 'color'),
    sub: document.querySelector('.p3__settings-sub')?.textContent?.trim() || null,
    rows: rows.length,
    labels: rows.map((r) => r.querySelector('.p3__setting-label')?.textContent?.trim()),
    activeLabel: active?.querySelector('.p3__setting-label')?.textContent?.trim() || null,
    svgFont: cs('.p3__setting-label', 'font-size'),
    svgSkew: cs('.p3__setting-svg', 'transform'),
    svgMasks: document.querySelectorAll('.p3__setting mask').length,
    shapeFg: (() => { const p = document.querySelector('.p3__setting .p3__shape-fg'); return p ? getComputedStyle(p).fill : null })(),
    shapeBg: (() => { const p = document.querySelector('.p3__setting .p3__shape-bg'); return p ? getComputedStyle(p).fill : null })(),
    redLabel: (() => { const t = document.querySelector('.p3__setting.is-active .p3__setting-label--red'); return t ? getComputedStyle(t).fill : null })(),
    hint: document.querySelector('.p3__settings-hint')?.textContent?.trim() || null,
    chips: document.querySelectorAll('.p3__settings-chip').length,
    back: document.querySelector('.p3__settings-back')?.textContent?.trim() || null,
    shield: !!document.querySelector('.p3__settings-shield'),
    chinese: /[\u4e00-\u9fa5]/.test(document.querySelector('.p3__settings')?.textContent || ''),
    detailVisible: !!document.querySelector('.p3__cfg'),
    editors: document.querySelectorAll('.p3__cfg-option, .p3__cfg-range').length
  }
})())`

// 设置第二级：DATA LOAD 风格深蓝数据行 + 白底编辑区
const SETTINGS_DETAIL = `JSON.stringify((() => {
  const rows = [...document.querySelectorAll('.p3__cfg-row')]
  const active = document.querySelector('.p3__cfg-row.is-active')
  const cs = (s, p) => { const el = document.querySelector(s); return el ? getComputedStyle(el).getPropertyValue(p).trim() : null }
  return {
    detail: !!document.querySelector('.p3__cfg'),
    badge: document.querySelector('.p3__cfg-head .p3__settings-badge')?.textContent?.trim() || null,
    title: document.querySelector('.p3__cfg-title')?.textContent?.trim() || null,
    watermark: document.querySelector('.p3__cfg-watermark')?.textContent?.trim() || null,
    rows: rows.length,
    labels: rows.map((r) => r.querySelector('.p3__cfg-name')?.childNodes[0]?.textContent?.trim()),
    currents: rows.map((r) => r.querySelector('.p3__cfg-current')?.textContent?.trim()),
    activeLabel: active?.querySelector('.p3__cfg-name')?.childNodes[0]?.textContent?.trim() || null,
    activeBg: active ? getComputedStyle(active).backgroundColor : null,
    activeBorder: active ? getComputedStyle(active).borderTopColor : null,
    rowSkew: active ? getComputedStyle(active).transform : null,
    labelColor: active ? getComputedStyle(active.querySelector('.p3__cfg-name')).color : null,
    unselectedLabelColor: cs('.p3__cfg-row:not(.is-active) .p3__cfg-name', 'color'),
    optionRadius: cs('.p3__cfg-option', 'border-top-left-radius'),
    options: [...document.querySelectorAll('.p3__cfg-row.is-active .p3__cfg-option')].map((b) => b.textContent.trim()),
    range: !!document.querySelector('.p3__cfg-row.is-active .p3__cfg-range'),
    hint: document.querySelector('.p3__settings-hint')?.textContent?.trim() || null,
    chinese: /[\u4e00-\u9fa5]/.test(document.querySelector('.p3__settings')?.textContent || '')
  }
})())`

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true } })
  await win.loadURL('http://localhost:5273/#/')
  await wait(2600)
  await run(win, `window.__settings?.update({ showLyric: true, forceP3r: false, forceMili: false })`)
  await run(win, SETUP)
  await wait(300)
  await run(win, `document.querySelector('.player__song')?.click()`)
  await wait(1800)
  if (!(await run(win, `!!document.querySelector('.np')`))) {
    await run(win, `document.querySelector('.player__song')?.click()`)
    await wait(1500)
  }
  // 打开 P3R 播放器（强制彩蛋）
  await run(win, `window.__settings?.update({ forceP3r: true })`)
  await wait(900)
  if (!(await run(win, `!!document.querySelector('.p3')`))) {
    await run(win, `document.querySelector('.player__song')?.click()`)
    await wait(1500)
  }

  let failed = 0
  const check = (name, ok) => {
    if (!ok) failed += 1
    console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}`)
  }

  // COMMENTS（P5 存档风格）
  await run(win, `document.querySelectorAll('.p3__item')[1]?.click()`)
  await wait(2600)
  const C = JSON.parse(await run(win, COMMENTS))
  console.log('COMMENTS', JSON.stringify(C))
  check('评论组件已挂载', C.panel)
  check('斜体大标题 COMMENTS', C.title === 'COMMENTS')
  check('头部黄点', C.headDot === 'rgb(255, 210, 63)')
  check('排序选中项蓝底', C.sortActiveBg === 'rgb(43, 92, 255)')
  check('SEND 粉色按钮', C.sendBg === 'rgb(255, 45, 94)')
  check('评论行斜切（about-row）', C.rowSkew && C.rowSkew !== 'none')
  check('墨黑斜切底', C.rowBeforeBg === 'rgb(5, 6, 10)')
  check('label 彩色 + value 白字', !!C.labelColor && C.valueColor === 'rgb(247, 253, 255)')
  check('meta 彩色', !!C.metaColor)
  check('评论可纵向滚动', C.scrollable && C.overflowY === 'auto')
  check('面板退场裁剪防残影', (C.stageContain || '').includes('paint'))
  fs.writeFileSync(path.join(OUT, 'p3r-comments-ui.png'), (await win.webContents.capturePage()).toPNG())

  // CONTROL（简洁月相盘）
  await run(win, `document.querySelectorAll('.p3__item')[4]?.click()`)
  await wait(900)
  const K = JSON.parse(await run(win, CONTROL))
  console.log('CONTROL', JSON.stringify(K))
  check('三个月相盘控件', K.buttons === 3 && K.discs.every((d) => d.hasMoon))
  check('亮面纯白 / 暗面中灰（无渐变）', K.discs.every((d) => d.litFill === 'rgb(255, 255, 255)' && d.shadowFill === 'rgb(139, 147, 163)'))
  check('无粉色偏移投影', K.discs.every((d) => !d.moonFilter.includes('253')))
  check('无月相文字标签', K.discs.every((d) => !d.label))
  check('白色外环', K.discs.every((d) => d.ringStroke === 'rgb(255, 255, 255)'))
  check('图标居中不裁切', K.discs.every((d) => d.iconInside && d.iconOffset <= 2))
  check('主盘播放时心跳脉动', K.discs[1].playing && K.discs[1].animated.startsWith('p3-heartbeat'))
  fs.writeFileSync(path.join(OUT, 'p3r-control-ui.png'), (await win.webContents.capturePage()).toPNG())

  // 主盘月相随进度渐盈
  const before = K.discs[1].litD
  await run(win, `window.__player.progress = 216`)
  await wait(450)
  const after = JSON.parse(await run(win, CONTROL)).discs[1]
  console.log('MOON PHASE', JSON.stringify({ before, afterD: after.litD }))
  check('主盘月相随进度变化', before !== after.litD)
  fs.writeFileSync(path.join(OUT, 'p3r-control-fullmoon.png'), (await win.webContents.capturePage()).toPNG())

  // SETTINGS 第一级：CONFIG 分类三角大字（右上角）
  await run(win, `document.querySelectorAll('.p3__item')[5]?.click()`)
  await wait(800)
  const S = JSON.parse(await run(win, SETTINGS_ROOT))
  console.log('SETTINGS ROOT', JSON.stringify(S))
  check('设置面板已挂载', S.panel)
  check('一级不再显示 SYSTEM 徽章/副标题', !S.badge && !S.sub)
  check('SYSTEM 六个字母单独沿弧线排布', S.systemLetters === 'SYSTEM' && S.letterPositions.length === 6 && S.letterPositions[5].x > S.letterPositions[0].x && S.letterPositions[5].y > S.letterPositions[0].y)
  check('设置面板位于右上角', S.panelBox && S.panelBox.x > S.panelBox.vw * 0.45 && S.panelBox.y < S.panelBox.vh * 0.35)
  check('菜单整体向上倾斜', S.panelTransform && S.panelTransform.startsWith('matrix') && S.panelTransform !== 'none')
  check('七行文字右缘错落', new Set(S.rowRights).size >= 5)
  check('SYSTEM 字母为黑色', (S.letterColor || '').includes('0, 0, 0'))
  check('七类播放器设置', S.rows === 7 && S.labels.join(',') === 'APPEARANCE,PLAYBACK,LYRIC,DOWNLOAD,DATA,SYSTEM,SECRET')
  check('默认选中 APPEARANCE', S.activeLabel === 'APPEARANCE')
  check('分类是大字（84px Rodin）', S.svgFont === '84px')
  check('分类斜切（与菜单一致）', S.svgSkew && S.svgSkew.startsWith('matrix'))
  check('三角 mask 已生成', S.svgMasks >= 7)
  check('粉边白三角', (S.shapeFg || '').includes('255, 255, 255') && (S.shapeBg || '').includes('253, 119, 217'))
  check('选中项红字', (S.redLabel || '').includes('255, 26, 26'))
  check('保留 BACK + 英文提示，无多余 chips', S.chips === 0 && !!S.back && S.hint.includes('ENTER OPEN'))
  check('设置页全屏拦截层', S.shield)
  check('一级菜单无中文', !S.chinese)
  check('第一级不直接显示开关/滑杆', !S.detailVisible && S.editors === 0)
  fs.writeFileSync(path.join(OUT, 'p3r-settings-ui.png'), (await win.webContents.capturePage()).toPNG())

  // 点击分类进入第二级，但点击本身不改值
  const transBefore = await run(win, `window.__settings.showTrans`)
  await run(win, `document.querySelectorAll('.p3__setting')[2]?.click()`)
  await wait(450)
  const D = JSON.parse(await run(win, SETTINGS_DETAIL))
  console.log('SETTINGS DETAIL', JSON.stringify(D))
  check('点击分类进入第二级', D.detail && D.badge === 'LYRIC' && D.title === 'LYRIC SIZE')
  check('左下 CONFIG 水印', D.watermark === 'CONFIG')
  check('歌词设置六项完整', D.rows === 6 && D.labels.join(',') === 'LYRIC SIZE,TRANS SIZE,DISPLAY LYRICS,TRANSLATION,ROMAJI,HIDE CREDITS')
  check('白底选中行 + 粉色描边', D.activeBg === 'rgb(255, 255, 255)' && D.activeBorder === 'rgb(255, 47, 109)')
  check('选中行深色字 / 未选中青色字 + 斜切', D.labelColor === 'rgb(11, 20, 48)' && D.unselectedLabelColor === 'rgb(0, 229, 255)' && D.rowSkew && D.rowSkew !== 'none')
  check('当前行为滑杆时不显示开关', D.range && D.options.length === 0)
  check('二级菜单无中文', !D.chinese)
  check('点击分类不改变设置值', String(await run(win, `window.__settings.showTrans`)) === String(transBefore))
  fs.writeFileSync(path.join(OUT, 'p3r-settings-detail.png'), (await win.webContents.capturePage()).toPNG())

  // 键盘：↓ 选到 TRANSLATION（第 4 行），←/→ 才真正改值
  for (let i = 0; i < 3; i += 1) {
    await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`)
    await wait(120)
  }
  const D2 = JSON.parse(await run(win, SETTINGS_DETAIL))
  check('↓ 移到 TRANSLATION 且显示胶囊 ON/OFF', D2.activeLabel === 'TRANSLATION' && D2.options.join(',') === 'ON,OFF' && D2.optionRadius === '999px')
  await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`)
  await wait(250)
  const transAfter = await run(win, `window.__settings.showTrans`)
  check('→ 切换翻译开关', String(transBefore) !== String(transAfter))
  fs.writeFileSync(path.join(OUT, 'p3r-settings-active.png'), (await win.webContents.capturePage()).toPNG())

  // ESC 回到第一级，再 ESC 退出设置
  await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(250)
  const S2 = JSON.parse(await run(win, SETTINGS_ROOT))
  check('ESC 返回第一级且保留分类', S2.activeLabel === 'LYRIC')
  await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(600)
  check('ESC 退出设置', !(await run(win, `!!document.querySelector('.p3__settings')`)))

  // 键盘进入 PLAYBACK，验证滑杆在第二级
  await run(win, `document.querySelectorAll('.p3__item')[5]?.click()`)
  await wait(350)
  await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`)
  await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`)
  await wait(350)
  const P = JSON.parse(await run(win, SETTINGS_DETAIL))
  check('键盘 Enter 进入 PLAYBACK', P.detail && P.badge === 'PLAYBACK' && P.rows === 5)
  await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`)
  await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`)
  await wait(250)
  const P2 = JSON.parse(await run(win, SETTINGS_DETAIL))
  check('第二级滑杆编辑启动音量', P2.activeLabel === 'START VOLUME' && P2.range)

  // 彩蛋开关也在二级菜单里
  await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(200)
  await run(win, `document.querySelectorAll('.p3__setting')[6]?.click()`)
  await wait(300)
  const SECRET = JSON.parse(await run(win, SETTINGS_DETAIL))
  check('彩蛋开关纳入二级菜单', SECRET.detail && SECRET.rows === 2 && SECRET.labels.join(',') === 'FORCE P3R,FORCE LIMBUS')
  await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(200)
  await run(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(200)

  console.log(failed ? `FAILED ${failed}` : 'ALL PASS')
  if (failed) process.exitCode = 1
  app.quit()
})
