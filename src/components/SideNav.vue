<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { usePlayerStore } from '../store/playerStore'
import { useUserStore } from '../store/userStore'
import { useDownloadStore } from '../store/downloadStore'
import { getUserPlaylist } from '../api/user'
import Icon from './Icon.vue'
import PlaylistManager from './PlaylistManager.vue'
import brandIcon from '../assets/icon/icon-512.png'
import pkg from '../../package.json'

const route = useRoute()
const router = useRouter()
const player = usePlayerStore()
const user = useUserStore()
const downloads = useDownloadStore()
const version = pkg.version

/** 主导航：和横板的「品牌 + 横向导航」区分开，这里只放发现入口 */
const PRIMARY = [
  { id: 'home', label: '推荐', icon: 'disc', to: '/' },
  { id: 'daily', label: '每日推荐', icon: 'music', to: '/daily' },
  { id: 'search', label: '搜索', icon: 'search', to: '/search' }
]

/** 「我的」分组：侧栏版每个条目都是独立页面（见 router / LibraryView） */
const MINE = [
  { id: 'likes', label: '我喜欢的音乐', icon: 'heart', to: '/likes' },
  { id: 'recent', label: '最近播放', icon: 'clock', to: '/recent' },
  { id: 'collection', label: '我的收藏', icon: 'star', to: '/collection' },
  { id: 'downloads', label: '下载管理', icon: 'download', to: '/downloads' },
  { id: 'local', label: '本地音乐', icon: 'folder', to: '/local' },
  { id: 'cloud', label: '我的音乐网盘', icon: 'cloud', to: '/cloud' }
]

const playlists = ref([])
const loading = ref(false)
const myOpen = ref(true)
const createdOpen = ref(true)
const collectedOpen = ref(true)
const createOpen = ref(false)

// 切到横板再切回来时 SideNav 会重建；60 秒内直接复用上次的 /user/playlist，
// 避免每次切布局都重新请求 40 个歌单。
const PLAYLIST_CACHE_TTL = 60 * 1000
let playlistCache = { uid: null, at: 0, list: [] }

const created = computed(() =>
  playlists.value.filter((p) => p.creatorId === user.user?.userId && p.specialType !== 5)
)
const collected = computed(() =>
  playlists.value.filter((p) => p.creatorId !== user.user?.userId)
)

async function loadPlaylists(force = false) {
  if (!user.loggedIn || !user.user?.userId) {
    playlists.value = []
    playlistCache = { uid: null, at: 0, list: [] }
    return
  }
  const uid = user.user.userId
  if (
    !force &&
    playlistCache.uid === uid &&
    Date.now() - playlistCache.at < PLAYLIST_CACHE_TTL
  ) {
    playlists.value = playlistCache.list
    return
  }
  loading.value = true
  try {
    const res = await getUserPlaylist({ uid, limit: 40 })
    const list = (res?.playlist || []).map((p) => ({
      id: p.id,
      name: p.name,
      cover: p.coverImgUrl,
      creatorId: p.creator?.userId,
      specialType: p.specialType
    }))
    playlists.value = list
    playlistCache = { uid, at: Date.now(), list }
  } catch (err) {
    playlists.value = []
  } finally {
    loading.value = false
  }
}

function isActive(id) {
  if (id === 'home') return route.name === 'home'
  if (id === 'daily') return route.name === 'daily'
  if (id === 'search') return route.name === 'search'
  if (id === 'likes') return route.name === 'likes'
  if (id === 'cloud') return route.name === 'cloud'
  // 侧栏专属页：/recent /collection /downloads /local
  return route.name === id
}

function isPlaylistActive(id) {
  return route.name === 'playlist' && String(route.params.id) === String(id)
}

function openPlaylist(id) {
  router.push({ name: 'playlist', params: { id } })
}

function onPlaylistSaved() {
  createOpen.value = false
  loadPlaylists(true)
}

const hasPendingDownloads = computed(() => downloads.pendingCount > 0)

onMounted(loadPlaylists)
watch(() => user.loggedIn, () => loadPlaylists(true))
</script>

<template>
  <aside class="side">
    <!-- 左上角品牌：与横板同一套字标（hb-wordmark），修掉旧版 512 方图缩成一条线的 bug -->
    <button class="side__brand" title="回到推荐" @click="router.push('/')">
      <img class="side__icon" :src="brandIcon" alt="" />
      <span class="side__wordmark hb-wordmark" role="img" aria-label="Electron" />
      <span class="side__sub hb-mono">MUSIC</span>
    </button>

    <div class="side__scroll hb-scroll">
      <nav class="side__nav">
        <button
          v-for="item in PRIMARY"
          :key="item.id"
          class="side__item"
          :class="{ 'is-active': isActive(item.id) }"
          @click="router.push(item.to)"
        >
          <Icon :name="item.icon" :size="15" />
          <span class="side__label">{{ item.label }}</span>
        </button>
      </nav>

      <section class="side__group">
        <header class="side__cap">
          <span class="hb-mono">我的</span>
          <span class="side__cap-line" />
          <button
            class="side__fold side__fold--chevron"
            :class="{ 'is-open': myOpen }"
            :title="myOpen ? '收起' : '展开'"
            @click="myOpen = !myOpen"
          >
            <Icon name="chevron-down" :size="11" />
          </button>
        </header>

        <Transition name="collapse">
          <div
            v-if="myOpen"
            class="side__list"
            :style="{ '--list-max': `${MINE.length * 33}px` }"
          >
            <button
              v-for="(item, index) in MINE"
              :key="item.id"
              class="side__item side__item--sub side__row-in"
              :style="{ '--i': index }"
              :class="{ 'is-active': isActive(item.id) }"
              @click="router.push(item.to)"
            >
              <span class="side__item-icon">
                <Icon :name="item.icon" :size="14" />
                <span v-if="item.id === 'downloads' && hasPendingDownloads" class="side__badge" />
              </span>
              <span class="side__label">{{ item.label }}</span>
              <span v-if="item.id === 'likes' && user.likelist.length" class="side__num hb-mono">
                {{ user.likelist.length }}
              </span>
            </button>
          </div>
        </Transition>
      </section>

      <section v-if="created.length" class="side__group">
        <header class="side__cap">
          <span class="hb-mono">创建的歌单</span>
          <span class="side__cap-count hb-mono">{{ created.length }}</span>
          <span class="side__cap-line" />
          <button class="side__fold" title="新建歌单" @click="createOpen = true">
            <Icon name="plus" :size="11" />
          </button>
          <button
            class="side__fold side__fold--chevron"
            :class="{ 'is-open': createdOpen }"
            :title="createdOpen ? '收起' : '展开'"
            @click="createdOpen = !createdOpen"
          >
            <Icon name="chevron-down" :size="11" />
          </button>
        </header>

        <Transition name="collapse">
          <div
            v-if="createdOpen"
            class="side__list"
            :style="{ '--list-max': `${created.length * 28}px` }"
          >
            <button
              v-for="(p, index) in created"
              :key="p.id"
              class="side__item side__item--tight side__item--playlist side__row-in"
              :style="{ '--i': index }"
              :class="{ 'is-active': isPlaylistActive(p.id) }"
              :title="p.name"
              @click="openPlaylist(p.id)"
            >
              <span class="side__dot" />
              <span class="side__label side__ellipsis">{{ p.name }}</span>
            </button>
          </div>
        </Transition>
      </section>

      <section v-if="collected.length" class="side__group">
        <header class="side__cap">
          <span class="hb-mono">收藏的歌单</span>
          <span class="side__cap-count hb-mono">{{ collected.length }}</span>
          <span class="side__cap-line" />
          <button
            class="side__fold side__fold--chevron"
            :class="{ 'is-open': collectedOpen }"
            :title="collectedOpen ? '收起' : '展开'"
            @click="collectedOpen = !collectedOpen"
          >
            <Icon name="chevron-down" :size="11" />
          </button>
        </header>

        <Transition name="collapse">
          <div
            v-if="collectedOpen"
            class="side__list"
            :style="{ '--list-max': `${collected.length * 28}px` }"
          >
            <button
              v-for="(p, index) in collected"
              :key="p.id"
              class="side__item side__item--tight side__item--playlist side__row-in"
              :style="{ '--i': index }"
              :class="{ 'is-active': isPlaylistActive(p.id) }"
              :title="p.name"
              @click="openPlaylist(p.id)"
            >
              <span class="side__dot" />
              <span class="side__label side__ellipsis">{{ p.name }}</span>
            </button>
          </div>
        </Transition>
      </section>

      <p v-if="loading" class="side__hint hb-mono">LOADING LIBRARY…</p>
    </div>

    <div class="side__foot">
      <button class="side__item side__item--sub" @click="router.push('/settings')">
        <Icon name="settings" :size="14" />
        <span class="side__label">设置</span>
      </button>
      <p class="side__hint hb-mono">
        {{ player.currentSong ? 'PLAYING' : 'IDLE' }} · V{{ version }}
      </p>
    </div>

    <Transition name="dlg">
      <PlaylistManager v-if="createOpen" mode="create" @close="createOpen = false" @saved="onPlaylistSaved" />
    </Transition>
  </aside>
</template>

<style scoped lang="scss">
.side {
  width: 232px;
  flex: none;
  display: flex;
  flex-direction: column;
  padding: 0 0 14px;
  border-right: 1px solid var(--line);
  background: var(--surface);
  overflow: hidden;
  animation: side-panel-in 0.36s cubic-bezier(0.16, 1, 0.3, 1) both;
}

@keyframes side-panel-in {
  from {
    opacity: 0;
    transform: translateX(-12px);
    filter: blur(4px);
  }
  to {
    opacity: 1;
    transform: none;
    filter: blur(0);
  }
}

/* 品牌与底部设置固定，中间的导航 / 歌单区独立滚动（列表再长也压不到设置） */
.side__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding-bottom: 4px;
}

/* 品牌：参考横板左上角，同一张 ELECTRON 字标 + MUSIC 小字；图标用应用图标 */
.side__brand {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 20px 16px 16px;
  border-bottom: 1px solid var(--line-soft);
  text-align: left;
  color: var(--ink);
  cursor: pointer;
  flex: none;
  transition: background 0.2s var(--ease);

  &:hover {
    background: var(--hover-surface);

    .side__wordmark {
      opacity: 1;
      transform: translateX(2px);
    }

    .side__icon {
      transform: rotate(-5deg) scale(1.06);
    }
  }
}

.side__icon {
  width: 27px;
  height: 27px;
  flex: none;
  object-fit: contain;
  transition: transform 0.32s cubic-bezier(0.16, 1, 0.3, 1);
}

.side__wordmark {
  height: 14px;
  opacity: 0.92;
  transition: opacity 0.2s var(--ease), transform 0.28s var(--ease);
}

.side__sub {
  color: var(--faint);
  font-size: 8px;
  letter-spacing: 0.16em;
  transform: translateY(1px);
}

.side__nav {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 12px 10px 4px;
  flex: none;
  animation: side-group-in 0.4s var(--ease) both;
}

.side__group {
  display: flex;
  flex-direction: column;
  padding: 6px 10px 0;
  flex: none;
  animation: side-group-in 0.4s var(--ease) both;
}

.side__group:nth-of-type(1) {
  animation-delay: 0.04s;
}

.side__group:nth-of-type(2) {
  animation-delay: 0.08s;
}

.side__group:nth-of-type(3) {
  animation-delay: 0.12s;
}

@keyframes side-group-in {
  from {
    opacity: 0;
    transform: translateX(-8px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.side__cap {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 8px 6px;
  min-height: 30px;
}

.side__cap .hb-mono {
  font-size: 9px;
  letter-spacing: 0.16em;
  color: var(--faint);
}

.side__cap-count {
  color: var(--faint);
  font-size: 8px;
  opacity: 0.85;
}

.side__cap-line {
  flex: 1;
  height: 1px;
  background: var(--line-soft);
  margin: 0 2px;
}

.side__fold {
  width: 18px;
  height: 18px;
  display: grid;
  place-items: center;
  flex: none;
  color: var(--faint);
  transition: color 0.14s, background 0.14s, transform 0.14s;

  &:hover {
    color: var(--ink);
    background: var(--hover);
  }

  &:active {
    transform: scale(0.9);
  }
}

/* 折叠箭头：只换旋转，不换图标，展开/收起有连续动画 */
.side__fold--chevron .hb-icon {
  transition: transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
}

.side__fold--chevron.is-open .hb-icon {
  transform: rotate(180deg);
}

.side__list {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

/* 列表展开 / 收起：高度 + 透明度 + 轻微位移 */
.collapse-enter-active,
.collapse-leave-active {
  overflow: hidden;
  transition: max-height 0.32s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.22s var(--ease),
    transform 0.32s cubic-bezier(0.16, 1, 0.3, 1);
}

.collapse-enter-from,
.collapse-leave-to {
  max-height: 0;
  opacity: 0;
  transform: translateY(-5px);
}

.collapse-enter-to,
.collapse-leave-from {
  max-height: var(--list-max, 600px);
  opacity: 1;
  transform: none;
}

.side__item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  min-height: 34px;
  padding: 7px 10px;
  border: 0;
  border-left: 2px solid transparent;
  background: transparent;
  color: var(--ink-soft);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background 0.16s var(--ease), color 0.16s var(--ease),
    border-color 0.2s var(--ease), transform 0.18s var(--ease);

  .hb-icon {
    transition: color 0.16s var(--ease), transform 0.2s var(--ease);
  }

  &:hover {
    background: var(--hover);
    color: var(--ink);
    transform: translateX(2px);

    .hb-icon {
      transform: translateX(1px);
    }
  }

  &:active {
    transform: translateX(2px) scale(0.985);
  }

  &.is-active {
    background: var(--accent-weak);
    border-left-color: var(--accent);
    color: var(--ink);
    font-weight: 600;

    .hb-icon {
      color: var(--accent);
      transform: none;
      animation: side-icon-pop 0.34s cubic-bezier(0.16, 1, 0.3, 1);
    }
  }
}

@keyframes side-icon-pop {
  0% {
    transform: scale(0.82);
  }
  55% {
    transform: scale(1.12);
  }
  100% {
    transform: scale(1);
  }
}

/* 列表项进场：用 --i 做 18ms 的错峰 */
.side__row-in {
  animation: side-row-in 0.34s cubic-bezier(0.16, 1, 0.3, 1) both;
  animation-delay: calc(var(--i, 0) * 18ms);
}

@keyframes side-row-in {
  from {
    opacity: 0;
    transform: translateX(-6px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.side__item--sub {
  min-height: 32px;
  padding-block: 6px;
  font-size: 12.5px;
  color: var(--muted);
}

.side__item--tight {
  min-height: 27px;
  padding: 4px 10px;
}

.side__item--playlist {
  font-size: 12px;
  color: var(--muted);
  gap: 8px;
}

.side__item-icon {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
}

.side__badge {
  position: absolute;
  top: -2px;
  right: -3px;
  width: 5px;
  height: 5px;
  background: var(--danger);
}

.side__label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.side__num {
  flex: none;
  font-size: 8px;
  color: var(--faint);
}

.side__ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.side__dot {
  width: 5px;
  height: 5px;
  flex: none;
  background: currentColor;
  opacity: 0.45;
  transition: transform 0.2s var(--ease), background 0.2s var(--ease), opacity 0.2s var(--ease);
}

.side__item--playlist.is-active .side__dot {
  transform: scale(1.4);
  background: var(--accent);
  opacity: 1;
}

.side__badge {
  animation: side-badge-in 0.3s var(--ease) both;
}

@keyframes side-badge-in {
  from {
    opacity: 0;
    transform: scale(0.4);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.side__hint {
  padding: 8px 18px 0;
  font-size: 8px;
  letter-spacing: 0.14em;
  color: var(--faint);
}

.side__foot {
  flex: none;
  padding: 10px 10px 0;
  border-top: 1px solid var(--line-soft);
  animation: side-group-in 0.4s 0.16s var(--ease) both;
}
</style>
