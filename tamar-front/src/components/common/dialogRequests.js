// A request is only a question. Its promise resolves positively only after the
// user submits the dialog successfully; unmount/dismiss always resolves null.
let queue = [];
let sequence = 0;
const listeners = new Set();
const publish = () => listeners.forEach(listener => listener());
export const subscribeDialogs = listener => { listeners.add(listener); return () => listeners.delete(listener); };
export const getDialogSnapshot = () => queue[0] || null;
export function requestAppDialog(owner, options) {
    if (queue.some(item => item.owner === owner)) return Promise.resolve(null);
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    queue = [...queue, { id: ++sequence, owner, options, resolve }];
    publish();
    return promise;
}
export function finishAppDialog(request, value = null) {
    if (!queue.includes(request)) return;
    queue = queue.filter(item => item !== request);
    request.resolve(value);
    publish();
}
export function cancelDialogRequests(owner) {
    const cancelled = queue.filter(item => item.owner === owner);
    queue = queue.filter(item => item.owner !== owner);
    cancelled.forEach(item => item.resolve(null));
    publish();
}
