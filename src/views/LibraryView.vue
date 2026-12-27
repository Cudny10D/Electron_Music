<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useHistoryStore } from '../store/historyStore'
import { useUserStore } from '../store/userStore'
import { useDownloadStore } from '../store/downloadStore'
import { useLocalStore } from '../store/localStore'
import { useUiStore } from '../store/uiStore'
import { useMvStore } from '../store/mvStore'
import { getUserSubAlbum, getUserSubMV } from '../api/album'
import { getUserSubArtists } from '../api/artist'
import { playList } from '../utils/player'
import SongTable from '../components/SongTable.vue'
import DownloadPanel from '../components/DownloadPanel.vue'
import LocalMusicPanel from '../components/LocalMusicPanel.vue'
import Icon from '../components/Icon.vue'

const props = defineProps({
  tab: { type: String, required: true }
})

const router = useRouter()
const history = useHistoryStore()
const user = useUserStore()
const downloads = useDownloadStore()
const local = useLocalStore()
const ui = useUiStore()
const mvStore = useMvStore()

/**
 * 侧栏专属资料库页：和横板的「我的音乐」（/my，双栏 Library + 详情）
 * 刻意分开 —— 这里是一页一个板块、单栏通铺，从侧栏点进来就是完整页面。
 */
const META = {
  recent: {
    label: '最近播放',
    en: 'RECENT',
    cap: 'HISTORY / 播放历史',
    desc: '最近听过的歌曲，按播放时间倒序。勾选可批量删除。'
  },
  collection: {
    label: '我的收藏',
    en: 'COLLECTED',
    cap: 'LIBRARY / 收藏',
    desc: '你在网易云收藏的专辑、歌手与 MV，全部在这里。'
  },
  downloads: {
    label: '下载管理',
    en: 'DOWNLOADS',
    cap: 'TASKS / 下载',
    desc: '下载队列、进度与保存目录。完成的任务会留在列表里。'
  },
  local: {
    label: '本地音乐',
    en: 'LOCAL',
    cap: 'LOCAL / 本地',
    desc: '扫描目录里的音频与已下载歌曲，直接加入当前播放列表。'
  }
}

const meta = computed(() => META[props.tab] || META.recent)

/* ---------------- 最近播放 ---------------- */
const recentSongs = computed(() =>
  history.items.map((s) => ({ ...s, ar: s.ar || [], al: s.al || {} }))
)
const recentContext = { kind: 'history', name: '最近播放' }

function playRecent() {
  if (!recentSongs.value.length) return ui.toast('还没有播放记录')
  playList(recentSongs.value, 0, recentContext)
}

function clearRecent() {
  if (!history.count) return
  history.clear()
  ui.toast('播放历史已清空')
}

function removeRecent(ids) {
  const n = history.remove(ids)
  if (n) ui.toast(`已删除 ${n} 条历史记录`)
}

/* ---------------- 我的收藏 ---------------- */
const albums = ref([])
const artists = ref([])
const mvs = ref([])
const collectedLoading = ref(false)

async function loadCollected() {
  if (!user.loggedIn) return
  collectedLoading.value = true
  try {
    const [albumRes, artistRes, mvRes] = await Promise.all([
      getUserSubAlbum({ limit: 100, offset: 0 }).catch(() => ({ data: [] })),
      getUserSubArtists().catch(() => ({ data: [] })),
      getUserSubMV({ limit: 100, offset: 0 }).catch(() => ({ data: [] }))
    ])
    albums.value = albumRes?.data || []
    artists.value = artistRes?.data || []
    mvs.value = mvRes?.data || []
  } finally {
    collectedLoading.value = false
  }
}

function openMv(mv) {
  if (!mvStore.openMv({ id: mv.id, name: mv.name })) ui.toast('没有可播放的 MV')
}

/* ---------------- 下载 ---------------- */
function openDownloadFolder() {
  downloads.openFolder()
}

const downloadTotal = computed(
  () => downloads.doneCount + downloads.pendingCount + downloads.failedCount
)

onMounted(() => {
  if (props.tab === 'collection') loadCollected()
})
</script>

<template>
  <div class="hb-page library">
    <header class="library__head">
      <div class="library__head-main">
        <span class="hb-label">{{ meta.cap }}</span>
        <h1 class="library__title hb-display">{{ meta.label }}</h1>
        <p class="library__desc">{{ meta.desc }}</p>
      </div>

      <div class="library__acts">
        <template v-if="tab === 'recent'">
          <button class="hb-btn" :disabled="!recentSongs.length" @click="clearRecent">
            <Icon name="trash" :size="12" />
            清空记录
          </button>
          <button class="hb-btn hb-btn--solid" :disabled="!recentSongs.length" @click="playRecent">
            <Icon name="play" :size="12" />
            播放全部
          </button>
        </template>

        <template v-else-if="tab === 'downloads'">
          <button class="hb-btn" @click="openDownloadFolder">
            <Icon name="folder" :size="12" />
            打开目录
          </button>
          <button class="hb-btn hb-btn--solid" @click="ui.toggleDownloads(true)">
            <Icon name="download" :size="12" />
            浮层查看
          </button>
        </template>

        <template v-else-if="tab === 'collection'">
          <button v-if="user.loggedIn" class="hb-btn" :disabled="collectedLoading" @click="loadCollected">
            <Icon name="refresh" :size="12" />
            {{ collectedLoading ? '加载中…' : '刷新' }}
          </button>
        </template>

        <template v-else-if="tab === 'local'">
          <label class="local-toggle" :class="{ 'is-on': local.includeDownloads }">
            <input
              class="hb-checkbox"
              type="checkbox"
              :checked="local.includeDownloads"
              @change="local.setIncludeDownloads($event.target.checked)"
            />
            <span>包含下载目录</span>
          </label>
          <button class="hb-btn" :disabled="local.scanning" @click="local.scan()">
            <Icon name="refresh" :size="12" />
            {{ local.scanning ? '扫描中…' : '重新扫描' }}
          </button>
          <button class="hb-btn hb-btn--solid" @click="local.addFolders()">
            <Icon name="plus" :size="12" />
            添加目录
          </button>
        </template>
      </div>
    </header>

    <div class="library__rule">
      <span class="hb-mono">
        <template v-if="tab === 'recent'">{{ history.count }} TRACKS</template>
        <template v-else-if="tab === 'collection'">
          {{ albums.length }} ALBUMS · {{ artists.length }} ARTISTS · {{ mvs.length }} MV
        </template>
        <template v-else-if="tab === 'downloads'">{{ downloadTotal }} TASKS</template>
        <template v-else-if="tab === 'local'">
          {{ local.files.length }} TRACKS · {{ local.sizeText }}
        </template>
        <template v-else>{{ meta.en }}</template>
      </span>
      <span class="library__rule-line" />
      <span class="hb-mono library__rule-side">SIDE LIBRARY</span>
    </div>

    <!-- 最近播放 -->
    <section v-if="tab === 'recent'" class="library__section">
      <p v-if="recentSongs.length" class="library__hint hb-mono">
        勾选可多选删除 · 每行右侧垃圾桶可单条删除
      </p>
      <SongTable
        v-if="recentSongs.length"
        :songs="recentSongs"
        :context="recentContext"
        selectable
        removable
        @remove="removeRecent"
      />
      <div v-else class="library__empty">
        <Icon name="clock" :size="24" />
        <p class="library__empty-title">还没有播放记录</p>
        <span class="library__empty-note">从首页或搜索里选一首开始播放，这里会自动记录</span>
        <button class="hb-btn" @click="router.push('/')">去推荐页</button>
      </div>
    </section>

    <!-- 我的收藏 -->
    <template v-else-if="tab === 'collection'">
      <div v-if="!user.loggedIn" class="library__empty">
        <Icon name="star" :size="24" />
        <p class="library__empty-title">登录后查看收藏</p>
        <span class="library__empty-note">专辑、歌手和 MV 的收藏会与手机端同步</span>
        <button class="hb-btn hb-btn--solid" @click="router.push('/login')">扫码登录</button>
      </div>

      <template v-else>
        <div
          v-if="!collectedLoading && !albums.length && !artists.length && !mvs.length"
          class="library__empty"
        >
          <Icon name="star" :size="24" />
          <p class="library__empty-title">收藏夹还是空的</p>
          <span class="library__empty-note">在网易云收藏专辑、歌手或 MV 后，会同步到这里</span>
          <button class="hb-btn" @click="router.push('/')">去推荐页逛逛</button>
        </div>

        <section v-if="albums.length" class="library__block">
          <div class="hb-section">
            <span class="hb-label">ALBUMS</span>
            <h2 class="hb-section__title">收藏的专辑</h2>
            <span class="hb-section__line" />
            <span class="hb-mono hb-muted">{{ albums.length }}</span>
          </div>
          <div v-if="albums.length" class="library__grid">
            <RouterLink
              v-for="album in albums"
              :key="album.id"
              class="lib-card"
              :to="`/album/${album.id}`"
            >
              <span class="lib-card__cover">
                <img v-if="album.picUrl" :src="`${album.picUrl}?param=300y300`" loading="lazy" alt="" />
                <span v-else class="lib-card__ph"><Icon name="album" :size="22" /></span>
                <span class="lib-card__go"><Icon name="play" :size="14" /></span>
              </span>
              <span class="lib-card__name hb-clamp-1">{{ album.name }}</span>
              <span class="lib-card__sub hb-clamp-1">
                {{ album.artist?.name || '未知歌手' }} · {{ album.size ?? 0 }} 首
              </span>
            </RouterLink>
          </div>
          <p v-else class="library__none hb-mono">{{ collectedLoading ? 'LOADING…' : 'NO ALBUMS' }}</p>
        </section>

        <section v-if="artists.length" class="library__block">
          <div class="hb-section">
            <span class="hb-label">ARTISTS</span>
            <h2 class="hb-section__title">收藏的歌手</h2>
            <span class="hb-section__line" />
            <span class="hb-mono hb-muted">{{ artists.length }}</span>
          </div>
          <div v-if="artists.length" class="library__grid library__grid--artist">
            <RouterLink
              v-for="artist in artists"
              :key="artist.id"
              class="lib-card"
              :to="`/artist/${artist.id}`"
            >
              <span class="lib-card__cover">
                <img
                  v-if="artist.img1v1Url || artist.picUrl"
                  :src="`${artist.img1v1Url || artist.picUrl}?param=300y300`"
                  loading="lazy"
                  alt=""
                />
                <span v-else class="lib-card__ph"><Icon name="user" :size="22" /></span>
              </span>
              <span class="lib-card__name hb-clamp-1">{{ artist.name }}</span>
              <span class="lib-card__sub hb-clamp-1">歌手</span>
            </RouterLink>
          </div>
          <p v-else class="library__none hb-mono">{{ collectedLoading ? 'LOADING…' : 'NO ARTISTS' }}</p>
        </section>

        <section v-if="mvs.length" class="library__block">
          <div class="hb-section">
            <span class="hb-label">MV</span>
            <h2 class="hb-section__title">收藏的 MV</h2>
            <span class="hb-section__line" />
            <span class="hb-mono hb-muted">{{ mvs.length }}</span>
          </div>
          <div v-if="mvs.length" class="library__grid">
            <button
              v-for="mv in mvs"
              :key="mv.id"
              class="lib-card"
              :title="mv.name"
              @click="openMv(mv)"
            >
              <span class="lib-card__cover">
                <img v-if="mv.imgurl || mv.cover" :src="`${mv.imgurl || mv.cover}?param=300y300`" loading="lazy" alt="" />
                <span v-else class="lib-card__ph"><Icon name="video" :size="22" /></span>
                <span class="lib-card__go"><Icon name="play" :size="14" /></span>
              </span>
              <span class="lib-card__name hb-clamp-1">{{ mv.name }}</span>
              <span class="lib-card__sub hb-clamp-1">
                {{ (mv.artists || []).map((a) => a.name).join(' / ') || mv.artistName || 'MV' }}
              </span>
            </button>
          </div>
          <p v-else class="library__none hb-mono">{{ collectedLoading ? 'LOADING…' : 'NO MV' }}</p>
        </section>
      </template>
    </template>

    <!-- 下载管理 -->
    <section v-else-if="tab === 'downloads'" class="library__section">
      <div class="dl-tiles">
        <div class="dl-tile hb-acrylic">
          <span class="dl-tile__num hb-mono">{{ downloads.doneCount }}</span>
          <span class="dl-tile__label hb-label">已完成</span>
        </div>
        <div class="dl-tile hb-acrylic" :class="{ 'is-accent': downloads.pendingCount }">
          <span class="dl-tile__num hb-mono">{{ downloads.pendingCount }}</span>
          <span class="dl-tile__label hb-label">进行中</span>
        </div>
        <div class="dl-tile hb-acrylic" :class="{ 'is-danger': downloads.failedCount }">
          <span class="dl-tile__num hb-mono">{{ downloads.failedCount }}</span>
          <span class="dl-tile__label hb-label">失败</span>
        </div>
        <div class="dl-tile hb-acrylic dl-tile--wide">
          <span class="dl-tile__label hb-label">整体进度</span>
          <div class="dl-tile__track">
            <div class="dl-tile__fill" :style="{ width: `${downloads.overallPercent}%` }" />
          </div>
          <span class="dl-tile__pct hb-mono">{{ downloads.overallPercent }}%</span>
        </div>
      </div>

      <DownloadPanel embedded />
    </section>

    <!-- 本地音乐 -->
    <LocalMusicPanel v-else-if="tab === 'local'" embedded />
  </div>
</template>

<style scoped lang="scss">
.library {
  padding-top: 30px;
}

.library__head {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 18px 24px;
  padding-bottom: 18px;
}

.library__head-main {
  min-width: 0;
}

.library__title {
  margin-top: 4px;
  font-size: clamp(30px, 3.2vw, 44px);
  line-height: 1.05;
  letter-spacing: 0.01em;
}

.library__desc {
  margin-top: 8px;
  font-size: 12px;
  color: var(--muted);
}

.library__acts {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  padding-bottom: 2px;
}

.local-toggle {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 0 6px;
  color: var(--muted);
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;

  &.is-on {
    color: var(--ink);
  }
}

.library__rule {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 0;
  border-block: 1px solid var(--line);
  color: var(--faint);
  font-size: 9px;
}

.library__rule-line {
  flex: 1;
  height: 1px;
  background: var(--line-soft);
}

.library__rule-side {
  font-size: 8px;
  color: var(--faint);
  letter-spacing: 0.18em;
}

.library__section {
  padding-top: 22px;
}

.library__hint {
  margin-bottom: 10px;
  font-size: 8px;
  color: var(--faint);
}

.library__block {
  padding-top: 26px;
}

.library__block .hb-section {
  margin-bottom: 14px;
}

.library__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(148px, 1fr));
  gap: clamp(12px, 1.2vw, 20px);
}

.library__grid--artist {
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
}

.library__none {
  padding: 18px 0;
  font-size: 9px;
  color: var(--faint);
}

.lib-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  text-align: left;
  color: var(--ink);
  cursor: pointer;

  &__cover {
    position: relative;
    aspect-ratio: 1 / 1;
    display: block;
    overflow: hidden;
    border: 1px solid var(--line);
    background: var(--paper-2);

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      transition: transform 0.5s var(--ease), filter 0.3s;
    }
  }

  &:hover &__cover img {
    transform: scale(1.03);
    filter: saturate(1.05);
  }

  &__ph {
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    color: var(--faint);
  }

  &__go {
    position: absolute;
    right: 8px;
    bottom: 8px;
    width: 26px;
    height: 26px;
    display: grid;
    place-items: center;
    background: var(--accent);
    color: var(--on-accent);
    opacity: 0;
    transform: translateY(4px);
    transition: opacity 0.18s, transform 0.18s;
  }

  &:hover &__go {
    opacity: 1;
    transform: none;
  }

  &__name {
    font-size: 12.5px;
    color: var(--ink);
  }

  &__sub {
    font-size: 10.5px;
    color: var(--faint);
  }
}

/* 下载页的统计块：只在本页出现，和横板「我的音乐 → 下载」的卡片区分 */
.dl-tiles {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(220px, 1.6fr);
  gap: 12px;
  margin-bottom: 18px;
}

.dl-tile {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 16px;
  border: 1px solid var(--line);

  &--wide {
    justify-content: center;
  }

  &.is-accent .dl-tile__num {
    color: var(--accent);
  }

  &.is-danger .dl-tile__num {
    color: var(--danger);
  }

  &__num {
    font-size: 24px;
    line-height: 1.1;
    color: var(--ink);
  }

  &__label {
    color: var(--faint);
    font-size: 8px;
  }

  &__track {
    height: 4px;
    background: var(--track);
    margin: 6px 0 2px;
  }

  &__fill {
    height: 100%;
    background: var(--accent);
    transition: width 0.3s var(--ease);
  }

  &__pct {
    font-size: 8px;
    color: var(--faint);
  }
}

.library__empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  margin-top: 18px;
  padding: 40px 28px;
  border: 1px dashed var(--line-strong);
  color: var(--muted);

  .hb-btn {
    margin-top: 8px;
  }
}

.library__empty-title {
  font-size: 15px;
  color: var(--ink);
}

.library__empty-note {
  font-size: 11px;
  color: var(--faint);
}

@media (max-width: 1100px) {
  .dl-tiles {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dl-tile--wide {
    grid-column: 1 / -1;
  }
}
</style>
