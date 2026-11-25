const configurationError = message => Object.assign(new Error(message), { code: 'TAMAR_CONFIG_INVALID' });

export const readRuntimeConfiguration = (env = import.meta.env || {}) => {
    const loginMode = String(env.VITE_TAMAR_LOGIN_MODE || '').trim();
    if (!['LOCAL', 'PROD'].includes(loginMode)) {
        throw configurationError('יש להגדיר VITE_TAMAR_LOGIN_MODE=LOCAL או PROD בקובץ tamar-front/.env.');
    }
    let api;
    try { api = new URL(String(env.VITE_API_BASE_URL || '').trim()); } catch {
        throw configurationError('יש להגדיר VITE_API_BASE_URL לכתובת שרת תמר, ללא /api, בקובץ tamar-front/.env.');
    }
    if (!['http:', 'https:'].includes(api.protocol) || api.username || api.password
        || api.pathname !== '/' || api.search || api.hash) {
        throw configurationError('VITE_API_BASE_URL חייבת להיות כתובת HTTP/HTTPS של השרת ללא נתיב (גם ללא /api), פרטי כניסה או פרמטרים.');
    }
    return Object.freeze({ loginMode, apiBaseUrl: api.origin, contextKey: JSON.stringify([loginMode, api.origin]) });
};

export const getApiBaseUrl = () => readRuntimeConfiguration().apiBaseUrl;

export const assertLocalDevelopmentAvailable = () => {
    if (!import.meta.env?.DEV || (typeof window !== 'undefined'
        && !['localhost', '127.0.0.1', '::1', '[::1]'].includes(window.location.hostname.toLowerCase()))) {
        throw configurationError('LOCAL זמין רק ב־npm run dev ובדפדפן בכתובת loopback. לבנייה ול־SharePoint יש להגדיר VITE_TAMAR_LOGIN_MODE=PROD.');
    }
};
