import { withApiLogging } from '@/lib/api-logging';
import { apiEndpoint } from '@/lib/integrations/api-v1-http';
import { readResume, uploadResume } from '@/lib/integrations/api-v1-resumes';

export const GET = withApiLogging('api.v1.resume.get', apiEndpoint(readResume));
export const POST = withApiLogging('api.v1.resume.post', apiEndpoint(uploadResume));
