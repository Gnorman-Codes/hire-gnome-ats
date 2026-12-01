import { withApiLogging } from '@/lib/api-logging';
import { getAdminDataExport, handleExportError } from '@/lib/admin-data-export';

export const dynamic = 'force-dynamic';

export const GET = withApiLogging('admin.data_export.get', async (req) => {
	try {
		return await getAdminDataExport(req);
	} catch (error) {
		return handleExportError(error);
	}
});
