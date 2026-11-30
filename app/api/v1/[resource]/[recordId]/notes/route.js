import { withApiLogging } from '@/lib/api-logging';
import { apiEndpoint } from '@/lib/integrations/api-v1-http';
import { createNote, listNotes } from '@/lib/integrations/api-v1-notes';

export const GET = withApiLogging('api.v1.notes.get', apiEndpoint(listNotes));
export const POST = withApiLogging('api.v1.notes.post', apiEndpoint(createNote));
