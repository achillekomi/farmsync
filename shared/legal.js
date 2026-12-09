// Who publishes the app, for the legal notice, the privacy policy and the terms of use.
// Used by the Worker (src/legal.js) and by the phone (views/legal.js), so the pages are
// complete even on a phone that never reached the server.
//
// Each field and its longest length; empty means "not given yet" (shown "à compléter").
export const LEGAL_FIELDS = {
  publisher_name: 120,
  publisher_address: 300,
  rccm: 60,
  nif: 60,
  capital: 60,
  director: 120,
  contact_email: 200,
  contact_phone: 30,
};

// The publisher named by the owner of the platform (09/12/2026), with the facts of its own
// legal notice (echange.sarl/mentions-legales.html); the publication director named by the
// owner of the platform. The capital is left empty for now. An admin changes them from the
// app (Compte > À propos), which then wins over these.
export const LEGAL_DEFAULTS = {
  publisher_name: 'E-CHANGE SARL',
  publisher_address: 'Route Mission Tové, quartier Sogbossito, 16 BP 564, Lomé, Togo',
  rccm: 'TG-LOM 2020 B 0028',
  nif: '1001634198',
  capital: '',
  director: 'Komi AMEDJONEKOU',
  contact_email: 'info@echange.sarl',
  contact_phone: '+228 90 61 53 99',
};

// The date the texts last changed (i18n-legal.js), shown at the top of each page.
export const LEGAL_TEXTS_DATE = '2026-12-09';

// Stored or received facts, completed with the defaults; always text.
export function legalFacts(stored) {
  const out = {};
  for (const k of Object.keys(LEGAL_FIELDS)) out[k] = typeof stored?.[k] === 'string' ? stored[k] : LEGAL_DEFAULTS[k];
  return out;
}
