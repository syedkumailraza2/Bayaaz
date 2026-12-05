// Polite HTTP client: robots.txt, per-host rate limit, retries, disk cache.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const BOT_NAME = 'BayaazKalaamBot';
export const USER_AGENT = `${BOT_NAME}/1.0 (+https://www.mybayaaz.com)`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Pages some hosts serve instead of content while they rate-limit bots.
const CHALLENGE_RE = /<title>\s*(One moment, please|Just a moment|Attention Required)/i;

/** Minimal robots.txt parser: our own group if present, else `*`; longest match wins. */
function parseRobots(text) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const [, field, value] = m;
    const f = field.toLowerCase();
    if (f === 'user-agent') {
      if (!lastWasAgent) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (!current) continue;
      if (f === 'allow' || f === 'disallow') current.rules.push({ allow: f === 'allow', path: value });
      if (f === 'crawl-delay') current.crawlDelay = Number(value) * 1000;
    }
  }
  const me = BOT_NAME.toLowerCase();
  return groups.find((g) => g.agents.some((a) => a !== '*' && me.includes(a)))
    || groups.find((g) => g.agents.includes('*'))
    || { rules: [] };
}

function robotsAllows(group, pathname) {
  let best = null;
  for (const r of group.rules) {
    if (!r.path) continue; // "Disallow:" (empty) allows everything
    const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    if (re.test(pathname) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return !best || best.allow;
}

export function createClient({ cacheDir, delayMs = 1500, useCache = true, log = console.error } = {}) {
  const robots = new Map(); // origin -> group
  const lastHit = new Map(); // host -> timestamp
  const blocked = new Set(); // hosts that keep answering with a bot check
  if (cacheDir) fs.mkdirSync(cacheDir, { recursive: true });

  const cachePath = (url) => path.join(cacheDir, crypto.createHash('sha1').update(url).digest('hex') + '.txt');

  async function throttle(host, extra = 0) {
    const wait = (lastHit.get(host) || 0) + Math.max(delayMs, extra) - Date.now();
    if (wait > 0) await sleep(wait);
    lastHit.set(host, Date.now());
  }

  async function robotsFor(u) {
    if (!robots.has(u.origin)) {
      let group = { rules: [] };
      try {
        await throttle(u.host);
        const res = await fetch(`${u.origin}/robots.txt`, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(30000) });
        if (res.ok) group = parseRobots(await res.text());
      } catch { /* unreachable robots.txt → treat as allow-all, like crawlers do */ }
      robots.set(u.origin, group);
    }
    return robots.get(u.origin);
  }

  /**
   * GET a URL as text. Returns null when robots.txt disallows it or it 404s.
   * `skipRobots` is for official APIs (YouTube Data API) that aren't crawled.
   */
  async function get(url, { skipRobots = false, logUrl = url } = {}) {
    if (useCache && cacheDir && fs.existsSync(cachePath(url))) return fs.readFileSync(cachePath(url), 'utf8');
    const u = new URL(url);
    if (blocked.has(u.host)) return null;
    let group = { rules: [] };
    if (!skipRobots) {
      group = await robotsFor(u);
      if (!robotsAllows(group, u.pathname + u.search)) {
        log(`  robots.txt disallows ${logUrl} — skipped`);
        return null;
      }
    }
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await throttle(u.host, group.crawlDelay || 0);
      let res;
      try {
        res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(60000) });
      } catch (err) {
        log(`  ${logUrl}: ${err.message} (retry ${attempt + 1})`);
        await sleep(5000 * (attempt + 1));
        continue;
      }
      const body = await res.text();
      if (res.status === 404 || res.status === 410) return null;
      const challenged = CHALLENGE_RE.test(body.slice(0, 2000));
      if (challenged && attempt >= 1) {
        // The site is asking automated clients to go away. Respect that:
        // stop requesting from this host for the rest of the run.
        blocked.add(u.host);
        log(`  ${u.host} keeps answering with a bot check — skipping this site (ask the owner for access, or try later).`);
        return null;
      }
      if (res.status === 429 || res.status >= 500 || challenged) {
        const backoff = (Number(res.headers.get('retry-after')) * 1000) || 30000 * (attempt + 1);
        log(`  ${logUrl}: HTTP ${res.status}${challenged ? ' (bot check)' : ''}, waiting ${Math.round(backoff / 1000)}s`);
        await sleep(backoff);
        continue;
      }
      if (!res.ok) {
        log(`  ${logUrl}: HTTP ${res.status} — skipped`);
        return null;
      }
      if (useCache && cacheDir) fs.writeFileSync(cachePath(url), body);
      return body;
    }
    log(`  ${logUrl}: gave up after retries`);
    return null;
  }

  async function json(url, opts) {
    const body = await get(url, opts);
    if (body == null) return null;
    try {
      return JSON.parse(body);
    } catch {
      log(`  ${opts?.logUrl || url}: not JSON — skipped`);
      return null;
    }
  }

  return { get, json, isBlocked: (url) => blocked.has(new URL(url).host) };
}

export const _test = { parseRobots, robotsAllows };
