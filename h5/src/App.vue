<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'
import PromptComposer from './components/PromptComposer.vue'
import TaskCard from './components/TaskCard.vue'
import { DEFAULT_MODEL, DURATION_DEFAULT, DURATION_MAX, DURATION_MIN } from './constants'
import type { ComposerForm } from './types'
import { useTasks, type H5Task } from './useTasks'

const FORM_KEY = 'huobao-h5-form-v1'

const { tasks, submitting, submit, remove, clearFinished } = useTasks()

function defaultForm(): ComposerForm {
  return {
    prompt: '',
    model: DEFAULT_MODEL,
    duration: DURATION_DEFAULT,
    ratio: '9:16',
    resolution: '720p',
    generateAudio: true,
  }
}

const form = ref<ComposerForm>(defaultForm())
const notice = ref<{ type: 'ok' | 'error'; text: string } | null>(null)
let noticeTimer: number | undefined

function showNotice(type: 'ok' | 'error', text: string) {
  notice.value = { type, text }
  if (noticeTimer !== undefined) window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => (notice.value = null), type === 'error' ? 12000 : 3200)
}

function validDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= DURATION_MIN && value <= DURATION_MAX
}

onMounted(() => {
  try {
    const raw = localStorage.getItem(FORM_KEY)
    if (raw) {
      const saved = JSON.parse(raw)
      form.value = { ...form.value, ...saved, prompt: '', duration: validDuration(saved.duration) ? saved.duration : DURATION_DEFAULT }
    }
  } catch {
    // 忽略损坏的草稿
  }
})

watch(
  form,
  (value) => {
    try {
      localStorage.setItem(FORM_KEY, JSON.stringify({ ...value, prompt: '' }))
    } catch {
      // 隐私模式忽略
    }
  },
  { deep: true },
)

async function run(payload: ComposerForm) {
  try {
    await submit({
      prompt: payload.prompt.trim(),
      model: payload.model,
      duration: payload.duration,
      aspect_ratio: payload.ratio,
      resolution: payload.resolution,
      generate_audio: payload.generateAudio,
    })
    showNotice('ok', '已提交，正在排队生成')
    await nextTick()
    document.querySelector('.tasks')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  } catch (err) {
    showNotice('error', err instanceof Error ? err.message : '提交失败，请稍后重试')
  }
}

function handleSubmit() {
  const prompt = form.value.prompt.trim()
  if (!prompt) {
    showNotice('error', '先写一句画面描述')
    return
  }
  void run({ ...form.value, prompt })
}

function handleRetry(task: H5Task) {
  if (submitting.value) return
  if (!validDuration(task.duration)) {
    showNotice('error', `请重新选择 ${DURATION_MIN}–${DURATION_MAX} 秒的时长后提交`)
    return
  }
  void run({
    prompt: task.prompt,
    model: task.model,
    duration: task.duration,
    ratio: task.ratio === '16:9' ? '16:9' : '9:16',
    resolution: task.resolution ?? '720p',
    generateAudio: task.generateAudio ?? true,
  })
}
</script>

<template>
  <div class="app">
    <div class="glow glow-a" aria-hidden="true"></div>
    <div class="glow glow-b" aria-hidden="true"></div>

    <header class="hero">
      <div class="badge"><span class="dot"></span>Geega · Seedance</div>
      <h1>一句话<span class="grad">出片</span></h1>
      <p class="sub">写下一个镜头，选好模型，生成 {{ DURATION_MIN }}–{{ DURATION_MAX }} 秒视频</p>
    </header>

    <main class="content">
      <PromptComposer v-model="form" :busy="submitting" @submit="handleSubmit" />

      <section v-if="tasks.length" class="tasks">
        <div class="section-head">
          <h2>生成记录 <em>{{ tasks.length }}</em></h2>
          <button class="link-btn" type="button" @click="clearFinished">清空已结束</button>
        </div>
        <TaskCard
          v-for="task in tasks"
          :key="task.id"
          :task="task"
          @retry="handleRetry(task)"
          @remove="remove(task.id)"
        />
      </section>

      <p v-else class="empty">还没有生成记录，写下你的第一个镜头</p>
    </main>

    <footer class="foot">视频生成后自动落盘，支持保存与分享</footer>

    <Transition name="toast">
      <div v-if="notice" class="toast" :class="notice.type">{{ notice.text }}</div>
    </Transition>
  </div>
</template>
