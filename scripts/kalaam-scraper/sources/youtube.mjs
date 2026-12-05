// YouTube channels via the official Data API v3 (needs YOUTUBE_API_KEY).
// Many reciters put the full lyrics plus "Poet:" / "Reciter:" lines in the
// video description. Listing a channel's uploads costs ~1 quota unit per 50
// videos (daily free quota is 10,000), so whole channels are cheap.
const API = 'https://www.googleapis.com/youtube/v3';

export default async function* youtube(src, ctx) {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) {
    ctx.log('  YOUTUBE_API_KEY is not set — skipping YouTube channels (see README).');
    return;
  }
  const call = (path) => ctx.http.json(`${API}/${path}&key=${key}`, { skipRobots: true, logUrl: `${API}/${path}` });

  for (const ch of src.channels || []) {
    const { channel, reciter, maxVideos = src.maxVideos || 500 } = typeof ch === 'string' ? { channel: ch } : ch;
    const lookup = channel.startsWith('UC') ? `id=${channel}` : `forHandle=${encodeURIComponent(channel)}`;
    const info = await call(`channels?part=snippet,contentDetails&${lookup}`);
    const c = info?.items?.[0];
    if (!c) {
      ctx.log(`  YouTube channel ${channel} not found — check the handle in sources.json`);
      continue;
    }
    const uploads = c.contentDetails.relatedPlaylists.uploads;
    ctx.progress(`${c.snippet.title}`);
    let token = '';
    let seen = 0;
    do {
      const pageInfo = await call(`playlistItems?part=snippet&maxResults=50&playlistId=${uploads}${token ? `&pageToken=${token}` : ''}`);
      if (!pageInfo) break;
      for (const it of pageInfo.items || []) {
        const s = it.snippet;
        const id = s.resourceId?.videoId;
        if (!id || s.title === 'Private video' || s.title === 'Deleted video') continue;
        yield {
          sourceUrl: `https://www.youtube.com/watch?v=${id}`,
          rawTitle: s.title,
          text: s.description || '',
          labels: [],
          publishedAt: (s.publishedAt || '').slice(0, 10),
          youtube: [id],
          defaultReciter: reciter || c.snippet.title,
        };
        seen += 1;
      }
      token = pageInfo.nextPageToken;
    } while (token && seen < maxVideos);
  }
}
