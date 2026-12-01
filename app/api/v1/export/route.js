import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { withApiLogging } from '@/lib/api-logging';
import { getAdminDataExport, handleExportError } from '@/lib/admin-data-export';
import { consumeRequestThrottle } from '@/lib/request-throttle';

export const dynamic = 'force-dynamic';

export const GET = withApiLogging('api.v1.export.get', async (req) => {
	const limit = await consumeRequestThrottle({ req, routeKey: 'api.v1.export', maxRequests: 12, windowSeconds: 60 });
	if (!limit.allowed) return NextResponse.json({ error: 'Request limit reached.' }, {
		status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(limit.retryAfterSeconds) }
	});
	const configured = String(process.env.DATA_EXPORT_API_TOKEN || '').trim();
	const match = /^Bearer (\S+)$/i.exec(req.headers.get('authorization') || '');
	const digest = (value) => createHash('sha256').update(value).digest();
	if (!/^[a-f0-9]{64}$/i.test(configured) || !match || !timingSafeEqual(digest(configured), digest(match[1]))) {
		return NextResponse.json({ error: 'Unauthorized.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
	}
	try {
		return await getAdminDataExport(req, { id: null, recordId: null, email: null, role: 'ADMINISTRATOR' });
	} catch (error) {
		return handleExportError(error);
	}
});
