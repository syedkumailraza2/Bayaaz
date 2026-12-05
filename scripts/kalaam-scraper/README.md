# Kalaam scraper

Collects **nauha, marsiya and manqabat** lyrics, plus their shayar, reciter and audio/video links, from public websites. The results are saved as CSV files in `docs/kalaams/`. Review the CSV before importing anything into Bayaaz.

```bash
cd scripts/kalaam-scraper
npm install
node scrape.mjs                                  # all enabled sources
node scrape.mjs --sources voiceofkarbala --limit 50
YOUTUBE_API_KEY=... node scrape.mjs --sources youtube
```

| Option | Default | |
|---|---|---|
| `--sources a,b` | all with `enabled` not `false` | ids from `sources.json` |
| `--limit N` | no limit | maximum posts per source (useful for a trial run) |
| `--categories` | `nauha,marsiya,manqabat` | anything else (naat, salaam, qasida…) is dropped |
| `--delay ms` | `1500` | minimum gap between requests to the same host |
| `--no-cache` | cache on | re-download pages instead of reusing `.cache/` |
| `--out dir` | `docs/kalaams` | |

## Output

- **`kalaams.csv`**: records with at least 8 lines of verse.
- **`kalaams-review.csv`**: records with lyrics whose category had to be guessed from the verses. Check them, fix the `category`, and move the rows into `kalaams.csv` before importing.
- **`kalaams-no-lyrics.csv`**: records with a title, people and a video but no verses. Many sites only copy the YouTube description. This file is still a useful catalogue of who recited and who wrote what.

Columns:

| Column | Contents |
|---|---|
| `title`, `category` | |
| `shayar`, `reciter` | comma-separated, the same format as the admin panel |
| `lyrics_roman`, `lyrics_urdu`, `lyrics_hindi` | a blank line separates stanzas |
| `youtube_url`, `audio_url` | |
| `source_site`, `source_url`, `also_at` | keep these for credit and permission |
| `published_at` | |
| `needs_review` | why a human should check the row |

The same kalaam found on two sites is merged into one row.

The files are saved as UTF-8 with a BOM, so Excel and Google Sheets show Urdu and Hindi correctly.

## Importing into Bayaaz

```bash
cd server
node scripts/import-kalaams.js            # dry run: shows what would be added
node scripts/import-kalaams.js --apply    # writes to the database in server/.env
```

- The importer reads `docs/kalaams/kalaams.csv` and stores manqabat as `qasida`, because the app has no manqabat category yet.
- It creates any shayar or reciter who is missing from the People table. A kalaam may have only a shayar, only a reciter, or neither.
- It skips kalaams already in the database with the same title and category, so re-running is safe.
- It writes `docs/kalaams/imported.csv`, which maps each CSV row to the new kalaam's id.

## How it works

Each entry in `sources.json` has a `type`:

| type | used for | how posts are listed |
|---|---|---|
| `wordpress` | WordPress blogs | `/wp-json/wp/v2/posts`, which includes category and tag names |
| `blogger` | `*.blogspot.com` | `/feeds/posts/default?alt=json`; the post page is fetched when the feed has only summaries |
| `html` | any other site | `sitemaps` and/or links on `seeds` pages, filtered by the `include`/`exclude` regex. Each page uses JSON-LD `MusicRecording` data first, then `lyricsSelectors`, then the main content |
| `youtube` | official reciter and anjuman channels | YouTube Data API v3 uploads playlist. Video descriptions often contain the full lyrics and "Poet:" lines |

`lib/extract.mjs` turns each post into a row:
- **Shayar:** taken from lines such as `Poet: …`, `Shayar | …`, `Kalam by …` or `شاعر: …`.
- **Reciter:** taken from `Reciter: …` or `Nauha khwan: …` lines, then from parts of the title (`Reciter | Title | Noha | 2023`), then from names in the URL. `knownReciters` in `sources.json` helps with titles and URLs, and every name the scraper finds is added to that list during the run.
- **Category:** taken from the title, tags and URL. Otherwise it is guessed from the words in the verses (grief words suggest nauha; praise words suggest manqabat), and the row gets a `category guessed` flag.
- **Lyrics:** the scraper drops links, hashtags, "subscribe…" lines, prose paragraphs and blocks about the venue or date, keeps the verse stanzas, and sorts each line by script.

### Adding a site

1. Check the site's `robots.txt` and terms.
2. Add an entry to `sources.json`. Use `wordpress` if `/wp-json/` works, `blogger` for Blogspot, otherwise `html` with `seeds` or `sitemaps` and an `include` regex.
3. Do a trial run with `--limit 30`, open the CSV, and adjust if needed.

### YouTube

1. Create an API key in Google Cloud Console (project `kalaam-1c83e` works): APIs & Services → Library → **YouTube Data API v3** → Enable, then Credentials → Create API key.
2. Add channels under the `youtube` source in `sources.json` as `"@handle"`, `"UC…"` (a channel id) or `{ "channel": "@handle", "reciter": "Name" }`.
3. Run `YOUTUBE_API_KEY=... node scrape.mjs --sources youtube`.

Each channel costs roughly 1 quota unit per 50 videos, against a free quota of 10,000 units a day.

## Be a good guest

- The scraper obeys `robots.txt`.
  - It identifies itself as `BayaazKalaamBot`.
  - It waits at least 1.5 s between requests to each host, and backs off when a site shows a bot check.
  - It caches every page in `.cache/`, so re-runs and resumes don't hit the sites again.
- `lyricsraag` is in `sources.json` but disabled. Its robots.txt blocks content-harvesting bots, so enable it only with the owner's permission.
- Lyrics belong to their shayars, and recordings to their reciters and anjumans.
  - Use the CSV to curate, and get permission before publishing a kalaam in Bayaaz. Credit the shayar and reciter, which the admin panel's People fields do.
  - `source_url` tells you whom to ask.
