import { getMusicUrl, getMusicUrlLegacy } from '../api/song'
import { useSettingsStore } from '../store/settingsStore'

export function sanitizeFileName(name) {
  return String(name)
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}

/** v1 常被风控，失败后回退旧接口 */
export async function resolveStreamUrl(songId, level) {
  try {
    const res = await getMusicUrl(songId, level)
    const url = res?.data?.[0]?.url
    if (url) return url
  } catch (err) {
    // 继续试旧接口
  }
  try {
    const legacy = await getMusicUrlLegacy(songId, level)
    return legacy?.data?.[0]?.url || null
  } catch (err) {
    return null
  }
}

export function buildFileName(song) {
  // 命名格式与分类方式都跟随设置（歌手 / 歌曲名 / 歌手 - 歌曲名 ...）
  const artist = (song.ar || song.artists || []).map((a) => a.name).join(',')
  const name = song.name || 'track'
  let base
  try {
    const settings = useSettingsStore()
    if (settings.namingFormat === 'name') base = name
    else if (settings.namingFormat === 'name-artist') base = `${name} - ${artist}`
    else base = `${artist} - ${name}`
  } catch (err) {
    base = `${name} - ${artist}`
  }
  return `${sanitizeFileName(base)}.mp3`
}

/** 下载文件在保存目录里的相对子目录（不分类 / 按歌手 / 按歌手\专辑） */
export function buildSubDir(song) {
  try {
    const settings = useSettingsStore()
    if (settings.folderMode === 'flat') return ''
    const artist = sanitizeFileName((song.ar || song.artists || [])[0]?.name || '未知歌手')
    if (settings.folderMode === 'artist') return artist
    const album = sanitizeFileName(song.al?.name || song.album?.name || '未知专辑')
    return `${artist}\\${album}`
  } catch (err) {
    return ''
  }
}
