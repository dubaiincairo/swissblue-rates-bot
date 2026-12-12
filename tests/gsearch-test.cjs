// One-off test (12 Dec 2026): does Google Search show the hotel card's booking-site prices to the robot?
// Opens Google Search for a few hotels near ours, the same way collect.cjs opens Google, and records what came back.
// Stops at the first "prove you're human" page and does nothing to get past it. Publishes nothing.
const fs = require('fs'); const pw = require('playwright-core');
const HOTELS = ['Swiss Blue Hotel Al Zahra Jeddah', 'Moments Hotel Jeddah', 'Movenpick Hotel City Star Jeddah', 'Golden Tulip Riyadh', 'Taleen Al Masif Hotel Apartments Riyadh', 'Jasmine Garden Hotel Jeddah'];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
(async () => {
  const b = await pw.chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME, args: ['--no-sandbox'] } : {});
  const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1366, height: 1000 }, userAgent: UA });
  const p = await ctx.newPage(); const out = [];
  for (const q of HOTELS) {
    await p.goto('https://www.google.com/search?q=' + encodeURIComponent(q) + '&hl=en&gl=sa', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(e => null);
    await new Promise(r => setTimeout(r, 4000));
    const url = p.url(); const t = await p.evaluate(() => document.body?.innerText || '').catch(() => '');
    const check = /unusual traffic|not a robot|\/sorry\//i.test(t + url);
    const lines = t.split('\n').map(x => x.trim()).filter(Boolean);
    const sites = ['Booking.com', 'Agoda', 'Expedia', 'Hotels.com', 'Trip.com'].filter(s => lines.some(l => l.includes(s)));
    const prices = lines.filter(l => /^(SAR|SR|﷼)\s?[\d,]+$|^[\d,]+\s?(SAR|SR)$/.test(l)).slice(0, 8);
    const r = { query: q, robot_check: check, sites_named: sites, price_lines: prices, expedia_named: sites.includes('Expedia') };
    out.push(r); console.log('RESULT', JSON.stringify(r));
    if (check) { console.log('STOP: Google showed a robot check; not going further.'); break; }
    await new Promise(r => setTimeout(r, 5000));
  }
  fs.writeFileSync('gsearch-result.json', JSON.stringify(out, null, 1)); await b.close();
})();
