<script setup>
import { data as posts } from './posts.data.mts'
import BlogPostMeta from '../.vitepress/theme/components/BlogPostMeta.vue'

const years = [...new Set(posts.map((post) => post.publishdate.slice(0, 4)))]
</script>

# Blog

News, announcements, and technical deep dives from the IronCore project.

<div v-for="year of years" :key="year">
  <h2>{{ year }}</h2>
  <ul>
    <li v-for="post of posts.filter((post) => post.publishdate.startsWith(year))" :key="post.url">
      <a :href="post.url">{{ post.title }}</a>
      <BlogPostMeta
        :publishdate="post.publishdate"
        :authors="post.authors"
        :tags="post.tags"
      />
    </li>
  </ul>
</div>
