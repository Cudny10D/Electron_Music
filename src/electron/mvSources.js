const axios = require('axios')
const fs = require('fs')
const path = require('path')
const { pathToFileURL, fileURLToPath } = require('url')

const BILI_HEADERS = {
  Referer: 'https://www.bilibili.com/',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/106 Safari/537.36'
}

function withCookie(cookie, extra = {}) {
  const headers = { ...BILI_HEADERS, ...extra }
  if (cookie) headers.Cookie = cookie
  return headers
}

const QUALITY_LABELS = {
  16: '360P',
  32: '480P',
  64: '720P',
  80: '1080P',
  112: '1080P+',
  116: '1080P60',
  120: '4K'
}

function extractBvid(value) {
  const found = String(value || '').match(/bv([0-9A-Za-z]{10})/i)
  return found ? `BV${found[1]}` : ''
}

async function resolveShortLink(input) {
  let url = String(input || '').trim()
  if (!url) return ''
  if (!/^https?:/i.test(url)) url = `https://${url}`
  try {
    const res = await axios.get(url, {
      headers: BILI_HEADERS,
      timeout: 15000,
      maxRedirects: 6,
      validateStatus: () => true
    })
    const finalUrl = res?.request?.res?.responseUrl || res?.request?.responseURL || ''
    const fromUrl = extractBvid(finalUrl)
    if (fromUrl) return fromUrl
    return extractBvid(typeof res?.data === 'string' ? res.data : '')
  } catch (_) {
    return ''
  }
}

function pickBestVideo(list) {
  const videos = Array.isArray(list) ? list : []
  if (!videos.length) return null
  // Chromium 106 最稳的是 H.264 (codecid 7)，优先取它，其次才考虑其他编码
  const avc = videos.filter((v) => Number(v.codecid) === 7)
  const pool = avc.length ? avc : videos
  return [...pool].sort((a, b) => Number(b.id || 0) - Number(a.id || 0))[0] || null
}

async function downloadToFile(url, file, onProgress, cookie = '') {
  const tmp = `${file}.part`
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const res = await axios.get(url, {
      responseType: 'stream',
      timeout: 180000,
      maxRedirects: 6,
      headers: withCookie(cookie)
    })
    const total = Number(res.headers['content-length']) || 0
    let loaded = 0
    let last = 0
    const writer = fs.createWriteStream(tmp)
    res.data.on('data', (chunk) => {
      loaded += chunk.length
      const now = Date.now()
      if (now - last > 180) {
        last = now
        onProgress?.({ loaded, total, percent: total ? Math.min(100, Math.round((loaded / total) * 100)) : 0 })
      }
    })
    res.data.pipe(writer)
    await new Promise((resolve, reject) => {
      writer.on('close', resolve)
      writer.on('error', reject)
      res.data.on('error', reject)
    })
    if (!fs.existsSync(tmp) || fs.statSync(tmp).size < 1024) throw new Error('下载内容为空')
    fs.renameSync(tmp, file)
    onProgress?.({ loaded, total: total || loaded, percent: 100 })
  } catch (err) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp) } catch (_) {}
    throw err
  }
}

/**
 * 解析用户输入的 BV 号 / 视频链接，下载 B 站 480P（免登录可用）的纯视频流到 userData/mv-cache。
 * 返回本地 file:// 地址；背景视频静音并与歌曲进度同步。
 */
async function resolveBilibili(input, { cacheDir, onProgress, cookie = '' } = {}) {
  let bvid = extractBvid(input)
  if (!bvid) bvid = await resolveShortLink(input)
  if (!bvid) {
    return { ok: false, error: '没有识别到 BV 号，请粘贴 B 站视频链接或 BV 号' }
  }
  try {
    const reqHeaders = withCookie(cookie)
    const view = await axios.get('https://api.bilibili.com/x/web-interface/view', {
      params: { bvid },
      headers: reqHeaders,
      timeout: 15000
    })
    if (Number(view.data?.code) !== 0 || !view.data?.data) {
      return { ok: false, error: view.data?.message || '获取 B 站视频信息失败' }
    }
    const info = view.data.data
    const page = Array.isArray(info.pages) && info.pages.length ? info.pages[0] : null
    const cid = page?.cid || info.cid
    if (!cid) return { ok: false, error: 'B 站视频没有可播放的分 P 信息' }

    const play = await axios.get('https://api.bilibili.com/x/player/playurl', {
      // 有登录 Cookie 时请求 1080P；未登录退回 480P，最终取响应里可用的最高 H.264
      params: { bvid, cid, qn: cookie ? 80 : 32, fnval: cookie ? 4048 : 16, fourk: 1 },
      headers: reqHeaders,
      timeout: 15000
    })
    if (Number(play.data?.code) !== 0) {
      return { ok: false, error: play.data?.message || '获取 B 站播放地址失败' }
    }
    const best = pickBestVideo(play.data?.data?.dash?.video)
    if (!best?.baseUrl) {
      return { ok: false, error: '该 B 站视频没有可用的纯视频流' }
    }

    const quality = Number(best.id) || 32
    const dir = cacheDir || path.join(process.cwd(), 'mv-cache')
    const file = path.join(dir, `${bvid}_${cid}_${quality}.mp4`)
    if (fs.existsSync(file) && fs.statSync(file).size > 1024) {
      onProgress?.({ loaded: 1, total: 1, percent: 100 })
      return {
        ok: true,
        bvid,
        cid,
        quality,
        qualityLabel: QUALITY_LABELS[quality] || `${quality}P`,
        title: info.title || '',
        artist: info.owner?.name || '',
        duration: Number(info.duration) || 0,
        pages: (info.pages || []).map((p) => ({ page: p.page, cid: p.cid, part: p.part, duration: p.duration })),
        path: file,
        url: pathToFileURL(file).toString(),
        cached: true
      }
    }

    onProgress?.({ loaded: 0, total: 0, percent: 0 })
    let lastError = null
    const candidates = [best.baseUrl, ...(Array.isArray(best.backupUrl) ? best.backupUrl : [])].filter(Boolean)
    for (const url of candidates) {
      try {
        await downloadToFile(url, file, onProgress, cookie)
        lastError = null
        break
      } catch (err) {
        lastError = err
      }
    }
    if (lastError) return { ok: false, error: `B 站视频缓存失败：${lastError.message || lastError}` }

    return {
      ok: true,
      bvid,
      cid,
      quality,
      qualityLabel: QUALITY_LABELS[quality] || `${quality}P`,
      title: info.title || '',
      artist: info.owner?.name || '',
      duration: Number(info.duration) || 0,
      pages: (info.pages || []).map((p) => ({ page: p.page, cid: p.cid, part: p.part, duration: p.duration })),
      path: file,
      url: pathToFileURL(file).toString(),
      cached: false
    }
  } catch (err) {
    return { ok: false, error: err?.message || 'B 站视频解析失败' }
  }
}


/**
 * 自动识别用户粘贴的一行内容：
 *  - Windows 盘符路径 / UNC 路径 / file:// URL -> 本地视频
 *  - http(s) 链接 -> 网络视频；其中 B 站域名 / BV 号 / b23.tv 归为 bilibili
 *  - 没写协议的 B 站链接或普通域名链接会自动补 https://
 */
function resolveVideoSource(input) {
  const raw = String(input ?? '').trim().replace(/^["']|["']$/g, '').trim()
  if (!raw) return { ok: false, error: '请输入视频链接或本地视频路径' }

  const isFileUrl = /^file:\/\//i.test(raw)
  const isWinPath = /^[a-zA-Z]:[\\/]/.test(raw) || /^\\\\/.test(raw)

  if (isFileUrl || isWinPath) {
    let filePath = raw
    if (isFileUrl) {
      try { filePath = fileURLToPath(raw) } catch (_) { return { ok: false, error: 'file:// 路径格式不正确' } }
    }
    if (!fs.existsSync(filePath)) return { ok: false, error: `本地视频不存在：${filePath}` }
    try {
      if (!fs.statSync(filePath).isFile()) return { ok: false, error: `这不是一个文件：${filePath}` }
    } catch (_) {
      return { ok: false, error: `无法读取本地视频：${filePath}` }
    }
    return { ok: true, type: 'local', path: filePath, url: pathToFileURL(filePath).toString(), name: path.basename(filePath) }
  }

  const hasScheme = /^https?:\/\//i.test(raw)
  const isBili = /(?:bv[0-9a-z]{10})|(?:bilibili\.com)|(?:b23\.tv)|(?:bili2233\.cn)/i.test(raw)
  const toName = (url) => {
    try {
      const u = new URL(url)
      return decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '') || u.hostname || '网络视频'
    } catch (_) {
      return '网络视频'
    }
  }

  if (hasScheme) {
    if (isBili) return { ok: true, type: 'bilibili', url: raw }
    return { ok: true, type: 'network', url: raw, name: toName(raw) }
  }
  if (isBili) {
    const url = /^BV[0-9A-Za-z]{10}$/i.test(raw) ? raw : `https://${raw.replace(/^\/\//, '')}`
    return { ok: true, type: 'bilibili', url }
  }
  if (/^[\w.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(raw)) {
    const url = `https://${raw}`
    return { ok: true, type: /bilibili|b23\.tv/i.test(raw) ? 'bilibili' : 'network', url, name: toName(url) }
  }
  return { ok: false, error: '无法识别：需要 http(s) 链接或已存在的本地视频路径' }
}

/** 生成 Bilibili 登录二维码（现代 passport API；扫码交给手机 Bilibili） */
async function createBiliQr() {
  try {
    const res = await axios.get('https://passport.bilibili.com/x/passport-login/web/qrcode/generate', {
      params: { source: 'main-fe-header' },
      headers: BILI_HEADERS,
      timeout: 15000
    })
    const d = res.data?.data
    if (Number(res.data?.code) !== 0 || !d?.qrcode_key) {
      return { ok: false, error: res.data?.message || '生成 B 站登录二维码失败' }
    }
    return { ok: true, key: d.qrcode_key, url: d.url }
  } catch (err) {
    return { ok: false, error: err?.message || '生成 B 站登录二维码失败' }
  }
}

function buildCookieFromLogin(finalUrl, setCookies) {
  const found = {}
  const text = String(finalUrl || '')
  const wanted = ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid', 'buvid3', 'buvid4']
  for (const name of wanted) {
    const m = text.match(new RegExp(`[?&]${name}=([^&]*)`))
    if (m && m[1]) found[name] = m[1]
  }
  const cookies = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : []
  for (const item of cookies) {
    const first = String(item).split(';')[0]
    const i = first.indexOf('=')
    if (i > 0) {
      const name = first.slice(0, i).trim()
      if (wanted.includes(name)) found[name] = first.slice(i + 1).trim()
    }
  }
  return wanted.filter((n) => found[n]).map((n) => `${n}=${found[n]}`).join('; ')
}

/** 轮询二维码状态；成功后拿 Cookie 并查询账号信息 */
async function pollBiliQr(qrcodeKey) {
  if (!qrcodeKey) return { ok: false, error: '缺少二维码 key，请刷新二维码' }
  try {
    const res = await axios.get('https://passport.bilibili.com/x/passport-login/web/qrcode/poll', {
      params: { qrcode_key: qrcodeKey, source: 'main-fe-header' },
      headers: BILI_HEADERS,
      timeout: 15000
    })
    if (Number(res.data?.code) !== 0) {
      return { ok: false, error: res.data?.message || '查询 B 站登录状态失败' }
    }
    const d = res.data?.data || {}
    const status = Number(d.code) || 0
    if (status !== 0) return { ok: true, status, message: d.message || '' }
    const cookie = buildCookieFromLogin(d.url, res.headers['set-cookie'])
    if (!cookie) return { ok: false, error: '登录成功但未取得 B 站凭证，请重试' }
    let user = null
    try {
      const nav = await axios.get('https://api.bilibili.com/x/web-interface/nav', {
        headers: withCookie(cookie),
        timeout: 15000
      })
      if (Number(nav.data?.code) === 0 && nav.data?.data?.isLogin) {
        const u = nav.data.data
        user = { mid: u.mid, uname: u.uname, face: u.face, vipStatus: !!u.vipStatus }
      }
    } catch (_) {}
    return { ok: true, status: 0, cookie, user }
  } catch (err) {
    return { ok: false, error: err?.message || '查询 B 站登录状态失败' }
  }
}

module.exports = { resolveBilibili, resolveVideoSource, createBiliQr, pollBiliQr }
