// Fetches tax + financial news for the UAE and Oman and writes data/news.json.
// Runs in GitHub Actions (Node 20+, no dependencies). Edit FEEDS below to add or remove sources.
import { writeFile, mkdir, readFile } from "node:fs/promises";

const gnews = (q, gl) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-${gl}&gl=${gl}&ceid=${gl}:en`;

// Keyword filters
const FIN = /\b(econom|financ|bank|tax|vat|invest|market|stock|shares|trade|gdp|inflation|profit|revenue|fund|ipo|bond|sukuk|property|real estate|oil|dirham|riyal|rial|dinar|rate|budget|business|compan|sme|bourse|exchange)\w*/i;
const TAX = /\b(tax|vat|zakat|e-invoic|fatoora|fawtara|excise|withholding|customs dut|tax return|penalt|transfer pricing)\w*/i;
const UAE = /\b(uae|emirat|dubai|abu dhabi|sharjah|ajman|ras al khaimah|fujairah|difc|adgm|dfm|adx|cbuae)\w*/i;
const OM = /\b(oman|muscat|sohar|salalah|duqm|msx|cbo)\w*/i;

const FEEDS = {
  uae: {
    tax: [{ source: "Federal Tax Authority", url: "https://tax.gov.ae/en/rss/news.aspx" }],
    finance: [
      { source: "The National", url: "https://www.thenationalnews.com/arc/outboundfeeds/rss/category/business/?outputType=xml", must: [UAE, FIN] },
      { source: "Khaleej Times", url: "https://www.khaleejtimes.com/stories.rss?section=business", must: [UAE, FIN] },
      { source: "Argaam", url: "https://www.argaam.com/en/rss/ho-main-news-uae-en?sectionid=1598" },
    ],
  },
  om: {
    tax: [
      { gn: true, url: gnews('Oman ("Tax Authority" OR VAT OR "income tax" OR "e-invoicing" OR Fawtara OR "withholding tax" OR excise)', "OM"), must: [OM, TAX] },
    ],
    finance: [
      { gn: true, url: gnews('Oman (economy OR "Central Bank of Oman" OR "Muscat Stock Exchange" OR investment OR budget OR inflation)', "OM"), must: [OM, FIN] },
    ],
  },
};
const MAX = { tax: 8, finance: 10 };

const decode = (s = "") => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/<[^>]+>/g, "")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ")
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(d))
  .replace(/\s+/g, " ").trim();
const tag = (xml, t) => { const m = xml.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, "i")); return m ? decode(m[1]) : ""; };

async function readFeed(f) {
  const label = f.source || "Google News";
  try {
    const res = await fetch(f.url, { headers: { "User-Agent": "Mozilla/5.0 (BayanProspect news reader)" }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const items = [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].map(m => {
      const it = m[0];
      let title = tag(it, "title"), source = f.source;
      if (f.gn) { // Google News: "Headline - Publisher"
        source = tag(it, "source") || title.split(" - ").pop();
        title = title.replace(new RegExp(`\\s+-\\s+${source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), "");
      }
      const date = new Date(tag(it, "pubDate") || tag(it, "dc:date"));
      return { title, link: tag(it, "link") || tag(it, "guid"), source,
               date: isNaN(date) ? null : date.toISOString(), summary: f.gn ? "" : tag(it, "description").slice(0, 220) };
    }).filter(i => i.title && /^https?:\/\//.test(i.link));
    const kept = (f.must || []).reduce((arr, re) => arr.filter(i => re.test(`${i.title} ${i.summary}`)), items);
    console.log(`${label}: ${items.length} items, kept ${kept.length}`);
    return kept;
  } catch (e) {
    console.warn(`${label}: failed (${e.message})`);
    return null; // null = feed failed (distinct from "no matching items")
  }
}

let previous = {};
try { previous = JSON.parse(await readFile("data/news.json", "utf8")).countries || {}; } catch {}

const out = { updatedAt: new Date().toISOString(), countries: {} };
let total = 0;
for (const [country, groups] of Object.entries(FEEDS)) {
  out.countries[country] = {};
  for (const [kind, feeds] of Object.entries(groups)) {
    const results = await Promise.all(feeds.map(readFeed));
    const all = results.filter(Boolean).flat();
    const seen = new Set();
    let list = all.filter(i => { const k = i.title.toLowerCase().slice(0, 80); return !seen.has(k) && seen.add(k); })
      .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
      .slice(0, MAX[kind]);
    // If every feed for this panel failed, keep the previous headlines rather than showing nothing
    if (!list.length && results.every(r => r === null)) list = previous?.[country]?.[kind] || [];
    out.countries[country][kind] = list;
    total += list.length;
  }
}
if (!total) { console.error("No items fetched; keeping previous file."); process.exit(0); }
await mkdir("data", { recursive: true });
await writeFile("data/news.json", JSON.stringify(out, null, 2));
console.log("Wrote data/news.json");
