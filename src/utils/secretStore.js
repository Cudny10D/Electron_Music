/**
 * 登录态（cookie）的本地加密存储。
 *
 * 为什么要单独一层：cookie 直接写 localStorage 是明文，任何同机脚本 / 打包后翻
 * 应用数据目录都能读到 MUSIC_U。这里把值加密后再落盘，读取时解密。
 *
 * 两套实现：
 *  - Electron：走主进程的 safeStorage（Windows 上是 DPAPI），密钥由系统托管，
 *    磁盘上拿到密文也解不开 —— 这是真正的加密。
 *  - 浏览器（npm run dev 直开 5273）：没有 safeStorage，退回 Web Crypto AES-GCM，
 *    密钥随机生成后存在 localStorage。这只算混淆，不是强安全，但足以避免明文
 *    明文直接暴露在 DevTools 的 Application 面板里。
 *
 * 由于 Web Crypto 与 IPC 都是异步的，启动时先 initSecretStore() 把所有密文解密
 * 进内存缓存，之后业务代码用同步的 secretGet/secretSet 即可。
 */

const PREFIX = 'enc:v1:'
const KEY_STORAGE = 'electron-music:secret-key'
const native = typeof window !== 'undefined' ? window.windowApi : null

/** 解密后的明文缓存：storageKey -> 明文 */
const cache = new Map()
/** 未解密成功或尚未初始化时，原样读到的密文 */
const rawCache = new Map()

let ready = false
let webKey = null

function toBase64(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i])
  return btoa(s)
}

function fromBase64(str) {
  const bin = atob(str)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
  return out
}

async function getWebKey() {
  if (webKey) return webKey
  let raw = localStorage.getItem(KEY_STORAGE)
  if (!raw) {
    const bytes = crypto.getRandomValues(new Uint8Array(32))
    raw = toBase64(bytes)
    localStorage.setItem(KEY_STORAGE, raw)
  }
  webKey = await crypto.subtle.importKey('raw', fromBase64(raw), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt'
  ])
  return webKey
}

async function encryptWeb(plain) {
  const key = await getWebKey()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const buf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plain)
  )
  return `${PREFIX}w:${toBase64(iv)}:${toBase64(new Uint8Array(buf))}`
}

async function decryptWeb(payload) {
  const [, , ivB64, dataB64] = payload.split(':')
  const key = await getWebKey()
  const buf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(ivB64) },
    key,
    fromBase64(dataB64)
  )
  return new TextDecoder().decode(buf)
}

async function encryptValue(plain) {
  const text = String(plain)
  // 优先用主进程 safeStorage（DPAPI），失败再退回 Web Crypto
  if (native && typeof native.secretEncrypt === 'function') {
    try {
      const out = await native.secretEncrypt(text)
      if (out) return `${PREFIX}n:${out}`
    } catch (err) {
      // 落到下面的 Web Crypto
    }
  }
  return encryptWeb(text)
}

async function decryptValue(payload) {
  if (!payload.startsWith(PREFIX)) return payload
  const body = payload.slice(PREFIX.length)
  if (body.startsWith('n:')) {
    if (native && typeof native.secretDecrypt === 'function') {
      const out = await native.secretDecrypt(body.slice(2))
      if (out != null) return out
    }
    return ''
  }
  if (body.startsWith('w:')) {
    try {
      return await decryptWeb(body)
    } catch (err) {
      return ''
    }
  }
  return ''
}

/** 启动时调用一次：把 localStorage 里所有 enc: 值解密进内存 */
export async function initSecretStore() {
  if (ready) return
  ready = true
  const jobs = []
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i)
    if (!key) continue
    const value = localStorage.getItem(key)
    if (typeof value !== 'string' || !value.startsWith(PREFIX)) continue
    rawCache.set(key, value)
    jobs.push(
      decryptValue(value).then((plain) => {
        if (plain) cache.set(key, plain)
      })
    )
  }
  await Promise.all(jobs)
}

export function secretGet(key) {
  if (cache.has(key)) return cache.get(key)
  const raw = localStorage.getItem(key)
  if (!raw) return null
  // 还没加密的历史数据：原样返回，并顺手升级成密文
  if (!raw.startsWith(PREFIX)) {
    secretSet(key, raw)
    return raw
  }
  return null
}

export function secretSet(key, value) {
  if (value == null || value === '') {
    cache.delete(key)
    rawCache.delete(key)
    localStorage.removeItem(key)
    return
  }
  const text = String(value)
  cache.set(key, text)
  // 先写占位，避免加密完成前读到旧值
  localStorage.removeItem(key)
  encryptValue(text)
    .then((payload) => localStorage.setItem(key, payload))
    .catch(() => localStorage.setItem(key, text))
}

export function secretRemove(key) {
  cache.delete(key)
  rawCache.delete(key)
  localStorage.removeItem(key)
}
