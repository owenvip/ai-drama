<script setup lang="ts">
import { computed, ref } from 'vue'
import { DURATION_MAX, DURATION_MIN, EXAMPLE_PROMPTS, VIDEO_MODELS } from '../constants'
import type { ComposerForm } from '../types'

const form = defineModel<ComposerForm>({ required: true })
const props = defineProps<{ busy: boolean }>()
const emit = defineEmits<{ submit: [] }>()

const focused = ref(false)
const charCount = computed(() => form.value.prompt.trim().length)
const currentModel = computed(() => VIDEO_MODELS.find((m) => m.id === form.value.model))

function fillExample(text: string) {
  form.value.prompt = text
}

function submit() {
  if (charCount.value === 0 || props.busy) return
  emit('submit')
}
</script>

<template>
  <section class="composer" :class="{ 'is-focused': focused }">
    <div class="field">
      <div class="field-head">
        <label for="prompt">画面描述</label>
        <span class="counter" :class="{ warn: charCount > 2000 }">{{ charCount }}</span>
      </div>
      <textarea
        id="prompt"
        v-model="form.prompt"
        rows="5"
        maxlength="2000"
        placeholder="描述一个镜头：场景、主体动作、镜头运动、光线氛围、声音…"
        @focus="focused = true"
        @blur="focused = false"
      ></textarea>
      <div class="chips">
        <button
          v-for="example in EXAMPLE_PROMPTS"
          :key="example"
          type="button"
          class="chip"
          @click="fillExample(example)"
        >
          {{ example.slice(0, 9) }}…
        </button>
      </div>
    </div>

    <div class="field">
      <div class="field-head">
        <label for="model">视频模型</label>
        <span class="hint">{{ currentModel?.hint }}</span>
      </div>
      <div class="select-wrap">
        <select id="model" v-model="form.model">
          <option v-for="model in VIDEO_MODELS" :key="model.id" :value="model.id">
            {{ model.label }}
          </option>
        </select>
        <span class="caret" aria-hidden="true">▾</span>
      </div>
    </div>

    <div class="field">
      <div class="field-head">
        <label for="duration">时长</label>
        <span class="value">{{ form.duration }} 秒</span>
      </div>
      <input
        id="duration"
        v-model.number="form.duration"
        class="range"
        type="range"
        :min="DURATION_MIN"
        :max="DURATION_MAX"
        step="1"
      />
      <div class="range-scale">
        <span>{{ DURATION_MIN }}s</span><span>{{ DURATION_MAX }}s</span>
      </div>
    </div>

    <div class="field row-field">
      <div class="field">
        <div class="field-head"><label>画幅</label></div>
        <div class="segmented">
          <button
            type="button"
            :class="{ active: form.ratio === '9:16' }"
            @click="form.ratio = '9:16'"
          >
            竖屏 9:16
          </button>
          <button
            type="button"
            :class="{ active: form.ratio === '16:9' }"
            @click="form.ratio = '16:9'"
          >
            横屏 16:9
          </button>
        </div>
      </div>

      <div class="field">
        <div class="field-head"><label>清晰度</label></div>
        <div class="segmented">
          <button
            type="button"
            :class="{ active: form.resolution === '720p' }"
            @click="form.resolution = '720p'"
          >
            720p
          </button>
          <button
            type="button"
            :class="{ active: form.resolution === '480p' }"
            @click="form.resolution = '480p'"
          >
            480p
          </button>
        </div>
      </div>
    </div>

    <label class="switch-row">
      <span>
        <strong>生成音轨</strong>
        <em>关闭后只出画面，后期再配音</em>
      </span>
      <input v-model="form.generateAudio" type="checkbox" />
      <i class="switch" aria-hidden="true"></i>
    </label>

    <button class="submit" type="button" :disabled="busy || charCount === 0" @click="submit">
      <span v-if="busy" class="spinner" aria-hidden="true"></span>
      <span>{{ busy ? '提交中…' : '生成视频' }}</span>
    </button>
  </section>
</template>
