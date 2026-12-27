<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { usePlayerStore } from '../store/playerStore'
import { useUiStore } from '../store/uiStore'
import { useSettingsStore } from '../store/settingsStore'
import { useMvStore } from '../store/mvStore'
import { cyclePlayMode, isLiked, next, prev, seek, setVolume, toggle, toggleLike } from '../utils/player'
import { formatTime } from '../utils/format'
import { downloadSong } from '../utils/download'
import api from '../utils/windowApi'
import Icon from './Icon.vue'
import PlayerProgress from './PlayerProgress.vue'

const player = usePlayerStore()
const ui = useUiStore()
const settings = useSettingsStore()
const mvStore = useMvStore()
const router = useRouter()

const song = computed(() => player.currentSong)
const cover = computed(() => song.value?.al?.picUrl || song.value?.album?.picUrl || '')
const artistList = computed(() => song.value?.ar || song.value?.artists || [])
const artists = computed(() => artistList.value.map((a) => a.name).join(' / '))
// 每位歌手单独成链：A / B / C 分别跳各自的歌手页，而不是都跳第一个
const artistLinks = computed(() =>
  artistList.value.map((a) => ({
    name: a.name || '',
    id: a.id && !song.value?.local ? a.id : null
  }))
)
const hasArtistLink = computed(() => artistLinks.value.some((a) => a.id))
function goArtist(id) {
  if (id) router.push(`/artist/${id}`)
}

function toggleOption(key) {
  settings.update({ [key]: !settings[key] })
}

const albumId = computed(() => song.value?.al?.id || song.value?.album?.id || null)

function openAlbum() {
  const id = albumId.value
  if (!id) return
  ui.toggleNowPlaying(false)
  router.push({ name: 'album', params: { id } })
}

const MODE_ICONS = ['mode-sequential', 'mode-loop', 'mode-one', 'mode-shuffle']
const MODE_NAMES = ['顺序播放', '列表循环', '单曲循环', '随机播放']
const modeIcon = computed(() => MODE_ICONS[player.playMode])
const modeName = computed(() => MODE_NAMES[player.playMode])

function onVolume(event) {
  setVolume(Number(event.target.value))
}

function toggleMute() {
  setVolume(player.volume > 0 ? 0 : 0.7)
}

const desktopLyricOn = ref(false)
async function toggleDesktopLyric() {
  const visible = await api.toggleDesktopLyric()
  desktopLyricOn.value = !!visible
  ui.toast(visible ? '桌面歌词已开启' : '桌面歌词已隐藏')
}

// 浮窗里的「更多」动作：下载 / 扫码分享 / 评论
function downloadCurrent() {
  if (song.value) downloadSong(song.value)
}

function openMvCurrent() {
  if (!song.value) return
  mvStore.openMv({ id: song.value.mv || null, name: song.value.name })
}

function shareCurrent() {
  const current = song.value
  if (!current?.id) return
  ui.openPhoneShare({
    type: 'song',
    id: current.id,
    name: current.name,
    sub: artists.value
  })
}

// 本地歌曲如果带下载时登记的网易云 id，也能看评论
const commentReady = computed(() => {
  const current = song.value
  if (!current) return false
  const id = current.local ? (current.neteaseId || current.songId) : current.id
  return !!id
})

function openCommentsInPlayer() {
  if (!commentReady.value) return
  ui.openNowPlayingComments()
}
</script>

<template>
  <footer
  class="player hb-acrylic"
  :class="{ 'player--side': ui.layout === 'side', 'player--hidden': ui.nowPlayingOpen }"
>
    <PlayerProgress
      class="player__progress"
      thin
      :progress="player.progress"
      :duration="player.duration"
      :live="settings.seekLive"
      @seek="seek"
    />
    <span class="player__time hb-mono">{{ formatTime(player.progress) }} / {{ formatTime(player.duration) }}</span>

    <div class="player__main">
      <div class="player__song" :class="{ 'is-empty': !song }" @click="song && ui.toggleNowPlaying(true)">
        <div class="player__cover hb-frame">
          <Transition name="coverfade">
            <img v-if="cover" :key="cover" :src="`${cover}?param=128y128`" alt="" />
          </Transition>
          <div v-if="!cover" class="player__cover-empty">
            <Icon name="disc" :size="18" />
          </div>
          <span v-if="song" class="player__cover-open"><Icon name="chevron-left" :size="18" /></span>
        </div>

        <div class="player__info">
          <div class="player__title hb-clamp-1" :title="song?.name || ''">{{ song ? song.name : '未在播放' }}</div>
          <div v-if="song && hasArtistLink" class="player__artist hb-clamp-1 artist-links">
            <template v-for="(a, i) in artistLinks" :key="a.id || `local-${i}`">
              <span v-if="i" class="artist-links__sep"> / </span>
              <button
                v-if="a.id"
                class="artist-links__btn"
                :title="`前往 ${a.name} 的主页`"
                @click.stop="goArtist(a.id)"
              >{{ a.name }}</button>
              <span v-else>{{ a.name }}</span>
            </template>
          </div>
          <div v-else class="player__artist hb-clamp-1">
            {{ song ? artists : '从首页或搜索结果里选一首开始' }}
          </div>
        </div>
      </div>

      <div class="player__controls">
        <button class="ctrl" title="上一首" :disabled="!song" @click="prev()">
          <Icon name="prev" :size="20" />
        </button>
        <button class="ctrl" :title="player.playing ? '暂停' : '播放'" :disabled="!song" @click="toggle()">
          <Icon :name="player.playing ? 'pause' : 'play'" :size="22" />
        </button>
        <button class="ctrl" title="下一首" :disabled="!song" @click="next()">
          <Icon name="next" :size="20" />
        </button>
      </div>

      <div class="player__volume">
        <button class="ctrl player__mute" :title="player.volume ? '静音' : '取消静音'" @click="toggleMute">
          <Icon :name="player.volume ? 'volume' : 'mute'" :size="15" />
        </button>
        <div class="player__volume-track">
          <div class="player__volume-meta hb-mono">
            <span>VOLUME</span>
            <span>{{ Math.round(player.volume * 100) }}</span>
          </div>
          <input
            class="player__range"
            type="range"
            min="0"
            max="1"
            step="0.01"
            :value="player.volume"
            @input="onVolume"
          />
        </div>
      </div>

      <div class="player__actions">
        <button
          class="ctrl"
          :class="{ 'is-active': isLiked(song) }"
          title="喜欢"
          :disabled="!song"
          @click="toggleLike(song)"
        >
          <Icon name="heart" :size="17" />
        </button>
        <button class="ctrl" title="查看专辑" :disabled="!albumId" @click="openAlbum">
          <Icon name="album" :size="17" />
        </button>
        <button class="ctrl" :title="modeName" @click="cyclePlayMode()">
          <Icon :name="modeIcon" :size="16" />
        </button>
        <button class="ctrl" title="播放队列" @click="ui.toggleQueue()">
          <Icon name="queue" :size="17" />
        </button>
        <button class="ctrl" title="下载到本地" :disabled="!song" @click="downloadCurrent">
          <Icon name="download" :size="17" />
        </button>
        <button class="ctrl" title="MV / 背景视频" :disabled="!song" @click="openMvCurrent">
          <Icon name="video" :size="17" />
        </button>
        <button class="ctrl" title="扫码分享" :disabled="!song?.id" @click="shareCurrent">
          <Icon name="phone" :size="16" />
        </button>
        <button
          class="ctrl"
          title="添加到歌单"
          :disabled="!song"
          @click="ui.openAddToPlaylist(song)"
        >
          <Icon name="playlist-add" :size="18" />
        </button>
        <button
          class="ctrl"
          title="评论"
          :disabled="!commentReady"
          @click="openCommentsInPlayer"
        >
          <Icon name="comment" :size="16" />
        </button>
        <button
          class="ctrl"
          :class="{ 'is-active': desktopLyricOn }"
          title="桌面歌词"
          @click="toggleDesktopLyric"
        >
          <Icon name="lyrics" :size="17" />
        </button>
      </div>
    </div>
  </footer>
</template>


<style scoped lang="scss">
.player {
  /* Hydrogen MusicWidget 式横条：进度贴顶、封面/歌名在左，播放三键、音量条、
     动作图标在右。宽 760（可容纳比 Hydrogen 更多的动作），高 65，底部抬到 48。 */
  position: fixed;
  left: 50%;
  bottom: var(--mini-player-bottom, 48px);
  transform: translateX(-50%);
  width: min(var(--mini-player-w, 760px), calc(100vw - 28px));
  height: var(--mini-player-h, 65px);
  border: 1px solid var(--line-strong);
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.18), inset 0 0 0 1px var(--glass-edge);
  z-index: 50;

  &--hidden {
    visibility: hidden;
    pointer-events: none;
  }

  &--side {
    left: calc(232px + (100vw - 232px) / 2);
    width: min(var(--mini-player-w, 760px), calc(100vw - 232px - 28px));
  }

  &__progress {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 4px;
    z-index: 3;

    :deep(.bar__track),
    :deep(.bar__fill) {
      height: 2px;
    }

    :deep(.bar__knob) {
      display: none;
    }
  }

  &__time {
    position: absolute;
    top: 6px;
    left: 10px;
    z-index: 5;
    padding: 1px 4px;
    background: var(--glass-card);
    color: var(--ink);
    font-size: 9px;
    letter-spacing: 0.03em;
    white-space: nowrap;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.18s ease;
  }

  &:hover &__time {
    opacity: 1;
  }

  &__main {
    height: 100%;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 3px 16px 0;
  }

  &__song {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 1;
    min-width: 0;
    cursor: pointer;
  }

  &__cover {
    position: relative;
    width: 45px;
    height: 45px;
    flex: none;
    overflow: hidden;
    border: 1px solid var(--line);
    background: var(--paper-deep);

    img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    &-empty {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      color: var(--faint);
    }

    &-open {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      background: rgba(0, 0, 0, 0.5);
      color: #fff;
      opacity: 0;
      transition: opacity 0.18s ease;
    }

    &-open :deep(.hb-icon) {
      transform: rotate(90deg);
    }
  }

  &__info {
    min-width: 0;
    flex: 1;
  }

  &__title {
    font-family: var(--font-display), 'PingFang SC', sans-serif;
    font-size: 14px;
    font-weight: 700;
    line-height: 1.25;
    color: var(--ink);
  }

  &__artist {
    margin-top: 1px;
    font-size: 10px;
    color: var(--muted);
  }

  &__controls {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
  }

  &__controls .ctrl {
    width: 30px;
    height: 30px;
    color: var(--ink);
  }

  &__controls .ctrl:hover:not(:disabled) {
    background: transparent;
    color: var(--accent);
  }

  &__volume {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 128px;
    flex: none;
  }

  &__mute {
    width: 24px;
    height: 24px;
    flex: none;
  }

  &__volume-track {
    position: relative;
    flex: 1;
    min-width: 0;
    padding-top: 10px;
  }

  &__volume-meta {
    position: absolute;
    top: -1px;
    left: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 8px;
    color: var(--muted);
    letter-spacing: 0.04em;
    white-space: nowrap;
  }

  &__range {
    -webkit-appearance: none;
    width: 100%;
    height: 12px;
    background: transparent;
    cursor: pointer;

    &::-webkit-slider-runnable-track {
      height: 1px;
      background: var(--line-strong);
    }

    &::-webkit-slider-thumb {
      -webkit-appearance: none;
      width: 4px;
      height: 12px;
      margin-top: -5.5px;
      background: var(--ink);
    }
  }

  &__actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
  }

  &__actions .ctrl {
    width: 22px;
    height: 22px;
    color: var(--ink-soft);
  }

  &__actions .ctrl:hover:not(:disabled) {
    color: var(--ink);
    background: transparent;
  }
}

.player__song:hover .player__cover-open {
  opacity: 1;
}

.ctrl {
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  display: grid;
  place-items: center;
  background: transparent;
  color: var(--ink-soft);
  cursor: pointer;
  transition: color 0.14s, background 0.14s, transform 0.14s;

  &:hover:not(:disabled) {
    color: var(--ink);
    background: var(--hover);
  }

  &:disabled {
    opacity: 0.35;
    cursor: default;
  }

  &.is-active {
    color: var(--accent);
  }
}

/* 多位歌手：每位单独可点，斜杠只是分隔符 */
.artist-links {
  max-width: 100%;
  white-space: nowrap;

  &__sep {
    color: var(--faint);
  }

  &__btn {
    display: inline;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
    transition: color 0.16s;

    &:hover {
      color: var(--ink);
      text-decoration: underline;
      text-underline-offset: 2px;
    }
  }
}

.coverfade-enter-active {
  transition: opacity 0.45s cubic-bezier(0.16, 1, 0.3, 1),
    filter 0.45s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.45s cubic-bezier(0.16, 1, 0.3, 1);
}

.coverfade-leave-active {
  transition: opacity 0.3s ease;
}

.coverfade-enter-from {
  opacity: 0;
  filter: blur(8px);
  transform: scale(1.06);
}

.coverfade-leave-to {
  opacity: 0;
}
</style>
