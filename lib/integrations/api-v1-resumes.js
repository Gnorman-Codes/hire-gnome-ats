import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { fileValidationError, saveCandidateAttachment } from '@/lib/candidate-attachments';
import { downloadObjectBuffer } from '@/lib/object-storage';
import { apiRecordId } from './api-v1-contract';
import { ApiError, apiResponse } from './api-v1-http';
import { requireApiRecord } from './api-v1-records';

function presentResume(file, candidateRecordId) {
	const { recordId, fileName, contentType, sizeBytes, createdAt, updatedAt } = file;
	return {
		recordId, fileName, contentType, sizeBytes, createdAt, updatedAt,
		downloadPath: `/api/v1/candidates/${encodeURIComponent(candidateRecordId)}/resume/${encodeURIComponent(recordId)}`
	};
}

async function resumeFor(actor, recordId, fileRecordId) {
	const candidate = await requireApiRecord('candidates', actor, recordId);
	const file = await prisma.candidateAttachment.findFirst({
		where: {
			candidateId: candidate.id, isResume: true,
			...(fileRecordId ? { recordId: apiRecordId.parse(fileRecordId) } : {})
		},
		orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }]
	});
	if (!file) throw new ApiError(404, 'not_found', 'Candidate résumé not found.');
	return file;
}

export async function readResume(_req, { actor }, { recordId }) {
	return apiResponse({ data: presentResume(await resumeFor(actor, recordId), recordId) });
}

export async function uploadResume(req, { actor }, { recordId }) {
	const candidate = await requireApiRecord('candidates', actor, recordId);
	let form;
	try {
		form = await req.formData();
	} catch {
		throw new ApiError(400, 'validation', 'Send a multipart form containing one file.');
	}
	const [file, ...extraFiles] = form.getAll('file');
	const message = fileValidationError(file);
	if (extraFiles.length || message) {
		throw new ApiError(400, 'validation', message || 'Upload one file at a time.');
	}
	const attachment = await saveCandidateAttachment({ candidateId: candidate.id, actorId: actor.id, file, isResume: true });
	return apiResponse({ data: presentResume(attachment, recordId) }, 201);
}

export async function downloadResume(_req, { actor }, { recordId, fileRecordId }) {
	const file = await resumeFor(actor, recordId, fileRecordId);
	let buffer;
	try {
		buffer = await downloadObjectBuffer({ key: file.storageKey, storageProvider: file.storageProvider, storageBucket: file.storageBucket });
	} catch (error) {
		if (error?.name === 'NoSuchKey' || error?.code === 'ENOENT' || error?.$metadata?.httpStatusCode === 404) {
			throw new ApiError(404, 'not_found', 'Candidate résumé file not found.');
		}
		throw error;
	}
	const fileName = file.fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
	return new NextResponse(buffer, {
		headers: {
			'Cache-Control': 'no-store',
			'Content-Type': file.contentType || 'application/octet-stream',
			'Content-Disposition': `attachment; filename="${fileName}"`,
			'Content-Length': String(buffer.length),
			'X-Content-Type-Options': 'nosniff'
		}
	});
}
