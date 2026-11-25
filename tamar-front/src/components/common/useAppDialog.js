import { useCallback, useEffect, useMemo } from 'react';
import { cancelDialogRequests, requestAppDialog } from './dialogRequests.js';

export default function useAppDialog(scope) {
    const owner = useMemo(() => ({}), [scope]);
    useEffect(() => () => cancelDialogRequests(owner), [owner]);
    return useCallback(options => requestAppDialog(owner, options), [owner]);
}
