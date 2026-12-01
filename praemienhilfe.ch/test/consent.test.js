import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { LOCALES } from '../src/i18n/locales.js';
import {
  ADS_ID,
  CONSENT_STORAGE_KEY,
  GTM_ID,
  HUBSPOT_SRC,
  acceptAll,
  activeTrackers,
  consentBootstrapScript,
  readConsent,
  refusedAll,
  serializeConsent,
} from '../src/lib/consent.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const KNOWN = ['gtm', 'ads', 'ga4', 'hubspot', 'posthog'];

test('the banner lists only trackers this site actually loads', () => {
  assert.deepEqual(activeTrackers({ ga4Id: '', posthogKey: '' }), ['gtm', 'ads', 'hubspot']);
  assert.deepEqual(activeTrackers({ ga4Id: 'G-XXXX', posthogKey: 'phx_notaprojectkey' }), ['gtm', 'ads', 'hubspot']);
  assert.deepEqual(activeTrackers({ ga4Id: 'G-ABC1234', posthogKey: 'phc_testkey12' }), [
    'gtm',
    'ads',
    'ga4',
    'hubspot',
    'posthog',
  ]);
  for (const id of activeTrackers({ ga4Id: 'G-ABC1234', posthogKey: 'phc_testkey12' })) {
    assert.ok(KNOWN.includes(id), id);
  }
  const consent = read('src/lib/consent.js');
  for (const invented of ['facebook', 'meta', 'hotjar', 'linkedin', 'tiktok', 'clarity']) {
    assert.equal(consent.toLowerCase().includes(invented), false, invented);
  }
});

test('cookie buttons are localized and the site has no French locale', () => {
  assert.deepEqual(LOCALES, ['de', 'en', 'es']);
  const dicts = Object.fromEntries(LOCALES.map((lang) => [lang, JSON.parse(read(`src/i18n/dictionaries/${lang}.json`))]));
  assert.equal(dicts.de.cookies.accept, 'Akzeptieren');
  assert.equal(dicts.de.cookies.setup, 'Konfigurieren');
  assert.equal(dicts.de.cookies.back, 'Zurück');
  assert.equal(dicts.en.cookies.accept, 'Accept');
  assert.equal(dicts.en.cookies.setup, 'Configure');
  assert.equal(dicts.en.cookies.back, 'Back');
  assert.equal(dicts.es.cookies.accept, 'Aceptar');
  assert.equal(dicts.es.cookies.setup, 'Configurar');
  assert.equal(dicts.es.cookies.back, 'Volver');
  for (const lang of LOCALES) {
    for (const id of KNOWN) {
      assert.equal(typeof dicts[lang].cookies.trackers[id].name, 'string');
      assert.equal(typeof dicts[lang].cookies.trackers[id].body, 'string');
    }
  }
  assert.equal(readdirSync(join(root, 'src/i18n/dictionaries')).includes('fr.json'), false);
});

test('the initial banner bar has Accept and Configure and no third button', () => {
  const banner = read('src/components/CookieBanner.jsx');
  const bar = banner.slice(banner.indexOf('export function CookieBannerBar'), banner.indexOf('export function CookieSettingsPanel'));
  assert.equal(bar.match(/<button/g).length, 2);
  assert.match(bar, /cookies\.setup/);
  assert.match(bar, /cookies\.accept/);
  assert.equal(bar.includes('cookies.save'), false);
  assert.equal(bar.includes('cookies.close'), false);
  assert.equal(bar.includes('cookies.back'), false);
  assert.equal(bar.includes('cookies.refused'), false);

  const panel = banner.slice(banner.indexOf('export function CookieSettingsPanel'), banner.indexOf('export default function CookieBanner'));
  assert.match(panel, /role="switch"/);
  assert.match(panel, /cookies\.accepted/);
  assert.match(panel, /cookies\.refused/);
  assert.match(panel, /cookies\.save/);
  assert.match(panel, /onBack/);
  assert.match(panel, /cookies\.back/);
  assert.match(panel, /secondaryButton/);
  const backFn = banner.slice(banner.indexOf('function backToBanner'), banner.indexOf('function persist'));
  assert.match(backFn, /setPanel\(false\)/);
  assert.equal(backFn.includes('__PH_APPLY_CONSENT'), false);
  assert.equal(backFn.includes('setVisible(false)'), false);
  assert.match(banner, /useState\(\(\) => acceptAll\(ids\)\)/);
  assert.match(banner, /return acceptAll\(ids\)/);
  assert.equal(banner.includes('choice[id] = false'), false);
  const ids = ['gtm', 'ads', 'ga4', 'hubspot', 'posthog'];
  assert.deepEqual(acceptAll(ids), { gtm: true, ads: true, ga4: true, hubspot: true, posthog: true });
  assert.equal(read('src/components/Footer.astro').includes('ph-open-cookie-settings'), true);
});

test('stored consent is ignored until every active tracker has a boolean choice', () => {
  const ids = ['gtm', 'ads', 'hubspot', 'posthog'];
  assert.equal(readConsent('', ids), null);
  assert.equal(readConsent('{"v":1}', ids), null);
  const partial = serializeConsent({ gtm: true, ads: true, hubspot: false });
  const incomplete = readConsent(partial, ids);
  assert.equal(incomplete.complete, false);
  assert.equal(incomplete.choice.posthog, false);
  const full = readConsent(serializeConsent(acceptAll(ids)), ids);
  assert.equal(full.complete, true);
  assert.deepEqual(full.choice, acceptAll(ids));
  assert.deepEqual(refusedAll(ids), { gtm: false, ads: false, hubspot: false, posthog: false });
});

test('no tracker script loads before a choice, and each toggle loads only its own tracker', () => {
  const ids = activeTrackers({ ga4Id: 'G-ABC1234', posthogKey: 'phc_testkey12' });
  const src = consentBootstrapScript({
    ga4Id: 'G-ABC1234',
    adsId: ADS_ID,
    gtmId: GTM_ID,
    hubspotSrc: HUBSPOT_SRC,
    trackerIds: ids,
  });
  assert.equal(src.includes('phc_'), false);

  const waiting = bootConsent(src);
  assert.equal(waiting.scripts.length, 0);
  assert.equal(waiting.sandbox.__PH_POSTHOG_CONSENT, undefined);
  assert.equal(waiting.sandbox.__PH_GTM_LOADED, undefined);
  assert.equal(waiting.gtagCalls.length, 0);

  const posthogOnly = bootConsent(src);
  posthogOnly.sandbox.__PH_APPLY_CONSENT({ ...refusedAll(ids), posthog: true });
  assert.equal(posthogOnly.scripts.length, 0);
  assert.equal(posthogOnly.sandbox.__PH_POSTHOG_CONSENT, 'granted');
  assert.equal(posthogOnly.sandbox.__PH_GA4_CONSENT, 'denied');
  assert.equal(posthogOnly.sandbox.__PH_ADS_CONSENT, 'denied');
  assert.equal(posthogOnly.sandbox.__PH_GTM_CONSENT, 'denied');
  assert.equal(posthogOnly.sandbox.__PH_HUBSPOT_CONSENT, 'denied');
  const posthogUpdate = posthogOnly.gtagCalls.find((call) => call[0] === 'consent' && call[1] === 'update');
  assert.equal(posthogUpdate[2].analytics_storage, 'denied');
  assert.equal(posthogUpdate[2].ad_storage, 'denied');

  const adsOnly = bootConsent(src);
  adsOnly.sandbox.__PH_APPLY_CONSENT({ ...refusedAll(ids), ads: true });
  assert.deepEqual(adsOnly.scripts.map((script) => script.src), [
    `https://www.googletagmanager.com/gtag/js?id=${ADS_ID}`,
  ]);
  assert.equal(adsOnly.sandbox.__PH_ADS_CONSENT, 'granted');
  assert.equal(adsOnly.sandbox.__PH_POSTHOG_CONSENT, 'denied');
  assert.ok(adsOnly.gtagCalls.some((call) => call[0] === 'config' && call[1] === ADS_ID));
  assert.equal(adsOnly.gtagCalls.some((call) => call[0] === 'config' && call[1] === 'G-ABC1234'), false);

  const all = bootConsent(src);
  all.sandbox.__PH_APPLY_CONSENT(acceptAll(ids));
  const srcs = all.scripts.map((script) => script.src);
  assert.ok(srcs.some((value) => value.includes(`gtm.js?id=${GTM_ID}`)));
  assert.ok(srcs.some((value) => value.includes('gtag/js?id=G-ABC1234')));
  assert.ok(srcs.includes(HUBSPOT_SRC));
  assert.equal(all.scripts.filter((script) => script.id === 'hs-script-loader').length, 1);
  assert.equal(all.sandbox.__PH_POSTHOG_CONSENT, 'granted');
  assert.equal(all.sandbox.__PH_GA4_CONSENT, 'granted');
  assert.deepEqual(JSON.parse(JSON.stringify(all.sandbox._hsp[0])), [
    'setHubSpotConsent',
    { analytics: true, advertisement: true, functionality: true },
  ]);
  assert.equal(all.sandbox.document.documentElement.dataset.phConsent, 'saved');

  all.sandbox.__PH_APPLY_CONSENT({ ...acceptAll(ids), hubspot: false, posthog: false });
  assert.equal(all.scripts.filter((script) => script.id === 'hs-script-loader').length, 1);
  assert.equal(all.sandbox.__PH_HUBSPOT_CONSENT, 'denied');
  assert.equal(all.sandbox.__PH_POSTHOG_CONSENT, 'denied');
  assert.deepEqual(JSON.parse(JSON.stringify(all.sandbox._hsp[1][1])), {
    analytics: false,
    advertisement: false,
    functionality: false,
  });

  const remembered = bootConsent(src, { stored: serializeConsent({ ...refusedAll(ids), gtm: true }) });
  assert.deepEqual(remembered.scripts.map((script) => script.src), [
    `https://www.googletagmanager.com/gtm.js?id=${GTM_ID}`,
  ]);
  assert.equal(remembered.sandbox.__PH_GTM_CONSENT, 'granted');
  assert.equal(remembered.sandbox.__PH_POSTHOG_CONSENT, 'denied');
  assert.equal(remembered.sandbox.__PH_ADS_CONSENT, 'denied');
});

function bootConsent(source, { stored } = {}) {
  const scripts = [];
  const gtagCalls = [];
  const local = {};
  if (stored != null) local[CONSENT_STORAGE_KEY] = stored;
  const document = {
    documentElement: { dataset: {} },
    head: { appendChild: (node) => scripts.push(node) },
    createElement: () => ({ async: false, id: '', src: '' }),
  };
  const sandbox = {
    document,
    dataLayer: [],
    gtag: (...args) => gtagCalls.push(args),
    Date,
    JSON,
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    },
    addEventListener() {},
    dispatchEvent() {
      return true;
    },
  };
  const localStorage = {
    getItem: (key) => (Object.prototype.hasOwnProperty.call(local, key) ? local[key] : null),
    setItem: (key, value) => {
      local[key] = String(value);
    },
  };
  sandbox.localStorage = localStorage;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return { sandbox, scripts, gtagCalls, local };
}
