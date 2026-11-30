<script setup>
import { computed } from 'vue'

const props = defineProps({
  source: { type: String, default: '' }
})

/**
 * 极简 Markdown → 结构化节点。
 * 只处理更新日志里真正会出现的语法：标题、无序/有序列表、分隔线、段落、
 * 行内 **粗体** 与 `代码`。不用 v-html，避免任何注入风险。
 */
const blocks = computed(() => {
  const lines = String(props.source || '').split(/\r?\n/)
  const out = []
  let list = null

  const flush = () => {
    if (list && list.items.length) out.push(list)
    list = null
  }

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '')
    if (!line.trim()) {
      flush()
      continue
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/)
    if (h) {
      flush()
      out.push({ type: 'h', level: h[1].length, text: h[2] })
      continue
    }
    if (/^([-*_])\1{2,}$/.test(line.trim())) {
      flush()
      out.push({ type: 'hr' })
      continue
    }
    const li = line.match(/^\s*[-*+]\s+(.*)$/)
    if (li) {
      if (!list) list = { type: 'ul', items: [] }
      list.items.push(li[1])
      continue
    }
    const ol = line.match(/^\s*(\d+)[.)]\s+(.*)$/)
    if (ol) {
      if (!list) list = { type: 'ol', items: [] }
      list.items.push(ol[2])
      continue
    }
    flush()
    out.push({ type: 'p', text: line })
  }
  flush()
  return out
})

/** 行内语法切成片段：{ t: 'text' | 'strong' | 'code' } */
function segments(text) {
  const out = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let last = 0
  let m
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) })
    const token = m[0]
    if (token.startsWith('**')) out.push({ t: 'strong', v: token.slice(2, -2) })
    else out.push({ t: 'code', v: token.slice(1, -1) })
    last = m.index + token.length
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) })
  return out
}
</script>

<template>
  <div class="md">
    <template v-for="(b, i) in blocks" :key="i">
      <h1 v-if="b.type === 'h' && b.level === 1" class="md__h md__h--1">{{ b.text }}</h1>
      <h2 v-else-if="b.type === 'h' && b.level === 2" class="md__h md__h--2">{{ b.text }}</h2>
      <h3 v-else-if="b.type === 'h'" class="md__h md__h--3">{{ b.text }}</h3>
      <hr v-else-if="b.type === 'hr'" class="md__hr" />
      <ul v-else-if="b.type === 'ul'" class="md__list">
        <li v-for="(item, j) in b.items" :key="j">
          <template v-for="(s, k) in segments(item)" :key="k">
            <strong v-if="s.t === 'strong'">{{ s.v }}</strong>
            <code v-else-if="s.t === 'code'" class="md__code">{{ s.v }}</code>
            <template v-else>{{ s.v }}</template>
          </template>
        </li>
      </ul>
      <ol v-else-if="b.type === 'ol'" class="md__list md__list--num">
        <li v-for="(item, j) in b.items" :key="j">
          <template v-for="(s, k) in segments(item)" :key="k">
            <strong v-if="s.t === 'strong'">{{ s.v }}</strong>
            <code v-else-if="s.t === 'code'" class="md__code">{{ s.v }}</code>
            <template v-else>{{ s.v }}</template>
          </template>
        </li>
      </ol>
      <p v-else class="md__p">
        <template v-for="(s, k) in segments(b.text)" :key="k">
          <strong v-if="s.t === 'strong'">{{ s.v }}</strong>
          <code v-else-if="s.t === 'code'" class="md__code">{{ s.v }}</code>
          <template v-else>{{ s.v }}</template>
        </template>
      </p>
    </template>
  </div>
</template>

<style scoped lang="scss">
.md {
  color: var(--ink);
  font-size: 12px;
  line-height: 1.75;
}

.md__h {
  margin: 14px 0 6px;
  font-weight: 700;

  &--1 {
    font-size: 16px;
    margin-top: 0;
  }

  &--2 {
    font-size: 14px;
    padding-bottom: 4px;
    border-bottom: 1px solid var(--line);
  }

  &--3 {
    font-size: 12.5px;
    color: var(--accent);
    letter-spacing: 0.02em;
  }
}

.md__p {
  margin: 6px 0;
  color: var(--ink-soft, var(--ink));
}

.md__list {
  margin: 6px 0;
  padding-left: 18px;
  color: var(--ink-soft, var(--ink));

  li {
    margin: 3px 0;
  }

  &--num {
    list-style: decimal;
  }
}

.md__hr {
  margin: 12px 0;
  border: 0;
  border-top: 1px solid var(--line);
}

.md__code {
  padding: 1px 5px;
  background: var(--accent-weak);
  color: var(--ink);
  font-size: 11px;
}

strong {
  color: var(--ink);
  font-weight: 700;
}
</style>
