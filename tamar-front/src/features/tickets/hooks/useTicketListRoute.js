import { useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { tamarNavigation } from '../../../app/routing/tamarNavigation.js';

export const ticketIdOf = ticket => ticket?.ticketId || ticket?.ticket?.id || ticket?.id || null;
export const listFieldUpdates = (name, value, { page = false } = {}) => ({
    [`list${name}`]: value, ...(!page ? { listPage: null } : {}),
    ...(name === 'Toggle' ? { listCategory: null } : {})
});
export const sameListRoute = (rendered, current) => rendered.pathname === current.pathname &&
    ['roomId', 'environmentId', 'subEnvironmentId'].every(key => new URLSearchParams(rendered.search).get(key) === new URLSearchParams(current.search).get(key));
export function updateListUrl(location, updates) {
    const params = new URLSearchParams(location.search);
    for (const [key, value] of Object.entries(updates)) {
        if (value === null || value === undefined || value === '') params.delete(key);
        else params.set(key, String(value));
    }
    return location.pathname + (params.size ? `?${params}` : '') + (location.hash || '');
}

// All values are UI state. Ticket details/capabilities are always fetched by
// TicketModal through the authenticated API, including direct/refresh entries.
export function useTicketListRoute() {
    const location = useLocation();
    const params = new URLSearchParams(location.search);
    const update = useCallback((updates, { replace = true } = {}) => {
        const current = tamarNavigation.read();
        if (!sameListRoute(location, current)) return;
        tamarNavigation.navigate(updateListUrl(current, updates), { replace, state: current.state });
    }, [location.pathname, location.search]);
    const field = (name, fallback, { page = false } = {}) => {
        const key = `list${name}`;
        const raw = params.get(key);
        const value = page ? (/^[1-9]\d{0,5}$/.test(raw || '') ? Number(raw) : fallback) : raw ?? fallback;
        return [value, next => {
            const latest = new URLSearchParams(tamarNavigation.read().search).get(key);
            const previous = page ? Number(latest) || fallback : latest ?? fallback;
            const resolved = typeof next === 'function' ? next(previous) : next;
            if (Object.is(resolved, previous)) return;
            update(listFieldUpdates(name, resolved, { page }));
        }];
    };
    return { params, update, field };
}
