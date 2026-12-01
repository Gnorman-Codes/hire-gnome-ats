import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { writeAuditLog } from '@/lib/audit-log';
import { createRecordId } from '@/lib/record-id';
import { parseJsonBody } from '@/lib/request-validation';
import { requireApiRecord } from './api-v1-records';
import { ApiError, apiResponse } from './api-v1-http';

const targets = new Map([
	['candidates', { model: 'candidateNote', parent: 'candidateId', entity: 'CandidateNote', auditType: 'CANDIDATE_NOTE' }],
	['clients', { model: 'clientNote', parent: 'clientId', entity: 'ClientNote', auditType: 'CLIENT_NOTE' }],
	['contacts', { model: 'contactNote', parent: 'contactId', entity: 'ContactNote', auditType: 'CONTACT_NOTE' }]
]);
const querySchema = z.object({
	limit: z.coerce.number().int().min(1).max(100).default(50),
	cursor: z.coerce.number().int().positive().max(2147483647).optional(),
	updatedSince: z.string().datetime({ offset: true }).transform((value) => new Date(value)).optional()
}).strict();
const noteSchema = z.object({ content: z.string().trim().min(1).max(12000) }).strict();

async function noteTarget({ actor }, { resource, recordId }) {
	const target = targets.get(resource);
	if (!target) throw new ApiError(404, 'not_found', 'Notes are unavailable for this resource.');
	const parent = await requireApiRecord(resource, actor, recordId);
	return { ...target, relation: { [target.parent]: parent.id } };
}

function presentNote({ recordId, content, noteType, createdAt, updatedAt }) {
	return { recordId, content, noteType: noteType ?? 'manual', createdAt, updatedAt };
}

export async function listNotes(req, context, params) {
	const search = req.nextUrl.searchParams;
	if (new Set(search.keys()).size !== [...search.keys()].length) {
		throw new ApiError(400, 'validation', 'Query parameters cannot be repeated.');
	}
	const { limit, cursor, updatedSince } = querySchema.parse(Object.fromEntries(search));
	const { model, relation } = await noteTarget(context, params);
	const rows = await prisma[model].findMany({
		where: { ...relation, ...(cursor ? { id: { lt: cursor } } : {}), ...(updatedSince ? { updatedAt: { gte: updatedSince } } : {}) },
		orderBy: { id: 'desc' },
		take: limit + 1
	});
	const page = rows.slice(0, limit);
	return apiResponse({ data: page.map(presentNote), page: { nextCursor: rows.length > limit ? String(page.at(-1).id) : null } });
}

export async function createNote(req, context, params) {
	const { content } = noteSchema.parse(await parseJsonBody(req));
	const { model, entity, auditType, relation } = await noteTarget(context, params);
	const note = await prisma.$transaction(async (tx) => {
		const created = await tx[model].create({
			data: { ...relation, content, createdByUserId: context.actor.id, recordId: createRecordId(entity) }
		});
		await writeAuditLog({
			actorUserId: context.actor.id, action: 'CREATE', entityType: auditType, entityId: created.id,
			after: created, metadata: { ...relation, credentialId: context.credentialId }
		}, tx);
		return created;
	});
	return apiResponse({ data: presentNote(note) }, 201);
}
