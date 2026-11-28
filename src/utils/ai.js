import { getProduct } from '../data/products.js';
import { CHAT_LINK_MAP } from '../data/chatKnowledge.js';

const TIMEOUT_MS = 20_000;

/**
 * Sends the conversation to /api/chat and returns { text, products, links, handoff }.
 * Products come back as slugs; the chat looks each one up in the catalogue so prices and images always match the site.
 * Throws on any failure (no key, timeout, rate limit, busy) so the caller can use the built-in fallback.
 */
export async function askAssistant(messages) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: messages.map(({ from, text }) => ({ from, text })) }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.reply) throw new Error(data?.error || `HTTP ${res.status}`);
    return {
      text: data.reply,
      // Keep only slugs/paths that exist on this site; the chat resolves them to live product data when rendering.
      products: (data.products || []).filter((slug) => getProduct(slug)),
      links: (data.links || []).filter((to) => CHAT_LINK_MAP.has(to)),
      handoff: !!data.handoff,
    };
  } finally {
    clearTimeout(timer);
  }
}
