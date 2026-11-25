import { create } from 'zustand';
import { useSessionStore } from '../../store/session.store.js';
import { runSettingsGuardedTransition } from '../settings/services/settingsNavigationGuard.js';
import { learningApi, learningScope, tourProblem } from './learningApi.js';
import { hasApplicationAccess } from '../auth/applicationAccess.js';

export const useLearningStore = create(() => ({ tour: null, request: null }));

export function learningReady(session) {
    return hasApplicationAccess(session) && session.hierarchyStatus === 'ready'
        && !session.roomAccessPending && Boolean(session.currentUser?.id);
}

export function identity(session) {
    return JSON.stringify([session.currentUser?.id, learningScope(session), session.memberships, session.capabilities]);
}
export function showStep(tour, stepId) {
    const session = useSessionStore.getState();
    const active = useLearningStore.getState();
    const step = tour.steps.find(item => item.id === stepId);
    if (!step || (active.request?.run !== tour.run && active.tour?.run !== tour.run)
        || identity(session) !== tour.identity || session.currentView !== tour.origin || !learningReady(session)) return;
    useLearningStore.setState({ tour: { ...tour, step }, request: null });
}
async function load(request) {
    try {
        const data = await learningApi.tour(request.scope, request.course, request.controller.signal);
        const session = useSessionStore.getState();
        if (useLearningStore.getState().request !== request || session.currentView !== request.origin || identity(session) !== request.identity) return;
        if (!request.course && data.courses?.length) {
            useLearningStore.setState({ request: { ...request, catalog: data.courses } });
            return;
        }
        const stepId = request.restart || data.progress.finished ? data.steps[0].id : data.progress.stepId;
        showStep({ ...data, scope: request.scope, identity: request.identity, run: request.run,
            course: request.course || 'full', origin: request.origin, resumed: stepId !== data.steps[0].id }, stepId);
    } catch (e) {
        if (useLearningStore.getState().request === request && !request.controller.signal.aborted) {
            useLearningStore.setState({request:{...request,error:tourProblem(e,'load')}});
        }
    }
}
export function openLearningCenter() {
    return startGuidance();
}

export function startGuidance(course, { restart = false } = {}) {
    return runSettingsGuardedTransition(() => {
        const session = useSessionStore.getState();
        const active = useLearningStore.getState();
        if (!learningReady(session) || active.tour || (active.request && !active.request.catalog)) return;
        active.request?.controller.abort();
        const request = {run:Symbol('guided tour'), origin:session.currentView, scope:learningScope(session), course, restart,
            identity:identity(session), controller:new AbortController()};
        useLearningStore.setState({request});
        return load(request);
    });
}
export function retryGuidance() {
    const failed = useLearningStore.getState().request;
    if (!failed?.error) return;
    const request = {...failed, error:null, controller:new AbortController()};
    useLearningStore.setState({request});
    return load(request);
}
export function clearGuidance() {
    useLearningStore.getState().request?.controller.abort();
    useLearningStore.setState({tour:null,request:null});
}
export function exitTour() {
    const session = useSessionStore.getState();
    const { tour } = useLearningStore.getState();
    if (tour?.origin === 'new_complaint' && learningReady(session) && identity(session) === tour.identity
        && session.currentView === tour.origin) {
        session.navigate('dashboard', { replace: true });
    }
    clearGuidance();
}

useSessionStore.subscribe(session => {
    const { tour, request } = useLearningStore.getState();
    const active = tour || request;
    if (active && (!learningReady(session) || identity(session) !== active.identity || session.currentView !== active.origin)) clearGuidance();
});
