let guard = null;
export function registerSettingsNavigationGuard(next) {
    guard = next;
    return () => { if (guard === next) guard = null; };
}
// Only explicit user transitions call this. Authorization revocation and server
// context refreshes continue to take precedence over an editor draft.
export const runSettingsGuardedTransition = (action) => guard ? guard(action) : action();
