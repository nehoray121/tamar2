import { useEffect, useRef, useState } from 'react';
import { createDefaultSettings } from '../constants/settingsDefaults.js';
import { settingsRepository } from '../services/settingsRepository.js';
import { createLatestSettingsSaveQueue } from '../services/settingsSaveQueue.js';
import { saveFieldDraft } from '../services/fieldEditorDraft.js';
import { useSessionStore } from '../../../store/session.store.js';
import { subscribeRoomSettingsRealtime } from '../../tickets/boards/realtime/boardSocket.js';

const objectIdPattern = /^[0-9a-f]{24}$/iu;

export const useRoomSettings = ({ autosave = false, debounceMs = 450 } = {}) => {
    const selectedRoom = useSessionStore((state) => state.selectedRoom);
    const roomIdCandidate = String(selectedRoom?.backendId || selectedRoom?.id || '');
    const roomId = objectIdPattern.test(roomIdCandidate) ? roomIdCandidate : '';
    const [settings, setSettingsState] = useState(createDefaultSettings);
    const [loaded, setLoaded] = useState(false);
    const [capabilities, setCapabilities] = useState({});
    const [loadError, setLoadError] = useState(null);
    const [loadRevision, setLoadRevision] = useState(0);
    const [saveStatus, setSaveStatus] = useState('idle');
    const dirtyRef = useRef(false);
    const versionRef = useRef(0);
    const saveRevisionRef = useRef(0);
    const queueRef = useRef(null);
    const committedSettingsRef = useRef(createDefaultSettings());
    const explicitSaveRef = useRef(false);
    const currentRoomRef = useRef(roomId);
    const settingsRef = useRef(settings);
    const debounceRef = useRef(null);
    settingsRef.current = settings;
    currentRoomRef.current = roomId;

    useEffect(() => {
        const controller = new AbortController();
        let active = true;
        queueRef.current?.stop();
        queueRef.current = null;
        dirtyRef.current = false;
        saveRevisionRef.current = 0;
        setLoaded(false);
        setCapabilities({});
        setLoadError(null);
        settingsRepository.load(roomId, { signal: controller.signal }).then((result) => {
            if (!active) return;
            setSettingsState(result.settings);
            setCapabilities(result.capabilities || {});
            committedSettingsRef.current = result.settings;
            versionRef.current = result.version;
            queueRef.current = createLatestSettingsSaveQueue({
                initialVersion: result.version,
                preserveDraftOnError: true,
                save: (nextSettings, version) => settingsRepository.save(roomId, nextSettings, version),
                reload: () => settingsRepository.load(roomId),
                onSaved: (saved) => {
                    if (!active) return;
                    dirtyRef.current = false;
                    versionRef.current = saved.version;
                    committedSettingsRef.current = saved.settings;
                    setSettingsState(saved.settings);
                    setCapabilities(saved.capabilities || {});
                    setSaveStatus('saved');
                },
                onError: () => {
                    // Preserve the current draft and its version on failure.
                    // Further edits retry; a conflict still requires a fresh load.
                    if (active) setSaveStatus('error');
                }
            });
            setLoaded(true);
            setSaveStatus('saved');
        }).catch((error) => {
            if (error?.name === 'AbortError') return;
            setLoadError(error);
            setSaveStatus('error');
        });
        return () => {
            active = false;
            controller.abort();
            queueRef.current?.stop();
            queueRef.current = null;
        };
    }, [roomId, loadRevision]);

    useEffect(() => {
        if (!roomId || !loaded) return undefined;

        let active = true;
        let refreshSequence = 0;
        let refreshController = null;

        const refreshFromServer = async () => {
            if (dirtyRef.current || explicitSaveRef.current) return;

            const sequence = ++refreshSequence;
            refreshController?.abort();
            refreshController = new AbortController();

            try {
                const result = await settingsRepository.load(roomId, {
                    signal: refreshController.signal
                });

                if (
                    !active
                    || sequence !== refreshSequence
                    || dirtyRef.current
                    || explicitSaveRef.current
                    || result.version < versionRef.current
                ) {
                    return;
                }

                setSettingsState(result.settings);
                setCapabilities(result.capabilities || {});
                committedSettingsRef.current = result.settings;
                versionRef.current = result.version;
                queueRef.current?.setVersion(result.version);
                setSaveStatus('saved');
            } catch (error) {
                if (error?.name === 'AbortError') return;
                // Keep the last confirmed settings visible. Realtime refresh
                // failures must never replace the whole page with a loader.
            }
        };

        const unsubscribe = subscribeRoomSettingsRealtime({
            roomId,
            onInvalidate: (payload) => {
                if (dirtyRef.current) return;

                const incomingVersion = Number(payload?.version);

                if (
                    Number.isFinite(incomingVersion)
                    && incomingVersion > 0
                    && incomingVersion <= versionRef.current
                ) {
                    return;
                }

                void refreshFromServer();
            }
        });

        return () => {
            active = false;
            refreshSequence += 1;
            refreshController?.abort();
            unsubscribe?.();
        };
    }, [loaded, roomId]);

    useEffect(() => {
        if (!autosave || !loaded || !dirtyRef.current || !roomId) return undefined;

        const revision = saveRevisionRef.current;
        const snapshot = settings;
        const timer = window.setTimeout(() => {
            debounceRef.current = null;
            queueRef.current?.enqueue(snapshot, revision);
        }, debounceMs);
        debounceRef.current = timer;
        return () => window.clearTimeout(timer);
    }, [autosave, debounceMs, loaded, roomId, settings]);

    const setSettings = (updater) => {
        dirtyRef.current = true;
        saveRevisionRef.current += 1;
        queueRef.current?.markRevision(saveRevisionRef.current);
        setSaveStatus('saving');
        setSettingsState((current) => (typeof updater === 'function' ? updater(current) : updater));
    };
    const reload = () => setLoadRevision((revision) => revision + 1);
    const retryAutosave = async () => {
        window.clearTimeout(debounceRef.current);
        await queueRef.current?.whenIdle();
        if (!dirtyRef.current) return true;
        if (!queueRef.current) return false;
        setSaveStatus('saving');
        queueRef.current.enqueue(settingsRef.current, saveRevisionRef.current);
        await queueRef.current.whenIdle();
        return !dirtyRef.current;
    };
    const discardAutosave = async () => {
        window.clearTimeout(debounceRef.current);
        queueRef.current?.cancelPending();
        await queueRef.current?.whenIdle();
        // An in-flight request cannot be undone. Explicit discard reloads its
        // confirmed outcome; only this choice may adopt a newer precondition.
        const fresh = await settingsRepository.load(roomId);
        if (currentRoomRef.current !== roomId) return false;
        dirtyRef.current = false;
        versionRef.current = fresh.version;
        queueRef.current?.setVersion(fresh.version);
        committedSettingsRef.current = fresh.settings;
        settingsRef.current = fresh.settings;
        setSettingsState(fresh.settings);
        setCapabilities(fresh.capabilities || {});
        setSaveStatus('saved');
        return true;
    };
    const commitFieldDraft = async (base, draft, fieldId) => {
        if (explicitSaveRef.current) throw new Error('השמירה כבר מתבצעת.');
        explicitSaveRef.current = true;
        try {
            await queueRef.current?.whenIdle();
            if (dirtyRef.current) throw new Error('יש להמתין לסיום שמירת ההגדרות האחרות ולנסות שוב.');
            const result = await saveFieldDraft(settingsRepository, roomId, base, draft, fieldId);
            if (currentRoomRef.current === roomId) {
                committedSettingsRef.current = result.settings;
                versionRef.current = result.version;
                queueRef.current?.setVersion(result.version);
                setSettingsState(result.settings);
                setCapabilities(result.capabilities || {});
                setSaveStatus('saved');
            }
            return result.settings;
        } catch (error) {
            const latest = error.latestSettings;
            if (latest && currentRoomRef.current === roomId && latest.version >= versionRef.current) {
                committedSettingsRef.current = latest.settings;
                versionRef.current = latest.version;
                queueRef.current?.setVersion(latest.version);
                setSettingsState(latest.settings);
                setCapabilities(latest.capabilities || {});
            }
            throw error;
        } finally {
            explicitSaveRef.current = false;
        }
    };
    return { settings, setSettings, loaded, capabilities, loadError, reload, saveStatus, commitFieldDraft,
        hasUnsavedSettings: () => dirtyRef.current, retryAutosave, discardAutosave };
};
