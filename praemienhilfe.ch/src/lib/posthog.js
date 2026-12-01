// Consent-gated PostHog loader for praemien-hilfe.ch.
//
// The public project token is build-time config (PUBLIC_POSTHOG_KEY). An empty
// or non-project value leaves PostHog off. Ingestion is EU Cloud only. The
// inline bootstrap in Base.astro runs this script: it does not load array.js,
// autocapture, or session replay until the PostHog choice in the cookie
// banner is accepted.
// Replay masks every input and any form, data-private, or ph-no-capture text.

export const POSTHOG_EU_API_HOST = 'https://eu.i.posthog.com';
export const POSTHOG_EU_UI_HOST = 'https://eu.posthog.com';
export const POSTHOG_ARRAY_SRC = 'https://eu-assets.i.posthog.com/static/array.js';
export const POSTHOG_SITE = 'praemien';

const POSTHOG_EVENTS = ['generate_lead', 'book_call_click', 'book_call_complete'];

export function normalizePosthogKey(value) {
  const key = String(value ?? '').trim();
  if (!/^phc_[A-Za-z0-9]{8,}$/.test(key)) return '';
  if (/^phc_x+$/i.test(key)) return '';
  return key;
}

export function normalizePosthogHost(value) {
  const host = String(value ?? '').trim();
  return host === POSTHOG_EU_API_HOST ? host : POSTHOG_EU_API_HOST;
}

export function posthogInitOptions(host) {
  return {
    api_host: normalizePosthogHost(host),
    ui_host: POSTHOG_EU_UI_HOST,
    person_profiles: 'identified_only',
    persistence: 'localStorage+cookie',
    capture_pageview: true,
    capture_pageleave: true,
    autocapture: true,
    disable_session_recording: false,
    opt_out_capturing_by_default: true,
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: 'form, [data-private], .ph-no-capture',
    },
  };
}

export function isPosthogEvent(name) {
  return POSTHOG_EVENTS.includes(name);
}

export function posthogBootstrapScript(rawKey, rawHost, site = POSTHOG_SITE) {
  const key = normalizePosthogKey(rawKey);
  const host = normalizePosthogHost(rawHost);
  const safeSite = site === POSTHOG_SITE ? POSTHOG_SITE : POSTHOG_SITE;
  if (!key) {
    return `(function(){window.__PH_POSTHOG_KEY='';window.__PH_POSTHOG_HOST=${JSON.stringify(host)};window.__PH_POSTHOG_ON=false;})();`;
  }
  const options = JSON.stringify(posthogInitOptions(host));
  return `(function(){
window.__PH_POSTHOG_KEY=${JSON.stringify(key)};
window.__PH_POSTHOG_HOST=${JSON.stringify(host)};
window.__PH_POSTHOG_ON=false;
var ASSET=${JSON.stringify(POSTHOG_ARRAY_SRC)};
var OPTIONS=${options};
var SITE=${JSON.stringify(safeSite)};
function clearPosthogStorage(){
  var stores=[], re=/^(ph_|__ph_)/;
  try { if (window.localStorage) stores.push(window.localStorage); } catch (e) {}
  try { if (window.sessionStorage) stores.push(window.sessionStorage); } catch (e) {}
  for (var s=0;s<stores.length;s++){
    var store=stores[s], keys=[];
    try {
      for (var i=0;i<store.length;i++){ var k=store.key(i); if (k && re.test(k)) keys.push(k); }
      for (var j=0;j<keys.length;j++) store.removeItem(keys[j]);
    } catch (e2) {}
  }
  var raw='';
  try { raw=document.cookie||''; } catch (e3) {}
  var parts=raw.split(';');
  var bits=(location.hostname||'').split('.');
  for (var c=0;c<parts.length;c++){
    var name=parts[c].split('=')[0].replace(/^\\s+|\\s+$/g,'');
    if (!name || !re.test(name)) continue;
    document.cookie=name+'=; Max-Age=0; Path=/';
    if (bits.length>=2){
      for (var d=0;d<=bits.length-2;d++) document.cookie=name+'=; Max-Age=0; Path=/; Domain=.'+bits.slice(d).join('.');
    }
  }
}
function shutdown(){
  window.__PH_POSTHOG_ON=false;
  var ph=window.posthog;
  if (window.__PH_POSTHOG_BOOTED && ph){
    try { ph.stopSessionRecording(); } catch (e) {}
    try { ph.opt_out_capturing(); } catch (e) {}
  }
  clearPosthogStorage();
}
function boot(){
  if (window.__PH_POSTHOG_BOOTED && window.posthog){
    window.__PH_POSTHOG_ON=true;
    try { window.posthog.opt_in_capturing({ captureEventName: false }); } catch (e) {}
    try { window.posthog.startSessionRecording(); } catch (e) {}
    return;
  }
  window.__PH_POSTHOG_BOOTED=true;
  window.__PH_POSTHOG_ON=true;
  var ph=window.posthog=[];
  ph._i=[];
  ph.people=[];
  ph.__SV=1;
  var methods='capture register register_once unregister opt_in_capturing opt_out_capturing startSessionRecording stopSessionRecording set_config get_distinct_id reset'.split(' ');
  for (var m=0;m<methods.length;m++){
    (function(name){
      ph[name]=function(){
        var args=[name];
        for (var i=0;i<arguments.length;i++) args.push(arguments[i]);
        ph.push(args);
      };
    })(methods[m]);
  }
  OPTIONS.loaded=function(client){
    if (window.__PH_POSTHOG_CONSENT!=='granted'){
      window.__PH_POSTHOG_ON=false;
      try { client.stopSessionRecording(); } catch (e) {}
      try { client.opt_out_capturing(); } catch (e) {}
      return;
    }
    window.__PH_POSTHOG_ON=true;
    try { client.register({ site: SITE, hostname: location.hostname }); } catch (e) {}
    try { client.opt_in_capturing({ captureEventName: false }); } catch (e) {}
    try { client.startSessionRecording(); } catch (e) {}
  };
  ph._i.push([window.__PH_POSTHOG_KEY, OPTIONS, 'posthog']);
  var el=document.createElement('script');
  el.type='text/javascript';
  el.async=true;
  el.crossOrigin='anonymous';
  el.src=ASSET;
  var first=document.getElementsByTagName('script')[0];
  if (first && first.parentNode) first.parentNode.insertBefore(el, first);
  else if (document.head) document.head.appendChild(el);
  else document.documentElement.appendChild(el);
}
function sync(){
  if (window.__PH_POSTHOG_CONSENT==='granted') boot();
  else if (window.__PH_POSTHOG_CONSENT==='denied') shutdown();
}
window.addEventListener('ph-analytics-consent', sync);
sync();
})();`;
}
