import test from 'node:test';
import assert from 'node:assert/strict';
import { isInboundPdfResume } from '../lib/postmark-inbound.js';

test('identifies PDF resume and CV filenames without labeling unrelated files', () => {
	for (const name of ['Jane-Resume.pdf', 'Jane_CV.PDF', 'résumé.pdf', 'JaneResume.pdf']) {
		assert.equal(isInboundPdfResume(name), true, name);
	}
	for (const name of ['invoice.pdf', 'candidate-cv.docx', 'service.pdf', 'resume.pdf.exe', '']) {
		assert.equal(isInboundPdfResume(name), false, name);
	}
});
