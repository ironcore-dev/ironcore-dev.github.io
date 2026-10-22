<script setup>
import { computed } from 'vue'

const props = defineProps({
  publishdate: { type: [String, Date], default: '' },
  authors: { type: Array, default: () => [] },
  tags: { type: Array, default: () => [] },
})

const formattedPublishDate = computed(() =>
  props.publishdate instanceof Date
    ? props.publishdate.toISOString().slice(0, 10)
    : String(props.publishdate).slice(0, 10),
)
</script>

<template>
  <div class="blog-post-meta">
    <time v-if="formattedPublishDate" :datetime="formattedPublishDate">
      {{ formattedPublishDate }}
    </time>
    <span v-if="formattedPublishDate && authors.length" aria-hidden="true">·</span>
    <div v-if="authors.length" class="blog-post-authors">
      <span v-for="author in authors" :key="author.login" class="blog-post-author">
        <img
          :src="author.avatar || `https://github.com/${author.login}.png`"
          :alt="`${author.name}'s GitHub avatar`"
          class="blog-post-avatar"
          width="24"
          height="24"
        >
        <span>{{ author.name }}</span>
        <a :href="`https://github.com/${author.login}`">@{{ author.login }}</a>
      </span>
    </div>
    <span v-if="(formattedPublishDate || authors.length) && tags.length" aria-hidden="true">·</span>
    <div v-if="tags.length" class="blog-post-tags">
      <span v-for="tag in tags" :key="tag">#{{ tag }}</span>
    </div>
  </div>
</template>

<style scoped>
.blog-post-meta,
.blog-post-authors,
.blog-post-tags,
.blog-post-author {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
}

.blog-post-meta {
  gap: 8px;
  margin-top: 12px;
  color: var(--vp-c-text-2);
  font-size: 14px;
  line-height: 24px;
}

.blog-post-authors {
  gap: 16px;
}

.blog-post-tags {
  gap: 8px;
}

.blog-post-author {
  gap: 6px;
}

.blog-post-avatar {
  width: 24px;
  height: 24px;
  border-radius: 50%;
}
</style>
