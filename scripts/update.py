#!/usr/bin/env python3
"""Cisco Radar robot.

Every run (GitHub Actions, every 2 hours):
  1. Reads the Cisco-owned feeds in config/feeds.json.
  2. Keeps only items whose link is on a Cisco-owned domain (ALLOWED_DOMAINS).
  3. Skips anything already on the site, too old, or noise (event logistics, investor admin).
  4. Opens each new article on Cisco's site and reads its text.
  5. If ANTHROPIC_API_KEY is set, Claude turns the article into a full SE briefing:
     problem, before vs now, details, customer impact, commercial angle, buyers,
     talking points, objection, 30-second pitch, what's next. It also drops marketing fluff.
     Without a key, the item still appears with the feed's own summary.
  6. Writes site/data/updates.json, site/data/status.json and site/feed.xml.
  7. Optionally posts high-impact items to a Webex space (WEBEX_WEBHOOK_URL).

Standard library only. Environment:
  ANTHROPIC_API_KEY  optional. Enables the rich briefings.
  ANTHROPIC_MODEL    optional, default claude-haiku-5-5.
  MAX_AI_ITEMS       optional, default 20 new briefings per run.
  WEBEX_WEBHOOK_URL  optional.
  SITE_URL           optional. Your site address, for links in alerts and RSS.
"""
import email.utils
import hashlib
import html
import json
import os
import re
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FEEDS = ROOT / "config" / "feeds.json"
DATA = ROOT / "site" / "data" / "updates.json"
STATUS = ROOT / "site" / "data" / "status.json"
REJECTED = ROOT / "site" / "data" / "rejected.json"  # old list (before 24 Dec 2026), only read once to migrate
SKIPPED = ROOT / "site" / "data" / "skipped.json"    # posts already judged not SE news (with the reason), never paid for twice
RSS_OUT = ROOT / "site" / "feed.xml"
SITE_URL = os.environ.get("SITE_URL", "")
MAX_ITEMS = 800
LOOKBACK_DAYS = 30
UA = "Mozilla/5.0 (compatible; CiscoRadar/2.0; personal SE news dashboard)"

# Only these Cisco-owned domains (and their subdomains) are accepted as sources.
ALLOWED_DOMAINS = ["cisco.com", "meraki.com", "splunk.com", "thousandeyes.com", "talosintelligence.com",
                   "webex.com", "duo.com", "isovalent.com", "appdynamics.com"]

AREAS = [
    ("Security", ["security", "firewall", "live protect", "hypershield", "secure access", "zero trust", "ztna",
                  "sase", "duo", "xdr", "talos", "vulnerability", "advisory", "identity", "umbrella", "ise",
                  "post-quantum", "pqc", "ransomware", "threat", "malware"]),
    ("Wireless", ["wi-fi", "wifi", "wireless", "access point", "802.11", "cw91", "9800", "spaces", "urwb"]),
    ("Networking", ["switch", "catalyst", "meraki", "router", "sd-wan", "sdwan", "routing", "campus", "branch",
                    "ios xe", "network as code", "thousandeyes", "silicon one", "smart switch", "access manager"]),
    ("Data Center", ["data center", "datacenter", "nexus", "ucs", "mds", "ai factory", "aci", "hyperfabric",
                     "nvidia", "gpu", "storage", "unified edge"]),
    ("Splunk & Observability", ["splunk", "observability", "appdynamics", "soc", "siem", "secops"]),
    ("Collaboration", ["webex", "roomos", "collaboration", "contact center", "calling", "meeting", "headset"]),
    ("AI & Agentic", ["agentic", "ai agent", "ai defense", "cloud control", "ai canvas", "agent", "llm",
                      "artificial intelligence", "cisco iq", "assistant", "model"]),
    ("Partners & Company", ["partner", "earnings", "acquire", "acquisition", "gartner", "certification",
                            "learning", "investor", "award", "cisco live", "ccna", "ccnp"]),
]
AREA_NAMES = [a for a, _ in AREAS]
STATUSES = ["Advisory", "Available now", "Early access", "Beta", "Announced", "Insight"]
HIGH_WORDS = ["introduces", "introducing", "launches", "unveils", "announces", "now available", "generally available",
              "general availability", "first", "expands", "critical", "acquire"]
NOISE_WORDS = ["to participate in", "schedules conference call", "annual meeting of stockholders",
               "declares quarterly dividend", "webinar replay", "event recap", "we are cisco", "newsletter",
               "pour one out", "podcast", "episode", "talos takes", "what do ", "a day in the life", "year in review",
               "call to global action", "empowering learners", "careers", "internship", "volunteer"]
# Blog sections that are culture, careers, CSR or how-to content rather than product news.
NOISE_PATHS = ["/wearecisco/", "/our-corporate-purpose/", "/csr/", "/learning/", "/diversity/", "/socialjustice/",
               "/insidervoices/", "/cisco-devnet/", "/developer/", "/life-at-cisco/", "/news/category/corporate-social"]


def is_noise(url, title, summary=""):
    u, t = (url or "").lower(), (title or "").lower()  # headline only: a stray word in a summary must not sink real news
    return any(p in u for p in NOISE_PATHS) or any(w in t for w in NOISE_WORDS)


def now_utc():
    return datetime.now(timezone.utc)


def iso(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def allowed(url):
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    return any(host == d or host.endswith("." + d) for d in ALLOWED_DOMAINS)


def fetch(url, timeout=30, limit=3_000_000):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(limit)


def strip_tags(s):
    s = re.sub(r"<(script|style|noscript|svg|nav|footer|header)[^>]*>.*?</\1>", " ", s or "", flags=re.S | re.I)
    s = re.sub(r"<br\s*/?>|</p>|</li>|</h\d>", "\n", s, flags=re.I)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    s = re.sub(r"The post .*? appeared first on .*?\.?$", "", s.strip())
    s = re.sub(r"[ \t\r\f\v]+", " ", s)
    return re.sub(r"\n\s*\n+", "\n", s).strip()


class OffCisco(Exception):
    """The link redirects to a page that is not on a Cisco-owned site."""


def final_url(url, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.geturl()


def article_text(url, max_chars=14000):
    """Main text of a Cisco page (best effort). Raises OffCisco if the link lands on a non-Cisco site."""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
        with urllib.request.urlopen(req, timeout=30) as r:
            landed = r.geturl()
            raw = r.read(3_000_000).decode("utf-8", "ignore")
        if not allowed(landed):
            raise OffCisco(landed)
    except OffCisco:
        raise
    except Exception as e:  # noqa: BLE001
        print(f"[page] {url}: {e}", file=sys.stderr)
        return ""
    # Pages often hold several <article> blocks (e.g. "related post" previews on Cisco Blogs) before the real one,
    # so take the biggest block: the actual article. Fall back to <main>, then the whole page.
    # Drop small preview cards first, so they can't sneak into the text the AI reads.
    raw = re.sub(r"<article[^>]*>.*?</article>", lambda m: m.group(0) if len(strip_tags(m.group(0))) >= 1000 else " ", raw, flags=re.S | re.I)
    blocks = [strip_tags(b) for b in re.findall(r"<article[^>]*>(.*?)</article>", raw, re.S | re.I)]
    blocks += [strip_tags(b) for b in re.findall(r"<main[^>]*>(.*?)</main>", raw, re.S | re.I)]
    best = max(blocks, key=len) if blocks else ""
    return (best if len(best) >= 400 else strip_tags(raw))[:max_chars]


def page_meta(raw):
    """Title, description and publish date that a Cisco-owned page states about itself."""
    def m(rx):
        r = re.search(rx, raw, re.I | re.S)
        return html.unescape(r.group(1)).strip() if r else ""
    title = m(r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)') or m(r"<title>(.*?)</title>")
    title = re.sub(r"\s*[|\-–]\s*(Splunk|Cisco|Webex|Duo|Isovalent)\s*$", "", title)
    desc = m(r'<meta[^>]+(?:property=["\']og:description["\']|name=["\']description["\'])[^>]+content=["\']([^"\']+)')
    date = (m(r'"datePublished"\s*:\s*"([^"]+)"') or m(r'<meta[^>]+property=["\']article:published_time["\'][^>]+content=["\']([^"\']+)')
            or m(r'<meta[^>]+name=["\']published["\'][^>]+content=["\']([^"\']+)'))
    return title, desc, parse_date(date) if date else None


def parse_listing(f, skip):
    """For official Cisco sites with no RSS feed (e.g. splunk.com): read the site's own list page,
    then take each new article's title and publish date from the article page itself."""
    raw = fetch(f["url"]).decode("utf-8", "ignore")
    base = urllib.parse.urlparse(f["url"])
    links = []
    for href in re.findall(r'href=["\']([^"\'#?]+)', raw):
        url = urllib.parse.urljoin(f"{base.scheme}://{base.netloc}", href)
        if re.search(f["link_re"], url) and not (f.get("exclude_re") and re.search(f["exclude_re"], url)) and url not in links:
            links.append(url)
    out = []
    for url in links[: f.get("max", 20)]:
        if skip(url):
            continue
        try:
            title, desc, pub = page_meta(fetch(url, timeout=30).decode("utf-8", "ignore"))
        except Exception as e:  # noqa: BLE001
            print(f"[page] {url}: {e}", file=sys.stderr)
            continue
        if title and pub:  # no stated publish date on the page = not used (we never guess dates)
            out.append({"title": title, "url": url, "summary": desc, "published": pub})
    return out


def parse_date(s):
    if not s:
        return None
    s = s.strip()
    try:
        dt = email.utils.parsedate_to_datetime(s)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError, IndexError):
        pass
    for fmt in ("%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%dT%H:%M:%S.%f%z", "%Y-%m-%d", "%B %d, %Y"):
        try:
            dt = datetime.strptime(s.replace("Z", "+0000") if "%z" in fmt else (s[:10] if fmt == "%Y-%m-%d" else s), fmt)
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None


def local(tag):
    return tag.rsplit("}", 1)[-1].lower()


def parse_feed(raw):
    """Entries from RSS 2.0, RSS 1.0 or Atom: {title, url, summary, published}."""
    root = ET.fromstring(raw)
    out = []
    for el in root.iter():
        if local(el.tag) not in ("item", "entry"):
            continue
        rec = {"title": "", "url": "", "summary": "", "published": None}
        for ch in el:
            n, text = local(ch.tag), (ch.text or "").strip()
            if n == "title":
                rec["title"] = strip_tags(text)
            elif n == "link":
                href, rel = ch.attrib.get("href"), ch.attrib.get("rel", "alternate")
                if href and rel == "alternate":
                    rec["url"] = href
                elif text and not rec["url"]:
                    rec["url"] = text
            elif n in ("description", "summary", "encoded", "content") and not rec["summary"]:
                rec["summary"] = strip_tags(text)
            elif n in ("pubdate", "published", "updated", "date", "issued") and not rec["published"]:
                rec["published"] = parse_date(text)
            elif n == "guid" and not rec["url"] and text.startswith("http"):
                rec["url"] = text
        if rec["title"] and rec["url"]:
            rec["url"] = re.sub(r"[?&](source|vs_\w+)=[^&]*", "", rec["url"]).rstrip("?&")
            out.append(rec)
    return out


def classify_area(text):
    t = " " + text.lower() + " "
    best, score = "Partners & Company", 0
    for area, words in AREAS:
        s = sum(t.count(w) for w in words)
        if s > score:
            best, score = area, s
    return best


def guess_status(text):
    t = text.lower()
    if "early access" in t:
        return "Early access"
    if re.search(r"\bbeta\b|\bpreview\b", t):
        return "Beta"
    if any(w in t for w in ("generally available", "now available", "available today", "available now")):
        return "Available now"
    if any(w in t for w in ("announces", "introduces", "unveils", "launches", "will be available", "coming")):
        return "Announced"
    return "Insight"


def first_sentences(text, n=2, limit=380):
    s = " ".join(re.split(r"(?<=[.!?])\s+", text.replace("\n", " "))[:n]).strip()
    return (s[: limit - 1] + "…") if len(s) > limit else s


def slug(title, url):
    base = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:50].strip("-")
    return f"{base}-{hashlib.sha1(url.encode()).hexdigest()[:6]}"


def key(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


# ---------- Claude briefing ----------

BRIEF_PROMPT = """You write briefings for Cisco Solution Engineers (SEs). Below is one new item from a Cisco-owned source, with the article text.
Return ONLY one JSON object, no prose, with these keys:
"relevant": true if the article tells an SE or customer something concrete about Cisco's own products, services or company: a new product, feature, release or version, platform support, availability or pricing/licensing change, a security advisory, a new capability or protection (e.g. "Cisco product X now detects/blocks Y"), Cisco research or an open-source tool, an analyst recognition or award (e.g. named a Leader in a Gartner/IDC/Forrester/Frost report), a partnership, acquisition or certification, a customer case study with results, or a study with hard numbers. If in doubt, true. false only for: event logistics, investor admin, recruiting/careers/culture/CSR posts, holiday or fun posts, tutorials and training series, predictions or opinion pieces that announce nothing about a Cisco product, and articles mainly about another vendor's products or patches (e.g. Microsoft Patch Tuesday round-ups).
"area": one of {areas}.
"product": the Cisco product(s), short.
"title": a headline that states the article's main change and why it matters, max 14 words, accurate to what the article is mainly about (never headline a side mention) (e.g. "Live Protect now shields Secure Firewalls with no policy push or reboot"). Never a vague blog title.
"summary": 2 sentences: what changed and the headline benefit.
"status": one of {statuses}. Use "Advisory" only for a Cisco security advisory about Cisco products; research, threat reports and other vendors' patches are "Insight".
"impact": "High" (big new capability, availability change on a major product, critical advisory, or something SEs will be asked about this week), "Medium", or "Low".
"plain": 4-5 sentences explaining the update for someone with NO technical knowledge (e.g. a non-technical account manager): what it is, what problem it solves and why it matters, in everyday words. No jargon; if a technical word is unavoidable, explain it in the same sentence.
"glossary": 4-6 objects {{"term","meaning"}} defining every technical term or product name used anywhere in this briefing, each meaning one plain-English sentence.
"problem": 2-3 sentences: the customer problem this addresses.
"before": 2-3 sentences: how it worked or what customers had to do before.
"now": 3-4 sentences: exactly what is new and how it works.
"details": 4-7 short bullet strings with the important specifics: models, versions, licences, limits, dates, numbers. Include every important fact from the article.
"compare": 2-4 objects {{"aspect","before","now"}} contrasting before and now.
"numbers": 0-4 objects {{"value","label"}} for the key figures stated in the article (value short, e.g. "2.4x").
"customer_impact": 1-2 sentences.
"commercial": 2-3 sentences of SE analysis: what it helps sell (refresh, licence tier, attach, services, cross-sell, competitive angle).
"buyers": who to talk to (roles/teams).
"talk": 3-4 talking points; start with a discovery question.
"objection": a likely pushback and how to answer it, or "".
"pitch": a 30-second spoken pitch in plain English (3 sentences max).
"next": what happens next with any date, or "".
"next_date": "YYYY-MM" for that milestone, or "".
"same_as": only if this article is about exactly the same announcement for the same product as an item in the ALREADY COVERED list (e.g. a press release and a blog post about one launch), copy that item's title exactly. Different products, different releases or different advisories are NOT the same, even if announced on the same day or with the same version number. If in any doubt, "".
Rules: only use facts from the article. Explain technical terms briefly in plain English. Write in your own words; do not copy sentences. British English.

ALREADY COVERED (if this is the same news as one of these, set "same_as"):
{known}

Source: {feed}
Original title: {title}
Published: {date}
URL: {url}
Article text:
{text}
"""


PROMPT_V = 6   # bump when the instructions change; older robot briefings get rewritten once
ALL = []       # every briefing on the site this run (to stop two sharing a headline)
KNOWN = []     # titles already on the site in the last 45 days, so the AI can spot duplicates


_S = {"type": "string"}
_L = {"type": "array", "items": {"type": "string"}}
_OBJ = lambda *keys: {"type": "array", "items": {"type": "object", "properties": {k: _S for k in keys}}}  # noqa: E731
BRIEF_TOOL = {
    "name": "save_briefing",
    "description": "Save the SE briefing for this Cisco item.",
    "input_schema": {"type": "object", "properties": {
        "relevant": {"type": "boolean"}, "area": _S, "product": _S, "title": _S, "summary": _S, "status": _S,
        "impact": _S, "plain": _S, "glossary": _OBJ("term", "meaning"), "problem": _S, "before": _S, "now": _S,
        "details": _L, "compare": _OBJ("aspect", "before", "now"), "numbers": _OBJ("value", "label"),
        "customer_impact": _S, "commercial": _S, "buyers": _S, "talk": _L, "objection": _S, "pitch": _S,
        "next": _S, "next_date": _S, "same_as": _S},
        "required": ["relevant", "title", "summary", "status", "impact", "plain", "glossary", "problem", "before", "now",
                     "details", "customer_impact", "commercial", "buyers", "talk", "objection", "next"]},
}


def claude_brief(item, feed_name, text, api_key, model, known=None):
    # The answer comes back through a forced tool call, so it is always valid structured data (no broken JSON).
    body = {"model": model, "max_tokens": 4000, "tools": [BRIEF_TOOL],
            "tool_choice": {"type": "tool", "name": "save_briefing"}, "messages": [{"role": "user", "content": BRIEF_PROMPT.format(
        areas=", ".join(f'"{a}"' for a in AREA_NAMES), statuses=", ".join(f'"{s}"' for s in STATUSES),
        known=known if known is not None else ("\n".join(f"- {t}" for t in KNOWN[:80] if t != item.get("title")) or "- (none)"),
        feed=feed_name, title=item.get("raw_title") or item["title"], date=item["date"], url=item["url"], text=text[:14000])}]}
    req = urllib.request.Request("https://api.anthropic.com/v1/messages", data=json.dumps(body).encode(),
                                 headers={"x-api-key": api_key, "anthropic-version": "2023-06-01",
                                          "content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        resp = json.loads(r.read())
    d = next((b.get("input") for b in resp.get("content", []) if b.get("type") == "tool_use"), None)
    if not isinstance(d, dict):
        out = "".join(b.get("text", "") for b in resp.get("content", []) if b.get("type") == "text")
        start = out.find("{")
        if start < 0:
            raise ValueError("no briefing in reply")
        d, _ = json.JSONDecoder().raw_decode(out[start:])
    if resp.get("stop_reason") == "max_tokens":
        raise ValueError("briefing was cut off")
    if d.get("area") not in AREA_NAMES:
        d["area"] = item["area"]
    if d.get("status") not in STATUSES:
        d["status"] = item["status"]
    if d.get("impact") not in ("High", "Medium", "Low"):
        d["impact"] = item["impact"]
    return d


RICH_STR = ("area", "product", "title", "summary", "plain", "status", "impact", "problem", "before", "now",
            "customer_impact", "commercial", "buyers", "objection", "pitch", "next", "next_date")


def apply_brief(it, d):
    for k in RICH_STR:
        if isinstance(d.get(k), str) and d[k].strip():
            it[k] = d[k].strip()
    for k in ("details", "talk"):
        if isinstance(d.get(k), list):
            it[k] = [str(x).strip() for x in d[k] if str(x).strip()][:8]
    if isinstance(d.get("compare"), list):
        it["compare"] = [{"aspect": str(r.get("aspect", "")), "before": str(r.get("before", "")), "now": str(r.get("now", ""))}
                         for r in d["compare"] if isinstance(r, dict)][:5]
    if isinstance(d.get("glossary"), list):
        it["glossary"] = [{"term": str(r.get("term", "")), "meaning": str(r.get("meaning", ""))}
                          for r in d["glossary"] if isinstance(r, dict) and r.get("term")][:8]
    if isinstance(d.get("numbers"), list):
        it["numbers"] = [{"value": str(r.get("value", "")), "label": str(r.get("label", ""))}
                         for r in d["numbers"] if isinstance(r, dict) and r.get("value")][:4]
    others = {(x.get("title") or "").strip().lower() for x in ALL if x is not it and x.get("origin") != "auto"}
    if it.get("title", "").strip().lower() in others and it.get("raw_title"):
        it["title"] = it["raw_title"]  # never let two briefings share a headline
    it["origin"] = "auto+ai"
    it["pv"] = PROMPT_V
    it["full_v"] = 1
    KNOWN.insert(0, it.get("title", ""))


# ---------- outputs ----------

def write_rss(items):
    esc = lambda s: html.escape(s or "", quote=True)  # noqa: E731
    entries = []
    for it in items[:60]:
        pub = parse_date(it.get("added") or it["date"]) or now_utc()
        desc = f"[{it.get('area')} · {it.get('status')} · {it.get('impact')} impact] {it.get('summary') or it.get('what', '')}"
        if it.get("plain"):
            desc += f" In plain English: {it['plain']}"
        if it.get("pitch"):
            desc += f" Pitch: {it['pitch']}"
        link = f"{SITE_URL.rstrip('/')}/#u-{it['id']}" if SITE_URL else it["url"]
        entries.append(f"<item><title>{esc(it['title'])}</title><link>{esc(link)}</link>"
                       f"<guid isPermaLink=\"false\">{esc(it['id'])}</guid>"
                       f"<pubDate>{email.utils.format_datetime(pub)}</pubDate><description>{esc(desc)}</description></item>")
    RSS_OUT.write_text('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>'
                       f"<title>Cisco Radar · Ali Adnan</title><link>{esc(SITE_URL or 'https://github.com')}</link>"
                       "<description>New Cisco products, features and advisories, briefed for Solution Engineers.</description>"
                       + "".join(entries) + "</channel></rss>\n", encoding="utf-8")


def notify_webex(new_items, url):
    high = [i for i in new_items if i.get("impact") == "High"]
    if not high:
        return
    lines = ["**📡 Cisco Radar: new high-impact Cisco updates**"]
    for it in high[:8]:
        link = f"{SITE_URL.rstrip('/')}/#u-{it['id']}" if SITE_URL else it["url"]
        lines.append(f"- **{it['title']}** ({it['area']} · {it['status']})  \n  {it.get('summary', '')[:300]} [Open briefing]({link})")
    req = urllib.request.Request(url, data=json.dumps({"markdown": "\n".join(lines)}).encode(),
                                 headers={"content-type": "application/json"})
    urllib.request.urlopen(req, timeout=30).read()


# ---------- one briefing per story, built from every Cisco page that covers it ----------

def source_rank(name):
    n = (name or "").lower()
    if n.startswith("cisco newsroom"):
        return 0
    if n.startswith("cisco blogs") or n.startswith("cisco security advisories"):
        return 1
    return 2  # Splunk, Webex, Duo, Isovalent, ThousandEyes, Talos, investor news


def merge_story(target, name, url, text, api_key, model, budget):
    """Same news found on another official Cisco page: list it as a source, keep the main Cisco
    page (Newsroom/Blogs first) as the main link, and rewrite the briefing from all the pages."""
    srcs = target.setdefault("sources", [])
    if url == target.get("url") or any(x.get("url") == url for x in srcs):
        return budget
    if target.get("origin") != "curated" and source_rank(name) < source_rank(target.get("source")):
        srcs.insert(0, {"name": target.get("source", ""), "url": target["url"]})
        target["source"], target["url"] = name, url
    else:
        srcs.append({"name": name, "url": url})
    print(f"  = merged into '{target.get('title', '')[:60]}' from {name}")
    if target.get("origin") == "curated" or not api_key or budget <= 0:
        return budget  # hand-checked briefings keep their text; the new page is listed as a source
    parts = []
    for n, u in [(target.get("source", ""), target["url"])] + [(x["name"], x["url"]) for x in srcs]:
        try:
            t = text if u == url else article_text(u)
        except OffCisco:
            continue
        if t:
            parts.append(f"=== {n} ({u}) ===\n{t[:7000]}")
    if len(parts) < 2:
        return budget
    try:
        d = claude_brief(target, "several official Cisco pages (combine the best facts from all of them)",
                         "\n\n".join(parts), api_key, model, known="- (none)")
        if d.get("relevant") is not False:
            d.pop("same_as", None)
            apply_brief(target, d)
    except Exception as ex:  # noqa: BLE001
        print(f"[claude merge] {target.get('title', '')[:60]}: {ex}", file=sys.stderr)
    return budget - 1


def slug_key(url):
    """The headline part of a page address, e.g. .../cisco-launches-x-with-aws.html -> ciscolaunchesxwithaws."""
    parts = [p for p in urllib.parse.urlparse(url or "").path.split("/") if p]
    parts = [p for p in parts if not re.fullmatch(r"(default|index)\.(aspx|html?)", p, re.I)]
    last = re.sub(r"\.(html?|aspx)$", "", parts[-1], flags=re.I) if parts else ""
    k = re.sub(r"[^a-z0-9]", "", last.lower())
    return k if len(k) >= 25 else ""  # short slugs are too generic to trust


def same_page_story(items, url, source, date):
    """Another official Cisco site's page with the same headline address, within 3 days."""
    k = slug_key(url)
    if not k:
        return None
    for i in items:
        if i.get("source") == source or i.get("url") == url:
            continue
        keys = {slug_key(i.get("url"))} | {slug_key(x.get("url")) for x in i.get("sources", [])}
        a, b = parse_date(i.get("date")), parse_date(date)
        if k in keys and a and b and abs((a - b).days) <= 3:
            return i
    return None


def find_known(items, title, date=None):
    """The existing story the AI says this is the same as. Only within 10 days, so an old story
    can never swallow new news by mistake."""
    t = (title or "").strip().lower()
    if not t:
        return None
    for i in items:
        if (i.get("title") or "").strip().lower() == t:
            a, b = parse_date(i.get("date")), parse_date(date)
            if a and b and abs((a - b).days) > 10:
                return None
            return i
    return None


# ---------- main ----------

def main():
    feeds = json.loads(FEEDS.read_text())["feeds"]
    store = json.loads(DATA.read_text()) if DATA.exists() else {"items": []}
    items = store.get("items", [])
    seen = {key(i.get("url")) for i in items} | {key(i.get("title")) for i in items} | {key(i.get("raw_title")) for i in items}
    seen |= {key(x.get("url")) for i in items for x in i.get("sources", [])}
    if SKIPPED.exists():
        rejected = json.loads(SKIPPED.read_text())
    else:
        # One-time: the old list holds posts rejected under the over-strict rule of 17-23 Dec 2026.
        # Keep only entries older than 3 weeks; everything newer gets judged again under the fairer rule.
        old_list = json.loads(REJECTED.read_text()) if REJECTED.exists() else {}
        keep_before = iso(now_utc() - timedelta(days=21))[:10]
        rejected = {k: {"d": v, "why": "earlier", "t": ""} for k, v in old_list.items() if isinstance(v, str) and v < keep_before}
    if rejected.get("__v", {}).get("why") != "v2":
        # One-time (31 Dec 2026): the AI was judging Cisco Blogs posts from the wrong part of the page,
        # so every "not SE news" verdict so far gets a second look with the real article text.
        rejected = {k: v for k, v in rejected.items() if not (isinstance(v, dict) and v.get("why") == "AI judged it not SE news")}
        rejected["__v"] = {"d": "9999-12-31", "why": "v2", "t": ""}
    ALL[:] = items
    KNOWN[:] = [i.get("title", "") for i in items
                if i.get("origin") != "auto" and (now_utc() - (parse_date(i.get("date")) or now_utc())).days <= 45]
    seen |= set(rejected)

    def reject(url, why="", title=""):
        k = key(url)
        rejected[k] = {"d": iso(now_utc())[:10], "why": why, "t": (title or "")[:140]}
        seen.add(k)
    cutoff = now_utc() - timedelta(days=LOOKBACK_DAYS)
    api_key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    model = os.environ.get("ANTHROPIC_MODEL", "claude-haiku-5-5")
    budget = int(os.environ.get("MAX_AI_ITEMS", "20"))
    run_at = iso(now_utc())
    health, new_items = [], []

    for f in feeds:
        h = {"name": f["name"], "url": f["url"], "ok": False, "entries": 0, "new": 0, "error": ""}
        try:
            if f.get("type") == "html":
                entries = parse_listing(f, lambda u: key(u) in seen)
            else:
                entries = parse_feed(fetch(f["url"]))
            h["ok"], h["entries"] = True, len(entries)
        except Exception as e:  # noqa: BLE001 - one broken feed must never stop the run
            h["error"] = f"{type(e).__name__}: {e}"[:200]
            health.append(h)
            print(f"[skip feed] {f['name']}: {h['error']}", file=sys.stderr)
            continue
        for e in entries:
            pub = e["published"] or now_utc()
            if pub < cutoff or not allowed(e["url"]):
                if f.get("type") == "html":
                    reject(e["url"], "older than 30 days", e["title"])  # remember old list-page links so their pages aren't re-read every run
                continue
            if key(e["url"]) in seen or key(e["title"]) in seen:
                continue
            text0 = f"{e['title']} {e['summary']}"
            if is_noise(e["url"], e["title"], e["summary"]):
                reject(e["url"], "not news (careers, events, tutorials or similar)", e["title"])
                continue
            kind = f.get("kind")
            try:
                body = article_text(e["url"])
            except OffCisco as oc:
                reject(e["url"], "link leads off Cisco's sites", e["title"])
                print(f"  - skipped, link leaves Cisco ({oc}): {e['title'][:60]}")
                continue
            full = f"{text0} {body[:4000]}"
            if kind == "security":
                rating = re.search(r"Security Impact Rating:?\s*(Critical|High|Medium|Low|Informational)", body + " " + e["summary"], re.I)
                rating = rating.group(1).title() if rating else ("Critical" if "critical" in full.lower() else "")
                if rating not in ("Critical", "High"):
                    reject(e["url"], f"security advisory rated {rating or 'Medium or lower'}", e["title"])
                    continue
                status, impact, area = "Advisory", "High" if rating == "Critical" else "Medium", "Security"
            else:
                status = guess_status(full)
                launchy = any(w in e["title"].lower() for w in HIGH_WORDS)
                if kind == "news":
                    impact = "High" if launchy else "Medium"
                else:  # blogs are never 'High' unless Claude reads the article and decides so
                    impact = "Medium" if launchy else "Low"
                area = classify_area(full)
            it = {"id": slug(e["title"], e["url"]), "date": pub.strftime("%Y-%m-%d"), "area": area, "product": "",
                  "title": e["title"], "summary": first_sentences(e["summary"] or body) or e["title"],
                  "status": status, "impact": impact, "details": [], "compare": [], "numbers": [], "talk": [],
                  "source": f["name"], "url": e["url"], "origin": "auto", "added": run_at, "raw_title": e["title"], "kind": kind, "src_ok": bool(body)}
            twin = same_page_story(new_items + items, e["url"], f["name"], it["date"])
            if twin:
                budget = merge_story(twin, f["name"], e["url"], body or e["summary"], api_key, model, budget)
                seen.update({key(e["url"]), key(e["title"])})
                continue
            if api_key and budget > 0 and (body or e["summary"]):
                budget -= 1
                try:
                    d = claude_brief(it, f["name"], body or e["summary"], api_key, model)
                    if d.get("relevant") is False:
                        reject(e["url"], "AI judged it not SE news", e["title"])
                        print(f"  - skipped as not SE-relevant: {e['title'][:70]}")
                        continue
                    target = find_known(new_items + items, d.get("same_as"), it.get("date"))
                    if target and target.get("source") != f["name"]:  # two posts on the same site are separate news
                        budget = merge_story(target, f["name"], e["url"], body or e["summary"], api_key, model, budget)
                        seen.update({key(e["url"]), key(e["title"])})
                        continue
                    apply_brief(it, d)
                    if kind == "security":  # advisories always stay advisories
                        it["status"], it["area"] = "Advisory", "Security"
                except Exception as ex:  # noqa: BLE001
                    it["ai_fail"] = 1
                    print(f"[claude] {e['title'][:60]}: {ex}", file=sys.stderr)
            seen.update({key(e["url"]), key(e["title"])})
            new_items.append(it)
            ALL.append(it)
            h["new"] += 1
        health.append(h)

    # Re-apply today's rules to older plain feed items: drop noise, cap blog impact.
    kinds = {f["name"]: f.get("kind") for f in feeds}
    cleaned = []
    for it in items:
        if it.get("origin") == "auto":
            if is_noise(it.get("url"), it.get("title", ""), it.get("summary", "")):
                continue
            k = it.get("kind") or kinds.get(it.get("source"))
            if k != "security" and k != "news" and it.get("impact") == "High":
                it["impact"] = "Medium"
            if k != "security" and it.get("status") == "Advisory":
                it["status"] = "Insight"
        cleaned.append(it)
    items = cleaned

    # Check once that every robot-found link really lands on a Cisco site (some newsroom links redirect to press coverage).
    checked = []
    for it in items:
        if str(it.get("origin", "")).startswith("auto") and not it.get("src_ok"):
            try:
                if not allowed(final_url(it["url"])):
                    reject(it["url"], "link leads off Cisco's sites", it.get("title"))
                    print(f"  - removed, link leaves Cisco: {it['title'][:60]}")
                    continue
                it["src_ok"] = True
            except Exception as ex:  # noqa: BLE001 - try again next run
                print(f"[link check] {it['url']}: {ex}", file=sys.stderr)
        checked.append(it)
    items = checked

    # Same press release on two official Cisco sites (e.g. Newsroom and Investor News): keep one story.
    dropped = set()
    for it in sorted(items, key=lambda x: (x.get("origin") == "curated", -source_rank(x.get("source")))):
        if id(it) in dropped or it.get("origin") == "curated":
            continue
        twin = same_page_story([x for x in items if id(x) not in dropped and x is not it], it["url"], it.get("source"), it.get("date"))
        if twin:
            try:
                txt = article_text(it["url"])
            except OffCisco:
                txt = ""
            budget = merge_story(twin, it.get("source", ""), it["url"], txt or it.get("summary", ""), api_key, model, budget)
            dropped.add(id(it))
    items = [x for x in items if id(x) not in dropped]

    # Undo any merge of two posts from the same site (they are separate news); rewrite that briefing.
    for it in items:
        srcs = it.get("sources") or []
        if srcs and any(x.get("name") == it.get("source") for x in srcs):
            it["sources"] = [x for x in srcs if x.get("name") != it.get("source")]
            if not it["sources"]:
                it.pop("sources")
            if it.get("origin") == "auto+ai":
                it["pv"] = 0
            print(f"  - split a same-site merge: {it.get('title', '')[:60]}")

    # If an API key was added later, upgrade recent plain items to full briefings.
    if api_key:
        keep, merged_away = [], set()
        for it in items:
            age = (now_utc() - (parse_date(it.get("date")) or now_utc())).days
            if it.get("origin") == "auto+ai" and it.get("pv", 1) < PROMPT_V and it.get("sources"):
                it.pop("sources")  # merges made under older, looser rules are undone; those posts get re-checked next run
            todo = ((it.get("origin") == "auto" and it.get("ai_fail", 0) < 2 and age <= 42)
                    or (it.get("origin") == "auto+ai" and it.get("pv", 1) < PROMPT_V and it.get("ai_fail", 0) < 2 and age <= 42)
                    or (it.get("origin") == "auto+ai" and not it.get("full_v") and not (it.get("problem") and it.get("now"))
                        and it.get("ai_fail", 0) < 2 and age <= 42))  # once: fill briefings that came back with sections missing
            if budget > 0 and todo:
                budget -= 1
                try:
                    d = claude_brief(it, it.get("source", ""), article_text(it["url"]) or it.get("summary", ""), api_key, model)
                    if d.get("relevant") is False:
                        reject(it["url"], "AI judged it not SE news", it.get("raw_title") or it.get("title"))
                        print(f"  - dropped as not SE-relevant: {it['title'][:70]}")
                        continue
                    target = find_known([x for x in items if x is not it], d.get("same_as"), it.get("date"))
                    if target and target.get("source") != it.get("source"):
                        budget = merge_story(target, it.get("source", ""), it["url"], article_text(it["url"]), api_key, model, budget)
                        merged_away.add(id(it))
                        continue
                    apply_brief(it, d)
                    if it.get("kind") == "security":
                        it["status"], it["area"] = "Advisory", "Security"
                except OffCisco as oc:
                    reject(it["url"], "link leads off Cisco's sites", it.get("title"))
                    print(f"  - dropped, link leaves Cisco ({oc}): {it['title'][:60]}")
                    continue
                except Exception as ex:  # noqa: BLE001
                    it["ai_fail"] = it.get("ai_fail", 0) + 1
                    print(f"[claude upgrade] {it['title'][:60]}: {ex}", file=sys.stderr)
            keep.append(it)
        items = [x for x in keep if id(x) not in merged_away]

    items = new_items + items
    items.sort(key=lambda i: (i.get("date", ""), i.get("added", "")), reverse=True)
    items = items[:MAX_ITEMS]
    DATA.write_text(json.dumps({"generated": run_at, "items": items}, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    old = iso(now_utc() - timedelta(days=LOOKBACK_DAYS + 15))[:10]
    rejected = {k: v for k, v in rejected.items() if isinstance(v, dict) and v.get("d", "") >= old}
    SKIPPED.write_text(json.dumps(rejected, indent=0, sort_keys=True) + "\n", encoding="utf-8")
    week = iso(now_utc() - timedelta(days=7))[:10]
    recent_skips = sorted(({"date": v["d"], "why": v["why"], "title": v["t"]} for v in rejected.values()
                           if v.get("t") and v["d"] >= week and v["why"] != "older than 30 days"),
                          key=lambda x: x["date"], reverse=True)[:40]
    STATUS.write_text(json.dumps({"last_run": run_at, "new_items": len(new_items), "ai_briefings": bool(api_key),
                                  "feeds": health, "skipped": recent_skips}, indent=1) + "\n", encoding="utf-8")
    write_rss(items)

    hook = os.environ.get("WEBEX_WEBHOOK_URL", "").strip()
    if hook and new_items:
        try:
            notify_webex(new_items, hook)
        except Exception as ex:  # noqa: BLE001
            print(f"[webex] {ex}", file=sys.stderr)

    ok = sum(1 for h in health if h["ok"])
    print(f"Run {run_at}: {len(new_items)} new; {ok}/{len(health)} feeds healthy; AI briefings {'on' if api_key else 'off'}.")
    for it in new_items:
        print(f"  + [{it['impact']}] {it['area']}: {it['title']}")


if __name__ == "__main__":
    main()
