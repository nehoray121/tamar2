import { useEffect, useRef, useState } from 'react';
import { createDefaultSettings } from '../constants/settingsDefaults.js';
import { settingsRepository } from '../services/settingsRepository.js';
import { createLatestSettingsSaveQueue } from '../services/settingsSaveQueue.js';
import { saveFieldDraft } from '../services/fieldEditorDraft.js';
import { useSessionStore } from '../../../store/session.store.js';
import { subscribeRoomSettingsRealtime } from '../../tickets/boards/realtime/boardSocket.js';
import useLocalFormDraft from '../../drafts/useLocalFormDraft.js';
import { ticketCacheScope, ticketPageCache, ticketPageKey } from '../../tickets/boards/api/ticketPageCache.js';
import { canEditCreationVisibility } from '../../inquiries/domain/inquiryFormFields.js';

const objectIdPattern = /^[0-9a-f]{24}$/iu;

export const useRoomSettings = ({ autosave = false, debounceMs = 450, draftTab = 'fields', onRestoreTab, reuseRecentSettings = false } = {}) => {
    const selectedRoom = useSessionStore((state) => state.selectedRoom);
    const actorId = useSessionStore(state => state.currentUser?.id || '');
    const scopeParents = useSessionStore(state => [state.selectedEnvironment, state.selectedSubEnvironment, state.selectedSystem].map(entity => entity?.backendId || entity?.id || '').join(':'));
    const roomIdCandidate = String(selectedRoom?.backendId || selectedRoom?.id || '');
    const roomId = objectIdPattern.test(roomIdCandidate) ? roomIdCandidate : '';
    const readScope = useSessionStore(state => reuseRecentSettings ? ticketCacheScope(state) : null);
    const settingsKey = readScope && roomId ? ticketPageKey(readScope, roomId, 'room-settings', {}) : null;
    const [settings, setSettingsState] = useState(createDefaultSettings);
    const [loaded, setLoaded] = useState(false);
    const [loadedScope, setLoadedScope] = useState('');
    const scope = `${actorId}:${roomId}:${scopeParents}`;
    const [restoredDraft, setRestoredDraft] = useState(false);
    const restoredRef = useRef(false);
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
    const retryingRef = useRef(false);
    const currentScopeRef = useRef(scope); currentScopeRef.current = scope;
    const currentRoomRef = useRef(roomId);
    const settingsRef = useRef(settings);
    const debounceRef = useRef(null);
    settingsRef.current = settings;
    currentRoomRef.current = roomId;
    const recovery = useLocalFormDraft({ form: 'room-settings', recordId: roomId, label: 'הגדרות החדר', ready: autosave && loaded && loadedScope === scope,
        validate: data => Boolean(data?.settings && Array.isArray(data.settings.fields) && Number.isFinite(data.version)),
        alreadySaved: data => JSON.stringify(data.settings) === JSON.stringify(committedSettingsRef.current),
        onRestore: data => {
            if (['fields', 'display', 'general'].includes(data.tab)) onRestoreTab?.(data.tab);
            restoredRef.current = true; setRestoredDraft(true);
            dirtyRef.current = true; saveRevisionRef.current += 1;
            queueRef.current?.markRevision(saveRevisionRef.current);
            versionRef.current = data.version; queueRef.current?.setVersion(data.version);
            settingsRef.current = data.settings; setSettingsState(data.settings); setSaveStatus('draft');
        }
    });
    const recoveryRef = useRef(recovery); recoveryRef.current = recovery;

    useEffect(() => {
        const controller = new AbortController();
        let active = true;
        queueRef.current?.stop();
        queueRef.current = null;
        dirtyRef.current = false;
        retryingRef.current = false;
        restoredRef.current = false; setRestoredDraft(false);
        saveRevisionRef.current = 0;
        setLoaded(false);
        setCapabilities({});
        setLoadError(null);
        ticketPageCache.load(settingsKey, signal => settingsRepository.load(roomId, { signal }),
            { signal: controller.signal, fresh: loadRevision > 0 }).then((result) => {
            if (!active) return;
            setSettingsState(result.settings);
            setCapabilities(result.capabilities || {});
            committedSettingsRef.current = result.settings;
            versionRef.current = result.version;
            queueRef.current = createLatestSettingsSaveQueue({
                initialVersion: result.version,
                preserveDraftOnError: true,
                save: async (nextSettings, version) => {
                    const saved = await settingsRepository.save(roomId, nextSettings, version, {
                        baseline: committedSettingsRef.current
                    });
                    if (active) committedSettingsRef.current = saved.settings;
                    return saved;
                },
                reload: () => settingsRepository.load(roomId),
                onSaved: (saved) => {
                    if (!active) return;
                    dirtyRef.current = false;
                    recoveryRef.current.clear();
                    restoredRef.current = false; setRestoredDraft(false);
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
            setLoadedScope(scope);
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
    }, [roomId, loadRevision, recovery.key, settingsKey]);

    useEffect(() => {
        if (!roomId || !loaded) return undefined;

        let active = true;
        let refreshSequence = 0;
        let refreshController = null;

        const refreshFromServer = async (minimumVersion) => {
            if (dirtyRef.current || explicitSaveRef.current) return;

            const sequence = ++refreshSequence;
            refreshController?.abort();
            refreshController = new AbortController();

            try {
                const result = await settingsRepository.load(roomId, {
                    signal: refreshController.signal,
                    minimumVersion
                });

                if (
                    !active
                    || sequence !== refreshSequence
                    || dirtyRef.current
                    || explicitSaveRef.current
                    || result.version < Math.max(versionRef.current, minimumVersion)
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

                void refreshFromServer(Number.isFinite(incomingVersion) ? incomingVersion : versionRef.current + 1);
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
        if (!autosave || !loaded || !dirtyRef.current || !roomId || restoredRef.current) return undefined;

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
        const next = typeof updater === 'function' ? updater(settingsRef.current) : updater;
        if (autosave && !recovery.write({ settings: next, version: versionRef.current, tab: draftTab })) { void recovery.offer(); return; }
        dirtyRef.current = true;
        saveRevisionRef.current += 1;
        queueRef.current?.markRevision(saveRevisionRef.current);
        setSaveStatus(restoredRef.current ? 'draft' : 'saving');
        settingsRef.current = next;
        setSettingsState(next);
    };
    const reload = () => setLoadRevision((revision) => revision + 1);
    const retryAutosave = async () => {
        if (retryingRef.current || recovery.blocked) return false;
        retryingRef.current = true;
        const queue = queueRef.current;
        try {
            window.clearTimeout(debounceRef.current);
            await queue?.whenIdle();
            if (currentScopeRef.current !== scope) return false;
            if (!dirtyRef.current) return true;
            if (!queue) return false;
            setSaveStatus('saving');
            queue.enqueue(settingsRef.current, saveRevisionRef.current);
            await queue.whenIdle();
            return currentScopeRef.current === scope && !dirtyRef.current;
        } finally { if (currentScopeRef.current === scope) retryingRef.current = false; }
    };
    const discardAutosave = async () => {
        const draftToken = recovery.token();
        window.clearTimeout(debounceRef.current);
        queueRef.current?.cancelPending();
        await queueRef.current?.whenIdle();
        // An in-flight request cannot be undone. Explicit discard reloads its
        // confirmed outcome; only this choice may adopt a newer precondition.
        const fresh = await settingsRepository.load(roomId);
        if (currentScopeRef.current !== scope) return false;
        dirtyRef.current = false;
        recovery.clear(draftToken); restoredRef.current = false; setRestoredDraft(false);
        versionRef.current = fresh.version;
        queueRef.current?.setVersion(fresh.version);
        committedSettingsRef.current = fresh.settings;
        settingsRef.current = fresh.settings;
        setSettingsState(fresh.settings);
        setCapabilities(fresh.capabilities || {});
        setSaveStatus('saved');
        return true;
    };
    const commit = async (save) => {
        if (explicitSaveRef.current) throw new Error('השמירה כבר מתבצעת.');
        explicitSaveRef.current = true;
        try {
            await queueRef.current?.whenIdle();
            if (dirtyRef.current) throw new Error('יש להמתין לסיום שמירת ההגדרות האחרות ולנסות שוב.');
            const result = await save();
            if (currentScopeRef.current === scope) {
                committedSettingsRef.current = result.settings;
                versionRef.current = result.version;
                queueRef.current?.setVersion(result.version);
                settingsRef.current = result.settings;
                setSettingsState(result.settings);
                setCapabilities(result.capabilities || {});
                setSaveStatus('saved');
            }
            return result.settings;
        } catch (error) {
            const latest = error.latestSettings;
            if (latest && currentScopeRef.current === scope && latest.version >= versionRef.current) {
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
    const commitFieldDraft = (base, draft, fieldId) => commit(() => saveFieldDraft(settingsRepository, roomId, base, draft, fieldId));
    const commitRoomSetting = (key, baseline, next, { deleted = [], visibilityChanges = [] } = {}) => commit(async () => {
        const latest = await settingsRepository.load(roomId);
        const general = key === 'submissionGuidelines';
        const current = general ? latest.settings.general[key] : latest.settings[key];
        const byId = new Map(latest.settings.fields.map(field => [field.id, field]));
        const visibilityConflict = visibilityChanges.some(({ id, before }) => {
            const field = byId.get(id);
            return !canEditCreationVisibility(field) || (field.showInNewInquiry !== false) !== before;
        });
        if (visibilityConflict || JSON.stringify(current ?? null) !== JSON.stringify(baseline ?? null)
            || deleted.some(field => JSON.stringify(byId.get(field.id)) !== JSON.stringify(field)
                || field.locked || field.ownerIntegration === 'ITZI')) {
            throw Object.assign(new Error('ההגדרה השתנתה בשרת. יש לפתוח מחדש את העורך ולבדוק את הגרסה העדכנית.'), { latestSettings: latest });
        }
        const value = general ? { ...latest.settings, general: { ...latest.settings.general, [key]: next } }
            : { ...latest.settings, [key]: next === null && current === undefined ? undefined : next };
        if (key === 'inquiryCreationLayout' && visibilityChanges.length) {
            const visibility = new Map(visibilityChanges.map(({ id, visible }) => [id, visible]));
            const guidelines = latest.settings.general.submissionGuidelines;
            const requiredCheck = guidelines?.enabled && guidelines.items?.find(item =>
                item.active && item.kind === 'automatic' && visibility.get(item.fieldId) === false);
            if (requiredCheck) {
                const field = byId.get(requiredCheck.fieldId);
                throw new Error(`השדה ״${field.name}״ משמש בדיקה אוטומטית פעילה. עדכנו תחילה את ההנחיות לפני שליחת פנייה.`);
            }
            value.fields = value.fields.map(field => visibility.has(field.id)
                ? { ...field, showInNewInquiry: visibility.get(field.id) } : field);
        }
        if (key === 'inquiryCreationLayout' && deleted.length) {
            const ids = new Set(deleted.map(field => field.id));
            value.fields = value.fields.filter(field => !ids.has(field.id)).map(field =>
                ids.has(field.parentId) ? { ...field, parentId: undefined, dependencyMap: {} } : field);
            value.tableFields = value.tableFields.filter(id => !ids.has(id));
            value.sections = value.sections.map(section => ({ ...section, fields: section.fields.filter(field => !ids.has(field.id)) }));
        }
        return settingsRepository.save(roomId, value, latest.version, { baseline: latest.settings, notifyOnError: false });
    });
    return { settings, setSettings, loaded, capabilities, loadError, reload, saveStatus, settingsVersion: versionRef.current, commitFieldDraft, commitRoomSetting,
        hasUnsavedSettings: () => dirtyRef.current, retryAutosave, discardAutosave, recovery, restoredDraft,
        draftReady: loaded && loadedScope === scope };
};
