import { createContentLoader } from 'vitepress'

export default createContentLoader('blog/**/*.md', {
  transform(data) {
    return data
      .filter(({ url }) => url !== '/blog/')
      .map(({ frontmatter, url }) => ({
        title: String(frontmatter.title ?? url),
        publishdate: frontmatter.publishdate instanceof Date
          ? frontmatter.publishdate.toISOString().slice(0, 10)
          : String(frontmatter.publishdate ?? ''),
        authors: frontmatter.authors ?? [],
        tags: frontmatter.tags ?? [],
        url: url.replace(/\.html$/, ''),
      }))
      .sort((a, b) => b.publishdate.localeCompare(a.publishdate))
      .slice(0, 10)
  },
})
