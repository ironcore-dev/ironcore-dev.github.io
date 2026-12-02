<script setup>
import DefaultTheme from 'vitepress/theme'
import { useData } from 'vitepress'
import BlogPostMeta from './components/BlogPostMeta.vue'

const { frontmatter } = useData()
</script>

<template>
  <DefaultTheme.Layout>
    <template #doc-before>
      <header v-if="frontmatter.authors" class="vp-doc">
        <h1>{{ frontmatter.title }}</h1>
        <BlogPostMeta
          :publishdate="frontmatter.publishdate"
          :authors="frontmatter.authors"
          :tags="frontmatter.tags"
        />
      </header>
    </template>
  </DefaultTheme.Layout>
</template>
