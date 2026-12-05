// Blogger/Blogspot: the JSON feed lists every post with labels; when the
// blog only publishes summaries in the feed, fetch the post page itself.
import * as cheerio from 'cheerio';

export default async function* blogger(src, ctx) {
  const base = src.url.replace(/\/$/, '');
  const per = 150;
  for (let start = 1; ; start += per) {
    const feed = await ctx.http.json(`${base}/feeds/posts/default?alt=json&start-index=${start}&max-results=${per}`);
    const entries = feed?.feed?.entry || [];
    if (!entries.length) return;
    ctx.progress(`posts ${start}–${start + entries.length - 1}`);
    for (const e of entries) {
      const link = (e.link || []).find((l) => l.rel === 'alternate')?.href;
      if (!link) continue;
      let html = e.content?.$t;
      if (!html) {
        const page = await ctx.http.get(link);
        if (!page) continue;
        const $ = cheerio.load(page);
        html = $(src.selector || '.post-body, .entry-content, [itemprop="articleBody"]').first().html() || '';
      }
      yield {
        sourceUrl: link,
        rawTitle: e.title?.$t || '',
        html,
        labels: (e.category || []).map((c) => c.term),
        publishedAt: (e.published?.$t || '').slice(0, 10),
      };
    }
    const total = Number(feed.feed['openSearch$totalResults']?.$t || 0);
    if (start + entries.length > total) return;
    start += entries.length - per; // Blogger may return fewer than max-results
  }
}
