import { Fragment, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Mail, MessageCircle, PackageSearch, SendHorizontal, Sparkles, Stethoscope, X } from 'lucide-react';
import { SITE } from '../../data/site';
import { searchProducts, getProduct, inCategory } from '../../data/products';
import { CHAT_LINK_MAP } from '../../data/chatKnowledge';
import { askAssistant } from '../../utils/ai';
import { money } from '../../utils/format';
import { ProductImage } from '../art/scenes';
import { useUI } from '../../context/UIContext';

const HIDDEN_ON = ['/checkout'];
const STORAGE_KEY = 'gn_live_chat';
const QUICK = ['Which plant suits a dark room?', 'Is this plant safe for my cat?', 'My leaves are turning yellow', 'Where is my order?'];
const WELCOME = {
  id: 'welcome',
  from: 'bot',
  text: 'Hi there 🌿 I’m Verdelle’s plant assistant. Ask me anything - finding the right plant, care tips, delivery or returns.',
  time: Date.now(),
};

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const clock = (t) => new Date(t).toLocaleTimeString(SITE.currency.locale, { hour: 'numeric', minute: '2-digit' });

/* ---------------- RichText: tiny safe formatter (no raw HTML is ever inserted) ---------------- */
function inline(text) {
  const parts = [];
  const re = /\*\*(.+?)\*\*|\*(.+?)\*|_(.+?)_/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1]) parts.push(<strong key={m.index} className="font-semibold">{m[1]}</strong>);
    else parts.push(<em key={m.index}>{m[2] || m[3]}</em>);
    last = re.lastIndex;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function RichText({ text }) {
  const blocks = [];
  let list = null;
  text.split('\n').forEach((raw) => {
    const line = raw.trim();
    const bullet = line.match(/^[-*•]\s+(.*)/);
    const num = line.match(/^\d+[.)]\s+(.*)/);
    if (bullet || num) {
      const type = bullet ? 'ul' : 'ol';
      if (!list || list.type !== type) blocks.push((list = { type, items: [] }));
      list.items.push((bullet || num)[1]);
      return;
    }
    list = null;
    const prev = blocks[blocks.length - 1];
    if (!line) {
      if (prev?.type === 'p') prev.open = false; // a blank line ends the paragraph
      return;
    }
    if (prev?.type === 'p' && prev.open) prev.lines.push(line);
    else blocks.push({ type: 'p', lines: [line], open: true });
  });
  return (
    <div className="space-y-2">
      {blocks.map((b, i) =>
        b.type === 'p' ? (
          <p key={i}>
            {b.lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {inline(l)}
              </Fragment>
            ))}
          </p>
        ) : b.type === 'ul' ? (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}
          </ul>
        ) : (
          <ol key={i} className="list-decimal space-y-1 pl-5">
            {b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}
          </ol>
        ),
      )}
    </div>
  );
}

/* ---------------- reply(): built-in fallback when the AI can't be reached ---------------- */
const inStock = (list) => list.filter((p) => p.stock !== 'out-of-stock');
const top = (list, n = 3) => inStock(list).sort((a, b) => b.popularity - a.popularity).slice(0, n).map((p) => p.slug);

export function reply(input) {
  const q = input.toLowerCase();
  // Matches at the start of a word ("ship" matches "shipping", "ate" doesn't match "late").
  const has = (...words) => words.some((w) => new RegExp(`\\b${w}`).test(q));

  if (has('ate\\b', 'eaten', 'chewed', 'swallow', 'poison', 'rash', 'allerg', 'pregnan'))
    return {
      text: 'If a pet or person may have eaten part of a plant or is reacting to it, please contact your **vet, doctor or poison control** right away (US Poison Control: 1-800-222-1222 · ASPCA Animal Poison Control: 888-426-4435). Keep the plant label handy so you can tell them exactly what it was.',
      handoff: true,
    };
  if (has('track', 'where is my order', 'order status', 'my order'))
    return { text: 'You can follow your plants from packing to your door with the order number from your confirmation email.', links: ['/track-order'], handoff: true };
  if (has('ship', 'deliver', 'postage', 'dispatch', 'how long'))
    return {
      text: `Plants usually leave us within **1–2 business days**.\n- Standard (3–5 business days): ${money(SITE.shipping.standard.price)}, **free over ${money(SITE.freeShippingThreshold)}**\n- Express (1–2 business days): ${money(SITE.shipping.express.price)}`,
      links: ['/shipping-returns'],
    };
  if (has('return', 'refund', 'damaged', 'guarantee', 'broken', 'arrived'))
    return {
      text: `Every plant has our **${SITE.guaranteeDays}-day guarantee** - if it arrives damaged or struggles within ${SITE.guaranteeDays} days despite proper care, send us a photo and we’ll replace it or refund you. Unused pots and planters can be returned within 30 days.`,
      links: ['/shipping-returns'],
      handoff: true,
    };
  if (has('discount', 'coupon', 'code', 'promo', 'offer', 'sale'))
    return {
      text: `Right now it’s our **${SITE.saleName}** sale - ${Math.round(SITE.saleDiscount * 100)}% off selected plants. Newsletter subscribers also get $5 off their first order.`,
      products: top(inCategory('sale')),
      links: ['/shop/sale'],
    };
  if (has('cats?\\b', 'dogs?\\b', 'pets?\\b', 'toxic', 'puppy', 'kitten'))
    return { text: 'These are listed as **non-toxic to cats and dogs** by the ASPCA - still best to discourage nibbling!', products: top(inCategory('pet-friendly')), links: ['/shop/pet-friendly'] };
  if (has('dark', 'low light', 'low-light', 'shade', 'north', 'no window'))
    return { text: 'For dimmer rooms, these tough plants cope well with lower light (they still need some daylight):', products: top(inCategory('low-light')), links: ['/shop/low-light'] };
  if (has('yellow', 'brown', 'droop', 'wilt', 'pest', 'bug', 'sick', 'dying', 'rot', 'crisp'))
    return { text: 'Sorry your plant’s struggling! Our Plant Doctor walks you through the most common causes - usually light or watering. You can also send our team a photo.', links: ['/plant-doctor', '/plant-care/yellow-leaves'] };
  if (has('beginner', 'easy', 'first plant', 'low maintenance', 'hard to kill'))
    return { text: 'Great starter plants that forgive the odd missed watering:', products: top(inCategory('easy-care')), links: ['/plant-finder'] };
  if (has('gift', 'present', 'birthday'))
    return { text: `Plants make lovely gifts 🎁 Add gift wrap and a handwritten note for ${money(SITE.giftWrap.price)}, or try a letterbox plant - no one needs to be home.`, products: top(inCategory('letterbox')), links: ['/gifts', '/gift-cards'] };
  if (has('human', 'person', 'agent', 'someone', 'talk to', 'call'))
    return { text: `Of course - our team is around ${SITE.hours}. Email us at ${SITE.email} or call ${SITE.phone}.`, handoff: true };
  if (/^(hi|hey|hello|hiya|yo)\b/.test(q.trim()))
    return { text: 'Hi! 🌿 What can I help you with - finding a plant, care tips, or an order?' };

  const words = q.split(/[^a-z]+/).filter((w) => w.length > 3);
  const found = [...new Map(words.flatMap(searchProducts).map((p) => [p.slug, p])).values()];
  if (found.length) return { text: 'Here’s what I found in our shop:', products: top(found) };
  return {
    text: 'I’m not sure about that one, sorry! Try the Plant Finder for a personal match, or our team can help directly.',
    links: ['/plant-finder', '/contact'],
    handoff: true,
  };
}

/* ---------------- ChatView: the conversation ---------------- */
function loadMessages() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY));
    if (Array.isArray(saved) && saved.length) return saved;
  } catch {
    /* ignore */
  }
  return [WELCOME];
}

function ProductCard({ slug }) {
  const p = getProduct(slug);
  if (!p) return null;
  return (
    <Link to={`/product/${p.slug}`} className="flex items-center gap-3 rounded-2xl bg-white p-2 ring-1 ring-line/70 transition hover:ring-sage">
      <span className="h-14 w-14 shrink-0 overflow-hidden rounded-xl">
        <ProductImage product={p} className="h-full w-full" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-ink">{p.name}</span>
        <span className="block text-xs text-muted">
          from {money(p.price)}
          {p.originalPrice && <s className="ml-1 opacity-70">{money(p.originalPrice)}</s>}
        </span>
      </span>
      <ArrowRight size={14} className="mr-1 shrink-0 text-forest" />
    </Link>
  );
}

function Bubble({ m }) {
  const mine = m.from === 'user';
  return (
    <li className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
      <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${mine ? 'rounded-br-sm bg-forest text-white' : 'rounded-bl-sm bg-white text-ink ring-1 ring-line/70'}`}>
        {mine ? <p className="whitespace-pre-wrap break-words">{m.text}</p> : <RichText text={m.text} />}
      </div>
      {!!m.products?.length && (
        <div className="mt-2 w-[85%] space-y-1.5">
          {m.products.map((s) => <ProductCard key={s} slug={s} />)}
        </div>
      )}
      {(!!m.links?.length || m.handoff) && (
        <div className="mt-2 flex max-w-[85%] flex-wrap gap-1.5">
          {(m.links || []).map((to) => {
            const l = CHAT_LINK_MAP.get(to);
            return l ? (
              <Link key={to} to={to} className="inline-flex items-center gap-1 rounded-full bg-mist px-3 py-1.5 text-xs font-semibold text-forest transition hover:bg-forest hover:text-white">
                {l.label} <ArrowRight size={12} />
              </Link>
            ) : null;
          })}
          {m.handoff && (
            <a href={`mailto:${SITE.email}?subject=${encodeURIComponent('Question from live chat')}`} className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-forest ring-1 ring-line transition hover:ring-forest">
              <Mail size={12} /> Email the team
            </a>
          )}
        </div>
      )}
      <span className="mt-1 px-1 text-[10px] text-muted">{clock(m.time)}</span>
    </li>
  );
}

function ChatView({ initial, onConsumeInitial }) {
  const [messages, setMessages] = useState(loadMessages);
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState(false);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const busy = useRef(false);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-40)));
    } catch {
      /* storage full or blocked */
    }
  }, [messages]);

  // Block bodies on purpose: an effect must return nothing or a cleanup function, and newer browsers
  // make scrollIntoView() return a Promise, which React would then try to call as a cleanup.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages, typing]);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const send = async (raw) => {
    const text = raw.trim().slice(0, 1000);
    if (!text || busy.current) return;
    busy.current = true;
    const userMsg = { id: uid(), from: 'user', text, time: Date.now() };
    const history = [...messages, userMsg];
    setMessages(history);
    setInput('');
    setTyping(true);

    let answer;
    try {
      answer = await askAssistant(history.filter((m) => m.id !== 'welcome'));
    } catch {
      answer = reply(text);
    }
    setMessages((ms) => [
      ...ms,
      { id: uid(), from: 'bot', text: answer.text, time: Date.now(), products: answer.products || [], links: answer.links || [], handoff: !!answer.handoff },
    ]);
    setTyping(false);
    busy.current = false;
  };

  // A quick question picked on the menu is sent as soon as the conversation opens.
  useEffect(() => {
    if (initial) {
      onConsumeInitial();
      send(initial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  const restart = () => {
    setMessages([{ ...WELCOME, time: Date.now() }]);
    inputRef.current?.focus();
  };

  return (
    <>
      <ol className="flex-1 space-y-3 overflow-y-auto overscroll-contain bg-card/60 p-4" aria-live="polite" aria-label="Chat messages">
        {messages.map((m) => <Bubble key={m.id} m={m} />)}
        {typing && (
          <li className="flex items-start" aria-label="Assistant is typing">
            <span className="flex gap-1 rounded-2xl rounded-bl-sm bg-white px-3.5 py-3 ring-1 ring-line/70">
              {[0, 150, 300].map((d) => (
                <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-sage" style={{ animationDelay: `${d}ms` }} />
              ))}
            </span>
          </li>
        )}
        <li ref={endRef} aria-hidden="true" />
      </ol>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="flex items-end gap-2 border-t border-line/70 bg-warm p-3"
      >
        <label htmlFor="live-chat-input" className="sr-only">Type your message</label>
        <textarea
          id="live-chat-input"
          ref={inputRef}
          rows={1}
          value={input}
          maxLength={1000}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send(input);
            }
          }}
          placeholder="Ask about plants, care or orders…"
          className="max-h-28 min-h-[42px] flex-1 resize-none rounded-2xl bg-white px-3.5 py-2.5 text-sm text-ink ring-1 ring-line outline-none placeholder:text-muted focus:ring-forest"
        />
        <button type="submit" disabled={!input.trim() || typing} className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full bg-forest text-white transition hover:bg-botanical disabled:opacity-40" aria-label="Send message">
          <SendHorizontal size={17} />
        </button>
      </form>
      <div className="flex items-center justify-between bg-warm px-4 pb-2.5 text-[10px] text-muted">
        <span>AI assistant · can make mistakes</span>
        <button type="button" onClick={restart} className="font-semibold hover:text-forest">New chat</button>
      </div>
    </>
  );
}

/* ---------------- WhatsApp icon ---------------- */
function WhatsAppIcon({ size = 18 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M12.04 2a9.9 9.9 0 0 0-8.48 15.02L2 22l5.1-1.53A9.9 9.9 0 1 0 12.04 2Zm0 18.1a8.2 8.2 0 0 1-4.18-1.15l-.3-.18-3.03.9.92-2.95-.2-.31a8.2 8.2 0 1 1 6.8 3.69Zm4.5-6.13c-.25-.12-1.46-.72-1.69-.8-.23-.08-.39-.12-.55.12-.17.25-.64.8-.78.97-.14.16-.29.18-.54.06a6.7 6.7 0 0 1-1.98-1.22 7.4 7.4 0 0 1-1.37-1.7c-.14-.25 0-.38.11-.5.11-.11.25-.29.37-.43.13-.15.17-.25.25-.42.08-.16.04-.31-.02-.43-.06-.13-.55-1.33-.76-1.82-.2-.48-.4-.41-.55-.42h-.47a.9.9 0 0 0-.65.3 2.7 2.7 0 0 0-.85 2.02c0 1.19.87 2.34.99 2.5.12.17 1.71 2.62 4.15 3.67.58.25 1.03.4 1.38.51.58.19 1.11.16 1.53.1.47-.07 1.46-.6 1.66-1.17.2-.58.2-1.07.15-1.17-.06-.1-.22-.17-.47-.29Z" />
    </svg>
  );
}

/* ---------------- LiveChat: floating button, help menu and conversation ---------------- */
export default function LiveChat() {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState('menu'); // 'menu' | 'chat'
  const [initial, setInitial] = useState(null);
  const { pathname } = useLocation();
  const { cartOpen, cookieConsent, cookieOpen } = useUI();
  const cookieVisible = cookieConsent === null || cookieOpen;

  // On phones the panel covers the page, so close it when the customer navigates (e.g. taps a product card).
  useEffect(() => {
    if (window.matchMedia('(max-width: 639px)').matches) setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (HIDDEN_ON.includes(pathname) || cartOpen) return null;
  const wa = (text) => `https://wa.me/${SITE.whatsapp}?text=${encodeURIComponent(text)}`;
  const startChat = (q = null) => {
    setInitial(q);
    setView('chat');
  };

  return (
    <div className={`fixed bottom-20 right-4 z-[65] flex-col items-end sm:bottom-6 sm:right-6 ${cookieVisible ? 'hidden sm:flex' : 'flex'}`}>
      {open && (
        <div
          className="mb-3 flex h-[min(520px,calc(100dvh-9rem))] w-[min(380px,calc(100vw-2rem))] animate-fade-up flex-col overflow-hidden rounded-[26px] bg-warm shadow-[0_30px_60px_-18px_rgba(11,36,24,0.5)] ring-1 ring-line/70 sm:h-[min(520px,calc(100dvh-7rem))]"
          role="dialog"
          aria-label={view === 'chat' ? 'Live chat' : 'Ask a plant expert'}
        >
          <div className="relative isolate shrink-0 overflow-hidden bg-forest-900 p-4 text-white">
            <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-16 -z-10 h-40 w-40 rounded-full bg-botanical/60 blur-2xl" />
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {view === 'chat' && (
                  <button onClick={() => setView('menu')} className="grid h-8 w-8 place-items-center rounded-full bg-white/10 transition hover:bg-white/20" aria-label="Back to help menu">
                    <ArrowLeft size={15} />
                  </button>
                )}
                <span className="relative grid h-10 w-10 place-items-center rounded-full bg-gradient-to-br from-sage-soft to-sage font-serif text-lg font-semibold text-forest-900">
                  V
                  <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-[#4ADE80] ring-2 ring-forest-900" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-serif text-lg leading-tight">{view === 'chat' ? 'Verdelle assistant' : 'Ask a plant expert'}</p>
                  <p className="text-xs text-white/65">{view === 'chat' ? 'Replies instantly' : SITE.hours}</p>
                </div>
              </div>
              <button onClick={() => setOpen(false)} className="grid h-8 w-8 place-items-center rounded-full bg-white/10 transition hover:bg-white/20" aria-label="Close chat">
                <X size={15} />
              </button>
            </div>
            {view === 'menu' && (
              <p className="mt-4 rounded-2xl rounded-tl-sm bg-white/10 p-3 text-sm leading-relaxed text-white/90">Hi there 🌿 How can we help your plants today? Chat with our assistant, pick a question, or message the team directly.</p>
            )}
          </div>

          {view === 'chat' ? (
            <ChatView initial={initial} onConsumeInitial={() => setInitial(null)} />
          ) : (
            <div className="flex-1 overflow-y-auto p-4">
              <button onClick={() => startChat()} className="group flex w-full items-center gap-3 rounded-2xl bg-forest p-3 text-left text-white transition hover:bg-botanical">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/15">
                  <Sparkles size={16} />
                </span>
                <span className="flex-1">
                  <span className="block text-sm font-semibold">Chat with us now</span>
                  <span className="block text-xs text-white/70">Instant answers, any time</span>
                </span>
                <ArrowRight size={15} className="transition-transform group-hover:translate-x-1" />
              </button>

              <p className="mb-2 mt-4 px-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-muted">Quick questions</p>
              <ul className="flex flex-wrap gap-1.5">
                {QUICK.map((q) => (
                  <li key={q}>
                    <button onClick={() => startChat(q)} className="inline-block rounded-full bg-white px-3 py-1.5 text-xs text-ink/80 ring-1 ring-line/70 transition hover:bg-forest hover:text-white hover:ring-forest">
                      {q}
                    </button>
                  </li>
                ))}
              </ul>

              <div className="mt-4 space-y-2">
                <a href={wa('Hi Verdelle! I have a question about my plants.')} target="_blank" rel="noopener noreferrer" className="group flex items-center gap-3 rounded-2xl bg-[#25D366] p-3 text-white transition hover:brightness-95">
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/20">
                    <WhatsAppIcon />
                  </span>
                  <span className="flex-1 text-sm font-semibold">Chat on WhatsApp</span>
                  <ArrowRight size={15} className="transition-transform group-hover:translate-x-1" />
                </a>
                {[
                  [Stethoscope, 'Diagnose a plant problem', '/plant-doctor'],
                  [PackageSearch, 'Track an order', '/track-order'],
                ].map(([Icon, t, to]) => (
                  <Link key={to} to={to} className="group flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-line/70 transition hover:ring-sage">
                    <span className="grid h-9 w-9 place-items-center rounded-xl bg-mist text-forest">
                      <Icon size={16} />
                    </span>
                    <span className="flex-1 text-sm font-semibold text-ink">{t}</span>
                    <ArrowRight size={15} className="text-forest transition-transform group-hover:translate-x-1" />
                  </Link>
                ))}
                <a href={`mailto:${SITE.email}`} className="flex items-center justify-center gap-2 pt-1 text-xs font-medium text-muted hover:text-forest">
                  <Mail size={13} /> or email {SITE.email}
                </a>
              </div>
            </div>
          )}
        </div>
      )}

      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? 'Close chat' : 'Open live chat'}
        className="group flex h-14 items-center gap-2 rounded-full bg-forest pl-4 pr-5 text-white shadow-float ring-4 ring-white/70 transition hover:-translate-y-0.5 hover:bg-botanical"
      >
        {open ? <X size={20} /> : <MessageCircle size={20} />}
        <span className="hidden text-sm font-semibold sm:inline">{open ? 'Close' : 'Chat with us'}</span>
      </button>
    </div>
  );
}
