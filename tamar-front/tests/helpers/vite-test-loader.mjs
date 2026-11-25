const config = new URL('../../src/config/runtimeConfiguration.js', import.meta.url).href;
export async function load(url, context, nextLoad) {
    const result = await nextLoad(url, context);
    if (url !== config) return result;
    const env = { DEV: true, VITE_TAMAR_LOGIN_MODE: 'PROD', VITE_API_BASE_URL: 'https://api.tamar.invalid' };
    return { ...result, source: 'import.meta.env = ' + JSON.stringify(env) + ';\n' + result.source.toString() };
}
