// GA4 and PostHog lead events for praemien-hilfe.ch.
//
// GA4 still needs PUBLIC_GA4_ID and the GA4 toggle. PostHog needs a phc_
// project token and the PostHog toggle, and does not wait for a GA4 id.
// Consent Mode v2 stays denied until the banner grants that tracker.
// Events carry only the allowlisted fields below — never name, email, phone,
// or message text.
import { isPosthogEvent, normalizePosthogKey } from './posthog.js';

export const SITE = 'praemien';
export const PENDING_LEAD_KEY = 'phPendingGenerateLead';
export const LEAD_MAX_AGE_MS = 30 * 60 * 1000;

const LEAD_TYPES = ['contact', 'comparator', 'cashback', 'subsidy_application', 'callback'];
const LANGUAGES = ['de', 'en', 'es'];
const GENERATE_LEAD_KEYS = ['form_id', 'site', 'lead_type', 'page_path', 'language'];
const PII_QUERY = /email|e-mail|name|phone|tel|message|vorname|nachname|firstname|lastname/i;

export function normalizeGa4Id(value) {
  const id = String(value ?? '').trim();
  if (!/^G-[A-Z0-9]+$/.test(id)) return '';
  if (/^G-X+$/.test(id)) return '';
  return id;
}

function looksLikePii(value) {
  if (value.includes('@')) return true;
  const digits = value.replace(/\D/g, '');
  return digits.length >= 8;
}

export function buildGenerateLeadEvent(input) {
  if (!input || typeof input !== 'object') return null;
  const event = {};
  for (const key of GENERATE_LEAD_KEYS) {
    const value = input[key];
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 200 || looksLikePii(trimmed)) return null;
    event[key] = trimmed;
  }
  if (event.site !== SITE) return null;
  if (!LEAD_TYPES.includes(event.lead_type)) return null;
  if (!LANGUAGES.includes(event.language)) return null;
  if (!event.page_path.startsWith('/') || event.page_path.includes('?')) return null;
  if (!/^[a-z0-9_-]{1,64}$/.test(event.form_id)) return null;
  return event;
}

// Click, validation failure, and a non-OK response never produce a lead.
// A confirmed success still waits for analytics consent and a real GA4 id.
export function decideGenerateLead({ phase, ok, consent, ga4Id, input }) {
  if (phase !== 'success' || ok !== true) return null;
  if (consent !== true || !normalizeGa4Id(ga4Id)) return null;
  return buildGenerateLeadEvent(input);
}

// Same success rule as GA4, but the destination is PostHog. A missing GA4 id
// does not block it. antrag_form_submit is not a lead event.
export function decidePosthogLead({ phase, ok, consent, posthogKey, input }) {
  if (phase !== 'success' || ok !== true) return null;
  if (consent !== true || !normalizePosthogKey(posthogKey)) return null;
  return buildGenerateLeadEvent(input);
}

function posthogParams(name, params) {
  if (name === 'generate_lead') return buildGenerateLeadEvent(params);
  if (name === 'book_call_click') {
    if (!params || params.site !== SITE) return null;
    const linkUrl = safeCalUrl(params.link_url);
    const cta = String(params.cta_location || '');
    if (!linkUrl || !/^[a-z0-9_-]{1,80}$/.test(cta)) return null;
    return { site: SITE, cta_location: cta, link_url: linkUrl };
  }
  if (name === 'book_call_complete') {
    if (!params || params.site !== SITE) return null;
    return { site: SITE };
  }
  return null;
}

export function capturePosthog(win, name, params) {
  if (!win || win.__PH_POSTHOG_CONSENT !== 'granted') return false;
  if (!normalizePosthogKey(win.__PH_POSTHOG_KEY) || !isPosthogEvent(name)) return false;
  const capture = win.posthog?.capture;
  if (typeof capture !== 'function') return false;
  const clean = posthogParams(name, params);
  if (!clean) return false;
  try {
    capture(name, clean);
    return true;
  } catch {
    return false;
  }
}

export function stashPendingGenerateLead(input, storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null) {
  const event = buildGenerateLeadEvent({ ...input, site: SITE });
  if (!event || !storage) return false;
  storage.setItem(
    PENDING_LEAD_KEY,
    JSON.stringify({ ...event, stashedAt: Date.now() })
  );
  return true;
}

function decidedConsent(value) {
  if (value === true) return true;
  if (value === false) return false;
  return undefined;
}

// ga4Consent / posthogConsent are true (accepted), false (refused), or
// undefined (the visitor has not chosen yet). A lead waits until every
// configured destination has a choice, then goes only to the accepted ones.
export function takePendingGenerateLead({ ga4Consent, posthogConsent, ga4Id, posthogKey, now = Date.now() }, storage) {
  if (!storage) return { action: 'none' };
  const raw = storage.getItem(PENDING_LEAD_KEY);
  if (!raw) return { action: 'none' };
  let pending;
  try {
    pending = JSON.parse(raw);
  } catch {
    storage.removeItem(PENDING_LEAD_KEY);
    return { action: 'drop' };
  }
  if (!pending || typeof pending.stashedAt !== 'number' || now - pending.stashedAt > LEAD_MAX_AGE_MS) {
    storage.removeItem(PENDING_LEAD_KEY);
    return { action: 'drop' };
  }
  const ga4On = !!normalizeGa4Id(ga4Id);
  const posthogOn = !!normalizePosthogKey(posthogKey);
  if (!ga4On && !posthogOn) {
    storage.removeItem(PENDING_LEAD_KEY);
    return { action: 'drop' };
  }
  const ga4Decision = decidedConsent(ga4Consent);
  const posthogDecision = decidedConsent(posthogConsent);
  if ((ga4On && ga4Decision === undefined) || (posthogOn && posthogDecision === undefined)) {
    return { action: 'wait' };
  }
  const toGa4 = ga4On && ga4Decision === true;
  const toPosthog = posthogOn && posthogDecision === true;
  if (!toGa4 && !toPosthog) {
    storage.removeItem(PENDING_LEAD_KEY);
    return { action: 'drop' };
  }
  const event = buildGenerateLeadEvent(pending);
  storage.removeItem(PENDING_LEAD_KEY);
  if (!event) return { action: 'drop' };
  return { action: 'send', event, toGa4, toPosthog };
}

function consentFlag(flag) {
  if (flag === 'granted') return true;
  if (flag === 'denied') return false;
  return undefined;
}

export function flushPendingGenerateLead(win = typeof window !== 'undefined' ? window : undefined) {
  if (!win?.sessionStorage) return () => {};
  const storage = win.sessionStorage;
  let settled = false;
  const attempt = () => {
    if (settled) return true;
    const decision = takePendingGenerateLead(
      {
        ga4Consent: consentFlag(win.__PH_GA4_CONSENT),
        posthogConsent: consentFlag(win.__PH_POSTHOG_CONSENT),
        ga4Id: win.__PH_GA4_ID,
        posthogKey: win.__PH_POSTHOG_KEY,
        now: Date.now(),
      },
      storage
    );
    if (decision.action === 'wait') return false;
    settled = true;
    if (decision.action === 'send') {
      if (decision.toGa4 && typeof win.gtag === 'function') {
        win.gtag('event', 'generate_lead', decision.event);
      }
      if (decision.toPosthog) capturePosthog(win, 'generate_lead', decision.event);
    }
    return true;
  };
  if (!attempt()) {
    const onConsent = () => {
      if (attempt()) win.removeEventListener('ph-analytics-consent', onConsent);
    };
    win.addEventListener('ph-analytics-consent', onConsent);
    return () => win.removeEventListener('ph-analytics-consent', onConsent);
  }
  return () => {};
}

function isCalHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  return host === 'cal.com' || host.endsWith('.cal.com');
}

export function isCalLink(raw) {
  try {
    return isCalHost(new URL(raw, 'https://praemien-hilfe.ch').hostname);
  } catch {
    return false;
  }
}

export function safeCalUrl(raw) {
  try {
    const url = new URL(raw, 'https://praemien-hilfe.ch');
    if (!isCalHost(url.hostname)) return '';
    if (url.username || url.password) return '';
    for (const key of [...url.searchParams.keys()]) {
      if (PII_QUERY.test(key)) url.searchParams.delete(key);
    }
    url.hash = '';
    return url.toString().slice(0, 500);
  } catch {
    return '';
  }
}

export function pageNameFromPath(pathname) {
  const parts = String(pathname || '').split('/').filter(Boolean);
  if (parts.length === 0) return 'home';
  if (parts.length === 1 && LANGUAGES.includes(parts[0])) return 'home';
  return parts[parts.length - 1];
}

export function ctaLocation({ pathname, sectionId, explicit }) {
  const raw = String(explicit || '').trim();
  if (/^[a-z0-9_-]{1,80}$/.test(raw)) return raw;
  const page = pageNameFromPath(pathname).replace(/[^a-z0-9_-]/gi, '').toLowerCase() || 'page';
  const section = String(sectionId || '').trim().replace(/[^a-z0-9_-]/gi, '').toLowerCase();
  const value = section ? `praemien-${page}-${section}` : `praemien-${page}`;
  return value.slice(0, 80);
}

function bookingClickParams(rawUrl, { pathname, sectionId, explicit } = {}) {
  const linkUrl = safeCalUrl(rawUrl);
  if (!linkUrl) return null;
  return {
    site: SITE,
    cta_location: ctaLocation({ pathname, sectionId, explicit }),
    link_url: linkUrl,
  };
}

export function calClickEvent(rawUrl, opts = {}) {
  if (opts.consent !== true || !normalizeGa4Id(opts.ga4Id)) return null;
  return bookingClickParams(rawUrl, opts);
}

export function posthogCalClickEvent(rawUrl, opts = {}) {
  if (opts.consent !== true || !normalizePosthogKey(opts.posthogKey)) return null;
  return bookingClickParams(rawUrl, opts);
}

// Optional Cal embed callback. praemien-hilfe.ch has no embed today; the
// helper stays consent-gated so a future bookingSuccessfulV2 hook cannot
// send a booking without analytics consent. GA4 still needs a measurement
// id. PostHog needs its project token and does not need the GA4 id.
export function bookCallCompleteEvent({ consent, ga4Id, posthogKey } = {}) {
  if (consent !== true) return null;
  if (!normalizeGa4Id(ga4Id) && !normalizePosthogKey(posthogKey)) return null;
  return { site: SITE };
}

function calUrlFromClick(event) {
  const target = event?.target;
  if (!target || typeof target.closest !== 'function') return null;
  const node = target.closest('a[href], [data-cal-link]');
  if (!node) return null;
  const calLink = node.getAttribute?.('data-cal-link');
  if (calLink) return `https://cal.com/${String(calLink).replace(/^\/+/, '')}`;
  return node.href || node.getAttribute?.('href') || '';
}

export function installCalLinkTracking(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.documentElement || doc.documentElement.dataset.phCalTracking === '1') return;
  doc.documentElement.dataset.phCalTracking = '1';
  doc.addEventListener('click', (event) => {
    const rawUrl = calUrlFromClick(event);
    if (!rawUrl || !isCalLink(rawUrl)) return;
    const node = event.target.closest('a[href], [data-cal-link]');
    const section = node?.closest?.('section[id]')?.id || '';
    const view = doc.defaultView;
    const shared = {
      ga4Id: view?.__PH_GA4_ID,
      posthogKey: view?.__PH_POSTHOG_KEY,
      pathname: view?.location?.pathname || '',
      sectionId: section,
      explicit: node?.getAttribute?.('data-cta-location') || '',
    };
    const params = calClickEvent(rawUrl, { ...shared, consent: view?.__PH_GA4_CONSENT === 'granted' });
    if (params && typeof view?.gtag === 'function') view.gtag('event', 'book_call_click', params);
    const posthogParamsForClick = posthogCalClickEvent(rawUrl, {
      ...shared,
      consent: view?.__PH_POSTHOG_CONSENT === 'granted',
    });
    if (posthogParamsForClick) capturePosthog(view, 'book_call_click', posthogParamsForClick);
  });
}
