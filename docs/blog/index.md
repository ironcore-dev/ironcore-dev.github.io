<script setup>
import { data as posts } from './posts.data.mts'
import BlogPostMeta from '../.vitepress/theme/components/BlogPostMeta.vue'
</script>

# Blog

News, announcements, and technical deep dives from the IronCore project.

## Posts

<ul>
  <li v-for="post of posts" :key="post.url">
    <a :href="post.url">{{ post.title }}</a>
    <BlogPostMeta
      :publishdate="post.publishdate"
      :authors="post.authors"
      :tags="post.tags"
    />
  </li>
</ul>
