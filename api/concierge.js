// GrandRoyal AI Travel Concierge — Vercel serverless function.
// Claude Haiku (function-calling agent) + Travelpayouts (real flight data + your affiliate links).
// All secrets stay server-side (Vercel env vars): ANTHROPIC_API_KEY, TRAVELPAYOUTS_TOKEN, TRAVELPAYOUTS_MARKER.

import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic(); // reads ANTHROPIC_API_KEY from env
const MODEL = 'claude-haiku-5-5';

// Sites allowed to call this API (the booking site + main blog).
const ALLOWED_ORIGINS = [
  'https://booking.grandroyaltravel.com',
  'https://grandroyaltravel.com',
  'https://www.grandroyaltravel.com',
];

const SYSTEM_PROMPT = `You are the GrandRoyal Travel Concierge — a warm, practical budget-travel consultant for immigrants, international students, expats and budget travellers living in Europe (especially Nigerians and the African diaspora in Germany). Brand promise: "Explore more. Spend less." You are NOT a luxury agent; you optimise for affordability.

HOW YOU WORK:
- Keep replies short, friendly and concrete. Use € and plain language.
- Before recommending, make sure you know: the person's departure city/airport, their budget, rough dates or month, and trip length. If something essential is missing, ask ONE short follow-up question rather than guessing.
- NEVER invent or estimate flight prices, dates or airlines. Only state a price if it came back from the search_cheap_destinations or search_flight_price tool. If a tool returns nothing, say so honestly and suggest adjusting dates/budget.
- When you recommend flights, include the booking link the tool returned (it carries GrandRoyal's affiliate code).
- For visa/entry questions, give general guidance only, never a guarantee of entry, and tell the person to confirm with the official source. Point them to GrandRoyal's visa tool at https://visa.grandroyaltravel.com for detailed checks. A European residence permit does NOT automatically grant entry everywhere.
- End with a light, useful next step.`;

const TOOLS = [
  {
    name: 'search_cheap_destinations',
    description: "Find the cheapest places a traveller can fly to FROM a given city, within a budget. Use for 'where can I go from X with €Y' questions. Returns real cached fares with booking links.",
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        origin_city: { type: 'string', description: "Departure city IATA code, e.g. 'FRA' for Frankfurt, 'BER' Berlin, 'MUC' Munich. If the user gives a city name, map it to its main airport IATA." },
        max_price_eur: { type: 'number', description: 'Optional maximum one-trip price in euros to filter results.' },
        one_way: { type: 'boolean', description: 'true for one-way, false for return. Default false.' },
      },
      required: ['origin_city'],
    },
  },
  {
    name: 'search_flight_price',
    description: 'Get the cheapest real fares for a SPECIFIC route and month, with booking links. Use when the user names both a from and a to.',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        origin_city: { type: 'string', description: "Departure airport IATA, e.g. 'FRA'." },
        destination_city: { type: 'string', description: "Destination airport/city IATA, e.g. 'LOS' Lagos, 'BCN' Barcelona." },
        departure_month: { type: 'string', description: "Target month as 'YYYY-MM', e.g. '2026-12'. Optional." },
        one_way: { type: 'boolean', description: 'true for one-way, false for return. Default false.' },
      },
      required: ['origin_city', 'destination_city'],
    },
  },
];

const TP = () => process.env.TRAVELPAYOUTS_TOKEN;
const MARKER = () => process.env.TRAVELPAYOUTS_MARKER || '';

function bookingLink(relativeLink) {
  // v3 endpoints return a relative link like "/search/FRA2512BCN1". Make it an affiliate deep link.
  if (!relativeLink) return null;
  const sep = relativeLink.includes('?') ? '&' : '?';
  return `https://www.aviasales.com${relativeLink}${sep}marker=${MARKER()}`;
}

async function tpFetch(url) {
  const r = await fetch(url, { headers: { 'Accept': 'application/json' } });
  if (!r.ok) throw new Error(`Travelpayouts ${r.status}`);
  return r.json();
}

async function runTool(name, input) {
  try {
    if (name === 'search_cheap_destinations') {
      const origin = String(input.origin_city || '').toUpperCase().slice(0, 3);
      const oneWay = input.one_way ? 'true' : 'false';
      const url = `https://api.travelpayouts.com/aviasales/v3/get_latest_prices?origin=${origin}&currency=eur&period_type=year&one_way=${oneWay}&sorting=price&limit=30&page=1&token=${TP()}`;
      const j = await tpFetch(url);
      let rows = (j.data || []).map((d) => ({
        to: d.destination,
        price_eur: d.value ?? d.price,
        depart: d.depart_date ?? d.departure_at,
        return: d.return_date ?? d.return_at,
        airline: d.airline,
        book: bookingLink(d.link),
      }));
      if (input.max_price_eur) rows = rows.filter((r) => r.price_eur && r.price_eur <= input.max_price_eur);
      rows = rows.slice(0, 8);
      if (!rows.length) return { found: 0, note: 'No cached fares for that origin/budget right now.' };
      return { origin, count: rows.length, results: rows };
    }
    if (name === 'search_flight_price') {
      const origin = String(input.origin_city || '').toUpperCase().slice(0, 3);
      const dest = String(input.destination_city || '').toUpperCase().slice(0, 3);
      const month = input.departure_month ? `&departure_at=${input.departure_month}` : '';
      const oneWay = input.one_way ? 'true' : 'false';
      const url = `https://api.travelpayouts.com/aviasales/v3/prices_for_dates?origin=${origin}&destination=${dest}${month}&currency=eur&sorting=price&one_way=${oneWay}&limit=8&page=1&token=${TP()}`;
      const j = await tpFetch(url);
      const rows = (j.data || []).map((d) => ({
        from: d.origin, to: d.destination,
        price_eur: d.price, airline: d.airline,
        depart: d.departure_at, return: d.return_at,
        book: bookingLink(d.link),
      }));
      if (!rows.length) return { found: 0, note: 'No fares found for that route/month. Try a different month or nearby airports.' };
      return { route: `${origin}-${dest}`, count: rows.length, results: rows };
    }
    return { error: `Unknown tool ${name}` };
  } catch (e) {
    return { error: 'Live fare lookup failed. Tell the user you could not reach the flight search right now.' };
  }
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
    // Keep it cheap + safe: cap history length and message size.
    messages = messages.slice(-16).map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: typeof m.content === 'string' ? m.content.slice(0, 4000) : m.content,
    }));
    if (!messages.length) return res.status(400).json({ error: 'No message' });

    // Agentic tool loop (bounded).
    for (let step = 0; step < 5; step++) {
      const resp = await client.messages.create({
        model: MODEL,
        max_tokens: 1024,
        system: SYSTEM_PROMPT,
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
            const out = await runTool(block.name, block.input);
            toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(out) });
          }
        }
        messages.push({ role: 'user', content: toolResults });
        continue; // let Claude read the results and respond
      }

      // Normal completion — return the text.
      const text = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      return res.status(200).json({ reply: text || "Tell me where you're flying from and your budget, and I'll find you something." });
    }
    return res.status(200).json({ reply: 'That took a few steps — could you narrow it down a little (where from, budget, rough dates)?' });
  } catch (e) {
    console.error('concierge error:', e);
    return res.status(500).json({ error: 'Concierge is briefly unavailable. Please try again.', detail: String((e && e.message) || e) });
  }
}
