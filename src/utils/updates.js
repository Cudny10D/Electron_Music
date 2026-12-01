/**
 * 版本比较 + GitHub Releases 查询。
 * 只在渲染层跑（有网络），主进程不参与。
 */

const API = 'https://api.github.com/repos/Cudny10D/Electron_Music/releases/latest'
const FALLBACK_URL = 'https://github.com/Cudny10D/Electron_Music/releases'

/**
 * 把任意写法的版本号拆成数字数组。
 * tag 可能被写成 `v1,0,4`、`v1.0.4-beta`、`release-1.0.4` 之类，
 * 所以直接抽所有数字段，比按点切分稳。
 */
export function parseVersion(v) {
  const nums = String(v || '').match(/\d+/g)
  return nums ? nums.map((n) => parseInt(n, 10)) : []
}

/** a > b 返回正数，相等返回 0 */
export function compareVersion(a, b) {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d
  }
  return 0
}

/** 统一成 `1.0.4` 这种点分形式；解析不出数字就原样返回 */
export function normalizeVersion(v) {
  const parts = parseVersion(v)
  return parts.length ? parts.join('.') : String(v || '').trim()
}

/** 从 release 的 name / tag_name 里挑一个像版本号的值 */
export function releaseVersion(release) {
  const candidates = [release?.name, release?.tag_name]
  for (const raw of candidates) {
    const parts = parseVersion(raw)
    // 至少三段（1.0.4），避免把 "v1" 这种当成版本
    if (parts.length >= 2) return parts.join('.')
  }
  return normalizeVersion(release?.tag_name || release?.name || '')
}

const ATOM = 'https://github.com/Cudny10D/Electron_Music/releases.atom'

/**
 * GitHub API 有速率限制（未认证 60 次/小时，反复启动检查很容易撞上 403）。
 * 这里退到 releases.atom —— 没有限流，能拿到版本号与链接，只是没有 assets。
 */
async function fetchLatestFromAtom() {
  const res = await fetch(ATOM, { cache: 'no-store' })
  if (!res.ok) throw new Error('atom HTTP ' + res.status)
  const xml = await res.text()
  const entry = xml.split('<entry>')[1] || ''
  const title = (entry.match(/<title>([^<]+)<\/title>/) || [])[1] || ''
  const link = (entry.match(/<link[^>]+href="([^"]+)"/) || [])[1] || FALLBACK_URL
  return {
    version: normalizeVersion(title),
    url: link,
    name: title,
    body: '',
    publishedAt: '',
    assets: [],
    viaAtom: true
  }
}

/** 取最新 release；API 失败时退到 atom feed */
export async function fetchLatestRelease() {
  try {
    return await fetchLatestFromApi()
  } catch (err) {
    return fetchLatestFromAtom()
  }
}

/** 只走 API（需要 assets 下载安装包时用） */
export async function fetchLatestFromApi() {
  const res = await fetch(API, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store'
  })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  const data = await res.json()
  return {
    version: releaseVersion(data),
    url: data.html_url || FALLBACK_URL,
    name: String(data.name || data.tag_name || '').trim(),
    body: String(data.body || '').trim(),
    publishedAt: data.published_at || '',
    assets: data.assets || []
  }
}

/**
 * 按版本号取某个 release（更新后展示该版本说明时用）。
 * 找不到匹配的 tag 就退回 latest。
 */
export async function fetchReleaseFor(version) {
  const want = normalizeVersion(version)
  try {
    const res = await fetch(API.replace('/latest', '?per_page=20'), {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store'
    })
    if (res.ok) {
      const list = await res.json()
      const hit = (Array.isArray(list) ? list : []).find(
        (r) => releaseVersion(r) === want
      )
      if (hit) {
        return {
          version: want,
          url: hit.html_url || FALLBACK_URL,
          name: String(hit.name || hit.tag_name || '').trim(),
          body: String(hit.body || '').trim(),
          publishedAt: hit.published_at || '',
          assets: hit.assets || []
        }
      }
    }
  } catch (err) {
    // 落到 latest
  }
  return fetchLatestRelease()
}

/**
 * 从 release 的 assets 里挑出 Windows 安装包。
 * 优先 Setup（NSIS 安装版），没有就退到便携版，再没有返回 null。
 */
export function pickInstallerAsset(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : []
  // 名字里可能用点分隔（Electron.Music.Setup.1.0.4.exe），也可能被重命名过，
  // 所以只按扩展名和关键词判断
  const exe = assets.filter((a) => /\.(exe|msi)$/i.test(a.name || ''))
  if (!exe.length) return null
  const setup = exe.find((a) => /setup|installer/i.test(a.name))
  const picked = setup || exe.find((a) => !/portable/i.test(a.name)) || exe[0]
  return {
    name: picked.name,
    url: picked.browser_download_url || picked.url,
    size: picked.size || 0
  }
}

/**
 * 从 release 正文里摘出「本版本」小节，用于更新后的更新说明浮屏。
 * 找不到小节就返回整段（截断）。
 */
export function sectionForVersion(body, version) {
  const text = String(body || '')
  const v = normalizeVersion(version)
  if (!text) return ''
  const escaped = v.replace(/\./g, '\\.')
  const re = new RegExp(`^#{1,3}\\s*\\[?v?${escaped}\\]?[^\\n]*$`, 'm')
  const m = text.match(re)
  if (!m) return text.slice(0, 1200)
  const start = m.index + m[0].length
  const rest = text.slice(start)
  const next = rest.search(/^#{2,3}\s/m)
  return (next === -1 ? rest : rest.slice(0, next)).trim().slice(0, 1200)
}
