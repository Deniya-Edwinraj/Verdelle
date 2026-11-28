// POST /api/chat - Verdelle live chat, backed by Google Gemini.
// Runs as a Vercel serverless function in production, and inside the Vite dev server locally
// (see devApi() in vite.config.js). GEMINI_API_KEY lives only here, never in the browser bundle.
import { GoogleGenAI, Type } from '@google/genai';
import { SITE } from '../src/data/site.js';
import {
  CHAT_LINKS,
  CHAT_LINK_MAP,
  PRODUCT_SLUGS,
  SHIPPING_FACTS,
  RETURNS_FACTS,
  OFFER_FACTS,
  catalogueLines,
  guideLines,
} from '../src/data/chatKnowledge.js';

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const MAX_MESSAGES = 20;
const MAX_CHARS = 1000;
const MAX_PRODUCTS = 3;
const MAX_LINKS = 2;
const RATE_LIMIT = 12; // messages per minute per visitor (in-memory, best effort)

/* ---------------- instructions for the AI, built from site data at start-up ---------------- */
const list = (items) => items.map((s) => `- ${s}`).join('\n');

const SYSTEM = `You are Verdelle's live chat assistant. Verdelle is an online indoor-plant shop (${SITE.address}).

PERSONALITY
- Casual, warm and friendly, like a plant-loving friend who works at the shop. Short replies (usually 1–4 sentences or a short list).
- Happy to answer any question, including general plant care, but gently bring things back to plants and Verdelle when it fits.
- Formatting: plain text with optional **bold**, *italic*, "- " bullet lists and "1. " numbered lists. No headings, no tables, no HTML, and never type URLs or page paths in the reply text (use the "links" field instead).

STORE RULES
- Never invent prices, discount codes, stock levels, delivery times or policies. Use only the facts below. If you don't know, say so and set handoff to true.
- Recommend at most ${MAX_PRODUCTS} products, by putting their slugs in "products". Only use slugs from the catalogue. Never recommend OUT OF STOCK products (you may mention they're sold out and that customers can sign up on the product page to be notified).
- When recommending for a home with cats or dogs, only pick plants labelled "Pet-friendly".
- "links" may only contain paths from the ALLOWED PAGES list, at most ${MAX_LINKS}.
- Set "handoff" to true when a person should follow up: order problems, damaged deliveries, refunds, complaints, account issues, or anything you can't answer.
- You cannot look up orders, change orders or take payments. For order status, point to /track-order; for changes, set handoff.

SAFETY
- If a pet, child or person may have eaten a plant, has a skin/eye reaction to sap, or there's any health, allergy, pregnancy or medical question: recommend NO products, say briefly to contact a vet, doctor or poison control right away (US Poison Control: 1-800-222-1222; ASPCA Animal Poison Control: 888-426-4435), and keep it calm and short.
- Pet-safety labels follow ASPCA listings and are general guidance, not veterinary advice.

CONTACT
- Email ${SITE.email} · Phone ${SITE.phone} · Hours ${SITE.hours}

SHIPPING
${list(SHIPPING_FACTS)}

RETURNS & GUARANTEE
${list(RETURNS_FACTS)}

CURRENT OFFERS
${list(OFFER_FACTS)}

ALLOWED PAGES (path: label)
${CHAT_LINKS.map((l) => `- ${l.to}: ${l.label}`).join('\n')}

CARE GUIDES
${list(guideLines())}

PRODUCT CATALOGUE (slug | name | type | sizes & prices | sale | care | pet safety | stock | description)
${list(catalogueLines())}

Always answer as JSON: {"reply": string, "products": [slug], "links": [path], "handoff": boolean}.`;

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    reply: { type: Type.STRING },
    products: { type: Type.ARRAY, items: { type: Type.STRING } },
    links: { type: Type.ARRAY, items: { type: Type.STRING } },
    handoff: { type: Type.BOOLEAN },
  },
  required: ['reply', 'products', 'links', 'handoff'],
  propertyOrdering: ['reply', 'products', 'links', 'handoff'],
};

/* ---------------- helpers ---------------- */
function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

const hits = new Map(); // ip -> [timestamps]
function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear(); // keep memory bounded
  return recent.length > RATE_LIMIT;
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  return (typeof fwd === 'string' && fwd.split(',')[0].trim()) || req.socket?.remoteAddress || 'unknown';
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw new Error('too large');
  }
  return raw ? JSON.parse(raw) : {};
}

/** Cleans the incoming conversation and converts it to Gemini's format. */
function toContents(messages) {
  if (!Array.isArray(messages)) return null;
  let clean = messages
    .filter((m) => m && (m.from === 'user' || m.from === 'bot') && typeof m.text === 'string' && m.text.trim())
    .slice(-MAX_MESSAGES)
    .map((m) => ({ role: m.from === 'user' ? 'user' : 'model', parts: [{ text: m.text.slice(0, MAX_CHARS) }] }));
  while (clean.length && clean[0].role !== 'user') clean = clean.slice(1);
  if (!clean.length || clean[clean.length - 1].role !== 'user') return null;
  return clean;
}

const URL_RE = /\bhttps?:\/\/[^\s)\]]+|\bwww\.[^\s)\]]+/gi;
// Hosts treated as this site when the AI types a full URL (add the live domain here).
const SITE_HOSTS = new Set(['verdelle.com', 'localhost']);
const PATH_RE = /(^|[\s(])(\/[a-z0-9][a-z0-9\-/?=&]*)/gi;

/**
 * Removes any URL or page path the AI typed. One of our own pages is replaced by its name in the text
 * and becomes a link button; any other address is dropped.
 */
function stripLinks(text, links) {
  const keep = (path) => {
    const clean = path.replace(/[.,;:!?]+$/, '').replace(/\/$/, '') || '/';
    const page = CHAT_LINK_MAP.get(clean);
    if (!page) return '';
    if (!links.includes(clean)) links.push(clean);
    return page.label;
  };
  // Markdown links: keep the link text, turn our own page into a button.
  let out = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    keep(href.replace(/^https?:\/\/[^/]+/i, ''));
    return label;
  });
  // Full web addresses: our own domain becomes the page name, anything else is removed.
  out = out.replace(URL_RE, (url) => {
    const trail = url.match(/[.,;:!?]+$/)?.[0] || '';
    try {
      const u = new URL(url.startsWith('http') ? url : `https://${url}`);
      const label = SITE_HOSTS.has(u.hostname.replace(/^www\./, '')) ? keep(u.pathname) : '';
      return label + trail;
    } catch {
      return trail;
    }
  });
  // Bare paths such as /shop/low-light.
  out = out.replace(PATH_RE, (_, pre, path) => {
    const trail = path.match(/[.,;:!?]+$/)?.[0] || '';
    return pre + keep(path) + trail;
  });
  return out
    .replace(/\(\s*\)/g, '')
    .replace(/[ \t]+([.,!?;:])/g, '$1')
    .replace(/([.,!?;:])[.,;:]+/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** Checks the AI's answer so only real products and approved pages reach the customer. */
export function sanitize(data) {
  const products = [...new Set((Array.isArray(data?.products) ? data.products : []).filter((s) => PRODUCT_SLUGS.has(s)))].slice(0, MAX_PRODUCTS);
  // Pages named in the reply text come first, so the buttons match what the reply says.
  const links = [];
  const reply = stripLinks(typeof data?.reply === 'string' ? data.reply : '', links);
  links.push(...(Array.isArray(data?.links) ? data.links : []).filter((l) => typeof l === 'string' && CHAT_LINK_MAP.has(l)));
  if (!reply) return null;
  return { reply: reply.slice(0, 2000), products, links: [...new Set(links)].slice(0, MAX_LINKS), handoff: data?.handoff === true };
}

let client;

/* ---------------- handler ---------------- */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { error: 'method_not_allowed' });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return send(res, 503, { error: 'not_configured' });
  if (rateLimited(clientIp(req))) return send(res, 429, { error: 'rate_limited' });

  let body;
  try {
    body = await readBody(req);
  } catch {
    return send(res, 400, { error: 'bad_request' });
  }
  const contents = toContents(body?.messages);
  if (!contents) return send(res, 400, { error: 'bad_request' });

  try {
    client ||= new GoogleGenAI({ apiKey });
    const result = await client.models.generateContent({
      model: MODEL,
      contents,
      config: {
        systemInstruction: SYSTEM,
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA,
        temperature: 0.6,
        maxOutputTokens: 800,
      },
    });
    let parsed;
    try {
      parsed = JSON.parse(result.text || '');
    } catch {
      parsed = null;
    }
    const answer = sanitize(parsed);
    if (!answer) return send(res, 502, { error: 'unavailable' });
    return send(res, 200, answer);
  } catch (err) {
    const status = err?.status ?? err?.code;
    console.error('[api/chat] Gemini error:', status, err?.message);
    if (status === 429 || status === 503) return send(res, 503, { error: 'busy' });
    return send(res, 502, { error: 'unavailable' });
  }
}
