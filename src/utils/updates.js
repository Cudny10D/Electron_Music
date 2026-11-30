/**
 * 版本比较 + GitHub Releases 查询。
 * 只在渲染层跑（有网络），主进程不参与。
 */

const API = 'https://api.github.com/repos/Cudny10D/Electron_Music/releases/latest'
const FALLBACK_URL = 'https://github.com/Cudny10D/Electron_Music/releases'

/** a > b 返回正数，相等返回 0 */
export function compareVersion(a, b) {
  const pa = String(a || '')
    .replace(/^v/i, '')
    .split(/[.\-+]/)
    .map((n) => parseInt(n, 10) || 0)
  const pb = String(b || '')
    .replace(/^v/i, '')
    .split(/[.\-+]/)
    .map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d
  }
  return 0
}

export function normalizeVersion(v) {
  return String(v || '').replace(/^v/i, '').trim()
}

/** 取最新 release；失败抛错，调用方自己决定要不要提示 */
export async function fetchLatestRelease() {
  const res = await fetch(API, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store'
  })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  const data = await res.json()
  return {
    version: normalizeVersion(data.tag_name || data.name),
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
        (r) => normalizeVersion(r.tag_name) === want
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
  const exe = assets.filter((a) => /\.exe$/i.test(a.name || ''))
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
