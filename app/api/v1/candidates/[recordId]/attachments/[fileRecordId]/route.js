import { withApiLogging } from '@/lib/api-logging';
import { apiEndpoint } from '@/lib/integrations/api-v1-http';
import { downloadAttachment } from '@/lib/integrations/api-v1-attachments';

export const GET = withApiLogging('api.v1.attachments.download', apiEndpoint(downloadAttachment));
