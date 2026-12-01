import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  LEAD_MAX_AGE_MS,
  PENDING_LEAD_KEY,
  bookCallCompleteEvent,
  buildGenerateLeadEvent,
  calClickEvent,
  capturePosthog,
  decideGenerateLead,
  decidePosthogLead,
  flushPendingGenerateLead,
  installCalLinkTracking,
  isCalLink,
  normalizeGa4Id,
  posthogCalClickEvent,
  safeCalUrl,
  stashPendingGenerateLead,
  takePendingGenerateLead,
} from '../src/lib/analytics.js';
import {
  POSTHOG_ARRAY_SRC,
  POSTHOG_EU_API_HOST,
  isPosthogEvent,
  normalizePosthogHost,
  normalizePosthogKey,
  posthogBootstrapScript,
  posthogInitOptions,
} from '../src/lib/posthog.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const leadInput = {
  form_id: 'antrag',
  site: 'praemien',
  lead_type: 'subsidy_application',
  page_path: '/de/antrag',
  language: 'de',
};

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (key) => (Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null),
    setItem: (key, value) => {
      data[key] = String(value);
    },
    removeItem: (key) => {
      delete data[key];
    },
    data,
  };
}

test('GA4 id is empty for blank, placeholder, and non-measurement values', () => {
  assert.equal(normalizeGa4Id(''), '');
  assert.equal(normalizeGa4Id(undefined), '');
  assert.equal(normalizeGa4Id('  '), '');
  assert.equal(normalizeGa4Id('G-XXXXXXXX'), '');
  assert.equal(normalizeGa4Id('GTM-KPB3KQXN'), '');
  assert.equal(normalizeGa4Id('AW-18005574565'), '');
  assert.equal(normalizeGa4Id('G-ABC1234'), 'G-ABC1234');
});

test('generate_lead is only produced for a successful submit with consent and an id', () => {
  const ready = { consent: true, ga4Id: 'G-ABC1234', input: leadInput };
  assert.equal(decideGenerateLead({ phase: 'click', ok: false, ...ready }), null);
  assert.equal(decideGenerateLead({ phase: 'click', ok: true, ...ready }), null);
  assert.equal(decideGenerateLead({ phase: 'success', ok: false, ...ready }), null);
  assert.equal(decideGenerateLead({ phase: 'success', ok: true, ...ready, consent: false }), null);
  assert.equal(decideGenerateLead({ phase: 'success', ok: true, ...ready, consent: undefined }), null);
  assert.equal(decideGenerateLead({ phase: 'success', ok: true, ...ready, ga4Id: '' }), null);
  assert.deepEqual(decideGenerateLead({ phase: 'success', ok: true, ...ready }), leadInput);
});

test('generate_lead params are allowlisted and reject personal data', () => {
  const stored = memoryStorage();
  assert.equal(
    stashPendingGenerateLead(
      {
        ...leadInput,
        email: 'person@example.com',
        firstName: 'Ada',
        phone: '+41760000000',
        message: 'call me',
      },
      stored
    ),
    true
  );
  const saved = JSON.parse(stored.getItem(PENDING_LEAD_KEY));
  assert.deepEqual(Object.keys(saved).sort(), ['form_id', 'language', 'lead_type', 'page_path', 'site', 'stashedAt']);
  assert.equal(JSON.stringify(saved).includes('person@example.com'), false);
  assert.equal(JSON.stringify(saved).includes('Ada'), false);
  assert.equal(buildGenerateLeadEvent({ ...leadInput, page_path: '/de/antrag?email=a@b.ch' }), null);
  assert.equal(buildGenerateLeadEvent({ ...leadInput, page_path: '/de/antrag', language: 'person@example.com' }), null);
  assert.equal(buildGenerateLeadEvent({ ...leadInput, lead_type: 'newsletter' }), null);
});

test('a pending lead is sent once consent and the measurement id are both present', () => {
  const storage = memoryStorage();
  stashPendingGenerateLead(leadInput, storage);
  assert.equal(takePendingGenerateLead({ ga4Id: 'G-ABC1234' }, storage).action, 'wait');
  assert.ok(storage.getItem(PENDING_LEAD_KEY));
  assert.equal(takePendingGenerateLead({ ga4Consent: false, ga4Id: 'G-ABC1234' }, storage).action, 'drop');
  assert.equal(storage.getItem(PENDING_LEAD_KEY), null);

  stashPendingGenerateLead(leadInput, storage);
  assert.equal(takePendingGenerateLead({ ga4Consent: true, ga4Id: '' }, storage).action, 'drop');
  assert.equal(storage.getItem(PENDING_LEAD_KEY), null);

  stashPendingGenerateLead(leadInput, storage);
  const sent = takePendingGenerateLead({ ga4Consent: true, ga4Id: 'G-ABC1234' }, storage);
  assert.equal(sent.action, 'send');
  assert.deepEqual(sent.event, leadInput);
  assert.equal(storage.getItem(PENDING_LEAD_KEY), null);
  assert.equal(takePendingGenerateLead({ ga4Consent: true, ga4Id: 'G-ABC1234' }, storage).action, 'none');
});

test('a stale pending lead is dropped and never sent', () => {
  const storage = memoryStorage();
  storage.setItem(
    PENDING_LEAD_KEY,
    JSON.stringify({ ...leadInput, stashedAt: Date.now() - LEAD_MAX_AGE_MS - 1000 })
  );
  const decision = takePendingGenerateLead({ ga4Consent: true, ga4Id: 'G-ABC1234' }, storage);
  assert.equal(decision.action, 'drop');
  assert.equal(storage.getItem(PENDING_LEAD_KEY), null);
});

test('flush fires generate_lead only after the consent flag is granted', () => {
  const storage = memoryStorage();
  stashPendingGenerateLead(leadInput, storage);
  const calls = [];
  const listeners = {};
  const win = {
    sessionStorage: storage,
    __PH_GA4_ID: 'G-ABC1234',
    gtag: (type, name, params) => calls.push({ type, name, params }),
    addEventListener: (name, fn) => {
      listeners[name] = fn;
    },
    removeEventListener: (name) => {
      delete listeners[name];
    },
  };
  flushPendingGenerateLead(win);
  assert.deepEqual(calls, []);
  assert.ok(storage.getItem(PENDING_LEAD_KEY));

  win.__PH_GA4_CONSENT = 'granted';
  listeners['ph-analytics-consent']();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'generate_lead');
  assert.deepEqual(calls[0].params, leadInput);
  assert.equal(calls[0].params.email, undefined);
  assert.equal(storage.getItem(PENDING_LEAD_KEY), null);
});

test('flush does not fire when the measurement id is empty', () => {
  const storage = memoryStorage();
  stashPendingGenerateLead(leadInput, storage);
  const calls = [];
  const win = {
    sessionStorage: storage,
    __PH_GA4_ID: '',
    __PH_GA4_CONSENT: 'granted',
    gtag: (...args) => calls.push(args),
    addEventListener() {},
    removeEventListener() {},
  };
  flushPendingGenerateLead(win);
  assert.deepEqual(calls, []);
  assert.equal(storage.getItem(PENDING_LEAD_KEY), null);
});

test('cal.com clicks are tracked only with consent, and personal query params are removed', () => {
  assert.equal(isCalLink('https://cal.com/evo/intro'), true);
  assert.equal(isCalLink('https://app.cal.com/evo/intro'), true);
  assert.equal(isCalLink('https://praemien-hilfe.ch/de/antrag'), false);
  assert.equal(isCalLink('/de/antrag'), false);

  const clean = safeCalUrl('https://cal.com/evo/intro?email=a@b.ch&name=Ada&utm_source=site');
  assert.equal(clean.includes('email'), false);
  assert.equal(clean.includes('Ada'), false);
  assert.match(clean, /^https:\/\/cal\.com\/evo\/intro\?utm_source=site$/);

  const blocked = { consent: false, ga4Id: 'G-ABC1234', pathname: '/de/', explicit: 'praemien-home' };
  assert.equal(calClickEvent('https://cal.com/evo/intro', blocked), null);
  assert.equal(calClickEvent('https://cal.com/evo/intro', { ...blocked, consent: true, ga4Id: '' }), null);
  assert.deepEqual(
    calClickEvent('https://cal.com/evo/intro?email=a@b.ch', {
      consent: true,
      ga4Id: 'G-ABC1234',
      pathname: '/de/',
      sectionId: 'pruefen',
    }),
    {
      site: 'praemien',
      cta_location: 'praemien-home-pruefen',
      link_url: 'https://cal.com/evo/intro',
    }
  );
  assert.equal(bookCallCompleteEvent({ consent: false, ga4Id: 'G-ABC1234' }), null);
  assert.deepEqual(bookCallCompleteEvent({ consent: true, ga4Id: 'G-ABC1234' }), { site: 'praemien' });
});

test('the cal click listener does not fire without consent and does not navigate-track other links', () => {
  const calls = [];
  const doc = fakeDocument({
    gtag: (type, name, params) => calls.push({ type, name, params }),
    __PH_GA4_CONSENT: 'denied',
    __PH_GA4_ID: 'G-ABC1234',
    pathname: '/de/',
  });
  installCalLinkTracking(doc);
  doc.dispatchClick({ href: 'https://cal.com/evo/intro', cta: 'praemien-home' });
  doc.defaultView.__PH_GA4_CONSENT = 'granted';
  doc.dispatchClick({ href: 'https://praemien-hilfe.ch/de/antrag' });
  doc.dispatchClick({ href: 'https://cal.com/evo/intro?phone=41760000000', cta: 'praemien-home' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'book_call_click');
  assert.equal(calls[0].params.cta_location, 'praemien-home');
  assert.equal(calls[0].params.link_url.includes('phone'), false);
  assert.equal(calls[0].params.link_url.includes('4176'), false);
});

test('the antrag success path stashes a lead only after a confirmed response', () => {
  const funnel = read('src/components/AntragFunnel.jsx');
  const click = funnel.indexOf("track('antrag_form_submit'");
  const fetchAt = funnel.indexOf("fetch('/.netlify/functions/lead-to-twenty'");
  const ok = funnel.indexOf("if (!res.ok) throw new Error('submit failed')");
  const stash = funnel.indexOf('stashPendingGenerateLead(');
  assert.ok(click !== -1 && click < fetchAt);
  assert.ok(ok !== -1 && ok < stash);
  assert.equal(funnel.includes('generate_lead'), false);
  assert.equal(funnel.includes("track('antrag_conversion'"), true);

  const thankYou = read('src/components/DankeSummary.jsx');
  assert.match(thankYou, /flushPendingGenerateLead\(/);
  assert.equal(thankYou.includes('generate_lead'), false);
});

test('the layout keeps Consent Mode denied and does not load trackers before a choice', () => {
  const layout = read('src/layouts/Base.astro');
  const consent = read('src/lib/consent.js');
  for (const key of ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization']) {
    assert.match(layout, new RegExp(`${key}: 'denied'`));
  }
  assert.match(layout, /normalizeGa4Id\(import\.meta\.env\.PUBLIC_GA4_ID\)/);
  assert.match(layout, /consentBootstrapScript\(/);
  assert.match(layout, /CookieBanner/);
  assert.match(layout, /installCalLinkTracking\(/);
  assert.match(consent, /GTM-KPB3KQXN/);
  assert.match(consent, /AW-18005574565/);
  assert.match(consent, /js-eu1\.hs-scripts\.com\/147491840\.js/);
  assert.equal(layout.includes('hs-script-loader'), false);
  assert.equal(layout.includes('gtm.js?id='), false);
  assert.equal(layout.includes('googletagmanager.com/gtag/js'), false);
  assert.equal(layout.includes('addPrivacyConsentListener'), false);
  assert.equal(layout.includes('G-WCNB8PMS29'), false);
  assert.equal(/G-[A-Z0-9]{4,}/.test(layout), false);
  assert.equal(layout.includes("gtag('event', 'form_submit'"), false);
});

const POSTHOG_KEY = 'phc_testkey12';

test('PostHog stays off without a real phc_ project token', () => {
  assert.equal(normalizePosthogKey(''), '');
  assert.equal(normalizePosthogKey(undefined), '');
  assert.equal(normalizePosthogKey('  '), '');
  assert.equal(normalizePosthogKey('phc_'), '');
  assert.equal(normalizePosthogKey('phc_xxxx'), '');
  assert.equal(normalizePosthogKey('phc_xxxxxxxx'), '');
  assert.equal(normalizePosthogKey('phx_abcdefghijklmnop'), '');
  assert.equal(normalizePosthogKey('https://eu.i.posthog.com'), '');
  assert.equal(normalizePosthogKey(`  ${POSTHOG_KEY}  `), POSTHOG_KEY);
});

test('PostHog api host is the EU ingestion host only', () => {
  assert.equal(normalizePosthogHost(''), POSTHOG_EU_API_HOST);
  assert.equal(normalizePosthogHost(undefined), POSTHOG_EU_API_HOST);
  assert.equal(normalizePosthogHost(POSTHOG_EU_API_HOST), POSTHOG_EU_API_HOST);
  assert.equal(normalizePosthogHost('https://us.i.posthog.com'), POSTHOG_EU_API_HOST);
  assert.equal(normalizePosthogHost('https://eu.posthog.com'), POSTHOG_EU_API_HOST);
  assert.equal(normalizePosthogHost('https://eu.i.posthog.com/'), POSTHOG_EU_API_HOST);
  const options = posthogInitOptions('https://us.i.posthog.com');
  assert.equal(options.api_host, POSTHOG_EU_API_HOST);
  assert.equal(options.ui_host, 'https://eu.posthog.com');
  assert.equal(options.autocapture, true);
  assert.equal(options.disable_session_recording, false);
  assert.equal(options.opt_out_capturing_by_default, true);
  assert.equal(options.person_profiles, 'identified_only');
  assert.equal(options.capture_pageview, true);
  assert.equal(options.capture_pageleave, true);
  assert.equal(options.session_recording.maskAllInputs, true);
  assert.match(options.session_recording.maskTextSelector, /form, \[data-private\], \.ph-no-capture/);
});

test('PostHog does not init without analytics consent or without a phc_ key', () => {
  const armed = posthogBootstrapScript(POSTHOG_KEY, 'https://us.i.posthog.com', 'praemien');
  assert.equal(armed.includes('us.i.posthog.com'), false);
  assert.equal(armed.includes('https://us.posthog.com'), false);
  assert.equal(armed.includes("api_host:'https://eu.posthog.com'"), false);
  assert.equal(armed.includes('api_host":"https://eu.posthog.com"'), false);
  assert.match(armed, /startSessionRecording\(\)/);
  assert.equal(armed.includes('identify('), false);
  assert.match(armed, new RegExp(POSTHOG_ARRAY_SRC.replace(/[.]/g, '\\.')));

  const waiting = bootPosthog(armed);
  assert.equal(waiting.scripts.length, 0);
  assert.equal(waiting.sandbox.posthog, undefined);
  waiting.grant();
  assert.equal(waiting.scripts.length, 1);
  assert.equal(waiting.scripts[0].src, POSTHOG_ARRAY_SRC);
  assert.equal(waiting.scripts[0].crossOrigin, 'anonymous');

  const off = posthogBootstrapScript('', 'https://us.i.posthog.com');
  assert.equal(off.includes('array.js'), false);
  assert.equal(off.includes('us.i.posthog.com'), false);
  const blocked = bootPosthog(off, { consent: 'granted' });
  blocked.grant();
  assert.equal(blocked.scripts.length, 0);
  assert.equal(blocked.sandbox.posthog, undefined);
  assert.equal(blocked.sandbox.__PH_POSTHOG_KEY, '');
  assert.equal(blocked.sandbox.__PH_POSTHOG_ON, false);

  const personal = bootPosthog(posthogBootstrapScript('phx_abcdefghijklmnop', POSTHOG_EU_API_HOST), {
    consent: 'granted',
  });
  assert.equal(personal.scripts.length, 0);
  assert.equal(personal.sandbox.posthog, undefined);
});

test('PostHog init registers site praemien and starts replay only after consent', () => {
  const src = posthogBootstrapScript(POSTHOG_KEY, POSTHOG_EU_API_HOST);
  const ctx = bootPosthog(src, { consent: 'granted', hostname: 'www.praemien-hilfe.ch' });
  const queued = ctx.sandbox.posthog._i[0];
  assert.equal(queued[0], POSTHOG_KEY);
  assert.equal(queued[1].api_host, POSTHOG_EU_API_HOST);
  assert.equal(queued[1].ui_host, 'https://eu.posthog.com');
  assert.equal(queued[1].autocapture, true);
  assert.equal(queued[1].disable_session_recording, false);
  assert.equal(queued[1].opt_out_capturing_by_default, true);
  assert.equal(queued[1].session_recording.maskAllInputs, true);
  assert.equal(ctx.sandbox.__PH_POSTHOG_ON, true);

  const seen = [];
  const client = {
    register: (props) => seen.push(['register', props]),
    opt_in_capturing: (opts) => seen.push(['opt_in', opts]),
    opt_out_capturing: () => seen.push(['opt_out']),
    stopSessionRecording: () => seen.push(['stop']),
    startSessionRecording: () => seen.push(['start']),
  };
  queued[1].loaded(client);
  assert.deepEqual(JSON.parse(JSON.stringify(seen)), [
    ['register', { site: 'praemien', hostname: 'www.praemien-hilfe.ch' }],
    ['opt_in', { captureEventName: false }],
    ['start'],
  ]);

  ctx.deny();
  const calls = ctx.sandbox.posthog.filter(Array.isArray).map((entry) => entry[0]);
  assert.ok(calls.includes('stopSessionRecording'));
  assert.ok(calls.includes('opt_out_capturing'));
  assert.equal(calls.includes('startSessionRecording'), false);
  assert.equal(ctx.sandbox.__PH_POSTHOG_ON, false);
  queued[1].loaded(client);
  assert.equal(seen.filter((entry) => entry[0] === 'start').length, 1);
  assert.equal(seen.filter((entry) => entry[0] === 'opt_in').length, 1);
  assert.ok(seen.some((entry) => entry[0] === 'opt_out'));
  assert.ok(seen.some((entry) => entry[0] === 'stop'));

  ctx.grant();
  const resumed = ctx.sandbox.posthog.filter(Array.isArray).map((entry) => entry[0]);
  assert.ok(resumed.includes('opt_in_capturing'));
  assert.ok(resumed.includes('startSessionRecording'));
  assert.equal(ctx.sandbox.__PH_POSTHOG_ON, true);
});

test('declining analytics opts PostHog out and clears its storage without loading the snippet', () => {
  const src = posthogBootstrapScript(POSTHOG_KEY, POSTHOG_EU_API_HOST);
  const ctx = bootPosthog(src, {
    local: { ph_phc_testkey12_posthog: '{"x":1}', __ph_opt_in_out_phc_testkey12: '1', theme: 'light' },
    session: { ph_session: '1' },
    cookie: 'ph_phc_testkey12_posthog=1; session=abc',
  });
  ctx.deny();
  assert.equal(ctx.scripts.length, 0);
  assert.equal(ctx.sandbox.posthog, undefined);
  assert.equal(ctx.localStorage.getItem('ph_phc_testkey12_posthog'), null);
  assert.equal(ctx.localStorage.getItem('__ph_opt_in_out_phc_testkey12'), null);
  assert.equal(ctx.localStorage.getItem('theme'), 'light');
  assert.equal(ctx.sessionStorage.getItem('ph_session'), null);
  assert.equal(ctx.sandbox.document.cookie.includes('ph_'), false);
  assert.equal(ctx.sandbox.document.cookie.includes('session=abc'), true);
});

test('PostHog generate_lead follows a confirmed success and does not require a GA4 id', () => {
  const ready = { consent: true, posthogKey: POSTHOG_KEY, input: leadInput };
  assert.equal(decidePosthogLead({ phase: 'click', ok: false, ...ready }), null);
  assert.equal(decidePosthogLead({ phase: 'click', ok: true, ...ready }), null);
  assert.equal(decidePosthogLead({ phase: 'success', ok: false, ...ready }), null);
  assert.equal(decidePosthogLead({ phase: 'success', ok: true, ...ready, consent: false }), null);
  assert.equal(decidePosthogLead({ phase: 'success', ok: true, ...ready, posthogKey: '' }), null);
  assert.equal(decidePosthogLead({ phase: 'success', ok: true, ...ready, posthogKey: 'phx_personalkey12' }), null);
  assert.deepEqual(decidePosthogLead({ phase: 'success', ok: true, ...ready }), leadInput);

  const storage = memoryStorage();
  stashPendingGenerateLead(leadInput, storage);
  const ph = [];
  const gtagCalls = [];
  const listeners = {};
  const win = {
    sessionStorage: storage,
    __PH_GA4_ID: '',
    __PH_POSTHOG_KEY: POSTHOG_KEY,
    gtag: (...args) => gtagCalls.push(args),
    posthog: { capture: (name, params) => ph.push({ name, params }) },
    addEventListener: (name, fn) => {
      listeners[name] = fn;
    },
    removeEventListener: (name) => {
      delete listeners[name];
    },
  };
  flushPendingGenerateLead(win);
  assert.deepEqual(ph, []);
  assert.deepEqual(gtagCalls, []);
  assert.ok(storage.getItem(PENDING_LEAD_KEY));

  win.__PH_POSTHOG_CONSENT = 'granted';
  listeners['ph-analytics-consent']();
  assert.deepEqual(gtagCalls, []);
  assert.equal(ph.length, 1);
  assert.equal(ph[0].name, 'generate_lead');
  assert.deepEqual(ph[0].params, leadInput);
  assert.equal(storage.getItem(PENDING_LEAD_KEY), null);
});

test('PostHog generate_lead drops personal fields and is not sent for antrag_form_submit', () => {
  assert.equal(isPosthogEvent('antrag_form_submit'), false);
  assert.equal(isPosthogEvent('form_submit'), false);
  assert.equal(isPosthogEvent('generate_lead'), true);
  assert.equal(isPosthogEvent('book_call_click'), true);
  assert.equal(isPosthogEvent('book_call_complete'), true);

  const calls = [];
  const win = {
    __PH_POSTHOG_CONSENT: 'granted',
    __PH_POSTHOG_KEY: POSTHOG_KEY,
    posthog: { capture: (name, params) => calls.push({ name, params }) },
  };
  assert.equal(capturePosthog(win, 'antrag_form_submit', { situation: 'job-loss', email: 'a@b.ch' }), false);
  assert.equal(
    capturePosthog(win, 'generate_lead', {
      ...leadInput,
      email: 'person@example.com',
      firstName: 'Ada',
      phone: '+41760000000',
      message: 'call me',
    }),
    true
  );
  assert.deepEqual(calls, [{ name: 'generate_lead', params: leadInput }]);
  win.__PH_POSTHOG_CONSENT = 'denied';
  assert.equal(capturePosthog(win, 'generate_lead', leadInput), false);
  assert.equal(calls.length, 1);

  const funnel = read('src/components/AntragFunnel.jsx');
  assert.equal(funnel.includes('posthog'), false);
  assert.equal(funnel.includes("track('antrag_form_submit'"), true);
  assert.ok(funnel.indexOf("track('antrag_form_submit'") < funnel.indexOf('stashPendingGenerateLead('));
});

test('book_call_click reaches PostHog without a GA4 id, and book_call_complete stays consent-gated', () => {
  assert.equal(
    posthogCalClickEvent('https://cal.com/evo/intro?email=a@b.ch&phone=41760000000', {
      consent: false,
      posthogKey: POSTHOG_KEY,
      pathname: '/de/',
      explicit: 'praemien-home',
    }),
    null
  );
  assert.equal(
    posthogCalClickEvent('https://cal.com/evo/intro', {
      consent: true,
      posthogKey: '',
      pathname: '/de/',
    }),
    null
  );
  assert.deepEqual(
    posthogCalClickEvent('https://cal.com/evo/intro?name=Ada&utm_source=site', {
      consent: true,
      posthogKey: POSTHOG_KEY,
      pathname: '/de/',
      sectionId: 'pruefen',
    }),
    {
      site: 'praemien',
      cta_location: 'praemien-home-pruefen',
      link_url: 'https://cal.com/evo/intro?utm_source=site',
    }
  );
  assert.equal(bookCallCompleteEvent({ consent: true, ga4Id: '', posthogKey: '' }), null);
  assert.equal(bookCallCompleteEvent({ consent: false, ga4Id: '', posthogKey: POSTHOG_KEY }), null);
  assert.deepEqual(bookCallCompleteEvent({ consent: true, ga4Id: '', posthogKey: POSTHOG_KEY }), { site: 'praemien' });

  const ph = [];
  const gtagCalls = [];
  const doc = fakeDocument({
    gtag: (...args) => gtagCalls.push(args),
    __PH_POSTHOG_CONSENT: 'granted',
    __PH_GA4_ID: '',
    __PH_POSTHOG_KEY: POSTHOG_KEY,
    pathname: '/de/',
    posthog: { capture: (name, params) => ph.push({ name, params }) },
  });
  installCalLinkTracking(doc);
  doc.dispatchClick({ href: 'https://cal.com/evo/intro?email=a@b.ch', cta: 'praemien-home' });
  doc.dispatchClick({ href: 'https://praemien-hilfe.ch/de/antrag' });
  assert.deepEqual(gtagCalls, []);
  assert.equal(ph.length, 1);
  assert.equal(ph[0].name, 'book_call_click');
  assert.equal(ph[0].params.link_url.includes('email'), false);
  assert.equal(ph[0].params.site, 'praemien');
  assert.equal(capturePosthog(doc.defaultView, 'book_call_complete', { site: 'praemien', email: 'a@b.ch' }), true);
  assert.deepEqual(ph[1], { name: 'book_call_complete', params: { site: 'praemien' } });
});

test('funnel and thank-you markup is excluded from session replay text', () => {
  for (const file of [
    'src/components/AntragFunnel.jsx',
    'src/components/SituationFunnel.jsx',
    'src/components/SituationSelector.astro',
    'src/components/DankeSummary.jsx',
    'src/pages/danke.astro',
  ]) {
    const text = read(file);
    assert.match(text, /ph-no-capture/, file);
    assert.match(text, /data-private/, file);
  }
});

test('the example env documents an empty PostHog key and the EU host', () => {
  const env = read('.env.example');
  assert.match(env, /^PUBLIC_POSTHOG_KEY=$/m);
  assert.match(env, /^PUBLIC_POSTHOG_HOST=https:\/\/eu\.i\.posthog\.com$/m);
  assert.equal(env.includes('phc_'), false);
  assert.equal(env.includes('phx_'), false);
});

test('the layout wires the consent-gated PostHog loader and does not embed a project token', () => {
  const layout = read('src/layouts/Base.astro');
  assert.match(layout, /posthogBootstrapScript\(\s*import\.meta\.env\.PUBLIC_POSTHOG_KEY\s*,\s*import\.meta\.env\.PUBLIC_POSTHOG_HOST/);
  assert.equal(layout.includes('startSessionRecording'), false);
  assert.equal(layout.includes('us.i.posthog.com'), false);
  assert.equal(/phc_[A-Za-z0-9]/.test(layout), false);
  assert.equal(layout.includes('PrivacyPolicyModal'), false);
});

test('visitor-facing source has no cal.com link yet', () => {
  const files = [
    'src/layouts/Base.astro',
    'src/components/AntragFunnel.jsx',
    'src/components/Header.astro',
    'src/components/Footer.astro',
    'src/components/Hero.astro',
    'src/pages/[lang]/kontakt.astro',
  ];
  for (const file of files) {
    assert.equal(read(file).includes('cal.com'), false, file);
  }
});

function fakeDocument({ gtag, __PH_GA4_CONSENT, __PH_POSTHOG_CONSENT, __PH_GA4_ID, __PH_POSTHOG_KEY, pathname, posthog }) {
  const listeners = [];
  const doc = {
    documentElement: { dataset: {} },
    defaultView: {
      gtag,
      __PH_GA4_CONSENT,
      __PH_POSTHOG_CONSENT,
      __PH_GA4_ID,
      __PH_POSTHOG_KEY,
      posthog,
      location: { pathname },
    },
    addEventListener: (type, fn) => listeners.push(fn),
    dispatchClick({ href, cta, calLink }) {
      const node = {
        href,
        attributes: {},
        getAttribute: (name) => (name === 'data-cta-location' ? cta || '' : name === 'data-cal-link' ? calLink || null : href),
        closest: () => null,
      };
      const event = {
        target: {
          closest: (selector) => (selector.includes('data-cal-link') || selector.includes('a[href]') ? node : null),
        },
      };
      for (const fn of listeners) fn(event);
    },
  };
  return doc;
}

function webStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (key) => (Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null),
    setItem: (key, value) => {
      data[key] = String(value);
    },
    removeItem: (key) => {
      delete data[key];
    },
    key: (index) => Object.keys(data)[index] ?? null,
    get length() {
      return Object.keys(data).length;
    },
  };
}

function bootPosthog(source, { consent, hostname = 'praemien-hilfe.ch', local = {}, session = {}, cookie = '' } = {}) {
  const localStorage = webStorage(local);
  const sessionStorage = webStorage(session);
  let jar = cookie;
  const scripts = [];
  const first = { parentNode: { insertBefore: (node) => scripts.push(node) } };
  const document = {
    get cookie() {
      return jar;
    },
    set cookie(value) {
      const written = String(value);
      const pair = written.split(';')[0];
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq).trim();
      const parts = jar ? jar.split(';').map((part) => part.trim()).filter(Boolean) : [];
      const kept = parts.filter((part) => part.split('=')[0].trim() !== name);
      if (pair.slice(eq + 1).trim() && !/max-age=0/i.test(written)) kept.push(`${name}=${pair.slice(eq + 1).trim()}`);
      jar = kept.join('; ');
    },
    createElement: () => ({ type: '', async: false, crossOrigin: '', src: '' }),
    getElementsByTagName: () => [first],
    head: { appendChild: (node) => scripts.push(node) },
    documentElement: { appendChild: (node) => scripts.push(node) },
  };
  const listeners = {};
  const sandbox = {
    localStorage,
    sessionStorage,
    document,
    location: { hostname, pathname: '/de/' },
    addEventListener: (name, fn) => {
      listeners[name] = fn;
    },
    removeEventListener: (name) => {
      delete listeners[name];
    },
  };
  sandbox.window = sandbox;
  if (consent) sandbox.__PH_POSTHOG_CONSENT = consent;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return {
    sandbox,
    scripts,
    localStorage,
    sessionStorage,
    grant() {
      sandbox.__PH_POSTHOG_CONSENT = 'granted';
      listeners['ph-analytics-consent']?.();
    },
    deny() {
      sandbox.__PH_POSTHOG_CONSENT = 'denied';
      listeners['ph-analytics-consent']?.();
    },
  };
}
