// WordPress sites: the public REST API (/wp-json/wp/v2/posts) gives title,
// HTML content, date and category/tag names without scraping theme markup.

async function termNames(ctx, base, kind) {
  const names = new Map();
  for (let page = 1; page <= 50; page += 1) {
    const list = await ctx.http.json(`${base}/wp-json/wp/v2/${kind}?per_page=100&page=${page}&_fields=id,name`);
    if (!Array.isArray(list) || !list.length) break;
    for (const t of list) names.set(t.id, ctx.decode(t.name));
    if (list.length < 100) break;
  }
  return names;
}

export default async function* wordpress(src, ctx) {
  const base = src.url.replace(/\/$/, '');
  const cats = await termNames(ctx, base, 'categories');
  // Tags can run to thousands of pages-worth; only fetch them when asked.
  const tags = src.fetchTags ? await termNames(ctx, base, 'tags') : new Map();
  const perPage = src.perPage || 50;
  const filter = src.categoryIds ? `&categories=${src.categoryIds.join(',')}` : '';
  for (let page = 1; ; page += 1) {
    const posts = await ctx.http.json(
      `${base}/wp-json/wp/v2/posts?per_page=${perPage}&page=${page}${filter}&_fields=id,link,date,title,content,categories,tags`,
    );
    if (!Array.isArray(posts) || !posts.length) return;
    ctx.progress(`page ${page}`);
    for (const p of posts) {
      yield {
        sourceUrl: p.link,
        rawTitle: ctx.decode(p.title?.rendered || ''),
        html: p.content?.rendered || '',
        labels: [...(p.categories || []).map((id) => cats.get(id)), ...(p.tags || []).map((id) => tags.get(id))].filter(Boolean),
        publishedAt: (p.date || '').slice(0, 10),
      };
    }
    if (posts.length < perPage) return;
  }
}
