<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { VIDEO_MODELS } from '../constants'
import type { H5Task } from '../useTasks'

const props = defineProps<{ task: H5Task }>()
defineEmits<{ retry: []; remove: [] }>()

const actualDuration = ref<number>()
function updateDuration(event: Event) {
  const seconds = (event.currentTarget as HTMLVideoElement).duration
  if (Number.isFinite(seconds) && seconds > 0) actualDuration.value = Math.round(seconds * 100) / 100
}

const now = ref(Date.now())
let ticker: number | undefined

onMounted(() => {
  ticker = window.setInterval(() => (now.value = Date.now()), 1000)
})
onBeforeUnmount(() => {
  if (ticker !== undefined) window.clearInterval(ticker)
})

const active = computed(() => props.task.status === 'pending' || props.task.status === 'processing')

const statusText = computed(
  () =>
    ({ pending: '排队中', processing: '生成中', completed: '已完成', failed: '失败' } as const)[
      props.task.status
    ],
)

const modelLabel = computed(
  () => VIDEO_MODELS.find((m) => m.id === props.task.model)?.label || props.task.model,
)

const elapsedText = computed(() => {
  const ms = (props.task.finishedAt ?? now.value) - props.task.startedAt
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
})

const filename = computed(() => `huobao-${props.task.id}.mp4`)
</script>

<template>
  <article class="task" :class="`is-${task.status}`">
    <header class="task-head">
      <span class="pill">
        <i class="pulse" aria-hidden="true"></i>
        {{ statusText }}
      </span>
      <span class="stamp">{{ elapsedText }}</span>
    </header>

    <p class="task-prompt">{{ task.prompt }}</p>

    <div class="task-meta">
      <span>#{{ task.id }}</span>
      <i>·</i>
      <span>{{ modelLabel }}</span>
      <i>·</i>
      <span v-if="actualDuration">{{ actualDuration }}s</span>
      <span v-else>{{ task.duration ? `指定 ${task.duration}s` : '自动时长' }}</span>
      <i>·</i>
      <span>{{ task.ratio }}</span>
    </div>

    <div v-if="active" class="task-progress">
      <div class="track"><i></i></div>
      <span>视频生成通常 1–3 分钟，可切到后台，回来会继续查</span>
    </div>

    <p v-else-if="task.status === 'failed'" class="task-error">
      {{ task.errorMsg || '视频生成失败' }}
    </p>

    <video
      v-else-if="task.src"
      class="task-video"
      :src="task.src"
      controls
      playsinline
      webkit-playsinline
      x5-playsinline
      preload="metadata"
      @durationchange="updateDuration"
    ></video>

    <p v-if="task.netError && active" class="task-net">网络波动，正在重试：{{ task.netError }}</p>

    <footer class="task-actions">
      <a v-if="task.src" class="ghost-btn" :href="task.src" :download="filename" target="_blank" rel="noreferrer">
        保存视频
      </a>
      <button class="ghost-btn" type="button" @click="$emit('retry')">重新生成</button>
      <button class="ghost-btn danger" type="button" @click="$emit('remove')">删除</button>
    </footer>
  </article>
</template>
