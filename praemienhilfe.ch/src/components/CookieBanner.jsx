// Site cookie banner. The first bar has two actions: Accept and Setup.
// Setup lists each active tracker with its own accept/refuse switch.
import { useEffect, useState } from 'react';
import { acceptAll } from '../lib/consent.js';
import { t } from '../i18n/index.js';

const primaryButton =
  'px-5 py-3 bg-teal text-white border-0 rounded-md text-[15px] font-bold cursor-pointer hover:bg-teal-dark';
const secondaryButton =
  'px-5 py-3 bg-white text-dark border border-[#D6DFE2] rounded-md text-[15px] font-semibold cursor-pointer hover:border-teal hover:bg-teal-light';

export function CookieBannerBar({ dict, onAccept, onSetup }) {
  return (
    <div
      role="dialog"
      aria-labelledby="cookie-banner-title"
      className="fixed inset-x-0 bottom-0 z-[110] p-3 md:p-5"
    >
      <div className="max-w-[1240px] mx-auto bg-white border border-[#E2E8EA] rounded-[10px] shadow-[0_3px_16px_rgba(26,26,42,0.07)] px-5 py-4 md:px-7 md:py-5 flex flex-col md:flex-row md:items-center gap-4">
        <div className="flex-1">
          <div id="cookie-banner-title" className="text-[15px] font-bold text-dark tracking-tight">
            {t(dict, 'cookies.title')}
          </div>
          <p className="mt-1 mb-0 text-[13.5px] leading-relaxed text-[#3D4A50]">{t(dict, 'cookies.body')}</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5 shrink-0">
          <button type="button" onClick={onSetup} className={secondaryButton}>
            {t(dict, 'cookies.setup')}
          </button>
          <button type="button" onClick={onAccept} className={primaryButton}>
            {t(dict, 'cookies.accept')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function CookieSettingsPanel({ dict, trackerIds, choice, onToggle, onSave, onBack, onClose }) {
  return (
    <div className="fixed inset-0 z-[110] bg-dark/50 flex items-end md:items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cookie-settings-title"
        className="w-full max-w-lg bg-white border border-[#E2E8EA] rounded-[10px] shadow-[0_3px_16px_rgba(26,26,42,0.07)] px-6 pt-6 pb-5 max-h-[85vh] overflow-y-auto"
      >
        <h2 id="cookie-settings-title" className="text-lg font-bold text-dark tracking-tight m-0">
          {t(dict, 'cookies.panelTitle')}
        </h2>
        <p className="text-[14px] leading-relaxed text-[#3D4A50] mt-2 mb-0">{t(dict, 'cookies.panelBody')}</p>
        <ul className="mt-4 grid gap-2.5 list-none p-0 m-0">
          {trackerIds.map((id) => {
            const accepted = choice[id] === true;
            return (
              <li key={id} className="flex items-center justify-between gap-4 border border-[#E2E8EA] rounded-[10px] px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[14.5px] font-semibold text-dark">{t(dict, `cookies.trackers.${id}.name`)}</div>
                  <p className="mt-1 mb-0 text-[13px] leading-relaxed text-[#3D4A50]">{t(dict, `cookies.trackers.${id}.body`)}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={accepted}
                  aria-label={t(dict, `cookies.trackers.${id}.name`)}
                  onClick={() => onToggle(id)}
                  className={`shrink-0 px-3 py-2 rounded-md text-[13px] font-semibold cursor-pointer border ${
                    accepted ? 'bg-teal text-white border-teal' : 'bg-white text-dark border-[#D6DFE2]'
                  }`}
                >
                  {t(dict, accepted ? 'cookies.accepted' : 'cookies.refused')}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-4 flex flex-col sm:flex-row gap-2.5">
          <button type="button" onClick={onBack} className={`sm:flex-1 ${secondaryButton}`}>
            {t(dict, 'cookies.back')}
          </button>
          <button type="button" onClick={onSave} className={`sm:flex-1 ${primaryButton}`}>
            {t(dict, 'cookies.save')}
          </button>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="mt-3 w-full text-center text-[12.5px] text-[#8A979C] bg-transparent border-0 cursor-pointer hover:text-[#6B7A80]"
          >
            {t(dict, 'cookies.close')}
          </button>
        )}
      </div>
    </div>
  );
}

function blankChoice(ids) {
  const choice = {};
  for (const id of ids) choice[id] = false;
  return choice;
}

export default function CookieBanner({ dict, trackerIds = [] }) {
  const ids = Array.isArray(trackerIds) ? trackerIds : [];
  const [visible, setVisible] = useState(true);
  const [panel, setPanel] = useState(false);
  const [canClose, setCanClose] = useState(false);
  const [choice, setChoice] = useState(() => blankChoice(ids));

  useEffect(() => {
    const state = window.__PH_CONSENT_STATE;
    if (state?.complete && state.choice) {
      setChoice({ ...blankChoice(ids), ...state.choice });
      setCanClose(true);
      setVisible(false);
    }
    function openSettings() {
      window.__PH_OPEN_COOKIE_SETTINGS = false;
      const latest = window.__PH_CONSENT_STATE;
      if (latest?.choice) setChoice({ ...blankChoice(ids), ...latest.choice });
      setCanClose(!!latest?.complete);
      delete document.documentElement.dataset.phConsent;
      setPanel(true);
      setVisible(true);
    }
    if (window.__PH_OPEN_COOKIE_SETTINGS) openSettings();
    window.addEventListener('ph-open-cookie-settings', openSettings);
    return () => window.removeEventListener('ph-open-cookie-settings', openSettings);
  }, [ids]);

  function backToBanner() {
    const latest = window.__PH_CONSENT_STATE;
    setChoice(latest?.complete && latest.choice ? { ...blankChoice(ids), ...latest.choice } : blankChoice(ids));
    setPanel(false);
  }

  function persist(next) {
    window.__PH_APPLY_CONSENT?.(next);
    document.documentElement.dataset.phConsent = 'saved';
    setChoice(next);
    setCanClose(true);
    setPanel(false);
    setVisible(false);
  }

  if (!visible) return null;

  return (
    <div data-cookie-banner-root>
      {panel ? (
        <CookieSettingsPanel
          dict={dict}
          trackerIds={ids}
          choice={choice}
          onToggle={(id) => setChoice((current) => ({ ...current, [id]: current[id] !== true }))}
          onSave={() => persist(choice)}
          onBack={backToBanner}
          onClose={canClose ? () => { document.documentElement.dataset.phConsent = 'saved'; setPanel(false); setVisible(false); } : null}
        />
      ) : (
        <CookieBannerBar
          dict={dict}
          onSetup={() => setPanel(true)}
          onAccept={() => persist(acceptAll(ids))}
        />
      )}
    </div>
  );
}
