import { withApiLogging } from '@/lib/api-logging';
import { apiEndpoint } from '@/lib/integrations/api-v1-http';
import { downloadResume } from '@/lib/integrations/api-v1-resumes';

export const GET = withApiLogging('api.v1.resume.download', apiEndpoint(downloadResume));
