# AGENTS.md

## Project

Blog pribadi berbasis Astro + Tailwind CSS, di-deploy ke Cloudflare Pages. Design: neo-brutalism.

## Commands

```bash
rtk npm install          # install dependencies
rtk npm run dev          # dev server (localhost:4321)
rtk npm run build        # production build ke dist/
rtk npm run preview      # preview build locally
rtk npm run og           # regenerate the Open Graph image (builds, then captures)
```

## Stack

- **Astro 5** — static site generator, content collections, MDX
- **Tailwind CSS 3** — styling, dark mode via `dark:` variant
- **Cloudflare Pages** — deployment via `@astrojs/cloudflare` adapter
- **Shiki** — syntax highlighting (via rehype-prism-plus)
- **KaTeX** — math typesetting
- **remark-github-blockquote-alert** — GitHub-style alerts

## Structure

```
src/
├── components/     # Astro components (Header, Footer, Card, dll)
├── content/        # Content collections
│   ├── blog/       # Blog posts (.md/.mdx)
│   ├── authors/    # Author profiles
│   └── projects/   # Project data (JSON)
├── data/           # Site config (siteMetadata, headerNavLinks)
├── layouts/        # Base layout templates
├── pages/          # Route pages
├── styles/         # Global CSS
└── utils/          # Helpers (readingTime, TOC, dll)
public/             # Static assets
```

## Conventions

- **Content**: Blog posts di `src/content/blog/`, frontmatter wajib: `title`, `date`, `tags`, `authors`, `postLayout` (jangan pakai `layout` — Astro 5 menganggapnya field reserved)
- **Layouts**: `PostLayout` (2-column), `PostSimple`, `PostBanner`
- **Styling**: Neo-brutalism — border-2 border-black, shadow offset, warna kontras, tanpa border-radius
- **Dark mode**: Toggle via ThemeSwitch, simpan di localStorage
- **Images**: Taruh di `public/static/images/`
- **SEO**: Setiap page wajib set title, description, canonical URL

## Content Schema

Blog post frontmatter:
```yaml
title: string (required)
date: date (required)
tags: string[]
authors: string[] (default: ['default'])
postLayout: PostLayout | PostSimple | PostBanner  # `layout` is reserved by Astro 5
summary: string
images: string[]
draft: boolean
lastmod: date
canonicalUrl: string
series: string          # posts sharing this value form a reading path at /series/
seriesPart: number      # order within the series; falls back to date order
```

### Reader features

- **Series**: set `series` (and optionally `seriesPart`) in frontmatter. The post
  gets a wired series rail (marking the current part and recording read state in
  localStorage `series-read:<slug>`), and prev/next follow the series instead of
  the archive. `/series/` lists every series and its page leads with
  `SeriesSchematic` (6-station bus, READ/UNREAD chips, default target = first
  unread) above the plain index list. Logic lives in `src/utils/series.ts`.
- **Command console**: `src/components/SearchButton.astro` opens a modal palette
  backed by the unified `/search.json` (posts, series, tags, pages) plus local
  actions (toggle theme, copy link, back to top), recent history in localStorage
  `palette-recent-v1`, grouped results, title-subsequence fuzzy fallback, and
  full keyboard navigation.
- **Mermaid viewer + prose reveal**: `src/components/MermaidDiagrams.astro`
  wraps rendered diagrams with an Expand button opening a pan/zoom dialog with
  copy-source and SVG download. Article sections use a scroll-driven `view()`
  reveal (disabled under reduced motion).
- **Related posts**: ranked by tag overlap (weighted 3x) then shared title words,
  in `src/utils/series.ts`. Posts sharing nothing are dropped, not padded in.
- **Code copy + heading anchors**: `src/components/ProseEnhancements.astro`,
  progressive enhancement over the rendered prose.
- **Chapter scrubber**: article pages add a mobile TOC slider (`role="slider"`,
  44px track, drag to preview/release to jump, arrows/Home/End) and station
  nodes on the desktop TOC rail with a `pos · pct · min left` readout. Visits
  record in localStorage `read-posts` (max 100). Hidden without JS; instant
  jumps under reduced motion.
- **Topic topology**: `/tags/` draws co-occurrence wires (SVG overlay) between
  tag nodes, default-selects the largest tag, syncs the selection to the hash,
  and fills a per-tag detail panel with related-tag jumps and posts. Nodes stay
  plain links without JS; the plain "All tags" list remains below.
- **Archive flight recorder**: `/blog/` filters the single server-rendered post
  list by text, tag, series, read state (`read-posts` + `series-read:*`), and
  sort, syncing `q/tag/series/read/sort` to the URL; read chips and an empty
  fault readout with clear action. Controls stay hidden without JS; discrete
  changes use a View Transition unless reduced motion is set.
- **Hero topology readout**: `src/components/TopologyDiagram.astro` is an
  interactive schematic on the home page — select a cluster, `Reconcile` heals
  the illustrative fault once, `Inject fault` replays, and a pause/play toggle
  stops the idle sync pulse. Controls and the loop stay hidden without JS; the
  OG card renders `interactive={false}` so the still stays still.
- **Scroll bus (no library)**: `src/components/ScrollBus.astro` mounts a fixed
  left-edge rail mapped to `[data-bus-station]` landmarks or article `h2`
  headings (max 10, 44px stations, hover/focus labels): Telemetry Cyan
  progress fill, State Yellow carriage, and a bottom-left telemetry chip that
  appears only while scrolling (percentage, direction, PX/S velocity, 5-cell
  meter) and hides 900ms after the last scroll. `MermaidDiagrams.astro` wires
  solid flowchart/sequence edges to draw as figures cross the viewport; viewer
  and export clones settle fully wired. Reduced motion keeps a static progress
  rail and drops velocity and transitions; all hidden without JS.
- **Reading state layer**: the home page mounts a Resume band (`data-resume`)
  that picks, from `read-posts` + `series-read:*`, the next unread part of an
  in-progress series, else the first part of an unstarted series, else the
  latest unread recent post, else a caught-up link to `/blog/`; hidden until JS.
  `/series/` is a runbook rack: progress chip, Alert Magenta meter, READ/UNREAD
  chips, and a Continue button targeting the first unread part. Server render
  keeps every part link with progress/meter/state/Continue hidden or static.
- **Route power-cycle**: ClientRouter navigations play a 380ms top-to-bottom
  root wipe (`route-power-in` clip-path) while the old root holds; shared post
  titles still morph. Active nav links get a State Yellow chip plus
  `aria-current="page"` on server render and after each `astro:page-load`.
  Reduced motion disables the root animation and clip-path.
- **Career rack & patch bay**: `/about/` renders as a 5-unit rack elevation
  (U01–U05 rail, `CURRENT` chip, CERT-01..08 rows, skill ports linking to
  existing `/tags/<slug>/` pages); `/projects/` renders patch-bay modules
  (`P-0n` chip, `Target · host/path` readout, port squares, 44px Open project
  button). Both are static server markup.
- **Newsletter**: Buttondown embed form, enabled by `PUBLIC_BUTTONDOWN_USER`.
  Without it the component renders a labelled placeholder instead of a dead form.

## Deployment

Cloudflare Pages via GitHub Actions (`.github/workflows/deploy.yml`).
Build command: `npm run build`, output: `dist/`.
