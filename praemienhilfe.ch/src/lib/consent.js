// Per-tracker consent for praemien-hilfe.ch.
//
// The banner lists only trackers this site actually loads. Google Tag Manager,
// Google Ads, and the HubSpot tracking script are always in the page. GA4 is
// included only when PUBLIC_GA4_ID is a real measurement id. PostHog is
// included only when PUBLIC_POSTHOG_KEY is a real phc_ project token.
// Nothing here loads until that tracker's own choice is accepted.

import { normalizeGa4Id } from './analytics.js';
import { normalizePosthogKey } from './posthog.js';

export const CONSENT_STORAGE_KEY = 'ph_tracker_consent';
export const CONSENT_VERSION = 1;
export const GTM_ID = 'GTM-KPB3KQXN';
export const ADS_ID = 'AW-18005574565';
export const HUBSPOT_SRC = 'https://js-eu1.hs-scripts.com/147491840.js';

const ALWAYS = ['gtm', 'ads', 'hubspot'];

export function activeTrackers({ ga4Id, posthogKey } = {}) {
  const ids = ['gtm', 'ads'];
  if (normalizeGa4Id(ga4Id)) ids.push('ga4');
  ids.push('hubspot');
  if (normalizePosthogKey(posthogKey)) ids.push('posthog');
  return ids;
}

export function acceptAll(ids) {
  const choice = {};
  for (const id of ids) choice[id] = true;
  return choice;
}

export function refusedAll(ids) {
  const choice = {};
  for (const id of ids) choice[id] = false;
  return choice;
}

export function readConsent(raw, ids) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || data.v !== CONSENT_VERSION || !data.choice || typeof data.choice !== 'object') return null;
  const choice = {};
  let complete = true;
  for (const id of ids) {
    if (!ALWAYS.includes(id) && id !== 'ga4' && id !== 'posthog') continue;
    if (typeof data.choice[id] !== 'boolean') complete = false;
    choice[id] = data.choice[id] === true;
  }
  return { choice, complete };
}

export function serializeConsent(choice) {
  return JSON.stringify({ v: CONSENT_VERSION, choice });
}

export function consentBootstrapScript({ ga4Id = '', adsId = ADS_ID, gtmId = GTM_ID, hubspotSrc = HUBSPOT_SRC, trackerIds } = {}) {
  const ids = Array.isArray(trackerIds) ? trackerIds.filter((id) => ALWAYS.includes(id) || id === 'ga4' || id === 'posthog') : activeTrackers({ ga4Id });
  const config = {
    key: CONSENT_STORAGE_KEY,
    ga4Id: normalizeGa4Id(ga4Id),
    adsId,
    gtmId,
    hubspotSrc,
    ids,
  };
  return `(function(){
var CFG=${JSON.stringify(config)};
window.__PH_GA4_ID=CFG.ga4Id;
function on(choice,id){ return !!(choice && choice[id]===true); }
function read(){
  var raw='';
  try { raw=window.localStorage.getItem(CFG.key)||''; } catch(e){ return null; }
  var data;
  try { data=JSON.parse(raw); } catch(e2){ return null; }
  if(!data || data.v!==1 || !data.choice || typeof data.choice!=='object') return null;
  var choice={}, complete=true;
  for(var i=0;i<CFG.ids.length;i++){
    var id=CFG.ids[i];
    if(typeof data.choice[id]!=='boolean') complete=false;
    choice[id]=data.choice[id]===true;
  }
  return {choice:choice, complete:complete};
}
function loadScript(flag, attrs){
  if(window[flag]) return;
  window[flag]=true;
  var el=document.createElement('script');
  el.async=true;
  if(attrs.id) el.id=attrs.id;
  el.src=attrs.src;
  (document.head||document.documentElement).appendChild(el);
}
function loadGtm(choice){
  if(!on(choice,'gtm') || window.__PH_GTM_LOADED) return;
  window.__PH_GTM_LOADED=true;
  window.dataLayer=window.dataLayer||[];
  window.dataLayer.push({'gtm.start':new Date().getTime(),event:'gtm.js'});
  var el=document.createElement('script');
  el.async=true;
  el.src='https://www.googletagmanager.com/gtm.js?id='+CFG.gtmId;
  (document.head||document.documentElement).appendChild(el);
}
function loadGtag(choice){
  var needGa4=!!(on(choice,'ga4')&&CFG.ga4Id);
  var needAds=on(choice,'ads');
  if(!needGa4 && !needAds) return;
  var loader=needGa4?CFG.ga4Id:CFG.adsId;
  loadScript('__PH_GTAG_LOADED',{src:'https://www.googletagmanager.com/gtag/js?id='+loader});
  if(typeof gtag!=='function') return;
  if(!window.__PH_GTAG_JS){ window.__PH_GTAG_JS=true; gtag('js', new Date()); }
  if(needGa4 && !window.__PH_GA4_CONFIGURED){ window.__PH_GA4_CONFIGURED=true; gtag('config', CFG.ga4Id); }
  if(needAds && !window.__PH_ADS_CONFIGURED){ window.__PH_ADS_CONFIGURED=true; gtag('config', CFG.adsId); }
}
function syncHubspot(granted){
  if(!granted && !window.__PH_HUBSPOT_LOADED) return;
  var _hsp=window._hsp=window._hsp||[];
  _hsp.push(['setHubSpotConsent', granted
    ? {analytics:true, advertisement:true, functionality:true}
    : {analytics:false, advertisement:false, functionality:false}]);
  if(granted) loadScript('__PH_HUBSPOT_LOADED',{id:'hs-script-loader', src:CFG.hubspotSrc});
}
function apply(choice){
  window.__PH_GA4_CONSENT=on(choice,'ga4')?'granted':'denied';
  window.__PH_ADS_CONSENT=on(choice,'ads')?'granted':'denied';
  window.__PH_GTM_CONSENT=on(choice,'gtm')?'granted':'denied';
  window.__PH_HUBSPOT_CONSENT=on(choice,'hubspot')?'granted':'denied';
  window.__PH_POSTHOG_CONSENT=on(choice,'posthog')?'granted':'denied';
  window.__PH_ANALYTICS_CONSENT=window.__PH_GA4_CONSENT;
  if(typeof gtag==='function'){
    gtag('consent','update',{
      analytics_storage:on(choice,'ga4')?'granted':'denied',
      ad_storage:on(choice,'ads')?'granted':'denied',
      ad_user_data:on(choice,'ads')?'granted':'denied',
      ad_personalization:on(choice,'ads')?'granted':'denied'
    });
  }
  window.dataLayer=window.dataLayer||[];
  window.dataLayer.push({
    event:'consent_update',
    consent_analytics:on(choice,'ga4'),
    consent_ads:on(choice,'ads'),
    consent_gtm:on(choice,'gtm'),
    consent_hubspot:on(choice,'hubspot'),
    consent_posthog:on(choice,'posthog')
  });
  loadGtm(choice);
  loadGtag(choice);
  syncHubspot(on(choice,'hubspot'));
  try { window.dispatchEvent(new Event('ph-analytics-consent')); } catch(e){}
}
window.__PH_APPLY_CONSENT=function(choice){
  var state={choice:choice, complete:true};
  window.__PH_CONSENT_STATE=state;
  try { window.localStorage.setItem(CFG.key, JSON.stringify({v:1, choice:choice})); } catch(e){}
  try { document.documentElement.dataset.phConsent='saved'; } catch(e2){}
  apply(choice);
};
var stored=read();
if(stored && stored.complete){
  window.__PH_CONSENT_STATE=stored;
  try { document.documentElement.dataset.phConsent='saved'; } catch(e){}
  apply(stored.choice);
}
})();`;
}
