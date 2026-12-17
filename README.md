# Cisco Radar

A website that keeps itself up to date with new Cisco products, features and announcements, written for Solution Engineers.

Every 2 hours a free robot (GitHub Actions) does this on its own:

1. Reads Cisco's official feeds: Newsroom, every Cisco Blogs channel, investor news, security advisories, Meraki, Splunk, Talos and ThousandEyes.
2. Adds anything new, sorts it into an area (Security, Wireless, Networking and so on) and works out its impact and status.
3. Rebuilds the website and publishes it.
4. Optionally, Claude rewrites each new item in plain English with "why customers care" and an SE talking point.
5. Optionally, it posts high-impact news to a Webex space.

You don't need to run anything on your own computer.

## What's on the site

- **Top story** and a **60-second briefing** covering the high-impact news from the last 14 days
- **New since your last visit** badges and count
- **My watchlist**: type words like `Live Protect, Meraki, Ryerson` and matching updates get tagged
- Filters for area, status, impact, time, unread, starred and watchlist, plus search (press `/`)
- **Mark read**, **Star**, **Copy talking point** and **Copy link** on every update
- **Copy weekly brief**: one click gives you a ready-to-paste summary of the week for Webex, Teams or email
- Charts by area and by month, a **Coming up** list of announced dates, and a health check for each source
- An **RSS feed** (`feed.xml`) so you can subscribe in Outlook, Feedly or Webex
- Dark mode, works on a phone, and your read, star and watchlist choices stay in your own browser

## Set it up (about 10 minutes, free)

1. **Make a GitHub account** at github.com if you don't have one.
2. **Create a repository**: click **+ → New repository**, name it `cisco-radar`, choose **Public** and click **Create**. Free GitHub Pages needs a public repository. Everything on the site is public Cisco news.
3. **Upload the files**: unzip `cisco-radar.zip`. On the new repository's page, click **uploading an existing file** and drag in *everything inside* the unzipped folder, then click **Commit changes**.
   - Check that `.github/workflows/update.yml` went up. Some computers hide folders that start with a dot. If it's missing, click **Add file → Create new file**, type `.github/workflows/update.yml` as the name, paste the contents of that file in, and commit.
4. **Let the robot write**: go to **Settings → Actions → General → Workflow permissions**, choose **Read and write permissions**, then **Save**.
5. **Turn on the website**: go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
6. **First run**: open the **Actions** tab, click **Update Cisco Radar**, then **Run workflow**. After a minute or two your site is live at:
   `https://<your-github-username>.github.io/cisco-radar/`

From then on it refreshes every 2 hours by itself. To refresh straight away, use **Run workflow** again.

## Optional extras

All of these are under **Settings → Secrets and variables → Actions**.

| What | Where | Name | Value |
|---|---|---|---|
| Plain-English AI summaries, plus filtering out marketing fluff | Secrets | `ANTHROPIC_API_KEY` | An API key from console.anthropic.com. Usually costs pennies a day. |
| Webex alerts for high-impact news | Secrets | `WEBEX_WEBHOOK_URL` | In Webex, add the **Incoming Webhooks** app to a space and copy its URL |
| Correct links in the RSS feed and alerts | Variables | `SITE_URL` | Your site address from step 6 |

Without an API key the robot still works. New items show the feed's own summary instead of a rewritten one.

## Changing what it watches

Edit `config/feeds.json` on GitHub (click the file, then the pencil). Each line is one source: a name, an RSS or Atom address, and a kind (`news`, `blog`, `security` or `docs`). The **Sources the robot watches** panel on the site shows which feeds worked on the last run. If one shows red, the address has probably changed. Find the new RSS link on that site and paste it in.

You can tune how updates are sorted into areas, and which words count as high impact, at the top of `scripts/update.py`.

## Running it on your own computer (optional)

```bash
python scripts/update.py          # pull new updates (needs Python 3.9+, no extra packages)
python -m http.server -d site     # then open http://localhost:8000
```

## Files

```
site/                  the website (index.html, style.css, app.js)
site/data/updates.json all updates; the robot adds to this
site/data/status.json  last run time and the health of each source
site/feed.xml          RSS feed of the newest 50 updates
scripts/update.py      the robot
config/feeds.json      the sources it watches
.github/workflows/     the schedule (every 2 hours)
```

The first 19 items were researched and written by hand on 17 Dec 2026, and are marked **Curated**. Items the robot adds are marked **Auto** or **AI summary**. Always open the source before quoting something to a customer. This is a personal tool and not an official Cisco site.
