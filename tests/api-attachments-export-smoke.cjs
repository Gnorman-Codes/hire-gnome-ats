const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

(async () => {
	const base = process.env.HIRE_SMOKE_BASE;
	if (!base || !process.env.HIRE_SMOKE_ADMIN_EMAIL || !process.env.HIRE_SMOKE_ADMIN_PASSWORD) throw Error('Missing test server or admin credentials.');
	const login = await fetch(`${base}/api/session/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ email: process.env.HIRE_SMOKE_ADMIN_EMAIL, password: process.env.HIRE_SMOKE_ADMIN_PASSWORD }) });
	assert.equal(login.status, 200, 'Admin login');
	const cookie = login.headers.getSetCookie().map((v) => v.split(';')[0]).join('; ');
	const adminHeaders = { cookie, 'content-type': 'application/json' };
	const usersResponse = await fetch(`${base}/api/admin/api-keys`, { headers: { cookie } });
	assert.equal(usersResponse.status, 200);
	const users = (await usersResponse.json()).users;
	const user = users.find((u) => u.role === 'RECRUITER') || users[0];
	assert.ok(user, 'Eligible scoped API user');
	const keys = [];
	async function issue(writesEnabled) {
		const res = await fetch(`${base}/api/admin/api-keys`, { method: 'POST', headers: adminHeaders,
			body: JSON.stringify({ label: 'Synthetic API attachment test', userRecordId: user.recordId, writesEnabled }) });
		assert.equal(res.status, 201);
		const result = await res.json(); keys.push(result.key.recordId); return result.token;
	}
	try {
		const writer = await issue(true);
		const reader = await issue(false);
		const auth = (token) => ({ authorization: `Bearer ${token}` });
		const tag = randomUUID();
		const owners = await (await fetch(`${base}/api/v1/owners`, { headers: auth(reader) })).json();
		assert.ok(owners.data.every((owner) => owner.createdAt && owner.updatedAt));
		const created = await fetch(`${base}/api/v1/candidates`, { method: 'POST', headers: { ...auth(writer), 'content-type': 'application/json' },
			body: JSON.stringify({ firstName: 'API', lastName: 'Fixture', email: `fixture.${tag}@example.test`, mobile: '2125550101',
				source: 'Referral', currentJobTitle: 'Engineer', currentEmployer: 'Example', ownerRecordId: user.recordId }) });
		assert.equal(created.status, 201, 'Create scoped candidate');
		const candidate = (await created.json()).data;
		const note = await fetch(`${base}/api/v1/candidates/${candidate.recordId}/notes`, { method: 'POST',
			headers: { ...auth(writer), 'content-type': 'application/json' }, body: JSON.stringify({ content: 'Synthetic incremental note' }) });
		assert.equal(note.status, 201);
		const notesSince = await (await fetch(`${base}/api/v1/candidates/${candidate.recordId}/notes?updatedSince=2000-01-01T00%3A00%3A00Z`, { headers: auth(reader) })).json();
		assert.ok(notesSince.data.some((n) => n.content === 'Synthetic incremental note'));
		const futureNotes = await (await fetch(`${base}/api/v1/candidates/${candidate.recordId}/notes?updatedSince=2099-01-01T00%3A00%3A00Z`, { headers: auth(reader) })).json();
		assert.equal(futureNotes.data.length, 0);
		async function upload(text, name) {
			const form = new FormData(); form.append('file', new Blob([text], { type: 'text/plain' }), name);
			const res = await fetch(`${base}/api/v1/candidates/${candidate.recordId}/resume`, { method: 'POST', headers: auth(writer), body: form });
			assert.equal(res.status, 201); return (await res.json()).data;
		}
		const old = await upload('Earlier synthetic resume', 'earlier.txt');
		const current = await upload('Current synthetic resume', 'current.txt');
		const list = await fetch(`${base}/api/v1/candidates/${candidate.recordId}/attachments?limit=1`, { headers: auth(reader) });
		assert.equal(list.status, 200); const first = await list.json();
		assert.equal(first.data[0].recordId, current.recordId); assert.equal(first.data[0].isResume, true); assert.ok(first.page.nextCursor);
		const futureFiles = await (await fetch(`${base}/api/v1/candidates/${candidate.recordId}/attachments?updatedSince=2099-01-01T00%3A00%3A00Z`, { headers: auth(reader) })).json();
		assert.equal(futureFiles.data.length, 0);
		const recentFiles = await (await fetch(`${base}/api/v1/candidates/${candidate.recordId}/attachments?updatedSince=2000-01-01T00%3A00%3A00Z`, { headers: auth(reader) })).json();
		assert.ok(recentFiles.data.some((file) => file.recordId === old.recordId));
		const second = await (await fetch(`${base}/api/v1/candidates/${candidate.recordId}/attachments?limit=1&cursor=${first.page.nextCursor}`, { headers: auth(reader) })).json();
		assert.equal(second.data[0].recordId, old.recordId); assert.equal(second.data[0].isResume, false);
		const downloaded = await fetch(`${base}${second.data[0].downloadPath}`, { headers: auth(reader) });
		assert.equal(downloaded.status, 200); assert.equal(await downloaded.text(), 'Earlier synthetic resume');
		assert.equal((await fetch(`${base}${second.data[0].downloadPath}`)).status, 401);
		assert.equal((await fetch(`${base}/api/v1/export`, { headers: auth(writer) })).status, 401);
		const adminExport = await fetch(`${base}/api/admin/data-export`, { headers: { cookie } });
		assert.equal(adminExport.status, 200);
		assert.ok((await adminExport.json()).data.candidates.some((row) => row.recordId === candidate.recordId));
		if (process.env.HIRE_SMOKE_EXPORT_TOKEN) {
			const exportResult = await fetch(`${base}/api/v1/export`, { headers: auth(process.env.HIRE_SMOKE_EXPORT_TOKEN) });
			assert.equal(exportResult.status, 200); assert.equal(exportResult.headers.get('cache-control'), 'no-store');
			assert.ok((await exportResult.json()).data.candidates.some((row) => row.recordId === candidate.recordId));
		}
		console.log('Attachment upload, history, pagination, download, API permissions and export passed.');
	} finally {
		for (const recordId of keys) await fetch(`${base}/api/admin/api-keys`, { method: 'DELETE', headers: adminHeaders, body: JSON.stringify({ recordId }) });
	}
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
