# Cisco Radar · built for Ali Adnan

Cisco Radar is a website that keeps itself up to date with new Cisco products, features, platform support and security advisories. Each update is written up as a Solution Engineer briefing: the problem, before vs now, what actually changed, customer impact, commercial angle, who to talk to, talking points and a 30-second pitch.

## How it stays up to date (no Claude, no laptop needed)

```
about every 30 minutes ─► GitHub robot wakes up (GitHub sometimes skips a scheduled run, so it asks often)
              ─► reads Cisco's own RSS feeds (config/feeds.json)
              ─► keeps only links on Cisco-owned sites (cisco.com, meraki, splunk, thousandeyes, talos, webex, duo, isovalent, appdynamics)
              ─► skips duplicates, links that redirect off Cisco, items older than 30 days, investor/event admin, and Medium/Low security advisories
              ─► opens each new article on Cisco's site and reads it
              ─► Claude writes the full SE briefing (if an API key is set), and drops marketing fluff
              ─► saves site/data/updates.json and republishes the website
```

The robot is **GitHub Actions**, a free scheduler that GitHub runs on its own servers. It runs whether or not your computer is on. The website is hosted free on **GitHub Pages**. When you open your bookmark you get the newest version. If you leave the tab open, it checks for new data every 10 minutes.

**Sources it watches:** Cisco Newsroom, Cisco Investor News, Cisco Blogs (all, plus the Security, Networking, Data Center, Collaboration, Partner and News channels), Cisco Security Advisories (Critical and High only), Cisco Blogs' Meraki and Splunk sections, the Splunk blog on splunk.com (read from its own page, since it has no feed), and the Webex, Duo, Isovalent, Talos and ThousandEyes blogs. You can edit the list in `config/feeds.json`. The site's "How this page stays up to date" panel shows which sources worked on the last scan.

## Set it up (about 15 minutes, free)

1. **GitHub account**: sign up at github.com.
2. **New repository**: **+ → New repository**, name it `cisco-radar`, choose **Public**, then **Create**.
3. **Upload the files**: unzip `cisco-radar.zip`. On the repository page click **uploading an existing file** and drag in everything *inside* the unzipped folder, then **Commit changes**. Check that `.github/workflows/update.yml` is there. Some computers hide folders that start with a dot. If it's missing, use **Add file → Create new file**, name it `.github/workflows/update.yml` and paste the contents in.
4. **Let the robot save**: **Settings → Actions → General → Workflow permissions → Read and write permissions → Save**.
5. **Turn on the website**: **Settings → Pages → Source: GitHub Actions**.
6. **Turn on the full briefings (strongly recommended)**: get an API key at console.anthropic.com. Then go to **Settings → Secrets and variables → Actions → New repository secret**, name it `ANTHROPIC_API_KEY` and paste the key. Without it, new posts are found but held back, because only fully briefed updates are shown on the site. It usually costs pennies a day.
7. **First run**: open the **Actions** tab, click **Update Cisco Radar**, then **Run workflow**. In a couple of minutes your site is live at `https://<your-username>.github.io/cisco-radar/`. Bookmark it.
8. **Optional**:
   - Add a variable `SITE_URL` set to that address, so RSS and alert links open the right briefing.
   - Add a secret `WEBEX_WEBHOOK_URL` (from the Webex "Incoming Webhooks" app) to get high-impact news posted to a Webex space.

To refresh straight away at any time, go to **Actions → Update Cisco Radar → Run workflow**.

## Features

- **Front page**: the biggest news of the last 14 days at the top (with other big items listed underneath), a "Just in" list of the newest updates. A small radar map shows the last 6 weeks by area.
- **Briefing panel** for every update: an **In plain English** section with a glossary (for non-technical colleagues such as account managers), the problem, before vs now (with a comparison table), the details that matter, customer impact, commercial angle, who to talk to, numbered talking points with copy buttons, objection handling, and a 30-second pitch with a practise mode that hides the text.
- **Quiz me**: flashcards on recent updates, with "I knew it / review again" progress saved in your browser.
- **Weekly brief**: a ready-to-paste summary of the last 7 or 14 days, in an SE version or a plain-English version for account managers.
- **Watchlist**: words like `Live Protect, Meraki, mining` get tagged and can be filtered.
- Filters for area, time, impact, status, new, unread and starred, plus search (press `/`).
- **Coming up**: a strip of dates Cisco has announced.
- **NEW** badges since your last visit, an RSS feed, dark mode, and a phone-friendly layout.

## Accuracy

- Facts come only from Cisco-owned pages, and every briefing links to its source.
- "Commercial angle" and talking points are SE analysis, not official Cisco statements.
- Items marked **AI briefing** were written by Claude from the Cisco article. Check the source before quoting numbers to a customer.
- The first 22 updates were researched by hand on 17 Dec 2026 (`scripts/seed_curated.py`).

## Files

```
site/                     the website (index.html, style.css, app.js)
site/data/updates.json    all updates; the robot adds to it
site/data/status.json     last scan time and source health
site/feed.xml             RSS feed
scripts/update.py         the robot
scripts/seed_curated.py   the hand-researched starter briefings
config/feeds.json         the sources it watches
.github/workflows/        the every-2-hours schedule
```

Run locally (optional): `python scripts/update.py`, then `python -m http.server -d site` and open http://localhost:8000

This is a personal tool and not an official Cisco site.
