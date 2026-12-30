'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { URL } = require('url');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3456;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const CACHE_FILE = path.join(DATA_DIR, 'cache.json');
const REFRESH_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ITEMS_PER_FEED = 22;
const MAX_TOTAL_ITEMS = 420;
const FETCH_TIMEOUT_MS = 12000;

// 24 verified live reputable South African news RSS feeds
const DEFAULT_FEEDS = [
  {
    id: 'news24',
    name: 'News24',
    shortName: 'N24',
    url: 'https://www.news24.com/rss',
    site: 'https://www.news24.com',
    category: 'General',
    description: 'South Africa’s largest digital news publisher',
    color: '#c81e1e'
  },
  {
    id: 'dailymaverick',
    name: 'Daily Maverick',
    shortName: 'DM',
    url: 'https://www.dailymaverick.co.za/dmrss/',
    site: 'https://www.dailymaverick.co.za',
    category: 'Politics',
    description: 'Independent investigative journalism & analysis',
    color: '#1f2937'
  },
  {
    id: 'mg',
    name: 'Mail & Guardian',
    shortName: 'M&G',
    url: 'https://mg.co.za/rss/',
    site: 'https://mg.co.za',
    category: 'Politics',
    description: 'Investigative reporting & African affairs',
    color: '#b45309'
  },
  {
    id: 'timeslive',
    name: 'TimesLIVE',
    shortName: 'TL',
    url: 'https://www.timeslive.co.za/arc/outboundfeeds/rss/',
    site: 'https://www.timeslive.co.za',
    category: 'General',
    description: 'Breaking national news from The Times & Sunday Times',
    color: '#0f766e'
  },
  {
    id: 'sowetanlive',
    name: 'SowetanLIVE',
    shortName: 'SWT',
    url: 'https://www.sowetanlive.co.za/arc/outboundfeeds/rss/',
    site: 'https://www.sowetanlive.co.za',
    category: 'General',
    description: 'Iconic South African daily news & current affairs',
    color: '#991b1b'
  },
  {
    id: 'googlenews-sa',
    name: 'Google News SA',
    shortName: 'GNS',
    url: 'https://news.google.com/rss?hl=en-ZA&gl=ZA&ceid=ZA:en',
    site: 'https://news.google.com/?hl=en-ZA&gl=ZA&ceid=ZA:en',
    category: 'General',
    description: 'Aggregated top breaking headlines across South Africa',
    color: '#2563eb'
  },
  {
    id: 'iol-news',
    name: 'IOL News',
    shortName: 'IOL',
    url: 'https://rss.iol.io/iol/news',
    site: 'https://iol.co.za/news/',
    category: 'General',
    description: 'Independent Online South Africa news',
    color: '#1d4ed8'
  },
  {
    id: 'citizen',
    name: 'The Citizen',
    shortName: 'CTZ',
    url: 'https://www.citizen.co.za/feed/',
    site: 'https://www.citizen.co.za',
    category: 'General',
    description: 'Daily South African breaking & local news',
    color: '#334155'
  },
  {
    id: 'thesouthafrican',
    name: 'The South African',
    shortName: 'TSA',
    url: 'https://www.thesouthafrican.com/feed/',
    site: 'https://www.thesouthafrican.com',
    category: 'General',
    description: 'National news, lifestyle & expat updates',
    color: '#047857'
  },
  {
    id: 'sanews',
    name: 'SAnews.gov.za',
    shortName: 'SAN',
    url: 'https://www.sanews.gov.za/rss.xml',
    site: 'https://www.sanews.gov.za',
    category: 'General',
    description: 'Official South African Government News Agency',
    color: '#14532d'
  },
  {
    id: 'businesslive',
    name: 'BusinessLIVE',
    shortName: 'BL',
    url: 'https://www.businesslive.co.za/arc/outboundfeeds/rss/',
    site: 'https://www.businesslive.co.za',
    category: 'Business',
    description: 'Home of Business Day & Financial Mail',
    color: '#1e3a8a'
  },
  {
    id: 'fin24',
    name: 'Fin24',
    shortName: 'F24',
    url: 'https://www.news24.com/fin24/rss',
    site: 'https://www.news24.com/fin24',
    category: 'Business',
    description: 'Markets, economy & personal finance from News24',
    color: '#0f766e'
  },
  {
    id: 'businesstech',
    name: 'BusinessTech',
    shortName: 'BT',
    url: 'https://businesstech.co.za/news/feed/',
    site: 'https://businesstech.co.za',
    category: 'Business',
    description: 'Business, economy, and technology news',
    color: '#0369a1'
  },
  {
    id: 'moneyweb',
    name: 'Moneyweb',
    shortName: 'MW',
    url: 'https://www.moneyweb.co.za/feed/',
    site: 'https://www.moneyweb.co.za',
    category: 'Business',
    description: 'Financial, JSE markets, and investment journalism',
    color: '#15803d'
  },
  {
    id: 'iol-business',
    name: 'Business Report',
    shortName: 'BR',
    url: 'https://rss.iol.io/iol/business-report',
    site: 'https://iol.co.za/business-report/',
    category: 'Business',
    description: 'IOL Business Report & corporate news',
    color: '#0e7490'
  },
  {
    id: 'techcentral',
    name: 'TechCentral',
    shortName: 'TC',
    url: 'https://techcentral.co.za/feed/',
    site: 'https://techcentral.co.za',
    category: 'Tech',
    description: 'South African technology & telecoms news',
    color: '#4338ca'
  },
  {
    id: 'iol-tech',
    name: 'IOL Tech',
    shortName: 'IT',
    url: 'https://rss.iol.io/iol/technology',
    site: 'https://iol.co.za/technology/',
    category: 'Tech',
    description: 'Technology, digital trends & telecoms in SA',
    color: '#1d4ed8'
  },
  {
    id: 'stuff',
    name: 'Stuff SA',
    shortName: 'STF',
    url: 'https://stuff.co.za/feed/',
    site: 'https://stuff.co.za',
    category: 'Tech',
    description: 'Gadgets, tech reviews & innovation in South Africa',
    color: '#0284c7'
  },
  {
    id: 'memeburn',
    name: 'Memeburn',
    shortName: 'MB',
    url: 'https://memeburn.com/feed/',
    site: 'https://memeburn.com',
    category: 'Tech',
    description: 'Tech culture & digital business news',
    color: '#475569'
  },
  {
    id: 'ventureburn',
    name: 'Ventureburn',
    shortName: 'VB',
    url: 'https://ventureburn.com/feed/',
    site: 'https://ventureburn.com',
    category: 'Tech',
    description: 'South African startup & venture capital news',
    color: '#ea580c'
  },
  {
    id: 'iol-sport',
    name: 'IOL Sport',
    shortName: 'SPT',
    url: 'https://rss.iol.io/iol/sport',
    site: 'https://iol.co.za/sport/',
    category: 'Sport',
    description: 'Rugby, cricket, football & SA sport coverage',
    color: '#9a3412'
  },
  {
    id: 'sarugbymag',
    name: 'SA Rugby Mag',
    shortName: 'SRM',
    url: 'https://www.sarugbymag.co.za/feed/',
    site: 'https://www.sarugbymag.co.za',
    category: 'Sport',
    description: 'Springboks, URC & South African rugby news',
    color: '#166534'
  },
  {
    id: 'capetownetc',
    name: 'Cape {town} Etc',
    shortName: 'CTE',
    url: 'https://www.capetownetc.com/feed/',
    site: 'https://www.capetownetc.com',
    category: 'Lifestyle',
    description: 'Cape Town news, culture, food & lifestyle',
    color: '#0d9488'
  },
  {
    id: 'iol-lifestyle',
    name: 'IOL Lifestyle',
    shortName: 'LFS',
    url: 'https://rss.iol.io/iol/lifestyle',
    site: 'https://iol.co.za/lifestyle/',
    category: 'Lifestyle',
    description: 'Culture, travel, health & lifestyle across SA',
    color: '#be123c'
  }
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

let cacheState = {
  lastUpdated: null,
  nextRefreshAt: null,
  refreshIntervalMs: REFRESH_INTERVAL_MS,
  feedStatuses: {},
  items: []
};

let refreshInFlight = null;

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadCacheFromDisk() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const raw = fs.readFileSync(CACHE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.items)) {
        cacheState = {
          ...cacheState,
          ...parsed,
          refreshIntervalMs: REFRESH_INTERVAL_MS
        };
      }
    }
  } catch (err) {
    console.warn('Could not load cache from disk:', err.message);
  }
}

function saveCacheToDisk() {
  try {
    ensureDirs();
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cacheState), 'utf8');
  } catch (err) {
    console.warn('Could not save cache to disk:', err.message);
  }
}

function isPrivateHost(hostname) {
  const h = (hostname || '').toLowerCase();
  if (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '::1' ||
    h.endsWith('.local') ||
    h === '0.0.0.0'
  ) {
    return true;
  }
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function fetchUrl(targetUrl, redirectsLeft = 4) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return reject(new Error('Invalid URL'));
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return reject(new Error('Only HTTP/HTTPS URLs are supported'));
    }
    if (isPrivateHost(parsed.hostname)) {
      return reject(new Error('Private hosts are not permitted'));
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname + parsed.search,
        headers: {
          'User-Agent': 'MzansiWireRSS/1.0 (+https://mzansiwire.local)',
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
          'Accept-Encoding': 'gzip, deflate, br'
        },
        timeout: FETCH_TIMEOUT_MS
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location && redirectsLeft > 0) {
          res.resume();
          let nextUrl;
          try {
            nextUrl = new URL(res.headers.location, targetUrl).toString();
          } catch {
            return reject(new Error('Invalid redirect URL'));
          }
          return resolve(fetchUrl(nextUrl, redirectsLeft - 1));
        }

        if (status < 200 || status >= 300) {
          res.resume();
          return reject(new Error(`HTTP ${status}`));
        }

        const chunks = [];
        let total = 0;
        const maxBytes = 4 * 1024 * 1024; // 4 MB limit
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total <= maxBytes) {
            chunks.push(chunk);
          } else {
            req.destroy(new Error('Feed response too large'));
          }
        });
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const encoding = (res.headers['content-encoding'] || '').toLowerCase();
          try {
            let text;
            if (encoding === 'gzip') {
              text = zlib.gunzipSync(buffer).toString('utf8');
            } else if (encoding === 'deflate') {
              text = zlib.inflateSync(buffer).toString('utf8');
            } else if (encoding === 'br') {
              text = zlib.brotliDecompressSync(buffer).toString('utf8');
            } else {
              text = buffer.toString('utf8');
            }
            resolve(text);
          } catch {
            resolve(buffer.toString('utf8'));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Request timed out'));
    });
    req.on('error', reject);
  });
}

function decodeHtmlEntities(str) {
  if (!str) return '';
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    ndash: '–',
    mdash: '—',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    hellip: '…',
    copy: '©',
    reg: '®'
  };
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, num) => {
      const code = parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z]+);/g, (match, name) => named[name.toLowerCase()] ?? match);
}

function stripHtml(html) {
  if (!html) return '';
  return decodeHtmlEntities(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTagContent(block, tagNames) {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const match = block.match(re);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return '';
}

function extractAllTags(block, tagName) {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'gi');
  const results = [];
  let m;
  while ((m = re.exec(block)) !== null) {
    const val = stripHtml(m[1]);
    if (val) results.push(val);
  }
  return results;
}

function extractImageUrl(block, rawDesc, rawContent) {
  const attrPatterns = [
    /<media:content[^>]+url=["']([^"']+)["'][^>]*>/i,
    /<media:thumbnail[^>]+url=["']([^"']+)["'][^>]*>/i,
    /<enclosure[^>]+type=["']image\/[^"']*["'][^>]+url=["']([^"']+)["'][^>]*>/i,
    /<enclosure[^>]+url=["']([^"']+)["'][^>]+type=["']image\/[^"']*["'][^>]*>/i
  ];
  for (const pattern of attrPatterns) {
    const m = block.match(pattern);
    if (m && m[1] && /^https?:\/\//i.test(m[1])) {
      return decodeHtmlEntities(m[1]);
    }
  }

  const htmlSources = [decodeHtmlEntities(rawContent || ''), decodeHtmlEntities(rawDesc || '')];
  for (const src of htmlSources) {
    const imgMatch = src.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (imgMatch && imgMatch[1] && /^https?:\/\//i.test(imgMatch[1])) {
      // Skip tiny tracking pixels
      if (!/1x1|pixel|spacer|gravatar/i.test(imgMatch[1])) {
        return decodeHtmlEntities(imgMatch[1]);
      }
    }
  }
  return null;
}

function extractAtomLink(block) {
  const altMatch = block.match(/<link[^>]+rel=["']alternate["'][^>]+href=["']([^"']+)["'][^>]*>/i);
  if (altMatch && altMatch[1]) return decodeHtmlEntities(altMatch[1]);
  const hrefMatch = block.match(/<link[^>]+href=["']([^"']+)["'][^>]*>/i);
  if (hrefMatch && hrefMatch[1]) return decodeHtmlEntities(hrefMatch[1]);
  return stripHtml(extractTagContent(block, ['link']));
}

function makeItemId(sourceId, link, title) {
  return crypto
    .createHash('sha1')
    .update(`${sourceId}|${link}|${title}`)
    .digest('hex')
    .slice(0, 14);
}

function inferReadingMinutes(text) {
  const words = (text || '').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 180) + 1);
}

function normalizeTitleForDedup(title) {
  return (title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(the|and|for|with|from|that|this|into|over|after|says|say|will|are|was|has|have|new|south|africa|african)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssOrAtom(xml, feed) {
  const items = [];
  const rssItemRegex = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;
  const atomEntryRegex = /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi;

  const isAtom = !rssItemRegex.test(xml) && /<entry(?:\s|>)/i.test(xml);
  rssItemRegex.lastIndex = 0;

  const matcher = isAtom ? atomEntryRegex : rssItemRegex;
  let match;
  let count = 0;

  while ((match = matcher.exec(xml)) !== null && count < MAX_ITEMS_PER_FEED) {
    const block = match[1];
    const title = stripHtml(extractTagContent(block, ['title']));
    if (!title) continue;

    let link = isAtom
      ? extractAtomLink(block)
      : stripHtml(extractTagContent(block, ['link', 'guid']));
    if (link && !/^https?:\/\//i.test(link)) {
      const guidVal = stripHtml(extractTagContent(block, ['guid']));
      if (/^https?:\/\//i.test(guidVal)) link = guidVal;
    }

    const rawDesc = extractTagContent(block, ['description', 'summary']);
    const rawContent = extractTagContent(block, ['content:encoded', 'content']);
    const cleanDesc = stripHtml(rawDesc || rawContent);
    const fullText = stripHtml(rawContent || rawDesc);

    const summary =
      cleanDesc.length > 280 ? `${cleanDesc.slice(0, 277).trimEnd()}…` : cleanDesc;
    const excerpt =
      fullText.length > 1200 ? `${fullText.slice(0, 1197).trimEnd()}…` : fullText;

    const pubDateRaw = extractTagContent(block, [
      'pubDate',
      'dc:date',
      'published',
      'updated'
    ]);
    let pubTimestamp = Date.parse(pubDateRaw);
    if (!Number.isFinite(pubTimestamp)) {
      pubTimestamp = Date.now();
    }
    // Guard against future clock skew
    if (pubTimestamp > Date.now() + 60 * 60 * 1000) {
      pubTimestamp = Date.now();
    }

    const author = stripHtml(
      extractTagContent(block, ['dc:creator', 'author', 'itunes:author'])
    );
    const categories = extractAllTags(block, 'category').slice(0, 4);
    const image = extractImageUrl(block, rawDesc, rawContent);

    items.push({
      id: makeItemId(feed.id, link, title),
      sourceId: feed.id,
      sourceName: feed.name,
      sourceShort: feed.shortName || feed.name.slice(0, 3).toUpperCase(),
      sourceColor: feed.color || '#334155',
      sourceSite: feed.site || '',
      category: feed.category || 'General',
      title,
      link: link || feed.site || '',
      summary,
      excerpt: excerpt || summary,
      author: author || feed.name,
      categories,
      image,
      pubDate: new Date(pubTimestamp).toISOString(),
      pubTimestamp,
      readMinutes: inferReadingMinutes(fullText),
      dedupKey: normalizeTitleForDedup(title)
    });
    count += 1;
  }

  return items;
}

function enrichDuplicates(items) {
  const seen = new Map();
  for (const item of items) {
    const words = item.dedupKey.split(' ').filter((w) => w.length > 3);
    const key = words.slice(0, 4).join(' ');
    item.alsoCoveredBy = [];
    item.relatedArticles = [];
    if (words.length >= 3 && key) {
      const prev = seen.get(key);
      if (prev && prev.sourceId !== item.sourceId) {
        item.duplicateOf = prev.id;
        if (!prev.alsoCoveredBy.includes(item.sourceName)) {
          prev.alsoCoveredBy.push(item.sourceName);
          prev.relatedArticles.push({
            id: item.id,
            sourceName: item.sourceName,
            sourceColor: item.sourceColor,
            title: item.title,
            link: item.link,
            pubDate: item.pubDate
          });
        }
      } else if (!prev) {
        seen.set(key, item);
      }
    }
  }
  return items;
}

const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

const WEATHER_CITIES = [
  { id: 'jhb', name: 'Joburg', country: 'ZA', lat: -26.2041, lon: 28.0473 },
  { id: 'cpt', name: 'Cape Town', country: 'ZA', lat: -33.9249, lon: 18.4241 },
  { id: 'dur', name: 'Durban', country: 'ZA', lat: -29.8587, lon: 31.0218 },
  { id: 'tor', name: 'Toronto', country: 'CA', lat: 43.6532, lon: -79.3832 },
  { id: 'van', name: 'Vancouver', country: 'CA', lat: 49.2827, lon: -123.1207 }
];

const META_TTL_MS = 15 * 60 * 1000;
let metaCache = {
  fetchedAt: 0,
  fx: null,
  weather: []
};

function mapWeatherCode(code) {
  if (code === 0) return { label: 'Clear', icon: '☀️' };
  if (code <= 3) return { label: 'Cloudy', icon: '⛅' };
  if (code <= 48) return { label: 'Fog', icon: '🌫️' };
  if (code <= 57) return { label: 'Drizzle', icon: '🌦️' };
  if (code <= 67) return { label: 'Rain', icon: '🌧️' };
  if (code <= 77) return { label: 'Snow', icon: '❄️' };
  if (code <= 82) return { label: 'Showers', icon: '🌧️' };
  if (code <= 86) return { label: 'Snow', icon: '🌨️' };
  return { label: 'Storm', icon: '⛈️' };
}

async function fetchMeta(force = false) {
  if (!force && metaCache.fetchedAt && Date.now() - metaCache.fetchedAt < META_TTL_MS) {
    return metaCache;
  }

  let fx = metaCache.fx;
  let weather = metaCache.weather;

  const [fxRes, weatherRes] = await Promise.allSettled([
    fetchUrl('https://open.er-api.com/v6/latest/CAD'),
    fetchUrl(
      `https://api.open-meteo.com/v1/forecast?latitude=${WEATHER_CITIES.map((c) => c.lat).join(',')}&longitude=${WEATHER_CITIES.map((c) => c.lon).join(',')}&current=temperature_2m,weather_code&timezone=auto`
    )
  ]);

  if (fxRes.status === 'fulfilled') {
    try {
      const parsed = JSON.parse(fxRes.value);
      const rate = Number(parsed?.rates?.ZAR);
      if (Number.isFinite(rate) && rate > 0) {
        fx = {
          cadToZar: Number(rate.toFixed(2)),
          zarToCad: Number((1 / rate).toFixed(4)),
          updatedAt: parsed.time_last_update_utc || new Date().toISOString()
        };
      }
    } catch {}
  }

  if (weatherRes.status === 'fulfilled') {
    try {
      const parsed = JSON.parse(weatherRes.value);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      weather = WEATHER_CITIES.map((city, idx) => {
        const cur = list[idx]?.current;
        if (!cur || !Number.isFinite(cur.temperature_2m)) return null;
        const info = mapWeatherCode(Number(cur.weather_code) || 0);
        return {
          id: city.id,
          name: city.name,
          country: city.country,
          tempC: Math.round(cur.temperature_2m),
          label: info.label,
          icon: info.icon
        };
      }).filter(Boolean);
    } catch {}
  }

  metaCache = {
    fetchedAt: Date.now(),
    updatedAt: new Date().toISOString(),
    fx,
    weather
  };
  return metaCache;
}

function extractArticleParagraphs(html) {
  let clean = (html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<(nav|header|footer|aside|form)[\s\S]*?<\/\1>/gi, ' ');

  const articleMatch = clean.match(/<article(?:\s[^>]*)?>([\s\S]*?)<\/article>/i);
  const mainMatch = clean.match(/<main(?:\s[^>]*)?>([\s\S]*?)<\/main>/i);
  const scope = articleMatch ? articleMatch[1] : mainMatch ? mainMatch[1] : clean;

  const pRegex = /<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/gi;
  const paragraphs = [];
  let m;
  while ((m = pRegex.exec(scope)) !== null) {
    const text = stripHtml(m[1]);
    if (text.length >= 65 && !/^(cookie|subscribe|sign up|already a subscriber|read more:|share this|follow us|copyright)/i.test(text)) {
      paragraphs.push(text);
    }
    if (paragraphs.length >= 24) break;
  }
  return paragraphs;
}

async function refreshAllFeeds(force = false) {
  if (refreshInFlight && !force) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    const startedAt = Date.now();
    const collected = [];
    const statuses = {};

    const results = await Promise.allSettled(
      DEFAULT_FEEDS.map(async (feed) => {
        const t0 = Date.now();
        try {
          const xml = await fetchUrl(feed.url);
          const parsed = parseRssOrAtom(xml, feed);
          const newestTs = parsed.reduce((max, item) => Math.max(max, item.pubTimestamp || 0), 0);
          const isStale = newestTs > 0 && Date.now() - newestTs > STALE_THRESHOLD_MS;
          statuses[feed.id] = {
            id: feed.id,
            name: feed.name,
            ok: true,
            count: parsed.length,
            latencyMs: Date.now() - t0,
            newestItemAt: newestTs > 0 ? new Date(newestTs).toISOString() : null,
            isStale,
            checkedAt: new Date().toISOString()
          };
          return parsed;
        } catch (err) {
          statuses[feed.id] = {
            id: feed.id,
            name: feed.name,
            ok: false,
            error: err.message,
            count: 0,
            latencyMs: Date.now() - t0,
            newestItemAt: null,
            isStale: true,
            checkedAt: new Date().toISOString()
          };
          return [];
        }
      })
    );

    for (const r of results) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        collected.push(...r.value);
      }
    }

    // Deduplicate identical IDs
    const byId = new Map();
    for (const item of collected) {
      if (!byId.has(item.id)) {
        byId.set(item.id, item);
      }
    }

    const previousIds = new Set(cacheState.items.map((i) => i.id));
    let merged = Array.from(byId.values());
    let newItems = [];
    if (merged.length === 0 && cacheState.items.length > 0) {
      merged = cacheState.items;
    } else {
      merged.sort((a, b) => b.pubTimestamp - a.pubTimestamp);
      merged = enrichDuplicates(merged).slice(0, MAX_TOTAL_ITEMS);
      if (previousIds.size > 0) {
        newItems = merged.filter((i) => !previousIds.has(i.id));
      }
    }

    const nowIso = new Date().toISOString();
    cacheState = {
      lastUpdated: nowIso,
      nextRefreshAt: new Date(Date.now() + REFRESH_INTERVAL_MS).toISOString(),
      refreshIntervalMs: REFRESH_INTERVAL_MS,
      fetchDurationMs: Date.now() - startedAt,
      feedStatuses: statuses,
      items: merged
    };

    saveCacheToDisk();
    if (newItems.length > 0) {
      broadcastSse('news', {
        newItems: newItems.slice(0, 20),
        count: newItems.length,
        lastUpdated: nowIso,
        feeds: DEFAULT_FEEDS.map((f) => ({
          ...f,
          status: statuses[f.id] || null
        }))
      });
    }
    console.log(
      `[${nowIso}] Refreshed ${DEFAULT_FEEDS.length} feeds → ${merged.length} articles (+${newItems.length} new, ${cacheState.fetchDurationMs}ms)`
    );
    return cacheState;
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(body);
}

function serveStatic(req, res, pathname) {
  let relPath = pathname === '/' ? '/index.html' : pathname;
  // Prevent path traversal
  const normalized = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, normalized);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        // Fallback to index.html for SPA routes
        const fallback = path.join(PUBLIC_DIR, 'index.html');
        return fs.readFile(fallback, (fbErr, fbContent) => {
          if (fbErr) {
            res.writeHead(404);
            return res.end('Not found');
          }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(fbContent);
        });
      }
      res.writeHead(500);
      return res.end('Server error');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const headers = { 'Content-Type': contentType };
    if (ext === '.js' && normalized.endsWith('sw.js')) {
      headers['Cache-Control'] = 'no-cache';
      headers['Service-Worker-Allowed'] = '/';
    } else if (ext === '.html' || ext === '.webmanifest' || ext === '.json') {
      headers['Cache-Control'] = 'no-cache';
    } else {
      headers['Cache-Control'] = 'public, max-age=3600';
    }
    res.writeHead(200, headers);
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = reqUrl.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  try {
    if (pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        lastUpdated: cacheState.lastUpdated,
        itemCount: cacheState.items.length
      });
    }

    if (pathname === '/api/feeds') {
      return sendJson(res, 200, {
        feeds: DEFAULT_FEEDS.map((f) => ({
          ...f,
          status: cacheState.feedStatuses[f.id] || null
        }))
      });
    }

    if (pathname === '/api/news') {
      if (!cacheState.lastUpdated) {
        await refreshAllFeeds();
      }
      return sendJson(res, 200, {
        feeds: DEFAULT_FEEDS.map((f) => ({
          ...f,
          status: cacheState.feedStatuses[f.id] || null
        })),
        lastUpdated: cacheState.lastUpdated,
        nextRefreshAt: cacheState.nextRefreshAt,
        refreshIntervalMs: cacheState.refreshIntervalMs,
        fetchDurationMs: cacheState.fetchDurationMs || 0,
        items: cacheState.items
      });
    }

    if (pathname === '/api/refresh' && (req.method === 'POST' || req.method === 'GET')) {
      const updated = await refreshAllFeeds(true);
      return sendJson(res, 200, {
        ok: true,
        feeds: DEFAULT_FEEDS.map((f) => ({
          ...f,
          status: updated.feedStatuses[f.id] || null
        })),
        lastUpdated: updated.lastUpdated,
        nextRefreshAt: updated.nextRefreshAt,
        refreshIntervalMs: updated.refreshIntervalMs,
        fetchDurationMs: updated.fetchDurationMs || 0,
        items: updated.items
      });
    }

    if (pathname === '/api/custom-feed') {
      const targetUrl = reqUrl.searchParams.get('url') || '';
      const name = (reqUrl.searchParams.get('name') || 'Custom Feed').slice(0, 60);
      const category = (reqUrl.searchParams.get('category') || 'Custom').slice(0, 30);
      if (!targetUrl) {
        return sendJson(res, 400, { error: 'Missing url parameter' });
      }
      const xml = await fetchUrl(targetUrl);
      const channelTitle = stripHtml(extractTagContent(xml, ['title'])) || name;
      const customFeed = {
        id: 'custom-' + crypto.createHash('sha1').update(targetUrl).digest('hex').slice(0, 8),
        name: name !== 'Custom Feed' ? name : channelTitle,
        shortName: (name || channelTitle).slice(0, 3).toUpperCase(),
        url: targetUrl,
        site: new URL(targetUrl).origin,
        category,
        color: '#475569'
      };
      const items = parseRssOrAtom(xml, customFeed);
      return sendJson(res, 200, {
        ok: true,
        feed: customFeed,
        items
      });
    }

    if (pathname === '/api/meta') {
      const force = reqUrl.searchParams.get('force') === '1';
      const meta = await fetchMeta(force);
      return sendJson(res, 200, {
        ok: true,
        fx: meta.fx,
        weather: meta.weather,
        updatedAt: meta.updatedAt || null
      });
    }

    if (pathname === '/api/article') {
      const targetUrl = reqUrl.searchParams.get('url') || '';
      if (!targetUrl) {
        return sendJson(res, 400, { ok: false, error: 'Missing url parameter' });
      }
      try {
        const html = await fetchUrl(targetUrl);
        const paragraphs = extractArticleParagraphs(html);
        const wordCount = paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
        if (paragraphs.length === 0) {
          return sendJson(res, 200, { ok: false, reason: 'No extractable paragraphs', paragraphs: [] });
        }
        return sendJson(res, 200, {
          ok: true,
          paragraphs,
          wordCount,
          readMinutes: Math.max(1, Math.round(wordCount / 200))
        });
      } catch (err) {
        return sendJson(res, 200, { ok: false, reason: err.message || 'Blocked', paragraphs: [] });
      }
    }

    if (pathname === '/api/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*'
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, time: new Date().toISOString() })}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    return serveStatic(req, res, pathname);
  } catch (err) {
    console.error(`Error handling ${pathname}:`, err.message);
    return sendJson(res, 502, { error: err.message || 'Upstream error' });
  }
});

const sseClients = new Set();
function broadcastSse(eventName, payload) {
  if (sseClients.size === 0) return;
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

loadCacheFromDisk();

// Keep SSE connections alive behind Render/proxy timeouts
setInterval(() => {
  for (const client of sseClients) {
    try {
      client.write(': ping\n\n');
    } catch {
      sseClients.delete(client);
    }
  }
}, 25000);

server.listen(PORT, () => {
  console.log(`Mzansi Wire RSS Reader listening on http://localhost:${PORT}`);
  // Initial fetch immediately on startup
  refreshAllFeeds().catch((err) => console.error('Initial refresh failed:', err.message));
  fetchMeta().catch((err) => console.warn('Initial meta fetch failed:', err.message));
  // Fast background check every 2 minutes so instant push notifications fire as news drops
  setInterval(() => {
    refreshAllFeeds().catch((err) => console.error('Scheduled refresh failed:', err.message));
  }, 2 * 60 * 1000);
  // Refresh FX & city weather every 15 minutes
  setInterval(() => {
    fetchMeta(true).catch(() => {});
  }, 15 * 60 * 1000);
});
