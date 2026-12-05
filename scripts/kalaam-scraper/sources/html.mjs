// Plain HTML sites: URLs come from the sitemap(s) and/or links found on seed
// pages. Per page we prefer schema.org JSON-LD (MusicRecording lyrics,
// lyricist, byArtist), then per-site CSS selectors, then the main content.
import * as cheerio from 'cheerio';

async function sitemapUrls(ctx, url, depth = 0) {
  const xml = await ctx.http.get(url);
  if (!xml || depth > 3) return [];
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => ctx.decode(m[1]));
  if (/<sitemapindex/i.test(xml)) {
    const out = [];
    for (const l of locs) out.push(...(await sitemapUrls(ctx, l, depth + 1)));
    return out;
  }
  return locs;
}

function jsonLd($) {
  const out = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const j = JSON.parse($(el).contents().text());
      const walk = (n) => {
        if (Array.isArray(n)) n.forEach(walk);
        else if (n && typeof n === 'object') {
          out.push(n);
          if (n['@graph']) walk(n['@graph']);
        }
      };
      walk(j);
    } catch { /* invalid JSON-LD is common; ignore */ }
  });
  return out;
}

const names = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => (typeof x === 'string' ? x : x?.name)).filter(Boolean);

export default async function* html(src, ctx) {
  const include = src.include ? new RegExp(src.include) : null;
  const exclude = src.exclude ? new RegExp(src.exclude) : null;
  const urls = new Set();
  for (const sm of src.sitemaps || []) for (const u of await sitemapUrls(ctx, sm)) urls.add(u);
  for (const seed of src.seeds || []) {
    const page = await ctx.http.get(seed);
    if (!page) continue;
    const $ = cheerio.load(page);
    $('a[href]').each((_, a) => {
      try {
        urls.add(new URL($(a).attr('href'), seed).href.replace(/#.*$/, ''));
      } catch { /* bad href */ }
    });
  }
  const list = [...urls].filter((u) => (!include || include.test(u)) && !(exclude && exclude.test(u)));
  ctx.progress(`${list.length} pages`);

  for (const url of list) {
    const page = await ctx.http.get(url);
    if (!page) continue;
    const $ = cheerio.load(page);
    const title = $('meta[property="og:title"]').attr('content') || $('h1').first().text() || $('title').text();
    if (/page not found|404/i.test($('title').text())) continue;

    const ld = jsonLd($);
    const rec = ld.find((n) => /MusicRecording|MusicComposition/.test(n['@type']));
    const comp = rec?.recordingOf || rec;
    const item = {
      sourceUrl: url,
      rawTitle: rec?.name || title,
      labels: [$('meta[property="article:section"]').attr('content'), ...$('a[rel~="tag"]').map((_, a) => $(a).text()).get()].filter(Boolean),
      publishedAt: ($('meta[property="article:published_time"]').attr('content') || '').slice(0, 10),
      shayars: names(comp?.lyricist),
      reciters: names(rec?.byArtist),
      html: '',
    };

    // Lyrics: explicit per-script selectors → JSON-LD text → main content.
    if (src.lyricsSelectors) {
      item.lyrics = {};
      for (const [script, sel] of Object.entries(src.lyricsSelectors)) {
        const block = $(sel).first();
        if (block.length) item.lyrics[script] = ctx.verseFromHtml(block.html());
      }
    } else if (comp?.lyrics?.text) {
      item.text = comp.lyrics.text;
    }
    // Keep page HTML around for media links and metadata lines.
    const main = $(src.selector || 'article, .entry-content, .post-body, main').first();
    item.html = (main.length ? main.html() : $('body').html()) || '';
    if (!item.lyrics && !item.text) item.text = undefined;
    yield item;
  }
}
