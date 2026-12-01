import test from 'node:test';
import assert from 'node:assert/strict';
import { isResumeText } from '../lib/postmark-inbound.js';

test('recognizes resume sections and career evidence in extracted PDF text', () => {
	assert.equal(isResumeText('Jane Example\njane@example.com\nExperience\nEngineer at Example Corp, 2020-2025\nEducation\nBS Computer Science\nSkills\nJavaScript, SQL'), true);
	assert.equal(isResumeText('Candidate\nWork Experience\nSenior engineer, 2018-2024\nTechnical Skills\nPython and database design'), true);
});

test('does not promote invoices, blank scans, or ambiguous text', () => {
	assert.equal(isResumeText('Invoice\nInvoice date 2026\nDescription: professional services and consulting\nTotal due $500'), false);
	assert.equal(isResumeText(''), false);
	assert.equal(isResumeText('Experience\nEducation'), false);
	assert.equal(isResumeText('Company experience\nEducation products and skills training for our customers.'), false);
});
