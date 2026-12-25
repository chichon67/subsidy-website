import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { LOCALES } from '../src/i18n/locales.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const CONTACT_HEADINGS = {
  de: 'Kontakt',
  en: 'Contact',
  es: 'Contacto',
};

test('kontakt page template does not fall back to the Basel-Stadt canton hero', () => {
  const src = read('src/pages/[lang]/kontakt.astro');

  assert.equal(src.includes("getCanton('basel-stadt'"), false);
  assert.equal(src.includes('getCanton("basel-stadt"'), false);
  assert.equal(src.includes("from '../../components/Hero.astro'"), false);
  assert.equal(src.includes('<Hero'), false);
  assert.match(src, /pageKey="kontakt"/);
  assert.match(src, /activePage="kontakt"/);

  for (const lang of LOCALES) {
    assert.match(src, new RegExp(CONTACT_HEADINGS[lang]));
  }

  assert.match(src, /mailto:office@evo-partners\.ch/);
  assert.equal(src.includes('<form'), false);
});

test('canton landing templates still render canton hero content', () => {
  const baselStadt = read('src/pages/[lang]/basel-stadt.astro');
  const genericCanton = read('src/pages/[lang]/[canton].astro');

  assert.match(baselStadt, /getCanton\('basel-stadt'/);
  assert.match(baselStadt, /<Hero canton=\{canton\}/);
  assert.match(genericCanton, /buildGenericCantonData/);
  assert.match(genericCanton, /<Hero canton=\{canton\}/);
});
