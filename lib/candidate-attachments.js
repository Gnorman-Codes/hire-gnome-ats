import { prisma } from '@/lib/prisma';
import {
	CANDIDATE_ATTACHMENT_MAX_BYTES,
	isAllowedCandidateAttachmentContentType,
	isAllowedCandidateAttachmentFileName
} from '@/lib/candidate-attachment-options';
import { buildCandidateAttachmentStorageKey, deleteObject, uploadObjectBuffer } from '@/lib/object-storage';
import { deriveResumeSearchTextFromBuffer } from '@/lib/candidate-resume-search';
import { logCreate } from '@/lib/audit-log';
import { createRecordId } from '@/lib/record-id';

export function fileValidationError(file) {
	if (!file || typeof file.arrayBuffer !== 'function') {
		return 'Upload a file.';
	}

	if (!file.name || !isAllowedCandidateAttachmentFileName(file.name)) {
		return 'Unsupported file type.';
	}
	if (!isAllowedCandidateAttachmentContentType(file.name, file.type)) {
		return 'Unsupported file content type.';
	}

	if (file.size <= 0) {
		return 'File is empty.';
	}

	if (file.size > CANDIDATE_ATTACHMENT_MAX_BYTES) {
		return `File exceeds ${Math.floor(CANDIDATE_ATTACHMENT_MAX_BYTES / (1024 * 1024))} MB limit.`;
	}

	return '';
}

export async function saveCandidateAttachment({ candidateId, actorId, file, isResume }) {
	const buffer = Buffer.from(await file.arrayBuffer());
	const resumeSearchText = isResume
		? await deriveResumeSearchTextFromBuffer({
				buffer,
				fileName: file.name,
				contentType: file.type
			})
		: '';
	const storageKey = buildCandidateAttachmentStorageKey(candidateId, file.name);
	const uploaded = await uploadObjectBuffer({
		key: storageKey,
		body: buffer,
		contentType: file.type || 'application/octet-stream'
	});

	let attachment;
	try {
		attachment = await prisma.$transaction(async (tx) => {
			if (isResume) {
				await tx.candidate.update({
					where: { id: candidateId },
					data: { resumeSearchText: resumeSearchText || null }
				});
				await tx.candidateAttachment.updateMany({
					where: {
						candidateId,
						isResume: true
					},
					data: {
						isResume: false
					}
				});
			}

			return tx.candidateAttachment.create({
				data: {
					recordId: createRecordId('CandidateAttachment'),
					candidateId,
					fileName: file.name,
					isResume,
					contentType: file.type || null,
					sizeBytes: file.size,
					storageProvider: uploaded.storageProvider,
					storageBucket: uploaded.storageBucket,
					storageKey: uploaded.storageKey,
					uploadedByUserId: actorId || null
				},
				include: {
					uploadedByUser: {
						select: { id: true, firstName: true, lastName: true, email: true, isActive: true }
					}
				}
		});
		});
	} catch (error) {
		await deleteObject({
			key: uploaded.storageKey, storageProvider: uploaded.storageProvider, storageBucket: uploaded.storageBucket
		}).catch(() => {});
		throw error;
	}
	await logCreate({
		actorUserId: actorId,
		entityType: 'CANDIDATE_ATTACHMENT',
		entity: attachment,
		metadata: { candidateId }
	});
	return attachment;
}
