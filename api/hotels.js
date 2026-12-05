// GrandRoyal Hotels — LiteAPI (Nuitée) proxy on Vercel.
// Lets people search AND book hotels ON booking.grandroyaltravel.com instead of
// leaving the platform. The API key stays here (server-side), never in the page.
//
// Vercel env:
//   LITEAPI_KEY   (required) — sandbox key starts "sand_"; production key starts "prod_"
//                 The key's environment also decides the Payment SDK publicKey the
//                 front-end must use ("sandbox" vs "live").
//
// ONE POST endpoint, switched by body.action:
//   "search"  -> hotels in a city (static content + hotel IDs)            [GET  /data/hotels]
//   "rates"   -> live room rates for given hotelIds + dates               [POST /hotels/rates]
//                (each bookable room carries an "offerId" used to prebook)
//   "prebook" -> lock a specific offer                                    [POST /rates/prebook]
//                (returns prebookId + secretKey + transactionId for the Payment SDK)
//   "book"    -> confirm with guest details + the Payment SDK transaction [POST /rates/book]
//
// HONESTY: every price comes straight from LiteAPI's live response — never invented.
// (No home-grown markup is applied here; margin is handled via LiteAPI's own
//  commission/selling-price model, a later step. See DEPLOY.md.)

const DATA_HOST = 'https://api.liteapi.travel/v3.0';   // static data + rates
const BOOK_HOST = 'https://book.liteapi.travel/v3.0';  // prebook + book
const KEY = () => process.env.LITEAPI_KEY || '';

const ALLOWED_ORIGINS = [
  'https://booking.grandroyaltravel.com',
  'https://grandroyaltravel.com',
  'https://www.grandroyaltravel.com',
];

// --- tiny LiteAPI fetch helper (12s timeout; always returns {status, json}) ---
async function lite(host, path, method, body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(host + path, {
      method,
      headers: {
        'X-API-Key': KEY(),
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    clearTimeout(timer);
    const json = await r.json().catch(() => ({}));
    return { status: r.status, json };
  } catch (e) {
    clearTimeout(timer);
    return { status: 0, json: { error: { message: String((e && e.message) || e) } } };
  }
}

// LiteAPI can return HTTP 200 with an {error:{...}} and no data. Treat that as failure.
function liteError(resp) {
  if (resp.status === 0) return resp.json.error || { message: 'Network error reaching LiteAPI.' };
  if (resp.json && resp.json.error) return resp.json.error;
  if (resp.status >= 400) return { message: 'LiteAPI error', code: resp.status, detail: resp.json };
  return null;
}

// ---------------- actions ----------------

// search: hotels in a city. body: { cityName, countryCode, limit? }
async function doSearch(b) {
  const countryCode = String(b.countryCode || '').trim().toUpperCase();
  const cityName = String(b.cityName || '').trim();
  const limit = Math.min(Math.max(parseInt(b.limit, 10) || 20, 1), 50);
  if (!countryCode || !cityName) {
    return { ok: false, error: 'Need countryCode (ISO-2, e.g. "ES") and cityName (e.g. "Barcelona").' };
  }
  const qs = new URLSearchParams({ countryCode, cityName, limit: String(limit) }).toString();
  const resp = await lite(DATA_HOST, '/data/hotels?' + qs, 'GET');
  const err = liteError(resp);
  if (err) return { ok: false, error: err.message || 'Search failed', detail: err };
  const list = Array.isArray(resp.json.data) ? resp.json.data : [];
  const hotels = list.map((h) => ({
    id: h.id,
    name: h.name,
    city: h.city,
    country: h.country,
    stars: h.stars || h.rating || null,
    address: h.address || '',
    thumbnail: h.main_photo || h.thumbnail || '',
    latitude: h.latitude,
    longitude: h.longitude,
  }));
  return { ok: true, count: hotels.length, hotels };
}

// rates: live prices. body: { hotelIds[], checkin, checkout, adults?, children?[], currency?, guestNationality? }
async function doRates(b) {
  const hotelIds = Array.isArray(b.hotelIds) ? b.hotelIds.filter(Boolean).slice(0, 50) : [];
  const checkin = String(b.checkin || '').trim();   // YYYY-MM-DD
  const checkout = String(b.checkout || '').trim(); // YYYY-MM-DD
  const adults = Math.min(Math.max(parseInt(b.adults, 10) || 2, 1), 8);
  const children = Array.isArray(b.children) ? b.children.map((n) => parseInt(n, 10)).filter((n) => n >= 0) : [];
  const currency = String(b.currency || 'EUR').trim().toUpperCase();
  const guestNationality = String(b.guestNationality || 'DE').trim().toUpperCase();
  if (!hotelIds.length || !/^\d{4}-\d{2}-\d{2}$/.test(checkin) || !/^\d{4}-\d{2}-\d{2}$/.test(checkout)) {
    return { ok: false, error: 'Need hotelIds[], checkin and checkout (YYYY-MM-DD).' };
  }
  const payload = {
    hotelIds,
    checkin,
    checkout,
    currency,
    guestNationality,
    occupancies: [{ adults, children }],
  };
  const resp = await lite(DATA_HOST, '/hotels/rates', 'POST', payload);
  const err = liteError(resp);
  if (err) return { ok: false, error: err.message || 'No rates', code: err.code, detail: err };
  const data = Array.isArray(resp.json.data) ? resp.json.data : [];
  // Flatten to the cheapest bookable offer per hotel (keep the offerId for prebook).
  const priced = [];
  for (const h of data) {
    let best = null;
    const roomTypes = Array.isArray(h.roomTypes) ? h.roomTypes : [];
    for (const rt of roomTypes) {
      const rates = Array.isArray(rt.rates) ? rt.rates : [];
      for (const rate of rates) {
        const totalArr = rate.retailRate && Array.isArray(rate.retailRate.total) ? rate.retailRate.total : [];
        const amount = totalArr[0] && typeof totalArr[0].amount === 'number' ? totalArr[0].amount : null;
        const cur = (totalArr[0] && totalArr[0].currency) || currency;
        if (amount == null) continue;
        const cand = {
          offerId: rt.offerId,
          rateId: rate.rateId,
          roomName: rate.name || (rt.roomType && rt.roomType.name) || 'Room',
          board: rate.boardName || rate.boardType || '',
          refundable: rate.refundableTag === 'RFN' || /refundable/i.test(rate.refundableTag || ''),
          price: Math.round(amount),
          currency: cur,
        };
        if (!best || cand.price < best.price) best = cand;
      }
    }
    if (best) priced.push(Object.assign({ hotelId: h.hotelId || h.id }, best));
  }
  priced.sort((a, b2) => a.price - b2.price);
  return { ok: true, count: priced.length, offers: priced };
}

// prebook: lock an offer. body: { offerId }
async function doPrebook(b) {
  const offerId = String(b.offerId || '').trim();
  if (!offerId) return { ok: false, error: 'Need offerId (from rates).' };
  const resp = await lite(BOOK_HOST, '/rates/prebook', 'POST', { offerId, usePaymentSdk: true });
  const err = liteError(resp);
  if (err) return { ok: false, error: err.message || 'Prebook failed', detail: err };
  const d = resp.json.data || resp.json;
  return {
    ok: true,
    prebookId: d.prebookId,
    transactionId: d.transactionId, // for the Payment SDK + the book call
    secretKey: d.secretKey,         // the Payment SDK needs this (client-side, single-use)
    price: typeof d.price === 'number' ? Math.round(d.price) : d.price,
    currency: d.currency,
    cancellationChanged: d.cancellationChanged,
    priceChanged: d.priceDifferencePercent ? true : false,
  };
}

// book: confirm. body: { prebookId, transactionId, holder:{firstName,lastName,email}, guests:[...] }
async function doBook(b) {
  const prebookId = String(b.prebookId || '').trim();
  const transactionId = String(b.transactionId || '').trim();
  const holder = b.holder || {};
  const guests = Array.isArray(b.guests) && b.guests.length ? b.guests : null;
  if (!prebookId || !transactionId || !holder.firstName || !holder.lastName || !holder.email) {
    return { ok: false, error: 'Need prebookId, transactionId and holder {firstName,lastName,email}.' };
  }
  const payload = {
    prebookId,
    holder: { firstName: holder.firstName, lastName: holder.lastName, email: holder.email },
    payment: { method: 'TRANSACTION_ID', transactionId },
    guests: guests || [{ occupancyNumber: 1, firstName: holder.firstName, lastName: holder.lastName, email: holder.email }],
  };
  if (b.clientReference) payload.clientReference = String(b.clientReference).slice(0, 80);
  const resp = await lite(BOOK_HOST, '/rates/book', 'POST', payload);
  const err = liteError(resp);
  if (err) return { ok: false, error: err.message || 'Booking failed', detail: err };
  const d = resp.json.data || resp.json;
  return {
    ok: true,
    bookingId: d.bookingId,
    status: d.status,
    confirmationCode: d.hotelConfirmationCode,
    hotel: d.hotel,
    checkin: d.checkin,
    checkout: d.checkout,
    clientReference: d.clientReference,
  };
}

// ---------------- handler ----------------
export default async function handler(req, res) {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  if (!KEY()) return res.status(500).json({ ok: false, error: 'LITEAPI_KEY not set on the server.' });

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const action = String(body.action || '').toLowerCase();
    let out;
    if (action === 'search') out = await doSearch(body);
    else if (action === 'rates') out = await doRates(body);
    else if (action === 'prebook') out = await doPrebook(body);
    else if (action === 'book') out = await doBook(body);
    else return res.status(400).json({ ok: false, error: 'Unknown action. Use search | rates | prebook | book.' });
    return res.status(out.ok ? 200 : 400).json(out);
  } catch (e) {
    console.error('hotels error:', e);
    return res.status(500).json({ ok: false, error: 'Hotels service error. Please try again.' });
  }
}
