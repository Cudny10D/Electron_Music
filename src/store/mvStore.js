import { defineStore } from 'pinia'

const keyOf = (songId) => String(songId ?? '')

/** 应用内 MV：open/ id 是点击 MV 后打开的浮屏选源器；
 *  backgrounds 按歌曲 id 保存选中的背景视频与同步设置，切断全屏后仍可按歌恢复。 */
export const useMvStore = defineStore('mvStore', {
  state: () => ({
    open: false,
    id: null,
    name: '',
    backgrounds: {}
  }),
  actions: {
    openMv(payload) {
      if (payload === false) return false
      const isObj = payload && typeof payload === 'object'
      this.id = isObj ? payload.id || null : payload || null
      this.name = isObj ? payload.name || '' : ''
      this.open = true
      return true
    },
    closeMv() {
      this.open = false
      this.id = null
      this.name = ''
    },
    setBackground(songId, data) {
      const key = keyOf(songId)
      if (!key || !data?.url) return false
      const offset = Number(data.offset)
      this.backgrounds = {
        ...this.backgrounds,
        [key]: {
          ...data,
          offset: Number.isFinite(offset) ? Math.max(0, offset) : 0
        }
      }
      return true
    },
    clearBackground(songId) {
      const key = keyOf(songId)
      if (!key) return
      const next = { ...this.backgrounds }
      delete next[key]
      this.backgrounds = next
    },
    clearAllBackgrounds() {
      this.backgrounds = {}
    }
  }
})
