import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { downloadObjectBuffer } from '@/lib/object-storage';
import { apiRecordId } from './api-v1-contract';
import { ApiError, apiResponse } from './api-v1-http';
import { requireApiRecord } from './api-v1-records';

const querySchema = z.object({
	limit: z.coerce.number().int().min(1).max(100).default(50),
	cursor: z.coerce.number().int().positive().max(2147483647).optional(),
	updatedSince: z.string().datetime({ offset: true }).transform((value) => new Date(value)).optional()
}).strict();

export async function listAttachments(req, { actor }, { recordId }) {
	const search = req.nextUrl.searchParams;
	if (new Set(search.keys()).size !== [...search.keys()].length) {
		throw new ApiError(400, 'validation', 'Query parameters cannot be repeated.');
	}
	const { limit, cursor, updatedSince } = querySchema.parse(Object.fromEntries(search));
	const candidate = await requireApiRecord('candidates', actor, recordId);
	const rows = await prisma.candidateAttachment.findMany({
		where: { candidateId: candidate.id, ...(cursor ? { id: { lt: cursor } } : {}), ...(updatedSince ? { updatedAt: { gte: updatedSince } } : {}) },
		orderBy: { id: 'desc' }, take: limit + 1,
		select: { id: true, recordId: true, fileName: true, contentType: true, sizeBytes: true, isResume: true, createdAt: true, updatedAt: true }
	});
	const page = rows.slice(0, limit);
	return apiResponse({ data: page.map(({ id, ...file }) => ({ ...file,
		downloadPath: `/api/v1/candidates/${encodeURIComponent(recordId)}/attachments/${encodeURIComponent(file.recordId)}`
	})), page: { nextCursor: rows.length > limit ? String(page.at(-1).id) : null } });
}

export async function downloadAttachment(_req, { actor }, { recordId, fileRecordId }) {
	const candidate = await requireApiRecord('candidates', actor, recordId);
	const file = await prisma.candidateAttachment.findFirst({
		where: { candidateId: candidate.id, recordId: apiRecordId.parse(fileRecordId) }
	});
	if (!file) throw new ApiError(404, 'not_found', 'Candidate attachment not found.');
	let buffer;
	try {
		buffer = await downloadObjectBuffer({ key: file.storageKey, storageProvider: file.storageProvider, storageBucket: file.storageBucket });
	} catch (error) {
		if (error?.name === 'NoSuchKey' || error?.code === 'ENOENT' || error?.$metadata?.httpStatusCode === 404) {
			throw new ApiError(404, 'not_found', 'Candidate attachment file not found.');
		}
		throw error;
	}
	const name = file.fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
	return new NextResponse(buffer, { headers: {
		'Cache-Control': 'no-store', 'Content-Type': file.contentType || 'application/octet-stream',
		'Content-Disposition': `attachment; filename="${name}"`, 'Content-Length': String(buffer.length),
		'X-Content-Type-Options': 'nosniff'
	} });
}
