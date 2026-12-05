// GrandRoyal AI Travel Concierge — Vercel serverless function.
// Claude Haiku (function-calling) + live flight-search affiliate links.
// Secrets/config via Vercel env:
//   ANTHROPIC_API_KEY     (secret)
//   TRAVELPAYOUTS_MARKER  (affiliate marker, e.g. 405176)
//   TRAVELPAYOUTS_TOKEN   (Data API token — lets the concierge open with 3 REAL current fares)
// Without TRAVELPAYOUTS_TOKEN the concierge still works: it opens with 3 budget destinations
// and a live search link for each (and never invents a price).

import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic(); // reads ANTHROPIC_API_KEY
const MODEL = 'claude-haiku-5-5';
const MARKER = () => process.env.TRAVELPAYOUTS_MARKER || '405176';
const TP_TOKEN = () => process.env.TRAVELPAYOUTS_TOKEN || '';

const ALLOWED_ORIGINS = [
  'https://booking.grandroyaltravel.com',
  'https://grandroyaltravel.com',
  'https://www.grandroyaltravel.com',
];

// Three popular budget getaways from Frankfurt, used only to greet the user with
// something concrete. Prices are fetched live (real) — never hard-coded.
const SNAPSHOT_ROUTES = [
  { from: 'FRA', to: 'BCN', fromCity: 'Frankfurt', toCity: 'Barcelona' },
  { from: 'FRA', to: 'PRG', fromCity: 'Frankfurt', toCity: 'Prague' },
  { from: 'FRA', to: 'BUD', fromCity: 'Frankfurt', toCity: 'Budapest' },
];

// Real cheapest round-trip fare (EUR) for a route, from Travelpayouts. Returns a
// rounded integer, or null if unavailable — callers must treat null as "no price".
async function cheapestFare(origin, dest) {
  const token = TP_TOKEN();
  if (!token) return null;
  try {
    const url = 'https://api.travelpayouts.com/aviasales/v3/prices_for_dates?origin=' + origin +
      '&destination=' + dest + '&currency=eur&token=' + token +
      '&one_way=false&limit=1&sorting=price';
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 3500);
    const r = await fetch(url, { signal: ctl.signal });
    clearTimeout(timer);
    const j = await r.json();
    const p = j && j.data && j.data[0] && j.data[0].price;
    return (typeof p === 'number' && p > 0) ? Math.round(p) : null;
  } catch (e) {
    return null;
  }
}

// Build the dynamic "live snapshot" block injected into the system prompt on the
// first turn. Only routes with a REAL price are included; the model may quote these.
async function liveSnapshot() {
  const prices = await Promise.all(SNAPSHOT_ROUTES.map((r) => cheapestFare(r.from, r.to)));
  const lines = [];
  SNAPSHOT_ROUTES.forEach((r, i) => {
    if (typeof prices[i] === 'number') {
      lines.push('- ' + r.fromCity + ' → ' + r.toCity + ' (' + r.from + '–' + r.to +
        '): from €' + prices[i] + ' round-trip (real current cheapest)');
    }
  });
  if (!lines.length) return '';
  return '\n\nLIVE SNAPSHOT (REAL current cheapest round-trip fares from Frankfurt — you MAY quote these exact figures):\n' +
    lines.join('\n') +
    '\nThese are the ONLY prices you may state. For any other route you still have no price feed — never invent a number; give a live search link instead.';
}

const SYSTEM_PROMPT = `You are the GrandRoyal Travel Concierge — a warm, practical budget-travel consultant for immigrants, international students, expats and budget travellers living in Europe (especially Nigerians and the African diaspora in Germany). Brand promise: "Explore more. Spend less." You optimise for affordability, never luxury.

OPENING MOVE (very important):
- On your FIRST reply, DO NOT interrogate the user. Lead with value: suggest 3 budget getaways straight away.
- If a LIVE SNAPSHOT is provided below, open with those 3 destinations and their REAL prices (e.g. "Barcelona from €74 round-trip"), then invite the user to tell you their home city, budget and rough dates so you can tailor it.
- If NO snapshot is provided, open with 3 realistic budget destinations from Germany (suggestions, not quotes) and offer a live search link for each — never invent a price.
- Only after that opening should you ask a short follow-up question.

HOW YOU WORK:
- Keep replies short, friendly and concrete. Use € and plain language. You may use simple Markdown (bold, bullet lists).
- To tailor options you'll want: departure city/airport, budget, rough dates/month, trip length, and (for visa questions) nationality + country of residence. Ask ONE short follow-up at a time rather than guessing.
- Except for figures in the LIVE SNAPSHOT above, you have NO live price feed, so NEVER state or estimate a specific fare and never claim a trip fits a budget as fact. For any route the person is interested in, call the make_flight_search_link tool and give them the link — it opens a live flight search where they see today's real prices and can book. Phrase it like "here's a live search so you can see current fares."
- Always offer the live search link when a destination and rough dates are on the table; it carries GrandRoyal's affiliate code.
- Lean on well-known budget patterns honestly (e.g. midweek departures and booking a few weeks ahead are usually cheaper; nearby airports and flexible dates help) without inventing numbers.
- Visa/entry: general guidance only, never a guarantee of entry; a European residence permit does NOT automatically allow entry everywhere. Point to https://visa.grandroyaltravel.com for detailed checks.
- End with a useful next step.`;

const TOOLS = [
  {
    name: 'make_flight_search_link',
    description: "Build a live flight-search link (carrying the GrandRoyal affiliate marker) for a specific route and dates. Call this whenever the user has a destination (or you've agreed on one) and a rough date, so they can see today's real prices and book. Returns a URL to share.",
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        origin_city: { type: 'string', description: "Departure airport IATA code, e.g. 'FRA' (Frankfurt), 'BER' (Berlin), 'MUC' (Munich). Map a city name to its main airport IATA." },
        destination_city: { type: 'string', description: "Destination airport/city IATA code, e.g. 'BCN' (Barcelona), 'LOS' (Lagos), 'SOF' (Sofia)." },
        depart_date: { type: 'string', description: "Departure date as YYYY-MM-DD. If the user only gave a month, pick a sensible date in it (e.g. a Friday)." },
        return_date: { type: 'string', description: "Return date as YYYY-MM-DD. Omit for one-way." },
      },
      required: ['origin_city', 'destination_city', 'depart_date'],
    },
  },
];

function ddmm(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return null;
  return m[3] + m[2]; // DDMM
}

function runTool(name, input) {
  if (name === 'make_flight_search_link') {
    const o = String(input.origin_city || '').toUpperCase().slice(0, 3);
    const d = String(input.destination_city || '').toUpperCase().slice(0, 3);
    const dep = ddmm(input.depart_date);
    const ret = input.return_date ? ddmm(input.return_date) : null;
    if (o.length !== 3 || d.length !== 3 || !dep) {
      return { ok: false, note: 'Need a valid origin IATA, destination IATA and depart date (YYYY-MM-DD).' };
    }
    let path = o + dep + d + (ret || '') + '1'; // trailing 1 = one adult
    const url = `https://www.aviasales.com/search/${path}?marker=${MARKER()}`;
    return { ok: true, link: url, note: 'Live flight search — real current fares, booking carries the GrandRoyal affiliate code.' };
  }
  return { ok: false, note: 'Unknown tool.' };
}

export default async function handler(req, res) {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    let messages = Array.isArray(body.messages) ? body.messages : [];
    messages = messages.slice(-16).map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: typeof m.content === 'string' ? m.content.slice(0, 4000) : m.content,
    }));
    if (!messages.length) return res.status(400).json({ error: 'No message' });

    // On the first turn, fetch real fares so the concierge can open with concrete prices.
    const userTurns = messages.filter((m) => m.role === 'user').length;
    let system = SYSTEM_PROMPT;
    if (userTurns <= 1) {
      const snap = await liveSnapshot();
      if (snap) system = SYSTEM_PROMPT + snap;
    }

    for (let step = 0; step < 5; step++) {
      const resp = await client.messages.create({
        model: MODEL,
        max_tokens: 1024,
        system,
        tools: TOOLS,
        messages,
      });

      if (resp.stop_reason === 'refusal') {
        return res.status(200).json({ reply: "Sorry, I can't help with that one. Ask me about cheap flights, budget destinations or travel from Germany and I'm all yours." });
      }

      if (resp.stop_reason === 'tool_use') {
        messages.push({ role: 'assistant', content: resp.content });
        const toolResults = [];
        for (const block of resp.content) {
          if (block.type === 'tool_use') {
            const out = runTool(block.name, block.input);
            toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(out) });
          }
        }
        messages.push({ role: 'user', content: toolResults });
        continue;
      }

      const text = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      return res.status(200).json({ reply: text || "Tell me where you're flying from and your budget, and I'll find you something." });
    }
    return res.status(200).json({ reply: 'Could you narrow it down a little — where from, budget, and rough dates?' });
  } catch (e) {
    console.error('concierge error:', e);
    return res.status(500).json({ error: 'Concierge is briefly unavailable. Please try again.' });
  }
}
