import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCurrencyInput } from '../lib/currency-input.js';
import { withInferredCityStateFromZip } from '../lib/zip-code-lookup.js';
import { formatCurrencyRange, isCurrencyCode, normalizeCurrencyCode, parseCurrencyList } from '../lib/currencies.js';

test('currency configuration validates, normalizes and deduplicates ISO codes', () => {
 assert.deepEqual(parseCurrencyList(' usd, INR, cad, inr '), ['USD', 'INR', 'CAD']);
 assert.equal(parseCurrencyList('USD,NOTACURRENCY'), null);
 assert.equal(parseCurrencyList(''), null);
 assert.equal(isCurrencyCode('inr'), true);
 assert.equal(isCurrencyCode('ZZZ'), false);
 assert.equal(normalizeCurrencyCode(' inr '), 'INR');
});

test('careers salaries retain currency, Indian grouping and missing boundaries', () => {
 assert.equal(formatCurrencyRange(600000, 800000, 'INR'), '₹6,00,000 - ₹8,00,000');
 assert.equal(formatCurrencyRange(null, 800000, 'INR'), 'Up to ₹8,00,000');
 assert.equal(formatCurrencyRange(600000, null, 'INR'), '₹6,00,000+');
 assert.equal(formatCurrencyRange(null, null, 'INR'), 'Compensation discussed during interview.');
 assert.match(formatCurrencyRange(10, 20, 'EUR'), /€/);
});


test('INR inputs use Indian grouping without losing decimal input', () => {
 assert.equal(formatCurrencyInput('450000', 'INR'), '₹4,50,000');
 assert.equal(formatCurrencyInput('12345678.90', 'INR'), '₹1,23,45,678.90');
 assert.equal(formatCurrencyInput('1234.', 'INR'), '₹1,234.');
});

test('international postal codes are preserved and do not trigger US ZIP lookup', async () => {
 let queries = 0;
 const db = { zipCode: { findFirst: async () => { queries++; return { primaryCity: 'New York', state: 'NY' }; } } };
 for (const zipCode of ['700001', 'SW1A 1AA', '12345-6789']) {
  const value = await withInferredCityStateFromZip(db, { zipCode });
  assert.equal(value.zipCode, zipCode);
  assert.equal(value.city, undefined);
 }
 assert.equal(queries, 0);
 const us = await withInferredCityStateFromZip(db, { zipCode: '10001' });
 assert.equal(us.city, 'New York');
 assert.equal(us.zipCode, '10001');
 assert.equal(queries, 1);
});
