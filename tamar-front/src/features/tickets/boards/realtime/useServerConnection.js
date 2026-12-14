import { useEffect, useState } from 'react';
import { getApiBaseUrl, readRuntimeConfiguration } from '../../../../config/runtimeConfiguration.js';
import { refreshSubscribedData, retryInactiveSocket, subscribeOrganizationRealtime } from './boardSocket.js';

const initial = { api: 'checking', realtime: false };

export function useServerConnection(enabled) {
    const [state, setState] = useState(initial);
    useEffect(() => {
        if (!enabled) { setState(initial); return; }
        let disposed = false, timer, controller, lastProbe = 0, failures = 0;
        let api = 'checking', realtime = false;
        const publish = () => setState(previous => previous.api === api && previous.realtime === realtime
            ? previous : { api, realtime });
        const schedule = delay => { clearTimeout(timer); timer = setTimeout(check, delay); };
        async function check() {
            if (disposed || controller) return;
            lastProbe = performance.now();
            controller = new AbortController();
            const deadline = setTimeout(() => controller?.abort(), 5000);
            const previous = api;
            try {
                const { loginMode } = readRuntimeConfiguration();
                const result = await fetch(getApiBaseUrl() + '/api/health/ready', {
                    cache: 'no-store', signal: controller.signal,
                    ...(loginMode === 'PROD' ? { credentials: 'include' } : {})
                });
                api = result.ok && (await result.json()).data?.status === 'ready' ? 'ready' : 'down';
            } catch { api = 'down'; }
            finally { clearTimeout(deadline); controller = null; }
            if (disposed) return;
            publish();
            if (api === 'ready') {
                failures = 0;
                if (previous === 'down') {
                    refreshSubscribedData();
                    window.dispatchEvent(new Event('tamar:api-recovered'));
                }
                else if (!realtime) refreshSubscribedData({ periodic: true });
                retryInactiveSocket();
            } else failures++;
            schedule(failures ? Math.min(30000, 2000 * 2 ** Math.min(failures - 1, 4)) : 20000);
        }
        const probeSoon = () => {
            // Concurrent failed reads or transport attempts share one deadline/backoff.
            if (!disposed && !controller && api !== 'down') schedule(Math.max(0, 1500 - (performance.now() - lastProbe)));
        };
        const online = () => { if (!controller) schedule(0); };
        const unsubscribe = subscribeOrganizationRealtime({ onConnectionChange: connected => {
            if (disposed) return;
            const changed = realtime !== connected;
            realtime = connected;
            publish();
            if (changed) probeSoon();
        } });
        window.addEventListener('tamar:api-unreachable', probeSoon);
        window.addEventListener('online', online);
        window.addEventListener('offline', probeSoon);
        check();
        return () => {
            disposed = true;
            clearTimeout(timer);
            controller?.abort();
            unsubscribe();
            window.removeEventListener('tamar:api-unreachable', probeSoon);
            window.removeEventListener('online', online);
            window.removeEventListener('offline', probeSoon);
        };
    }, [enabled]);
    return state;
}
