import { authenticatedHttpClient } from '../tickets/boards/api/authenticatedHttpClient.js';
import { toBoardApiError } from '../tickets/boards/api/boardApiErrors.js';

export function learningScope(session) {
    const roomId = session.selectedRoom?.backendId || session.selectedRoom?.id;
    if (roomId) return { roomId };
    const environmentId = session.selectedEnvironment?.backendId || session.selectedEnvironment?.id;
    const subEnvironmentId = session.hierarchySubEnvironmentId;
    return environmentId ? { environmentId, ...(subEnvironmentId ? { subEnvironmentId } : {}) } : {};
}

export function tourProblem(error, operation) {
    if (error.status === 401 || error.code === 'AUTH_TOKEN_UNAVAILABLE') {
        return { kind: 'auth', message: 'ההתחברות אינה בתוקף. יש לחדש את ההתחברות כדי להמשיך.' };
    }
    if (error.status === 403) {
        return { kind: 'access', message: 'אין הרשאה להדרכה או לשלב הזה בהקשר הנבחר. אפשר לבדוק מחדש את הגישה.' };
    }
    if (error.status === 409) {
        return { kind: 'conflict', message: 'נקודת ההמשך או גרסת ההדרכה השתנתה. טענו את השלב השמור כדי להמשיך.' };
    }
    if (error.status === 404 && error.code === 'NOT_FOUND') {
        return { kind: 'load', message: 'שירות הסיור אינו זמין בגרסת השרת הפעילה. יש לעדכן את השרת ולנסות שוב.' };
    }
    return operation === 'save'
        ? { kind: 'save', message: 'לא התקבל אישור לשמירת ההתקדמות. אפשר לנסות שוב מהשלב הנוכחי.' }
        : { kind: 'load', message: 'לא ניתן לטעון את ההדרכה כרגע. אפשר לנסות שוב.' };
}
async function request(path, scope, course, options) {
    const query = new URLSearchParams(scope);
    if (course && course !== 'full') query.set('course', course);
    const response = await authenticatedHttpClient('/api/learning/tour' + path + '?' + query,
        { notifyOnError: false, errorAdapter: toBoardApiError, ...options });
    return response.data;
}
export const learningApi = {
    tour: (scope, course, signal) => request('', scope, course, { signal }),
    save: (scope, course, body, signal) => request('/progress', scope, course, { method:'PUT', body, signal })
};
