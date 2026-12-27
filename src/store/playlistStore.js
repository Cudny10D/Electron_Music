import { defineStore } from 'pinia'
import { getUserPlaylist } from '../api/user'
import { useUserStore } from './userStore'

const CACHE_TTL = 60 * 1000
let loadSeq = 0

/**
 * 用户歌单（创建 + 收藏）的唯一数据源。
 * 侧栏直接读这里的 items；任何地方新建 / 编辑歌单后调用 invalidate()，
 * 侧栏就会自动刷新，不再各自缓存一份、互不通知。
 */
export const usePlaylistStore = defineStore('playlistStore', {
  state: () => ({
    items: [],
    uid: null,
    loadedAt: 0,
    loading: false
  }),
  actions: {
    async load(force = false) {
      const user = useUserStore()
      if (!user.loggedIn || !user.user?.userId) {
        loadSeq++
        this.items = []
        this.uid = null
        this.loadedAt = 0
        this.loading = false
        return
      }
      const uid = user.user.userId
      // 60 秒内复用缓存：横竖版来回切、重新挂载侧栏都不重复请求
      if (!force && this.uid === uid && Date.now() - this.loadedAt < CACHE_TTL) return

      const seq = ++loadSeq
      this.loading = true
      try {
        const res = await getUserPlaylist({ uid, limit: 1000 })
        if (seq !== loadSeq) return
        this.items = (res?.playlist || []).map((p) => ({
          id: p.id,
          name: p.name,
          cover: p.coverImgUrl,
          creatorId: p.creator?.userId,
          specialType: p.specialType
        }))
        this.uid = uid
        this.loadedAt = Date.now()
      } catch (err) {
        if (seq !== loadSeq) return
        // 请求失败时保留已有列表，避免侧栏歌单瞬间清空
        if (this.uid !== uid) this.items = []
      } finally {
        if (seq === loadSeq) this.loading = false
      }
    },

    /** 新建成功后先本地插入一条，避免接口列表有延迟时侧栏短暂看不到新歌单 */
    rememberCreated(playlist, fallbackName = '') {
      const id = playlist?.id
      if (!id) return
      if (this.items.some((p) => String(p.id) === String(id))) return
      const user = useUserStore()
      this.items = [
        {
          id,
          name: playlist.name || fallbackName || '新建歌单',
          cover: playlist.coverImgUrl || '',
          creatorId: playlist.creator?.userId || user.user?.userId,
          specialType: 0
        },
        ...this.items
      ]
    },

    /** 新建 / 改名 / 删除歌单后调用：绕过缓存立刻重新拉取 */
    invalidate() {
      this.loadedAt = 0
      return this.load(true)
    }
  }
})
