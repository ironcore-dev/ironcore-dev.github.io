# IronCore Project Landing Page and Central Documentation

[![REUSE status](https://api.reuse.software/badge/github.com/ironcore-dev/ironcore-dev.github.io)](https://api.reuse.software/info/github.com/ironcore-dev/ironcore-dev.github.io)
[![GitHub License](https://img.shields.io/static/v1?label=License&message=Apache-2.0&color=blue)](LICENSE)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://makeapullrequest.com)

Welcome to the IronCore Project Documentation. This is the central source for all components of the IronCore project.
This repository holds the multi-repository configuration for the [IronCore-based](https://github.com/ironcore-dev) documentation.
Here you’ll find detailed guides, architecture overviews, usage instructions, and developer documentation.

## Running the Documentation Locally

To build and run the documentation container locally, run:

```
make startdocs
```

Then open your browser and navigate to http://localhost:5173/ to view the documentation site.

## Adding a Blog Post

Create a Markdown file with a meaningful name under the publication year in `docs/blog/`, such as
`docs/blog/2025/my-awesome-post.md`, and add the following frontmatter:

```yaml
---
title: Your Awesome Blog Post
description: "A brief description of your post"
publishdate: '2025-06-24'
authors:
  - name: Your Name
    login: your-github-handle
tags:
  - community-event
---
```

Write the post content below the frontmatter without repeating the title as a top-level heading. Add additional
entries under `authors` for multiple authors. The post URL follows its year directory and filename, for example
`/blog/2025/my-awesome-post`.

## Cleaning Up

To remove unused Docker containers for this project, run:
```
make cleandocs
```

## Licensing

Copyright 2025 SAP SE or an SAP affiliate company and IronCore contributors. Please see our [LICENSE](LICENSE) for 
copyright and license information. Detailed information including third-party components and their licensing/copyright 
information is available [via the REUSE tool](https://api.reuse.software/info/github.com/ironcore-dev/ironcore-dev.github.io).
