import { useEffect, useRef } from 'react';
import { subscribeSlaRefresh } from './refreshClock.js';
export function useSlaRefresh(callback, enabled = true) {
    const latest = useRef(callback); latest.current = callback;
    useEffect(() => enabled ? subscribeSlaRefresh(() => latest.current()) : undefined, [enabled]);
}
