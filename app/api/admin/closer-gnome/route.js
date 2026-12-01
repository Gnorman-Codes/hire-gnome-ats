import { randomBytes, randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/access-control';
import { writeAuditLog } from '@/lib/audit-log';
import { closerServiceKey, companyIntegrationConfig, integrationCallback, integrationError, integrationHeaders, integrationTokenHash } from '@/lib/company-integration-auth';
import { enforceMutationThrottle } from '@/lib/mutation-throttle';
import { prisma } from '@/lib/prisma';
import { parseJsonBody, ValidationError } from '@/lib/request-validation';

const input = z.object({
	writesEnabled: z.boolean(),
	ssoRedirectUri: z.string().trim().max(2048),
	version: z.number().int().nonnegative(),
	generateToken: z.boolean(),
	accountRecordId: z.string().trim().min(1).max(191).optional()
}).strict();
const revokeInput = z.object({ version: z.number().int().nonnegative() }).strict();
const accountFields = { id: true, recordId: true, firstName: true, lastName: true, email: true,
	role: true, divisionId: true, isActive: true, serviceKey: true,
	division: { select: { recordId: true, name: true } } };

async function configuredAccount(db, config) {
	if (config.usesServiceAccount) return { recordId: 'service' };
	if (config.source === 'admin' && config.userId) return db.user.findUnique({ where: { id: config.userId }, select: accountFields });
	if (config.source === 'environment' && config.accountEmail) return db.user.findUnique({ where: { email: config.accountEmail }, select: accountFields });
	return null;
}

function eligibleAccount(user) {
	return Boolean(user?.isActive && !user.serviceKey && user.divisionId && ['DIRECTOR', 'RECRUITER'].includes(user.role));
}

async function administrator(req) {
	const user = await getAuthenticatedUser(req, { allowFallback: false });
	if (!user) return integrationError('Sign in to continue.', 401);
	if (user.role !== 'ADMINISTRATOR') return integrationError('Administrator access required.', 403);
	return user;
}

export async function GET(req) {
	const admin = await administrator(req);
	if (admin instanceof Response) return admin;
	const config = await companyIntegrationConfig();
	const [current, accounts] = await Promise.all([
		configuredAccount(prisma, config),
		prisma.user.findMany({ where: { isActive: true, serviceKey: null, divisionId: { not: null }, role: { in: ['DIRECTOR', 'RECRUITER'] } },
			select: accountFields, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] })
	]);
	return NextResponse.json({
		source: config.source,
		configured: config.configured,
		usesServiceAccount: Boolean(config.usesServiceAccount),
		scopeChanged: Boolean(config.source === 'admin' && config.configured && !config.usesServiceAccount &&
			(!eligibleAccount(current) || current.role !== config.scopeRole || current.divisionId !== config.scopeDivisionId)),
		accountRecordId: current?.recordId || (config.source === 'none' ? 'service' : ''),
		accounts: accounts.map(({ id, divisionId, serviceKey, ...account }) => account),
		writesEnabled: config.source === 'none' || config.writesEnabled,
		ssoRedirectUri: config.ssoRedirectUri || '',
		version: config.version
	}, { headers: integrationHeaders });
}

export async function POST(req) {
	const admin = await administrator(req);
	if (admin instanceof Response) return admin;
	if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') {
		return integrationError('Submit the integration settings as JSON.', 415);
	}
	const throttle = await enforceMutationThrottle(req, 'admin.closer-gnome.post');
	if (throttle) return throttle;
	try {
		const parsed = input.safeParse(await parseJsonBody(req));
		if (!parsed.success) return integrationError('Check the integration settings.', 400);
		const { writesEnabled, ssoRedirectUri, version, generateToken, accountRecordId } = parsed.data;
		const callback = integrationCallback(ssoRedirectUri);
		if (ssoRedirectUri && !callback) return integrationError('Enter a valid HTTPS sign-in callback URL (HTTP is allowed for localhost).', 400);
		const token = generateToken ? randomBytes(32).toString('hex') : null;

		const result = await prisma.$transaction(async (tx) => {
			const current = await companyIntegrationConfig(tx);
			if (current.version !== version) return { error: 'Settings changed. Reload the page and try again.', status: 409 };
			const previous = await configuredAccount(tx, current);
			const selected = accountRecordId || previous?.recordId || (current.source === 'none' ? 'service' : '');
			if (!selected) return { error: 'Choose an active integration account before continuing.', status: 400 };
			if (!token && (!current.configured || selected !== previous?.recordId)) return { error: 'Generate a token when creating a connection or changing its account.', status: 400 };
			const user = selected === 'service' ? await tx.user.upsert({
				where: { serviceKey: closerServiceKey },
				create: {
					serviceKey: closerServiceKey, firstName: 'Closer', lastName: 'Gnome',
					email: `closer-gnome-${randomUUID()}@service.invalid`,
					role: 'ADMINISTRATOR', isActive: false
				},
				update: { role: 'ADMINISTRATOR', isActive: false, passwordHash: null },
				select: { id: true }
			}) : await tx.user.findUnique({ where: { recordId: selected }, select: accountFields });
			if (selected !== 'service' && !eligibleAccount(user)) return { error: 'Choose an active director or recruiter assigned to a division.', status: 400 };
			if (!token && selected !== 'service' && current.source === 'admin' &&
				(current.scopeRole !== user.role || current.scopeDivisionId !== user.divisionId)) {
				return { error: 'The integration account scope changed. Generate a new token to confirm the new scope.', status: 409 };
			}
			const userId = user.id;
			const next = {
				userId, writesEnabled, ssoRedirectUri: callback,
				scopeRole: selected === 'service' ? null : user.role,
				scopeDivisionId: selected === 'service' ? null : user.divisionId,
				tokenHash: token ? integrationTokenHash(token) : current.tokenHash, version: version + 1
			};
			await tx.closerConnection.upsert({ where: { id: 1 }, create: { id: 1, ...next }, update: next });
			if (token || current.ssoRedirectUri !== callback || current.userId !== userId) await tx.closerSsoCode.deleteMany({});
			await writeAuditLog({
				actorUserId: admin.id, entityType: 'CLOSER_CONNECTION', entityId: 1,
				action: current.source === 'admin' ? 'UPDATE' : 'CREATE',
				summary: token ? 'Issued a Closer Gnome integration token' : 'Updated Closer Gnome integration settings',
				after: { userId, scopeRole: next.scopeRole, scopeDivisionId: next.scopeDivisionId, writesEnabled, ssoRedirectUri: callback }
			}, tx);
			return { source: 'admin', configured: true, scopeChanged: false, usesServiceAccount: selected === 'service', accountRecordId: selected,
				writesEnabled, ssoRedirectUri: callback || '', version: next.version, ...(token ? { token } : {}) };
		}, { isolationLevel: 'Serializable' });
		if (result.error) return integrationError(result.error, result.status);
		return NextResponse.json(result, { headers: integrationHeaders });
	} catch (error) {
		if (error instanceof ValidationError) return integrationError(error.message, 400);
		if (['P2002', 'P2034'].includes(error.code)) return integrationError('Settings changed. Reload the page and try again.', 409);
		console.error('Closer Gnome connection setup failed.', error.code || error.name);
		return integrationError('Could not save the connection settings.', 500);
	}
}

export async function DELETE(req) {
	const admin = await administrator(req);
	if (admin instanceof Response) return admin;
	if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') return integrationError('Submit the integration settings as JSON.', 415);
	const throttle = await enforceMutationThrottle(req, 'admin.closer-gnome.delete');
	if (throttle) return throttle;
	try {
		const parsed = revokeInput.safeParse(await parseJsonBody(req));
		if (!parsed.success) return integrationError('Check the integration settings.', 400);
		const result = await prisma.$transaction(async (tx) => {
			const current = await companyIntegrationConfig(tx);
			if (current.version !== parsed.data.version) return { error: 'Settings changed. Reload the page and try again.', status: 409 };
			const next = { userId: null, scopeRole: null, scopeDivisionId: null, tokenHash: integrationTokenHash(randomBytes(32).toString('hex')),
				writesEnabled: false, ssoRedirectUri: null, version: current.version + 1 };
			await tx.closerConnection.upsert({ where: { id: 1 }, create: { id: 1, ...next }, update: next });
			await tx.closerSsoCode.deleteMany({});
			await writeAuditLog({ actorUserId: admin.id, entityType: 'CLOSER_CONNECTION', entityId: 1,
				action: current.source === 'admin' ? 'UPDATE' : 'CREATE', summary: 'Revoked the Closer Gnome integration token',
				after: { userId: null, writesEnabled: false, ssoRedirectUri: null } }, tx);
			return { source: 'admin', configured: false, scopeChanged: false, usesServiceAccount: false, accountRecordId: '',
				writesEnabled: false, ssoRedirectUri: '', version: next.version };
		}, { isolationLevel: 'Serializable' });
		if (result.error) return integrationError(result.error, result.status);
		return NextResponse.json(result, { headers: integrationHeaders });
	} catch (error) {
		if (error instanceof ValidationError) return integrationError(error.message, 400);
		if (['P2002', 'P2034'].includes(error.code)) return integrationError('Settings changed. Reload the page and try again.', 409);
		console.error('Closer Gnome connection revocation failed.', error.code || error.name);
		return integrationError('Could not revoke the connection.', 500);
	}
}
