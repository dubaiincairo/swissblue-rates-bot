// TripAdvisor prices for ONE hotel through the free Xotelo API (data.xotelo.com): the nearest places within
// google_radius km of the hotel, and their price on each platform TripAdvisor lists (Booking.com, Agoda, Trip.com,
// Expedia, Hotels.com ...), 2 adults, 1 room, per night, without taxes, for today + 30 nights.
// Replaces Google Hotels, which shows robot checks to GitHub's servers since 2 Dec 2026.
// Usage: node xotelo.cjs <Hotel> <out.json>   env: XLIST = cached city list (optional), PLACES (default 20)
const fs = require('fs');
const H = JSON.parse(fs.readFileSync(__dirname + '/hotels.json', 'utf8'));
const KEY = process.argv[2], OUTF = process.argv[3], h = H[KEY];
const API = 'https://data.xotelo.com/api';
const CITY = { Riyadh: 'g293995', Jeddah: 'g295419' };
const USD_SAR = 3.75;                 // the riyal is pegged to the dollar
const DAYS = +(process.env.DAYS || 31), PLACES = +(process.env.PLACES || 20);
const OWN = /swiss ?blue|vinas|tulip|سويس ?بلو/i;   // our places (Tulip is listed as "Tulip Al Rawdah")
const BIG = /Two-Bedroom|Three-Bedroom|Villa|Chalet|Hostel|Resort|Dormitory|غرفتين|فيلا|شاليه/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));
function riyadhToday() { return new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10); }
function addDays(d, n) { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
const DATES = Array.from({ length: DAYS }, (_, i) => addDays(riyadhToday(), i));
function km(a, b, c, d) { const p = Math.PI / 180, x = Math.sin((c - a) * p / 2) ** 2 + Math.cos(a * p) * Math.cos(c * p) * Math.sin((d - b) * p / 2) ** 2; return 2 * 6371 * Math.asin(Math.sqrt(x)); }

async function get(path, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + path, { headers: { 'User-Agent': 'swissblue-rates-bot (rates.swissblue.sa)' }, signal: AbortSignal.timeout(30000) });
      const j = await r.json();
      if (j.error) throw new Error(JSON.stringify(j.error).slice(0, 120));
      return j.result;
    } catch (e) { if (i === tries - 1) throw e; await sleep(3000 * (i + 1)); }
  }
}
// short names for the platforms, the same names build.py uses
function plat(n) {
  if (/booking/i.test(n)) return 'Booking.com'; if (/agoda/i.test(n)) return 'Agoda'; if (/hotels\.com/i.test(n)) return 'Hotels.com';
  if (/expedia/i.test(n)) return 'Expedia.com'; if (/trip\.com|ctrip/i.test(n)) return 'Trip.com'; return n;
}

(async () => {
  const t0 = Date.now(), loc = CITY[h.city];
  // 1. every place TripAdvisor lists in the city (kept for 7 days: it is 30-40 calls)
  let list = null; try { const c = JSON.parse(fs.readFileSync(process.env.XLIST, 'utf8')); if (c.loc === loc && Date.now() - c.t < 7 * 864e5) list = c; } catch {}
  if (!list) {
    // total_count changes from call to call, so read pages until one comes back empty
    const items = [], seen = new Set();
    for (let off = 0; off < 8000; off += 100) {
      // sort=distance only returns the places near the city centre, so read the whole list by popularity
      let r; try { r = await get(`/list?location_key=${loc}&limit=100&offset=${off}&sort=popularity`); }
      catch (e) { if (/offset/.test(e.message)) break; throw e; }
      const page = r.list || []; for (const x of page) if (!seen.has(x.key)) { seen.add(x.key); items.push(x); }
      if (!page.length) break; await sleep(300);
    }
    list = { loc, t: Date.now(), items: items.map(x => ({ name: x.name, key: x.key, type: x.accommodation_type, url: x.url, rating: x.review_summary?.rating ?? null, count: x.review_summary?.count ?? 0, lat: x.geo?.latitude, lon: x.geo?.longitude })) };
    console.log(KEY, 'city list read:', list.items.length, 'places');
    if (list.items.length < 1000) console.log(KEY, 'warning: short city list');
  }
  // 2. our own place + the nearest places with guest reviews
  const R = h.google_radius || h.radius;
  const near = list.items.filter(x => x.lat != null).map(x => ({ ...x, km: km(h.lat, h.lon, x.lat, x.lon) })).sort((a, b) => a.km - b.km);
  const own = near.find(x => OWN.test(x.name) && x.km < 1.5);
  // Many small places on TripAdvisor show no booking-site prices at all, so test the 60 nearest on one night
  // (a week ahead) and keep the nearest 20 that have prices.
  const cand = near.filter(x => x !== own && x.km <= R && x.count > 0 && !OWN.test(x.name) && !BIG.test(x.name) && !BIG.test(x.type || '')).slice(0, 60);
  const probe = DATES[Math.min(7, DATES.length - 1)], priced = new Set(); let pi = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (pi < cand.length) { const x = cand[pi++];
      try { const r = await get(`/rates?hotel_key=${x.key}&chk_in=${probe}&chk_out=${addDays(probe, 1)}&currency=USD&adults=2&rooms=1`); if ((r.rates || []).some(q => q.rate > 0)) priced.add(x.key); } catch {}
      await sleep(150); }
  }));
  const ents = cand.filter(x => priced.has(x.key)).slice(0, PLACES);
  console.log(KEY, 'tested', cand.length, 'nearest places on', probe + ':', priced.size, 'have prices');
  const gents = [...(own ? [{ key: 'OWN', name: own.name, id: own.key, url: own.url, km: 0, seg: 'own' }] : []),
    ...ents.map((x, i) => ({ key: 'x' + i, name: x.name, id: x.key, url: x.url, km: Math.round(x.km * 100) / 100, score: x.rating, seg: 'near' }))];
  console.log(KEY, 'own place on TripAdvisor:', own ? own.name : 'not found', '| nearest places:', ents.length);
  // 3. prices: one call per place per night, 4 at a time
  const jobs = []; for (const d of DATES) for (const c of gents) jobs.push({ key: c.key, id: c.id, date: d });
  const out = []; let i = 0, fails = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (i < jobs.length) {
      const j = jobs[i++];
      try {
        const r = await get(`/rates?hotel_key=${j.id}&chk_in=${j.date}&chk_out=${addDays(j.date, 1)}&currency=USD&adults=2&rooms=1`);
        const offers = []; for (const x of r.rates || []) { const p = plat(x.name || x.code || ''); if (x.rate > 0 && !offers.find(o => o.p === p)) offers.push({ p, v: Math.round(x.rate * USD_SAR) }); }
        out.push({ key: j.key, date: j.date, offers, mode: 'price' });
      } catch (e) { fails++; out.push({ key: j.key, date: j.date, error: e.message.slice(0, 80) }); }
      await sleep(150);
    }
  }));
  console.log(KEY, 'tripadvisor', out.filter(r => r.offers?.length).length, '/', jobs.length, 'with prices, failed calls', fails, Math.round((Date.now() - t0) / 1000) + 's');
  fs.writeFileSync(OUTF, JSON.stringify({ hotel: KEY, dates: DATES, xents: gents, xrates: out, xlist: list, finished: new Date().toISOString() }));
})();
