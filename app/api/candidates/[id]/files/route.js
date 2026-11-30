import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { fileValidationError, saveCandidateAttachment } from '@/lib/candidate-attachments';
import { AccessControlError, ensureScopedEntityAccess, getActingUser } from '@/lib/access-control';
import { parseRouteId, ValidationError } from '@/lib/request-validation';
import { enforceMutationThrottle } from '@/lib/mutation-throttle';

import { withApiLogging } from '@/lib/api-logging';

function parseBooleanFormValue(value) {
	if (typeof value === 'boolean') return value;
	const normalized = String(value || '').trim().toLowerCase();
	return normalized === 'true' || normalized === '1' || normalized === 'on' || normalized === 'yes';
}

function handleError(error, fallbackMessage) {
	if (error instanceof AccessControlError) {
		return NextResponse.json({ error: error.message }, { status: error.status });
	}
	if (error instanceof ValidationError) {
		return NextResponse.json({ error: error.message }, { status: 400 });
	}

	if (error?.code === 'P2003') {
		return NextResponse.json({ error: 'Candidate not found.' }, { status: 404 });
	}

	return NextResponse.json({ error: fallbackMessage }, { status: 500 });
}

async function getCandidates_id_filesHandler(req, { params }) {
	try {
		const awaitedParams = await params;
		const candidateId = parseRouteId(awaitedParams);

		const actingUser = await getActingUser(req);
		await ensureScopedEntityAccess('candidate', candidateId, actingUser);

		const files = await prisma.candidateAttachment.findMany({
			where: { candidateId },
			orderBy: { createdAt: 'desc' },
			include: {
				uploadedByUser: {
					select: { id: true, firstName: true, lastName: true, email: true, isActive: true }
				}
			}
		});

		return NextResponse.json(files);
	} catch (error) {
		return handleError(error, 'Failed to load files.');
	}
}

async function postCandidates_id_filesHandler(req, { params }) {
	try {
		const mutationThrottleResponse = await enforceMutationThrottle(req, 'candidates.id.files.post');
		if (mutationThrottleResponse) {
			return mutationThrottleResponse;
		}

		const awaitedParams = await params;
		const candidateId = parseRouteId(awaitedParams);

		const actingUser = await getActingUser(req, { allowFallback: false });
		await ensureScopedEntityAccess('candidate', candidateId, actingUser);

		const formData = await req.formData();
		const file = formData.get('file');
		const isResume = parseBooleanFormValue(formData.get('isResume'));
		const validationError = fileValidationError(file);
		if (validationError) {
			return NextResponse.json({ error: validationError }, { status: 400 });
		}

		const attachment = await saveCandidateAttachment({ candidateId, actorId: actingUser.id, file, isResume });
		return NextResponse.json(attachment, { status: 201 });
	} catch (error) {
		return handleError(error, 'Failed to upload file.');
	}
}

export const GET = withApiLogging('candidates.id.files.get', getCandidates_id_filesHandler);
export const POST = withApiLogging('candidates.id.files.post', postCandidates_id_filesHandler);
