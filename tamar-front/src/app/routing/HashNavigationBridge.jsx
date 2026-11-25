import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useSessionStore } from '../../store/session.store.js';
import { runSettingsGuardedTransition } from '../../features/settings/services/settingsNavigationGuard.js';
import { routeUrl, tamarNavigation } from './tamarNavigation.js';
import { clearGuidance } from '../../features/learning/learning.store.js';

export default function HashNavigationBridge() {
    const location = useLocation(), navigate = useNavigate(), action = useNavigationType();
    const previous = useRef(null), pending = useRef(null);
    useLayoutEffect(() => tamarNavigation.bind(navigate), [navigate]);
    useLayoutEffect(() => {
        const entry = { location, index: window.history.state?.idx };
        const prior = previous.current;
        if (!prior) {
            previous.current = entry;
            // Preserve legacy room queries once, before authentication starts.
            const initial = tamarNavigation.read();
            if (!window.location.hash.startsWith('#/')) tamarNavigation.navigate(routeUrl(initial), { replace: true, state: initial.state, force: true });
            else tamarNavigation.accept(location);
            return;
        }
        const waiting = pending.current;
        if (waiting) {
            if (routeUrl(location) === routeUrl(waiting.prior.location)) {
                previous.current = entry;
                tamarNavigation.accept(location);
                waiting.rolledBack = true;
                if (waiting.approved) waiting.resume();
            }
            return;
        }
        if (location.key === prior.location.key) return;
        if (tamarNavigation.consumeWrite(location, action)) {
            previous.current = entry;
            tamarNavigation.accept(location);
            return;
        }
        let applied = false;
        const apply = () => {
            applied = true;
            previous.current = entry;
            tamarNavigation.accept(location);
            // The requested view is rendered only after the existing server
            // authorization/hierarchy check has completed.
            void useSessionStore.getState().revalidateBrowserEntry({ guarded: true });
            clearGuidance();
            return true;
        };
        const transaction = {
            prior, approved: false, rolledBack: false,
            resume() {
                pending.current = null;
                if (Number.isInteger(entry.index) && Number.isInteger(prior.index) && entry.index !== prior.index) navigate(entry.index - prior.index);
                else navigate(routeUrl(location), { state: location.state });
            }
        };
        const result = runSettingsGuardedTransition(() => {
            if (pending.current === transaction) {
                transaction.approved = true;
                if (transaction.rolledBack) transaction.resume();
                return true;
            }
            return apply();
        });
        if (!applied) {
            pending.current = transaction;
            if (Number.isInteger(entry.index) && Number.isInteger(prior.index) && entry.index !== prior.index) navigate(prior.index - entry.index);
            else navigate(routeUrl(prior.location), { replace: true, state: prior.location.state });
            Promise.resolve(result).then(allowed => {
                if (allowed === false && pending.current === transaction) pending.current = null;
            });
        }
    }, [location, action, navigate]);
    return null;
}
