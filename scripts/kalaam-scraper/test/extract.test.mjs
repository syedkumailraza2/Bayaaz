import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTitle, extractBody, htmlToText, buildRecord, detectCategory, youtubeIds } from '../lib/extract.mjs';
import { _test } from '../lib/http.mjs';
import { toCsv } from '../lib/csv.mjs';

const verses = (n) => Array.from({ length: n }, (_, i) => `Hussain ka gham hai line ${'abcdefghijklmnop'[i]}<br>`).join('');

test('title: "Reciter | Title | Category | year" → title + reciter', () => {
  const r = parseTitle('Farhan Ali Waris | Kia Hai Abbas | Manqabat | 2023 | 1444 Lyrics', new Set(['farhan ali waris']));
  assert.equal(r.title, 'Kia Hai Abbas');
  assert.deepEqual(r.people, ['Farhan Ali Waris']);
});

test('title: reciter glued into the title, trailing "Lyrics"', () => {
  const r = parseTitle('Fatima Kon Hai Lyrics Mir Hasan Mir', new Set(['mir hasan mir']));
  assert.equal(r.title, 'Fatima Kon Hai');
  assert.deepEqual(r.people, ['Mir Hasan Mir']);
});

test('title: anjuman/party segments are reciters', () => {
  const r = parseTitle('Yon Muhammad Ko Ye Ummat Sila Deti Hai I New Noha | Anjuman Hussainia Rana Abbas I Saqib Khan Party');
  assert.equal(r.title, 'Yon Muhammad Ko Ye Ummat Sila Deti Hai');
  assert.deepEqual(r.people, ['Anjuman Hussainia Rana Abbas', 'Saqib Khan Party']);
});

test('body: poet / soz / promo lines are pulled out, verses kept', () => {
  const html = `<p>Poet | Syed Aqeel Shah<br>Soz | Ustad Akbar<br>Subscribe our channel http://x.y</p><p>${verses(8)}</p><p>#newnoha2024</p>`;
  const b = extractBody(htmlToText(html));
  assert.deepEqual(b.shayars, ['Syed Aqeel Shah']);
  assert.equal(b.lineCount, 8);
  assert.ok(!/Soz|Subscribe|#new/.test(b.lyrics.roman));
});

test('body: one <div> per line with spacer divs → real stanzas', () => {
  const st = (k) => [1, 2, 3, 4].map((i) => `<div>Ya Ali madad line ${k}${i}</div>`).join('');
  const html = `${st('a')}<div><br></div>${st('b')}<div><br></div>${st('c')}`;
  const b = extractBody(htmlToText(html));
  assert.equal(b.lyrics.roman.split('\n\n').length, 3);
  assert.equal(b.lineCount, 12);
});

test('body: Urdu and Roman lines go to separate columns', () => {
  const html = `<p>${verses(8)}</p><p>${'ہائے حسین کا غم ہے<br>'.repeat(8)}</p>`;
  const b = extractBody(htmlToText(html));
  assert.ok(b.lyrics.urdu.includes('ہائے'));
  assert.ok(!b.lyrics.roman.includes('ہائے'));
});

test('record: category from title wins; articles are not kalaams', () => {
  const base = { sourceSite: 't', html: `<p>${verses(20)}</p>` };
  assert.equal(buildRecord({ ...base, rawTitle: 'Ya Ali Madad | Manqabat', sourceUrl: 'https://x/a' }).category, 'manqabat');
  assert.equal(buildRecord({ ...base, rawTitle: 'Dua e Kumail full', sourceUrl: 'https://x/dua' }, { defaultCategory: 'nauha' }).category, 'other');
});

test('record: shayar same as reciter is flagged', () => {
  const r = buildRecord({ sourceSite: 't', sourceUrl: 'https://x/y', rawTitle: 'Akhri Sajda | Noha', shayars: ['Nadeem Sarwar'], reciters: ['Nadeem Sarwar'], html: `<p>${verses(9)}</p>` });
  assert.match(r.needs_review, /shayar same as reciter/);
  assert.equal(r.has_lyrics, true);
});

test('category words in several spellings', () => {
  assert.equal(detectCategory('New Nohay 2024'), 'nauha');
  assert.equal(detectCategory('Marsia Mir Anis'), 'marsiya');
  assert.equal(detectCategory('منقبت مولا علی'), 'manqabat');
});

test('youtube ids from embeds and short links', () => {
  assert.deepEqual(youtubeIds('<iframe src="http://youtube.com/embed/TKqQ-xM4avQ"> https://youtu.be/U1QtraZkljM'), ['TKqQ-xM4avQ', 'U1QtraZkljM']);
});

test('robots.txt: specific bot group, longest match wins', () => {
  const g = _test.parseRobots('User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nDisallow: /page/\nAllow: /page/ok\n');
  assert.equal(_test.robotsAllows(g, '/some-noha/'), true);
  assert.equal(_test.robotsAllows(g, '/page/2'), false);
  assert.equal(_test.robotsAllows(g, '/page/ok'), true);
  const empty = _test.parseRobots('User-agent: *\nDisallow:\n');
  assert.equal(_test.robotsAllows(empty, '/anything'), true);
});

test('csv: quotes, commas and multi-line cells', () => {
  const csv = toCsv([{ a: 'x, "y"', b: 'l1\nl2' }], ['a', 'b']);
  assert.equal(csv, '﻿a,b\r\n"x, ""y""","l1\nl2"\r\n');
});
