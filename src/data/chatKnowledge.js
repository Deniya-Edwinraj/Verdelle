// Store knowledge shared by the live chat's server function (api/chat.js) and the browser.
// Plain JS with explicit .js imports so Node can load it on the server without a bundler.
import { SITE } from './site.js';
import { products, CATEGORIES, PET } from './products.js';
import { careGuides } from './careGuides.js';

/** Pages the assistant may link to. The server drops any other path the AI suggests. */
export const CHAT_LINKS = [
  { to: '/shop', label: 'All plants' },
  { to: '/plant-finder', label: 'Plant Finder' },
  { to: '/compare', label: 'Compare plants' },
  { to: '/plant-care', label: 'Care guides' },
  { to: '/plant-doctor', label: 'Plant Doctor' },
  { to: '/plant-styling', label: 'Plant styling' },
  { to: '/care-course', label: 'Free care course' },
  { to: '/office-plants', label: 'Office plants' },
  { to: '/gifts', label: 'Gift shop' },
  { to: '/gift-cards', label: 'Gift cards' },
  { to: '/subscription', label: 'Plant subscription' },
  { to: '/rewards', label: 'Verdelle Leaves rewards' },
  { to: '/refer', label: 'Refer a friend' },
  { to: '/community', label: 'MyVerdelle' },
  { to: '/track-order', label: 'Track an order' },
  { to: '/shipping-returns', label: 'Shipping & returns' },
  { to: '/faq', label: 'FAQ' },
  { to: '/contact', label: 'Contact us' },
  { to: '/about', label: 'About Verdelle' },
  { to: '/account', label: 'Your account' },
  ...CATEGORIES.map((c) => ({ to: `/shop/${c.slug}`, label: c.name })),
  ...careGuides.map((g) => ({ to: `/plant-care/${g.slug}`, label: g.title })),
];

export const CHAT_LINK_MAP = new Map(CHAT_LINKS.map((l) => [l.to, l]));
export const PRODUCT_SLUGS = new Set(products.map((p) => p.slug));

const usd = (n) => `$${n.toFixed(2)}`;

export const SHIPPING_FACTS = [
  `Plants are usually dispatched within 1–2 business days; weekday orders before 2pm often leave the same day.`,
  `${SITE.shipping.standard.label}: ${usd(SITE.shipping.standard.price)}. ${SITE.shipping.express.label}: ${usd(SITE.shipping.express.price)}.`,
  `Standard delivery is free on orders over ${usd(SITE.freeShippingThreshold)} after discounts.`,
  `Letterbox plants are flat-packed to fit through a standard letterbox, so no one needs to be home.`,
  `Track an order on /track-order with the order number from the confirmation email.`,
  `To change or cancel an order, contact us quickly via /contact; if it hasn't been packed yet we can update or cancel it.`,
];

export const RETURNS_FACTS = [
  `${SITE.guaranteeDays}-day plant guarantee: if a plant arrives damaged or struggles within ${SITE.guaranteeDays} days of delivery despite proper care, the customer sends us a photo and we replace or refund it.`,
  `Healthy live plants can't be returned once delivered (plant-health reasons), but customers should contact us with any concern.`,
  `Unused pots, planters and accessories can be returned within 30 days in their original condition.`,
];

export const OFFER_FACTS = [
  `${SITE.saleName} sale: ${Math.round(SITE.saleDiscount * 100)}% off selected plants (marked "on sale" in the catalogue) while stocks last.`,
  `Newsletter sign-up gives $5 off the first order.`,
  `Refer a friend: they get $10 off their first order over $40, the referrer gets 100 Verdelle Leaves.`,
  `Gift wrap with a handwritten note: ${usd(SITE.giftWrap.price)}. Tick "This order is a gift" at checkout.`,
  `Pay in ${SITE.payIn4.installments} instalments on orders over ${usd(SITE.payIn4.min)}.`,
];

export function catalogueLines() {
  return products.map((p) => {
    const sizes = p.sizes.map((s) => `${s.label} ${usd(s.price)}`).join(', ');
    return [
      p.slug,
      `${p.name} (${p.botanical})`,
      p.plantType,
      sizes,
      p.discount ? 'ON SALE' : '',
      p.type === 'planter' ? 'planter, no plant' : `light: ${p.light.join('/')}; water: ${p.watering}; humidity: ${p.humidity}; ${p.difficulty}`,
      PET[p.pet]?.label,
      p.stock === 'out-of-stock' ? 'OUT OF STOCK' : p.stock === 'low-stock' ? 'low stock' : 'in stock',
      p.description,
    ]
      .filter(Boolean)
      .join(' | ');
  });
}

export function guideLines() {
  return careGuides.map((g) => `/plant-care/${g.slug}: ${g.title}. ${g.summary}`);
}
