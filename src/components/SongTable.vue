<script setup>
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { usePlayerStore } from '../store/playerStore'
import { playAt, playList, addToNext, toggleLike, isLiked, toggle } from '../utils/player'
import { formatTime } from '../utils/format'
import { downloadSong } from '../utils/download'
import { copyShare } from '../utils/share'
import api from '../utils/windowApi'
import { useUiStore } from '../store/uiStore'
import { useSettingsStore } from '../store/settingsStore'
import { useMvStore } from '../store/mvStore'
import Icon from './Icon.vue'

const props = defineProps({
  songs: { type: Array, default: () => [] },
  showAlbum: { type: Boolean, default: true },
  context: { type: Object, default: null },
  /** 打开多选模式：显示勾选框，外部可用 selected 做批量删除 */
  selectable: { type: Boolean, default: false },
  /** 显示每行的单条删除按钮 */
  removable: { type: Boolean, default: false }
})

const emit = defineEmits(['remove', 'selection-change'])

const router = useRouter()
const player = usePlayerStore()
const ui = useUiStore()
const settings = useSettingsStore()
const mvStore = useMvStore()

const selected = ref([])
const allSelected = computed(() => props.songs.length > 0 && selected.value.length === props.songs.length)
function toggleAll() {
  selected.value = allSelected.value ? [] : props.songs.map((s) => s.id)
}
function toggleOne(id) {
  selected.value = selected.value.includes(id)
    ? selected.value.filter((x) => x !== id)
    : [...selected.value, id]
}
// 列表变化（删除后）时清掉已不存在的 id
watch(() => props.songs, () => {
  const valid = new Set(props.songs.map((s) => s.id))
  selected.value = selected.value.filter((id) => valid.has(id))
})
function removeSelected() {
  if (!selected.value.length) return
  emit('remove', [...selected.value])
  selected.value = []
}
function removeOne(song) {
  emit('remove', [song.id])
}

const isCurrent = (song) => player.songId === song.id

function play(index) {
  const song = props.songs[index]
  if (song?.playable === false) {
    ui.toast(song.reason || '该歌曲暂不可播放')
    return
  }
  // 队列还不是当前列表时，先用列表建队列（否则 playAt 会因为没有队列而静默返回）
  if (player.songList !== props.songs) {
    playList(props.songs, index, props.context)
    return
  }
  if (player.songId === song.id) {
    toggle()
    return
  }
  playAt(index)
}

function onRowClick(index) {
  const song = props.songs[index]
  if (!song) return
  // 「双击单曲时」设置：append = 只把这首追加到现有队列，不动原列表
  if (settings.doubleClickMode === 'append' && player.songList !== props.songs) {
    if (song.playable === false) {
      ui.toast(song.reason || '该歌曲暂不可播放')
      return
    }
    const exists = player.songList.findIndex((s2) => s2.id === song.id)
    if (exists >= 0) {
      playAt(exists)
      return
    }
    player.songList = [...player.songList, song]
    playAt(player.songList.length - 1)
    return
  }
  play(index)
}

function onPhone(song) {
  if (!song?.id) return ui.toast('这首歌没有可用的网易云 ID', 'error')
  ui.openPhoneShare({ type: 'song', id: song.id, name: song.name, sub: (song.ar || []).map((a) => a.name).join(' / ') })
}

function playMv(song) {
  if (!song?.mv) return
  mvStore.openMv({ id: song.mv, name: song.name })
}

function onLike(song) {
  toggleLike(song)
}

function toAlbum(song) {
  if (song.al?.id) router.push(`/album/${song.al.id}`)
}

function shareSong(song) {
  copyShare('song', song)
}

function addToPlaylist(song) {
  ui.openAddToPlaylist(song)
}

function reveal(song) {
  if (song?.path) api.revealFile(song.path)
}

const count = computed(() => props.songs.length)
</script>

<template>
  <div class="tracks" :class="{ 'tracks--selectable': selectable }">
    <div class="tracks__head">
      <span v-if="selectable" class="tracks__col tracks__col--check">
        <input class="hb-checkbox" type="checkbox" :checked="allSelected" title="全选" @change="toggleAll" />
      </span>
      <span class="tracks__col tracks__col--idx hb-mono">No.</span>
      <span class="tracks__col tracks__col--title hb-mono">标题</span>
      <span v-if="showAlbum" class="tracks__col tracks__col--album hb-mono">专辑</span>
      <span class="tracks__col tracks__col--time hb-mono">时长</span>
      <span class="tracks__col tracks__col--act">
        <button
          v-if="selectable"
          class="hb-icon-btn tracks__batch-del"
          :disabled="!selected.length"
          :title="`删除选中的 ${selected.length} 首`"
          @click.stop="removeSelected"
        >
          <Icon name="trash" :size="14" />
        </button>
      </span>
    </div>

    <div
      v-for="(song, index) in songs"
      :key="`${song.id}-${index}`"
      class="track"
      :class="{ 'is-current': isCurrent(song), 'is-locked': song.playable === false, 'is-selected': selectable && selected.includes(song.id) }"
      @click="onRowClick(index)"
    >
      <span v-if="selectable" class="track__check" @click.stop>
        <input class="hb-checkbox" type="checkbox" :checked="selected.includes(song.id)" @change="toggleOne(song.id)" />
      </span>
      <span class="track__idx">
        <span class="track__num hb-mono">{{ String(index + 1).padStart(2, '0') }}</span>
        <button class="track__play" title="播放" @click.stop="play(index)">
          <Icon name="play" :size="13" />
        </button>
      </span>

      <div class="track__main">
        <div class="track__title hb-clamp-1">
          {{ song.name }}
          <span v-if="song.playable === false" class="track__tag">{{ song.reason || '不可播放' }}</span>
        </div>
        <div class="track__artist hb-clamp-1">
          <template v-for="(ar, i) in song.ar || []" :key="ar.id">
            <RouterLink class="track__link" :to="`/artist/${ar.id}`" @click.stop>{{ ar.name }}</RouterLink>
            <span v-if="i < (song.ar.length - 1)" class="track__sep">/</span>
          </template>
        </div>
      </div>

      <button v-if="showAlbum" class="track__album hb-clamp-1" @click.stop="toAlbum(song)">
        {{ song.al?.name || '—' }}
      </button>
      <span v-else />

      <span class="track__time hb-mono">{{ song.local ? (song.ext || '—').toUpperCase() : formatTime((song.dt || 0) / 1000) }}</span>

      <div class="track__act">
        <template v-if="song.local">
          <button
            v-if="song.mv"
            class="hb-icon-btn track__act-btn"
            title="播放 MV"
            @click.stop="playMv(song)"
          >
            <Icon name="video" :size="15" />
          </button>
          <button class="hb-icon-btn track__act-btn" title="下一首播放" @click.stop="addToNext(song)">
            <Icon name="queue" :size="15" />
          </button>
          <button class="hb-icon-btn track__act-btn" title="定位文件" @click.stop="reveal(song)">
            <Icon name="folder" :size="15" />
          </button>
        </template>
        <template v-else>
          <button
            class="hb-icon-btn track__act-btn"
            :class="{ 'is-active': isLiked(song) }"
            title="喜欢"
            @click.stop="onLike(song)"
          >
            <Icon name="heart" :size="15" />
          </button>
          <button class="hb-icon-btn track__act-btn" title="下一首播放" @click.stop="addToNext(song)">
            <Icon name="queue" :size="15" />
          </button>
          <button class="hb-icon-btn track__act-btn" title="下载" @click.stop="downloadSong(song)">
            <Icon name="download" :size="15" />
          </button>
          <button class="hb-icon-btn track__act-btn" title="分享（复制链接）" @click.stop="shareSong(song)">
            <Icon name="share" :size="15" />
          </button>
          <button class="hb-icon-btn track__act-btn" title="扫码在手机打开" @click.stop="onPhone(song)">
            <Icon name="phone" :size="15" />
          </button>
          <button class="hb-icon-btn track__act-btn" title="添加到歌单" @click.stop="addToPlaylist(song)">
            <Icon name="playlist-add" :size="15" />
          </button>
        </template>
        <button
          v-if="removable"
          class="hb-icon-btn track__act-btn track__del"
          title="从历史中删除"
          @click.stop="removeOne(song)"
        >
          <Icon name="trash" :size="15" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.tracks {
  width: 100%;
}

.tracks__head,
.track {
  display: grid;
  grid-template-columns: 46px minmax(0, 2.4fr) minmax(0, 1.4fr) 62px 132px;
  align-items: center;
  gap: 12px;
}

/* 多选模式：最前面多一列勾选框 */
.tracks--selectable {
  .tracks__head,
  .track {
    grid-template-columns: 24px 46px minmax(0, 2.4fr) minmax(0, 1.4fr) 62px 132px;
  }

  .track.is-selected {
    background: var(--accent-weak);
  }
}

.tracks__col--check,
.track__check {
  display: flex;
  align-items: center;
  justify-content: center;
}

.tracks__head {
  padding: 0 8px 8px;
  border-bottom: 1px solid var(--line);
  color: var(--faint);

  .hb-mono {
    font-size: 9px;
  }

  .tracks__col--time {
    text-align: right;
  }
}

.track {
  position: relative;
  padding: 7px 8px;
  border-bottom: 1px solid var(--line-soft);
  transition: background 0.14s;
  cursor: pointer;

  &:hover {
    background: var(--hover-surface);
  }

  &.is-current {
    /* 曾经是实心白块，压在背景图上太抢眼；改成纸色玻璃条 */
    background: var(--row-current);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);

    &::before {
      content: '';
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 2px;
      background: var(--ink);
    }

    .track__num {
      color: var(--ink);
    }
  }

  &.is-locked {
    .track__title {
      color: var(--muted);
    }

    .track__num {
      color: var(--faint);
    }
  }

  &__idx {
    position: relative;
    display: grid;
    place-items: center;
    width: 36px;
  }

  &__num {
    font-size: 10px;
    color: var(--faint);
  }

  &__play {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: transparent;
    color: var(--ink);
    opacity: 0;
    transition: opacity 0.15s;
  }

  &:hover &__play {
    opacity: 1;
  }

  &:hover &__num {
    opacity: 0;
  }

  &__main {
    min-width: 0;
  }

  &__title {
    font-size: 13px;
    color: var(--ink);
    letter-spacing: 0.01em;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  &__tag {
    font-family: var(--font-mono), monospace;
    font-size: 9px;
    letter-spacing: 0.02em;
    padding: 1px 6px 0;
    border: 1px solid var(--line);
    color: var(--ink-soft);
    flex: none;
  }

  &__artist {
    font-weight: 400;
    font-size: 11px;
    color: var(--muted);
    margin-top: 1px;
  }

  &__link:hover {
    color: var(--ink);
    text-decoration: underline;
  }

  &__sep {
    margin: 0 4px;
    color: var(--faint);
  }

  &__album {
    font-size: 11px;
    color: var(--muted);
    text-align: left;
    overflow: hidden;

    &:hover {
      color: var(--ink);
    }
  }

  &__time {
    font-size: 10px;
    color: var(--muted);
    text-align: right;
  }

  &__act {
    display: flex;
    gap: 2px;
    justify-content: flex-end;
    opacity: 0;
    transition: opacity 0.15s;
  }

  &:hover &__act {
    opacity: 1;
  }

  &__act-btn {
    width: 24px;
    height: 24px;
  }
}
</style>
