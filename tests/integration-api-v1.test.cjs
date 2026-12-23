const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { PrismaClient } = require('@prisma/client');

const databaseUrl = process.env.HIRE_GNOME_API_TEST_DATABASE_URL;
const appUrl = process.env.HIRE_GNOME_API_TEST_URL;

test('Phase 1 API workflow respects scope, survives duplicate requests, and records status history', {
	skip: !databaseUrl || !appUrl
}, async (t) => {
	const database = new URL(databaseUrl);
	const app = new URL(appUrl);
	assert.equal(database.protocol, 'mysql:');
	assert.equal(app.protocol, 'http:');
	for (const url of [database, app]) assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
	assert.match(database.pathname, /^\/hg_api_qa_[a-z0-9_]+$/i);
	const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
	t.after(() => prisma.$disconnect());
	const tag = randomUUID();

	async function createUser(name, role, divisionId, passwordHash) {
		return prisma.user.create({
			data: { recordId: `USR-${name}-${tag}`, firstName: name, lastName: 'Test', email: `${name}.${tag}@example.test`, divisionId, role, passwordHash }
		});
	}

	function credentialCommand(...args) {
		return execFileSync(process.execPath, ['scripts/manage-api-credentials.cjs', ...args], {
			encoding: 'utf8', env: { ...process.env, DATABASE_URL: databaseUrl }
		});
	}

	function issue(user, mode = 'read-write') {
		return JSON.parse(credentialCommand('create', user.recordId, `API test ${tag}`, mode));
	}

	const division = await prisma.division.create({ data: { recordId: `DIV-${tag}`, name: tag, accessMode: 'OWNER_ONLY' } });
	const director = await createUser('Director', 'DIRECTOR', division.id);
	const { hashPassword } = await import('../lib/password-auth.js');
	const password = randomUUID();
	const passwordHash = await hashPassword(password);
	const recruiter = await createUser('Recruiter', 'RECRUITER', division.id, passwordHash);
	const peer = await createUser('Peer', 'RECRUITER', division.id);
	const admin = await createUser('Admin', 'ADMINISTRATOR', division.id, passwordHash);
	const reader = issue(director, 'read');
	const outsider = issue(peer);

	async function login(user) {
		const res = await fetch(new URL('/api/session/login', app), {
			method: 'POST', headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ email: user.email, password })
		});
		assert.equal(res.status, 200, 'Fixture account sign-in failed');
		return res.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
	}

	async function manage(method, cookie, expected, body) {
		const res = await fetch(new URL('/api/admin/api-keys', app), {
			method, headers: { 'Content-Type': 'application/json', ...(cookie && { cookie }) }, body: JSON.stringify(body)
		});
		assert.equal(res.status, expected, `${method} API key settings`);
		return res;
	}

	const adminCookie = await login(admin);
	const recruiterCookie = await login(recruiter);
	async function currencySettings(cookie, body) {
		return fetch(new URL('/api/system-settings', app), {
			method: body ? 'PATCH' : 'GET', headers: { cookie, ...(body && { 'Content-Type': 'application/json' }) },
			...(body && { body: JSON.stringify(body) })
		});
	}
	assert.equal((await currencySettings(recruiterCookie, { availableCurrencies: 'USD,INR', defaultCurrency: 'INR' })).status, 403);
	assert.equal((await currencySettings(adminCookie, { availableCurrencies: 'USD,ZZZ', defaultCurrency: 'USD' })).status, 400);
	assert.equal((await currencySettings(adminCookie, { availableCurrencies: 'USD,CAD,INR,EUR', defaultCurrency: 'INR' })).status, 200);
	const currencyConfig = await (await currencySettings(recruiterCookie)).json();
	assert.deepEqual(currencyConfig.availableCurrencies, ['USD', 'CAD', 'INR', 'EUR']);
	assert.equal(currencyConfig.defaultCurrency, 'INR');

	const keyInput = { label: `Workflow ${tag}`, userRecordId: director.recordId, writesEnabled: true };
	await manage('GET', null, 401);
	await manage('GET', recruiterCookie, 403);
	await manage('POST', recruiterCookie, 403, keyInput);
	await manage('POST', adminCookie, 400, { ...keyInput, userRecordId: admin.recordId });
	const issuedResponse = await manage('POST', adminCookie, 201, keyInput);
	assert.equal(issuedResponse.headers.get('cache-control'), 'no-store');
	const { key, token } = await issuedResponse.json();
	const writer = { ...key, token };
	assert.match(token, /^hg1_[0-9a-f]{64}$/);
	const settings = await (await manage('GET', adminCookie, 200)).text();
	assert.equal(settings.includes(token), false);
	assert.equal(settings.includes('tokenHash'), false);
	assert.equal(JSON.parse(settings).keys.find((entry) => entry.recordId === key.recordId).status, 'active');
	assert.equal(JSON.parse(settings).users.some((entry) => entry.recordId === admin.recordId), false);

	async function call(path, { method = 'GET', key = writer, body, expected = 200 } = {}) {
		const headers = { 'Content-Type': 'application/json' };
		if (key) headers.Authorization = `Bearer ${key.token}`;
		const res = await fetch(new URL(`/api/v1/${path}`, app), { method, headers, body: JSON.stringify(body) });
		const payload = await res.json();
		assert.ok([expected].flat().includes(res.status), `${method} ${path} returned ${res.status}: ${JSON.stringify(payload)}`);
		return { status: res.status, ...payload };
	}

	async function retryPair(path, body) {
		const options = { method: 'POST', body, expected: [200, 201] };
		const results = await Promise.all([call(path, options), call(path, options)]);
		assert.deepEqual(results.map(({ status }) => status).sort(), [200, 201]);
		assert.equal(results[0].data.recordId, results[1].data.recordId);
		return results[0].data;
	}

	const ownerRecordId = recruiter.recordId;
	const clientBody = { name: `API client ${tag}`, zipCode: '700001', ownerRecordId };
	await call('clients', { key: null, expected: 401 });
	await call('clients', { method: 'POST', key: reader, body: clientBody, expected: 403 });
	const { data: client } = await call('clients', { method: 'POST', body: clientBody, expected: 201 });
	assert.equal(client.ownerRecordId, ownerRecordId);
	assert.equal(client.zipCode, '700001');
	await call(`clients/${client.recordId}`, { key: outsider, expected: 404 });
	const otherDivision = await prisma.division.create({ data: { recordId: `DIV-OTHER-${tag}`, name: `Other ${tag}`, accessMode: 'COLLABORATIVE' } });
	await prisma.client.create({ data: { recordId: `CLI-OTHER-${tag}`, name: `Other client ${tag}`, divisionId: otherDivision.id } });
	async function connection(method, body, expected = 200, cookie = adminCookie) {
		const response = await fetch(new URL('/api/admin/closer-gnome', app), { method,
			headers: { cookie, ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) });
		assert.equal(response.status, expected, `${method} integration settings`);
		return response.json();
	}
	await connection('GET', null, 403, recruiterCookie);
	const initialConnection = await connection('GET');
	const issueConnection = (version, extra = {}) => connection('POST', {
		version, writesEnabled: true, ssoRedirectUri: '', generateToken: true, accountRecordId: director.recordId, ...extra
	});
	const limited = await issueConnection(initialConnection.version);
	assert.equal(limited.accountRecordId, director.recordId);
	assert.equal(limited.usesServiceAccount, false);
	assert.equal(JSON.stringify(await connection('GET')).includes(limited.token), false, 'Issued tokens are not returned again');
	await connection('POST', { version: limited.version, writesEnabled: true, ssoRedirectUri: '', generateToken: false, accountRecordId: 'service' }, 400);
	async function directory(token, suffix = '') {
		return fetch(new URL(`/api/integrations/v1/companies${suffix}`, app), { headers: { Authorization: `Bearer ${token}` } });
	}
	assert.equal((await directory(limited.token, `?recordId=${client.recordId}`)).status, 200);
	const usPostalLookup = await directory(limited.token, '?postalCode=10001');
	assert.equal(usPostalLookup.status, 200);
	const unsupportedPostalLookup = await directory(limited.token, '?postalCode=700001');
	assert.equal(unsupportedPostalLookup.status, 400);
	assert.match(JSON.stringify(await unsupportedPostalLookup.json()), /five-digit US ZIP/);
	assert.equal((await directory(limited.token, `?recordId=CLI-OTHER-${tag}`)).status, 404);
	await prisma.user.update({ where: { id: director.id }, data: { role: 'ADMINISTRATOR' } });
	assert.equal((await directory(limited.token)).status, 403, 'Promotion must not broaden an existing token');
	assert.equal((await connection('GET')).scopeChanged, true);
	await prisma.user.update({ where: { id: director.id }, data: { role: 'DIRECTOR', divisionId: otherDivision.id } });
	assert.equal((await directory(limited.token)).status, 403, 'Moving divisions must invalidate the old scope');
	await connection('POST', { version: limited.version, writesEnabled: true, ssoRedirectUri: '', generateToken: false }, 409);
	await prisma.user.update({ where: { id: director.id }, data: { divisionId: division.id } });
	assert.equal((await directory(limited.token)).status, 200);
	const rotated = await connection('POST', { version: limited.version, writesEnabled: true, ssoRedirectUri: '', generateToken: true });
	assert.equal(rotated.accountRecordId, director.recordId, 'Rotation must preserve the restricted identity');
	assert.equal((await directory(limited.token)).status, 401);
	assert.equal((await directory(rotated.token, `?recordId=CLI-OTHER-${tag}`)).status, 404);
	await connection('DELETE', { version: limited.version }, 409);
	const revokedConnection = await connection('DELETE', { version: rotated.version });
	assert.equal(revokedConnection.configured, false);
	assert.equal((await directory(rotated.token)).status, 404);
	const disabledConnection = await connection('GET');
	assert.equal(disabledConnection.source, 'admin', 'Revocation must not fall back to environment configuration');
	assert.equal(disabledConnection.configured, false);
	const reissued = await issueConnection(disabledConnection.version);
	assert.equal((await directory(reissued.token, `?recordId=${client.recordId}`)).status, 200);
	await connection('DELETE', { version: reissued.version });
	const clientRecordId = client.recordId;
	const { data: contact } = await call('contacts', { method: 'POST', expected: 201, body: {
		clientRecordId, ownerRecordId, firstName: 'Hiring', lastName: 'Manager',
		email: `manager.${tag}@example.test`, phone: '2125550123', source: 'Referral'
	} });
	const jobBody = { title: 'Identical title', clientRecordId, contactRecordId: contact.recordId, ownerRecordId, zipCode: '700001' };
	const { data: job } = await call('job-orders', { method: 'POST', body: { ...jobBody, currency: 'inr', salaryMin: 600000, salaryMax: 800000 }, expected: 201 });
	assert.equal(job.currency, 'INR');
	assert.equal((await call(`job-orders/${job.recordId}`)).data.currency, 'INR');
	await call('job-orders', { method: 'POST', body: { ...jobBody, currency: 'ZZZ' }, expected: 400 });
	const { data: secondJob } = await call('job-orders', { method: 'POST', body: jobBody, expected: 201 });
	assert.notEqual(job.recordId, secondJob.recordId);
	assert.equal(secondJob.currency, 'INR');
	assert.equal(job.zipCode, '700001');
	const savedJob = await prisma.jobOrder.update({ where: { recordId: job.recordId }, data: { publishToCareerSite: true, status: 'open', publicDescription: 'INR test role' } });
	assert.equal((await currencySettings(adminCookie, { careerSiteEnabled: true })).status, 200);
	const publicJobsResponse = await fetch(new URL('/api/careers/jobs', app));
	assert.equal(publicJobsResponse.status, 200);
	const publicJob = (await publicJobsResponse.json()).find(item => item.id === savedJob.id);
	assert.equal(publicJob.currency, 'INR');
	assert.equal(publicJob.salaryMin, 600000);
	const detailResponse = await fetch(new URL(`/careers/jobs/${savedJob.id}`, app));
	assert.equal(detailResponse.status, 200);
	const detailHtml = await detailResponse.text();
	assert.match(detailHtml, /₹6,00,000/);
	assert.match(detailHtml, /"currency":"INR"/);
	assert.equal((await currencySettings(adminCookie, { careerHideClientNames: true })).status, 200);
	const hiddenList = await (await fetch(new URL('/api/careers/jobs', app))).json();
	assert.equal(hiddenList.find(item => item.id === savedJob.id).client, null);
	const hiddenDetail = await (await fetch(new URL(`/api/careers/jobs/${savedJob.id}`, app))).json();
	assert.equal(hiddenDetail.client, null);
	assert.equal(hiddenDetail.contact, null);
	const hiddenHtml = await (await fetch(new URL(`/careers/jobs/${savedJob.id}`, app))).text();
	assert.equal(hiddenHtml.includes(client.name), false, 'Client name must not appear in public HTML or structured data');
	assert.match(hiddenHtml, /Confidential Client/);
	assert.equal((await currencySettings(adminCookie, { careerHideClientNames: false })).status, 200);
	const restored = await (await fetch(new URL(`/api/careers/jobs/${savedJob.id}`, app))).json();
	assert.equal(restored.client.name, client.name);
	await prisma.user.update({ where: { id: recruiter.id }, data: { notifyCareerSiteApplications: false } });
	const applicationEmail = `applicant.${tag}@example.test`;
	assert.equal((await currencySettings(adminCookie, { objectStorageProvider: 'local' })).status, 200);
	const applicationForm = new FormData();
	for (const [key, value] of Object.entries({ firstName: 'Test', lastName: 'Applicant', email: applicationEmail, mobile: '1234567890', zipCode: '700001', currentJobTitle: 'Engineer', currentEmployer: 'Example', startedAtMs: String(Date.now() - 10000) })) applicationForm.set(key, value);
	applicationForm.set('resumeFile', new Blob(['%PDF-1.4 test resume'], { type: 'application/pdf' }), 'resume.pdf');
	const applicationResponse = await fetch(new URL(`/api/careers/jobs/${savedJob.id}/apply`, app), { method: 'POST', body: applicationForm });
	assert.equal(applicationResponse.status, 201, `Careers application: ${await applicationResponse.clone().text()}`);
	assert.equal((await prisma.candidate.findUnique({ where: { email: applicationEmail } })).zipCode, '700001');

	const contactRow = await prisma.contact.findUnique({ where: { recordId: contact.recordId } });
	const clientRow = await prisma.client.findUnique({ where: { recordId: client.recordId } });
	const formJobResponse = await fetch(new URL('/api/job-orders', app), { method: 'POST', headers: { cookie: adminCookie, 'Content-Type': 'application/json' },
		body: JSON.stringify({ title: `Form job ${tag}`, clientId: clientRow.id, contactId: contactRow.id, ownerId: recruiter.id, divisionId: division.id, zipCode: '700001', status: 'open' }) });
	assert.equal(formJobResponse.status, 201, `Job: ${await formJobResponse.clone().text()}`);
	const formJob = await formJobResponse.json();
	assert.equal(formJob.currency, 'INR');
	assert.equal(formJob.zipCode, '700001');


	const email = `CANDIDATE.${tag}@example.test`;
	const candidate = await retryPair('candidates/upsert', {
		email, ownerRecordId, firstName: 'Jamie', lastName: 'Test', mobile: '2125550101',
		source: 'Referral', currentJobTitle: 'Engineer', currentEmployer: 'Example Inc', status: 'in_review'
	});
	assert.equal(candidate.email, email.toLowerCase());
	const candidateRow = await prisma.candidate.findUnique({ where: { recordId: candidate.recordId } });
	const placementResponse = await fetch(new URL('/api/placements', app), { method: 'POST',
		headers: { cookie: adminCookie, 'Content-Type': 'application/json' },
		body: JSON.stringify({ candidateId: candidateRow.id, jobOrderId: savedJob.id, placementType: 'perm', compensationType: 'salary', yearlyCompensation: 600000, commissionSplits: [{ userId: recruiter.id, role: 'recruiter', splitPercent: 100, commissionPercent: 0 }, { userId: recruiter.id, role: 'sales_rep', splitPercent: 100, commissionPercent: 0 }], offeredOn: '2026-12-21', expectedJoinDate: '2027-01-04' }) });
	assert.equal(placementResponse.status, 201, `INR placement: ${await placementResponse.clone().text()}`);
	assert.equal((await placementResponse.json()).currency, 'INR');
	const importedJobRecordId = `JOB-IMPORT-${tag}`;
	const importedPlacementRecordId = `OFR-IMPORT-${tag}`;
	const importedTitle = `Imported INR ${tag}`;
	const importData = { jobOrders: [{ recordId: importedJobRecordId, clientRecordId: client.recordId, title: importedTitle, zipCode: '700001' }],
		placements: [{ recordId: importedPlacementRecordId, candidateEmail: candidate.email, jobOrderTitle: importedTitle, placementType: 'perm', compensationType: 'salary' }] };
	const importForm = new FormData();
	importForm.set('mode', 'apply');
	importForm.set('file', new Blob([JSON.stringify(importData)], { type: 'application/json' }), 'currency-import.json');
	const importResponse = await fetch(new URL('/api/admin/data-import', app), { method: 'POST', headers: { cookie: adminCookie }, body: importForm });
	assert.equal(importResponse.status, 200, `Import: ${await importResponse.clone().text()}`);
	const importedJob = await prisma.jobOrder.findUnique({ where: { recordId: importedJobRecordId } });
	const importedOffer = await prisma.offer.findUnique({ where: { recordId: importedPlacementRecordId } });
	assert.equal(importedJob?.currency, 'INR');
	assert.equal(importedJob?.zipCode, '700001');
	assert.equal(importedOffer?.currency, 'INR');
	await prisma.jobOrder.update({ where: { id: importedJob.id }, data: { currency: 'EUR' } });
	await prisma.offer.update({ where: { id: importedOffer.id }, data: { currency: 'EUR' } });
	const updateForm = new FormData();
	updateForm.set('mode', 'apply');
	updateForm.set('file', new Blob([JSON.stringify(importData)], { type: 'application/json' }), 'currency-import.json');
	const updateResponse = await fetch(new URL('/api/admin/data-import', app), { method: 'POST', headers: { cookie: adminCookie }, body: updateForm });
	assert.equal(updateResponse.status, 200, `Import update: ${await updateResponse.clone().text()}`);
	assert.equal((await prisma.jobOrder.findUnique({ where: { id: importedJob.id } })).currency, 'EUR');
	assert.equal((await prisma.offer.findUnique({ where: { id: importedOffer.id } })).currency, 'EUR');



	assert.ok(candidate.updatedAt, 'Candidate exposes a modification timestamp');
	assert.equal((await call('candidates?updatedSince=2099-01-01T00%3A00%3A00Z')).data.length, 0);
	await call('candidates?updatedSince=not-a-date', { expected: 400 });
	async function uploadResume(contents, name) {
		const form = new FormData();
		form.append('file', new Blob([contents], { type: 'text/plain' }), name);
		const res = await fetch(new URL(`/api/v1/candidates/${candidate.recordId}/resume`, app), {
			method: 'POST', headers: { Authorization: `Bearer ${writer.token}` }, body: form
		});
		assert.equal(res.status, 201);
		return (await res.json()).data;
	}
	const oldResume = await uploadResume('Earlier synthetic resume', 'previous.txt');
	const newResume = await uploadResume('Current synthetic resume', 'current.txt');
	const attachments = await call(`candidates/${candidate.recordId}/attachments?limit=1`, { key: reader });
	assert.equal(attachments.data[0].recordId, newResume.recordId);
	assert.equal(attachments.data[0].isResume, true);
	assert.ok(attachments.page.nextCursor);
	const older = await call(`candidates/${candidate.recordId}/attachments?limit=1&cursor=${attachments.page.nextCursor}`, { key: reader });
	assert.equal(older.data[0].recordId, oldResume.recordId);
	assert.equal(older.data[0].isResume, false);
	const download = await fetch(new URL(older.data[0].downloadPath, app), { headers: { Authorization: `Bearer ${reader.token}` } });
	assert.equal(download.status, 200);
	assert.equal(await download.text(), 'Earlier synthetic resume');
	assert.equal((await fetch(new URL(older.data[0].downloadPath, app), { headers: { Authorization: `Bearer ${outsider.token}` } })).status, 404);
	await call(`candidates/${candidate.recordId}/attachments`, { key: outsider, expected: 404 });
	const unauthorizedExport = await fetch(new URL('/api/v1/export', app), { headers: { Authorization: `Bearer ${writer.token}` } });
	assert.equal(unauthorizedExport.status, 401);
	if (process.env.HIRE_GNOME_TEST_EXPORT_TOKEN) {
		const exportResult = await fetch(new URL('/api/v1/export', app), { headers: { Authorization: `Bearer ${process.env.HIRE_GNOME_TEST_EXPORT_TOKEN}` } });
		assert.equal(exportResult.status, 200);
		assert.ok((await exportResult.json()).data.candidates.some((row) => row.recordId === candidate.recordId));
	}
	const pair = { candidateRecordId: candidate.recordId, jobOrderRecordId: job.recordId, status: 'submitted' };
	const submission = await retryPair('submissions', pair);
	const { data: secondSubmission } = await call('submissions', {
		method: 'POST', body: { ...pair, jobOrderRecordId: secondJob.recordId }, expected: 201
	});
	assert.notEqual(secondSubmission.recordId, submission.recordId);
	const path = `submissions/${submission.recordId}`;
	await call(path, { method: 'PATCH', body: { status: 'under_review', notes: 'Hiring manager is reviewing.' } });
	const { data: replay } = await call('submissions', { method: 'POST', body: pair });
	assert.equal(replay.status, 'under_review');
	assert.equal(replay.notes, 'Hiring manager is reviewing.');
	const saved = await prisma.submission.findUniqueOrThrow({ where: { recordId: submission.recordId } });
	const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'SUBMISSION', entityId: saved.id, action: 'UPDATE' } });
	assert.equal(audit.beforeData.status, 'submitted');
	assert.equal(audit.afterData.status, 'under_review');
	assert.equal(audit.metadata.credentialId, writer.recordId);

	const archivedJob = await prisma.jobOrder.findUniqueOrThrow({ where: { recordId: job.recordId } });
	await prisma.archivedEntity.create({ data: { recordId: `ARC-${tag}`, entityType: 'JOB_ORDER', entityId: archivedJob.id } });
	await call(path, { expected: 404 });
	assert.equal((await call('submissions?limit=1')).data[0].recordId, secondSubmission.recordId);
	assert.equal((await call('job-orders?limit=1')).data[0].recordId, secondJob.recordId);

	credentialCommand('revoke', reader.recordId);
	await call('clients', { key: reader, expected: 401 });
	await manage('DELETE', recruiterCookie, 403, { recordId: key.recordId });
	for (const attempt of [1, 2]) {
		const revoked = await (await manage('DELETE', adminCookie, 200, { recordId: key.recordId })).json();
		assert.equal(revoked.key.status, 'revoked', `Revoke attempt ${attempt}`);
	}
	await call('clients', { expected: 401 });

	const storedKey = await prisma.integrationApiCredential.findUniqueOrThrow({ where: { recordId: key.recordId } });
	const keyAudit = await prisma.auditLog.findMany({
		where: { entityType: 'INTEGRATION_API_CREDENTIAL', entityId: storedKey.id, actorUserId: admin.id },
		orderBy: { id: 'asc' }
	});
	assert.deepEqual(keyAudit.map(({ action }) => action), ['CREATE', 'UPDATE']);
});
