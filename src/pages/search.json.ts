import { getCollection } from 'astro:content';
import { readingTime, slugTag } from '../utils/blog';
import { getSeries } from '../utils/series';

const pages = [
  { title: 'Blog', url: '/blog/', summary: 'Every post, newest first' },
  { title: 'Series', url: '/series/', summary: 'Multi-part writing, meant to be read in order' },
  { title: 'Tags', url: '/tags/', summary: 'Browse every topic on the blog' },
  { title: 'Projects', url: '/projects/', summary: 'Tools and things I have built' },
  { title: 'About', url: '/about/', summary: 'Who writes this and what it covers' },
];

export async function GET() {
  const posts = (await getCollection('blog', ({ data }) => !data.draft)).sort(
    (a, b) => b.data.date.valueOf() - a.data.date.valueOf()
  );
  const series = getSeries(posts);

  const tagCounts = new Map<string, number>();
  for (const post of posts) {
    for (const tag of post.data.tags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }

  // One flat index for the command console: posts, series, tags and pages.
  // Every entry carries the fields the palette renders, so the client needs
  // no special cases beyond the group label.
  const entries = [
    ...posts.map((post) => ({
      type: 'post',
      title: post.data.title,
      summary: post.data.summary ?? '',
      tags: post.data.tags,
      url: `/blog/${post.slug}/`,
      date: post.data.date.toISOString(),
      meta: `${readingTime(post.body)} min read`,
    })),
    ...series.map((group) => ({
      type: 'series',
      title: group.name,
      summary: `${group.posts.length} parts, meant to be read in order`,
      tags: [],
      url: `/series/${slugTag(group.name)}/`,
      meta: `${group.posts.length} ${group.posts.length === 1 ? 'part' : 'parts'}`,
    })),
    ...[...tagCounts.entries()].map(([tag, count]) => ({
      type: 'tag',
      title: tag,
      summary: '',
      tags: [tag],
      url: `/tags/${slugTag(tag)}/`,
      meta: `${count} ${count === 1 ? 'post' : 'posts'}`,
    })),
    ...pages.map((page) => ({
      type: 'page',
      title: page.title,
      summary: page.summary,
      tags: [],
      url: page.url,
      meta: 'Page',
    })),
  ];

  return new Response(JSON.stringify(entries, null, 2), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
