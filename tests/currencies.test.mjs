import test from 'node:test';
import assert from 'node:assert/strict';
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
