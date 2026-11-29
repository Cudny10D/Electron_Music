<script setup>
import { computed, ref, watch } from 'vue'
import {
  getComments,
  postComment,
  likeComment,
  COMMENT_SORT
} from '../api/comment'
import { useUserStore } from '../store/userStore'
import { useUiStore } from '../store/uiStore'
import { formatCount } from '../utils/format'
import Icon from './Icon.vue'

const props = defineProps({
  type: { type: Number, required: true },
  id: { type: [String, Number], required: true },
  pageSize: { type: Number, default: 15 }
})

const user = useUserStore()
const ui = useUiStore()

const comments = ref([])
const total = ref(0)
const hasMore = ref(false)
const cursor = ref('')
const loading = ref(false)
const moreLoading = ref(false)
const error = ref('')

const sort = ref(COMMENT_SORT.RECOMMEND)
const SORTS = [
  { value: COMMENT_SORT.RECOMMEND, label: 'RECOMMEND' },
  { value: COMMENT_SORT.HOT, label: 'HOT' },
  { value: COMMENT_SORT.TIME, label: 'NEW' }
]

const draft = ref('')
const sending = ref(false)
const replyingTo = ref(null)
const replyDraft = ref('')

const totalText = computed(() => (total.value ? formatCount(total.value) : '—'))

// 每条评论一个 accent 色，循环使用（参考 Persona3Portfolio 的 about-row 配色）
const ACCENTS = ['#5ff6ff', '#f5e642', '#ff3bd4', '#b6ff3b', '#ff9f1c', '#b28cff']
const accentOf = (i) => ACCENTS[i % ACCENTS.length]

function reset() {
  comments.value = []
  total.value = 0
  hasMore.value = false
  cursor.value = ''
  error.value = ''
  replyingTo.value = null
  draft.value = ''
  replyDraft.value = ''
}

async function load({ append = false } = {}) {
  if (!props.id) return
  const pageNo = append ? Math.floor(comments.value.length / props.pageSize) + 1 : 1
  if (append) moreLoading.value = true
  else loading.value = true
  error.value = ''

  try {
    const res = await getComments({
      type: props.type,
      id: props.id,
      pageNo,
      pageSize: props.pageSize,
      sortType: sort.value,
      ...(append && cursor.value ? { cursor: cursor.value } : {})
    })
    const data = res?.data || {}
    const list = Array.isArray(data.comments) ? data.comments : []
    comments.value = append ? comments.value.concat(list) : list
    total.value = Number(data.totalCount) || 0
    hasMore.value = !!data.hasMore
    cursor.value = data.cursor || ''
  } catch (err) {
    error.value = 'COMMENTS UNAVAILABLE'
    if (!append) comments.value = []
  } finally {
    loading.value = false
    moreLoading.value = false
  }
}

function changeSort(value) {
  if (sort.value === value) return
  sort.value = value
  reset()
  load()
}

async function send() {
  const content = draft.value.trim()
  if (!content) return
  if (!user.loggedIn) return ui.toast('登录后才能发表评论', 'error')
  sending.value = true
  try {
    const res = await postComment({ type: props.type, id: props.id, content, t: 1 })
    if (res?.code === 200) {
      draft.value = ''
      ui.toast('评论发表成功', 'success')
      reset()
      await load()
    } else {
      ui.toast(res?.message || '发表失败，请重试', 'error')
    }
  } catch (err) {
    ui.toast('发表失败，请检查网络或登录状态', 'error')
  } finally {
    sending.value = false
  }
}

function startReply(comment) {
  if (!user.loggedIn) return ui.toast('登录后才能回复评论', 'error')
  replyingTo.value = comment
  replyDraft.value = ''
}

async function sendReply() {
  const content = replyDraft.value.trim()
  const target = replyingTo.value
  if (!content || !target) return
  sending.value = true
  try {
    const res = await postComment({
      type: props.type,
      id: props.id,
      content,
      t: 2,
      commentId: target.commentId
    })
    if (res?.code === 200) {
      replyingTo.value = null
      replyDraft.value = ''
      ui.toast('回复成功', 'success')
      await load()
    } else {
      ui.toast(res?.message || '回复失败，请重试', 'error')
    }
  } catch (err) {
    ui.toast('回复失败，请检查网络或登录状态', 'error')
  } finally {
    sending.value = false
  }
}

async function toggleLike(comment) {
  if (!user.loggedIn) return ui.toast('登录后才能点赞', 'error')
  const next = !comment.liked
  const delta = next ? 1 : -1
  comment.liked = next
  comment.likedCount = Math.max(0, (comment.likedCount || 0) + delta)
  try {
    const res = await likeComment({
      type: props.type,
      id: props.id,
      cid: comment.commentId,
      t: next ? 1 : 0
    })
    if (res?.code !== 200) throw new Error('like failed')
  } catch (err) {
    comment.liked = !next
    comment.likedCount = Math.max(0, (comment.likedCount || 0) - delta)
    ui.toast('点赞失败，请重试', 'error')
  }
}

async function remove(comment) {
  try {
    const res = await postComment({
      type: props.type,
      id: props.id,
      t: 0,
      commentId: comment.commentId
    })
    if (res?.code === 200) {
      comments.value = comments.value.filter((c) => c.commentId !== comment.commentId)
      total.value = Math.max(0, total.value - 1)
      ui.toast('评论已删除', 'success')
    } else {
      ui.toast(res?.message || '删除失败', 'error')
    }
  } catch (err) {
    ui.toast('删除失败，请重试', 'error')
  }
}

function isMine(comment) {
  return user.loggedIn && comment?.user?.userId === user.user?.userId
}

function timeText(comment) {
  return comment?.timeStr || (comment?.time ? new Date(comment.time).toLocaleDateString() : '')
}

watch(
  () => [props.type, props.id],
  () => {
    reset()
    load()
  },
  { immediate: true }
)
</script>

<template>
  <section class="p3c">
    <!-- 头部：黄点 + 斜体大标题 + 计数，P5 存档界面语言 -->
    <header class="p3c__head">
      <span class="p3c__head-dot" />
      <h2 class="p3c__title">COMMENTS</h2>
      <span class="p3c__count">{{ totalText }} COMMENTS</span>
    </header>

    <!-- 发表评论 -->
    <div class="p3c__composer">
      <img
        v-if="user.loggedIn && user.user?.avatarUrl"
        class="p3c__avatar"
        :src="`${user.user.avatarUrl}?param=80y80`"
        alt=""
      />
      <div v-else class="p3c__avatar p3c__avatar--guest"><Icon name="user" :size="18" /></div>

      <div class="p3c__composer-main">
        <textarea
          v-model="draft"
          class="p3c__input"
          rows="2"
          :placeholder="user.loggedIn ? 'SAY SOMETHING…' : 'LOG IN TO COMMENT'"
          :disabled="!user.loggedIn || sending"
          @keydown.ctrl.enter.prevent="send"
        />
        <div class="p3c__composer-foot">
          <span class="p3c__hint">CTRL + ENTER</span>
          <button class="p3c__send" :disabled="!user.loggedIn || !draft.trim() || sending" @click="send">
            {{ sending ? 'SENDING…' : 'SEND' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 排序：斜切标签 -->
    <div class="p3c__sorts">
      <button
        v-for="s in SORTS"
        :key="s.value"
        class="p3c__sort"
        :class="{ 'is-active': sort === s.value }"
        @click="changeSort(s.value)"
      >
        {{ s.label }}
      </button>
    </div>

    <!-- 骨架 -->
    <div v-if="loading" class="p3c__skeleton">
      <div v-for="n in 3" :key="n" class="p3c__sk-row">
        <div class="p3c__sk-no" />
        <div class="p3c__sk-bar" />
      </div>
    </div>

    <!-- 错误 -->
    <div v-else-if="error" class="p3c__state">
      <span>{{ error }}</span>
      <button class="p3c__state-btn" @click="load()">RETRY</button>
    </div>

    <!-- 空态 -->
    <div v-else-if="!comments.length" class="p3c__state">NO COMMENTS YET</div>

    <!-- 评论列表：斜向平行四边形行 + 大号楼层数字 + 黄点 -->
    <ul v-else class="p3c__list">
      <li
        v-for="(c, i) in comments"
        :key="c.commentId"
        class="p3c__item"
        :class="{ 'is-hot': (c.likedCount || 0) >= 100, 'is-liked': c.liked }"
        :style="{ '--accent': accentOf(i) }"
      >
        <div class="p3c__row">
          <span class="p3c__portrait">
            <img
              v-if="c.user?.avatarUrl"
              class="p3c__avatar"
              :src="`${c.user.avatarUrl}?param=100y100`"
              alt=""
            />
            <span v-else class="p3c__avatar p3c__avatar--guest"><Icon name="user" :size="18" /></span>
          </span>

          <div class="p3c__body">
            <span class="p3c__label">
              {{ c.user?.nickname || 'ANONYMOUS' }}
              <i v-if="c.user?.vipType" class="p3c__vip">VIP</i>
            </span>
            <p class="p3c__value">{{ c.content }}</p>

            <div v-if="c.beReplied?.length" class="p3c__replied">
              <p v-for="r in c.beReplied" :key="r.commentId || r.beRepliedCommentId">
                <span class="p3c__replied-name">{{ r.user?.nickname }} : </span>{{ r.content }}
              </p>
            </div>

            <div class="p3c__actions">
              <button class="p3c__action p3c__action--like" :class="{ 'is-liked': c.liked }" @click="toggleLike(c)">
                <Icon name="heart" :size="13" :weight="1.9" />
                {{ formatCount(c.likedCount) }}
              </button>
              <button class="p3c__action" @click="startReply(c)">REPLY</button>
              <button v-if="isMine(c)" class="p3c__action" @click="remove(c)">DELETE</button>
            </div>

            <div v-if="replyingTo?.commentId === c.commentId" class="p3c__reply-box">
              <input
                v-model="replyDraft"
                class="p3c__reply-input"
                type="text"
                :placeholder="`REPLY TO ${c.user?.nickname || ''}`"
                @keydown.enter.prevent="sendReply"
              />
              <button class="p3c__send p3c__send--small" :disabled="!replyDraft.trim() || sending" @click="sendReply">
                SEND
              </button>
              <button class="p3c__cancel" @click="replyingTo = null">CANCEL</button>
            </div>
          </div>

          <span class="p3c__meta">
            <i>{{ timeText(c) }}</i>
            <b>{{ formatCount(c.likedCount) }}</b>
          </span>
        </div>
      </li>
    </ul>

    <div v-if="hasMore && !loading" class="p3c__more">
      <button class="p3c__send" :disabled="moreLoading" @click="load({ append: true })">
        {{ moreLoading ? 'LOADING…' : 'MORE' }}
      </button>
    </div>
  </section>
</template>

<style scoped lang="scss">
/* P5 存档界面风格：深蓝底 + 斜向平行四边形行 + 大号数字 + 黄点点缀，
   热评/已赞行蓝底粉红描边。整体压在背景视频上，保持半透明可透出人物。 */
.p3c {
  color: #fff;
  font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
  padding: 2px 0 10px;
}

/* ---- 头部 ---- */
.p3c__head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}

.p3c__head-dot {
  width: clamp(10px, 0.8vw, 15px);
  height: clamp(10px, 0.8vw, 15px);
  flex: none;
  border-radius: 50%;
  background: #ffd23f;
  box-shadow: 0 0 10px rgba(255, 210, 63, 0.7);
}

.p3c__title {
  margin: 0;
  font-family: 'P3 Rodin', 'Arial Black', sans-serif;
  font-style: italic;
  font-weight: 900;
  font-size: clamp(20px, 1.6vw, 32px);
  letter-spacing: -0.04em;
  color: #fff;
  text-shadow: 0 2px 0 rgba(2, 12, 48, 0.9), 0 0 14px rgba(2, 12, 48, 0.6);
  transform: skewX(-8deg);
}

.p3c__count {
  flex: none;
  font-size: clamp(9px, 0.72vw, 13px);
  letter-spacing: 0.08em;
  color: rgba(150, 210, 255, 0.7);
  text-shadow: 0 1px 4px rgba(2, 10, 42, 0.85);
}

/* ---- 发表框 ---- */
.p3c__composer {
  display: flex;
  gap: 12px;
  margin-bottom: 14px;
}

.p3c__composer-main {
  flex: 1;
  min-width: 0;
}

.p3c__avatar {
  width: clamp(38px, 3vw, 56px);
  height: clamp(38px, 3vw, 56px);
  flex: none;
  object-fit: cover;
  border: 1.5px solid rgba(255, 255, 255, 0.7);
  background: rgba(6, 24, 80, 0.6);
  color: rgba(200, 228, 255, 0.7);

  &--guest {
    display: grid;
    place-items: center;
  }
}

.p3c__input {
  width: 100%;
  min-height: clamp(56px, 5vw, 78px);
  padding: 10px 12px;
  border: 1px solid rgba(125, 200, 255, 0.4);
  border-radius: 0;
  background: rgba(4, 16, 58, 0.7);
  color: #fff;
  font-family: inherit;
  font-size: clamp(14px, 1.05vw, 21px);
  line-height: 1.55;
  resize: vertical;
  outline: none;
  transition: border-color 0.16s, background 0.16s;

  &::placeholder {
    color: rgba(200, 228, 255, 0.6);
  }

  &:focus {
    border-color: rgba(125, 200, 255, 0.9);
    background: rgba(5, 20, 70, 0.58);
  }

  &:disabled {
    opacity: 0.55;
  }
}

.p3c__composer-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 8px;
}

.p3c__hint {
  font-size: clamp(9px, 0.7vw, 13px);
  letter-spacing: 0.1em;
  color: rgba(200, 228, 255, 0.45);
}

/* 斜切 SEND / MORE / 回复按钮 */
.p3c__send {
  min-width: clamp(76px, 6vw, 112px);
  height: clamp(28px, 2.2vw, 42px);
  padding: 0 clamp(12px, 1.2vw, 22px);
  border: 0;
  clip-path: polygon(9% 0, 100% 0, 91% 100%, 0 100%);
  background: #ff2d5e;
  color: #fff;
  font-family: inherit;
  font-style: italic;
  font-size: clamp(12px, 0.94vw, 18px);
  letter-spacing: 0.06em;
  cursor: pointer;
  transition: background 0.16s, transform 0.16s;

  &:hover:not(:disabled) {
    background: #ff4d78;
    transform: translateX(2px);
  }

  &:disabled {
    opacity: 0.4;
    cursor: default;
  }

  &--small {
    min-width: 68px;
  }
}

/* ---- 排序 ---- */
.p3c__sorts {
  display: flex;
  gap: 6px;
  padding-bottom: 12px;
  margin-bottom: 4px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
}

.p3c__sort {
  padding: 6px clamp(10px, 1vw, 18px);
  border: 0;
  clip-path: polygon(9% 0, 100% 0, 91% 100%, 0 100%);
  background: rgba(125, 200, 255, 0.14);
  color: rgba(200, 236, 255, 0.72);
  font-family: inherit;
  font-style: italic;
  font-size: clamp(11px, 0.86vw, 16px);
  letter-spacing: 0.06em;
  cursor: pointer;
  transition: background 0.16s, color 0.16s;

  &:hover {
    background: rgba(125, 200, 255, 0.3);
    color: #fff;
  }

  &.is-active {
    background: #2b5cff;
    color: #fff;
  }
}

/* ---- 评论列表：Persona3Portfolio about-row 风格。
   墨黑斜切底 + 左侧彩色 accent 竖条 + label（彩色大写小字）+ value（白字）+ meta（右侧彩色） ---- */
.p3c__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.p3c__item {
  .p3c__row {
    position: relative;
    isolation: isolate;
    display: flex;
    align-items: flex-start;
    gap: 0.9rem;
    padding: 0.55rem 1rem 0.6rem 0.95rem;
    transform: skewX(-12deg);
    transform-origin: left center;

    /* 墨黑斜切底 + 右下淡蓝投影（对齐 about-row::before） */
    &::before {
      content: '';
      position: absolute;
      inset: 0;
      z-index: -1;
      background: #05060a;
      transform: skewX(-12deg);
      transform-origin: left center;
      box-shadow: 5px 5px 0 rgba(0, 40, 120, 0.16);
    }

    /* 左侧彩色 accent 竖条 */
    &::after {
      content: '';
      position: absolute;
      top: 0;
      bottom: 0;
      left: -1px;
      width: 5px;
      background: var(--accent);
      transform: skewX(-12deg);
      transform-origin: left center;
    }

    /* 内容回正 */
    & > * {
      transform: skewX(12deg);
    }
  }

  /* 热评 / 已赞：整行换红 accent 竖条 */
  &.is-hot .p3c__row::after,
  &.is-liked .p3c__row::after {
    background: #ff2a4f;
  }
}

.p3c__portrait {
  flex: none;
  width: clamp(38px, 3vw, 52px);
  height: clamp(38px, 3vw, 52px);
  overflow: hidden;
  border: 2px solid rgba(247, 253, 255, 0.9);
  background: #001a6e;
  display: grid;
  place-items: center;

  .p3c__avatar {
    width: 100%;
    height: 100%;
    object-fit: cover;
    filter: grayscale(1) contrast(1.35) brightness(1.02);
  }
}

.p3c__avatar--guest {
  color: rgba(200, 228, 255, 0.7);
}

.p3c__body {
  flex: 1;
  min-width: 0;
}

/* label：彩色大写小字（昵称） */
.p3c__label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: 'P3 Rodin', 'Arial Black', sans-serif;
  font-style: italic;
  font-weight: 900;
  font-size: clamp(0.6rem, 0.68vw, 0.74rem);
  letter-spacing: 0.14em;
  line-height: 1.1;
  text-transform: uppercase;
  color: var(--accent);
}

.p3c__vip {
  padding: 0 4px;
  border: 1px solid currentColor;
  font-size: clamp(0.5rem, 0.56vw, 0.62rem);
  letter-spacing: 0.08em;
  font-style: normal;
}

/* value：白色正文 */
.p3c__value {
  margin: 0.3rem 0 0;
  font-family: 'P3 NewRodin', var(--font-sans), sans-serif;
  font-weight: 600;
  font-size: clamp(0.85rem, 1vw, 1.05rem);
  line-height: 1.4;
  color: #f7fdff;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
  word-break: break-word;
}

/* meta：右侧彩色斜体（时间 + 点赞数） */
.p3c__meta {
  flex: none;
  align-self: center;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.2rem;
  font-family: 'P3 Rodin', 'Arial Black', sans-serif;
  font-style: italic;
  font-weight: 700;
  color: var(--accent);

  i {
    font-style: italic;
    font-size: clamp(0.52rem, 0.58vw, 0.64rem);
    opacity: 0.75;
    letter-spacing: 0.04em;
  }

  b {
    font-size: clamp(0.82rem, 0.96vw, 1rem);
    letter-spacing: 0.04em;
  }
}

.p3c__replied {
  margin-top: 8px;
  padding: 8px 12px;
  background: rgba(6, 24, 80, 0.42);
  border-left: 2px solid var(--accent);
  font-size: clamp(12px, 0.94vw, 18px);
  line-height: 1.6;
  color: rgba(220, 238, 255, 0.82);

  p {
    margin: 0;
  }
}

.p3c__replied-name {
  color: #9fdcff;
}

.p3c__actions {
  display: flex;
  align-items: center;
  gap: clamp(12px, 1.2vw, 22px);
  margin-top: 10px;
}

.p3c__action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0;
  border: 0;
  background: transparent;
  color: rgba(200, 228, 255, 0.62);
  font-family: inherit;
  font-style: italic;
  font-size: clamp(11px, 0.86vw, 16px);
  letter-spacing: 0.04em;
  cursor: pointer;
  transition: color 0.16s, transform 0.16s;

  &:hover {
    color: #fff;
    transform: translateX(2px);
  }

  &--like.is-liked {
    color: #ff6d90;
  }
}

.p3c__reply-box {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

.p3c__reply-input {
  flex: 1;
  min-width: 0;
  padding: 7px 10px;
  border: 1px solid rgba(125, 200, 255, 0.45);
  border-radius: 0;
  background: rgba(5, 20, 70, 0.6);
  color: #fff;
  font: inherit;
  font-size: clamp(12px, 0.94vw, 18px);
  outline: none;

  &::placeholder {
    color: rgba(200, 228, 255, 0.45);
  }
}

.p3c__cancel {
  padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, 0.28);
  background: transparent;
  color: rgba(255, 255, 255, 0.7);
  font-family: inherit;
  font-size: clamp(10px, 0.8vw, 15px);
  cursor: pointer;
}

/* ---- 状态 / 骨架 / 更多 ---- */
.p3c__state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 40px 0;
  font-size: clamp(12px, 0.94vw, 18px);
  letter-spacing: 0.08em;
  color: rgba(214, 238, 255, 0.6);
}

.p3c__state-btn {
  padding: 5px 14px;
  border: 1px solid rgba(255, 255, 255, 0.32);
  background: transparent;
  color: #fff;
  font-family: inherit;
  font-size: clamp(11px, 0.86vw, 16px);
  cursor: pointer;
}

.p3c__skeleton {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 16px;
}

.p3c__sk-row {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 12px;
  background: rgba(6, 22, 74, 0.5);
  transform: skewX(-5deg);
}

.p3c__sk-no {
  width: clamp(30px, 2.4vw, 44px);
  height: clamp(22px, 1.9vw, 34px);
  flex: none;
  background: rgba(255, 210, 63, 0.18);
  animation: p3c-pulse 1.4s infinite ease-in-out;
}

.p3c__sk-bar {
  flex: 1;
  height: clamp(12px, 1vw, 18px);
  background: rgba(125, 200, 255, 0.14);
  animation: p3c-pulse 1.4s infinite ease-in-out;
}

.p3c__more {
  display: flex;
  justify-content: center;
  padding: 20px 0 6px;
}

@keyframes p3c-pulse {
  0%, 100% { opacity: 0.45; }
  50% { opacity: 1; }
}
</style>
