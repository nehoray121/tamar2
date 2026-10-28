import { authenticatedHttpClient } from '../../tickets/boards/api/authenticatedHttpClient.js';

const base = '/api/itzi/operations';
const targetPath = ({ type, id }) => `${base}/${encodeURIComponent(type)}/${encodeURIComponent(id)}`;
const read = async (path, options = {}) => (await authenticatedHttpClient(path, { notifyOnError: false, ...options })).data;
export const operationsApi = {
    summaries: (targets, signal) => read(`${base}/activity/summaries`, { method: 'POST', body: { targets }, signal }),
    activity: (target, signal) => read(`${targetPath(target)}/activity`, { signal }),
    reports: (target, signal) => read(`${targetPath(target)}/reports`, { signal }),
    preview: (target, id, version, signal) => read(`${targetPath(target)}/reports/${encodeURIComponent(id)}/view?version=${encodeURIComponent(version)}`, { responseType: 'html', signal }),
    source: (target, id, version, signal) => read(`${targetPath(target)}/reports/${encodeURIComponent(id)}/source?version=${encodeURIComponent(version)}`, { responseType: 'file', signal }),
    writeReport: (target, command, signal) => read(`${targetPath(target)}/reports/${encodeURIComponent(command.kind)}`, {
        method: 'POST', signal, rawBody: command.bytes,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-ITZI-Report-Id': command.operationId,
            'X-ITZI-Report-Version': String(command.expectedVersion),
            ...(command.kind === 'TREATMENT_REPORT' ? { 'X-ITZI-Treatment-Cycle': String(command.treatmentCycle) } : {}) }
    })
};
