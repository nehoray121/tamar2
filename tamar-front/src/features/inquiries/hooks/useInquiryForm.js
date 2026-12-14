import useAppDialog from '../../../components/common/useAppDialog.js';
import { buildEnvironmentOptions } from '../domain/inquiryDestinationOptions.js';
import { selectInquiryCreationFields, normalizeIncidentDescriptionSettings, firstCreationFieldError } from '../domain/inquiryFormFields.js';
import { pruneDependentValues } from '../domain/fieldDependencies.js';
import { createInquiryWorkflowGuard, customerHistoryItem, historyLoadError } from '../domain/inquiryWorkflow.js';
import { requiredInquiryFieldIds, reconcileDependentDraft, isDependencyUnavailable } from '../domain/dependentRequiredness.js';
import { normalizePersonalNumberSearch } from '../../../utils/personalNumberSearch.js';
import { closureSummaryError } from '../../tickets/domain/closureSummary.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSessionStore } from '../../../store/session.store.js';
import { defaultIncidentDescriptionTemplates } from '../../settings/constants/settingsDefaults.js';
import { settingsRepository } from '../../settings/services/settingsRepository.js';
import { removeRetiredInquiryDraftValues } from '../../settings/utils/retiredSystemFields.js';
import { ticketMessagesApi } from '../../tickets/chat/api/ticketMessagesApi.js';
import { ticketsApi } from '../../tickets/api/ticketsApi.js';
import { buildInquiryDraftKey, inquiryDraftRepository } from '../services/inquiryDraftRepository.js';
import { createDraftAutosaver } from '../services/draftAutosaver.js';
import { inquiryFieldDefault, fieldsForDestination } from '../domain/inquiryDraftValues.js';
import { personalAssignmentService } from '../../tickets/services/personalAssignmentService.js';
import { notifyError, notifySuccess } from '../../notifications/notificationBus.js';
import { customerContactService } from '../services/customerContactService.js';
import { guidelineFieldErrors, inquirySubmissionError } from '../domain/submissionGuidelines.js';
import { filledFieldValue } from '../domain/checkboxNotes.js';

const baseInitialFields = {
    personalId: '',
    customerName: '',
    closureSummary: '',
    phone: '',
    priority: 'נמוכה-3',
    description: '',
    treatmentMode: ''
};

const emptyFields = [];
const emptySettings = {};

const priorityValues = Object.freeze({
    'גבוהה-1': 'HIGH',
    'בינונית-2': 'MEDIUM',
    'נמוכה-3': 'LOW'
});

const priorityLabels = Object.freeze({
    CRITICAL: 'גבוהה',
    HIGH: 'גבוהה',
    MEDIUM: 'בינונית',
    LOW: 'נמוכה'
});

const normalizeTemplates = (generalSettings) => {
    const templates = Array.isArray(generalSettings?.incidentDescriptionTemplates)
        ? generalSettings.incidentDescriptionTemplates
        : defaultIncidentDescriptionTemplates;

    return templates
        .filter((template) => template?.enabled !== false)
        .map((template) => ({
            id: String(template?.id || '').trim(),
            title: String(template?.title || '').trim(),
            content: String(template?.content || '').replace(/\r/g, '').trim()
        }))
        .filter((template) => template.id && template.content);
};

const getInitialFields = (dynamicFields, generalSettings) => {
    const values = {
        ...baseInitialFields,
        priority: generalSettings?.defaultPriority || baseInitialFields.priority
    };
    dynamicFields.forEach((field) => {
        values[field.id] = inquiryFieldDefault(field);
    });
    return values;
};

const createClientMessageId = () => {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    throw new Error('הדפדפן אינו תומך ביצירת מזהה הודעה מאובטח.');
};

export function useInquiryForm({ guided = false } = {}) {
    const memberships=useSessionStore(state=>state.memberships);
    const globalAdministration=useSessionStore(state=>state.capabilities.globalAdministration);
    const [assignmentRecommendation,setAssignmentRecommendation]=useState(null);
    const recommendationResolver=useRef(null);
    const creationAttempt=useRef(null);
    const chooseRecommendedAssignment=useMemo(()=>choice=>{recommendationResolver.current?.(choice);recommendationResolver.current=null;setAssignmentRecommendation(null);},[]);
    const currentUser = useSessionStore((state) => state.currentUser);
    const contactWrites = useRef(new Set());
    useEffect(() => () => {
        for (const controller of contactWrites.current) controller.abort();
        contactWrites.current.clear();
    }, [currentUser?.id]);
    const activeRoom = useSessionStore((state) => state.selectedRoom);
    const askDialog = useAppDialog(`${currentUser?.id}:${activeRoom?.backendId || activeRoom?.id}`);
    const navigate = useSessionStore((state) => state.navigate);
    const [catalog, setCatalog] = useState(null);
    const [catalogLoading, setCatalogLoading] = useState(false);
    const [catalogError, setCatalogError] = useState('');
    const environments = useMemo(() => buildEnvironmentOptions(catalog), [catalog]);

    const [activeTab, setActiveTab] = useState('form');
    const [configuration, setConfiguration] = useState(null);
    const sourceSettings = useRef(null);
    const settingsFields = configuration?.settings.fields ?? emptyFields;
    const generalSettings = configuration?.settings.general ?? emptySettings;
    const dynamicFields = useMemo(() => selectInquiryCreationFields(settingsFields), [settingsFields]);
    const treatmentFieldForClosure = settingsFields.find(field => field.id === 'treatment' && field.active !== false && field.visible !== false);
    const treatmentRequiredForClosure = Boolean(treatmentFieldForClosure?.required);
    const incidentDescriptionSettings = useMemo(() => normalizeIncidentDescriptionSettings(generalSettings, settingsFields), [generalSettings, settingsFields]);
    const templates = useMemo(() => normalizeTemplates(generalSettings), [generalSettings]);
    const [fields, setFields] = useState(() => getInitialFields([], {}));
    const latestFields = useRef(fields);
    latestFields.current = fields;
    const priorityEdited = useRef(false);
    const [pendingTarget, setPendingTarget] = useState(null);
    const [targetError, setTargetError] = useState('');
    const [selection, setSelection] = useState(null);
    const targetRequest = useRef(null);
    const [createdTicket, setCreatedTicket] = useState(null);
    const [numberReservation, setNumberReservation] = useState(null);
    const [numberReservationError, setNumberReservationError] = useState('');
    const [isHistoryOpen, setIsHistoryOpen] = useState(false);
    const [openCustomerInquiries, setOpenCustomerInquiries] = useState([]);
    const [historyStatus, setHistoryStatus] = useState('idle');
    const [historyError, setHistoryError] = useState('');
    const [historyRevision, setHistoryRevision] = useState(0);
    const [isTemplateOpen, setIsTemplateOpen] = useState(false);
    const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
    const [isPublishConfirmOpen, setIsPublishConfirmOpen] = useState(false);
    const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
    const [draftNotice, setDraftNotice] = useState('');
    const [submissionError, setSubmissionError] = useState('');
    const [guidelinesDialog, setGuidelinesDialog] = useState(null);
    const [initialState, setInitialState] = useState(null);
    const [loadRevision, setLoadRevision] = useState(0);
    const [reservationRevision, setReservationRevision] = useState(0);
    const [assignmentRevision, setAssignmentRevision] = useState(0);
    const [assignedUsers, setAssignedUsers] = useState([]);
    const [chatDraft, setChatDraft] = useState('');
    const [chatMessages, setChatMessages] = useState([]);
    const [publishing, setPublishing] = useState(false);
    const publishingRef = useRef(false);
    const workflowGuard = useRef(createInquiryWorkflowGuard());
    const draftAutosaverRef = useRef(null);
    if (!guided && !draftAutosaverRef.current) {
        draftAutosaverRef.current = createDraftAutosaver((key, payload, updatedAt) => {
            inquiryDraftRepository.saveSync(key, payload, updatedAt);
        });
    }

    const availableRooms = useMemo(() => new Map(environments.flatMap(environment =>
        environment.subEnvironments.flatMap(sub => sub.rooms.map(room => [room.id, room])))), [environments]);
    const latestAvailableRooms = useRef(availableRooms);
    latestAvailableRooms.current = availableRooms;
    const committedRoom = configuration?.room || activeRoom;
    const targetRoom = availableRooms.get(committedRoom?.id) || committedRoom;
    const { id: roomId = '', environmentId = '', subEnvironmentId = '' } = targetRoom || {};
    const selectedEnvironment = environments.find((item) => item.id === environmentId);
    const selectedSubEnvironment = selectedEnvironment?.subEnvironments.find((item) => item.id === subEnvironmentId);
    const destinationUnavailable = Boolean(catalog && roomId && roomId !== activeRoom?.id && !availableRooms.has(roomId));
    const selectionEnvironment = environments.find((item) => item.id === selection?.environmentId);
    const selectionSubEnvironment = selectionEnvironment?.subEnvironments.find((item) => item.id === selection?.subEnvironmentId);
    const selectedDestination = selectionSubEnvironment?.rooms.find((item) => item.id === selection?.id);
    const sourceRoomId = activeRoom?.id;
    const sending = Boolean(sourceRoomId && roomId && sourceRoomId !== roomId);
    const currentRoomName = activeRoom?.name || '';
    const ticketId = createdTicket?.id || '';
    const inquiryNumber = numberReservation?.ticketNumber || null;
    const inquiryId = guided ? 'הדרכה' : inquiryNumber || 'מקצה מספר...';
    const assignmentEnabled = Boolean(createdTicket) || (sending ? sourceSettings.current?.settings.general : generalSettings)?.userAssignmentEnabled !== false;
    const managesCreationRoom=globalAdministration || memberships.some(m=>m.isActive!==false && (
        (m.role==='SUPER_ADMIN' && m.systemId===targetRoom?.systemId) ||
        (m.role==='ENVIRONMENT_ADMIN' && m.environmentId===targetRoom?.environmentId) ||
        (m.role==='SYSTEM_ADMIN' && m.subEnvironmentId===targetRoom?.subEnvironmentId) ||
        (m.role==='ROOM_MANAGER' && m.roomId===roomId)
    ));
    const loadAssignmentRecommendation=async()=>{
        const resolver = recommendationResolver.current;
        const scope = workflowGuard.current.capture();
        setAssignmentRecommendation({loading:true});
        try { const response=await ticketsApi.recommendAssignment(roomId);if(resolver && recommendationResolver.current === resolver && workflowGuard.current.isCurrent(scope))setAssignmentRecommendation(response.data); }
        catch(error){if(resolver && recommendationResolver.current === resolver && workflowGuard.current.isCurrent(scope))setAssignmentRecommendation({error:error?.message||'לא ניתן לקבל המלצה כעת. ניתן לנסות שוב או לפרסם ללא שיוך.'});}
    };
    useEffect(() => () => { recommendationResolver.current?.({cancel:true}); recommendationResolver.current = null; }, []);
    const assignmentReady = Boolean(ticketId);
    const currentUserId = String(currentUser?.id || 'anonymous');

    useEffect(() => {
        if (guided || !sourceRoomId) {
            setNumberReservation(null);
            setNumberReservationError('');
            return undefined;
        }

        const controller = new AbortController();
        setNumberReservation(null);
        setNumberReservationError('');

        ticketsApi.reserveNumber(sourceRoomId, { signal: controller.signal })
            .then((response) => { if (!controller.signal.aborted) setNumberReservation(response.data || null); })
            .catch((error) => {
                if (error?.name === 'AbortError') return;
                setNumberReservationError('לא ניתן להקצות מספר פנייה ייחודי');
            });

        return () => controller.abort();
    }, [guided, loadRevision, reservationRevision, sourceRoomId]);

    const draftKey = buildInquiryDraftKey({
        userId: currentUserId,
        environmentId: activeRoom?.environmentId,
        subEnvironmentId: activeRoom?.subEnvironmentId,
        roomId: sourceRoomId
    });
    const initialKey = JSON.stringify([draftKey, loadRevision, guided]);
    const targetBlocked = Boolean(pendingTarget || destinationUnavailable);
    const destinationOpen = activeTab === 'destination';
    const activeDraftKey = buildInquiryDraftKey({ userId: currentUserId });
    const attemptKey = [sourceRoomId, roomId].join('/');
    const draftMemory = useRef({ rooms: {}, attempts: {} });
    workflowGuard.current.enter(draftKey);

    useEffect(() => {
        setCreatedTicket(null);
        setAssignedUsers([]);
        setActiveTab('form');
        setIsHistoryOpen(false);
        setIsTemplateOpen(false);
        setIsPublishConfirmOpen(false);
        return () => workflowGuard.current.invalidate();
    }, [draftKey]);

    useEffect(() => {
        if (guided) return;
        const saver = draftAutosaverRef.current;
        const flush = () => saver.flush(activeDraftKey);
        window.addEventListener('pagehide', flush);
        return () => {
            window.removeEventListener('pagehide', flush);
            flush();
        };
    }, [activeDraftKey, draftKey, guided]);

    useEffect(() => {
        if (!destinationOpen || !sourceRoomId) return undefined;
        const controller = new AbortController();
        ticketsApi.getCreationTargets(sourceRoomId, { signal: controller.signal }).then(({ data }) => {
            if (controller.signal.aborted) return;
            if (!Array.isArray(data?.environments) || !Array.isArray(data.subEnvironments) || !Array.isArray(data.rooms)) {
                throw new TypeError('Invalid destination catalog');
            }
            setCatalog(data);
        }).catch(() => {
            if (!controller.signal.aborted) setCatalogError('לא ניתן לטעון את יעדי השליחה. אפשר לסגור את החלונית ולפתוח אותה מחדש.');
        }).finally(() => {
            if (!controller.signal.aborted) setCatalogLoading(false);
        });
        return () => controller.abort();
    }, [destinationOpen, draftKey, sourceRoomId]);

    useEffect(() => {
        if (!sourceRoomId) return undefined;
        const controller = new AbortController();
        const { signal } = controller;
        setPendingTarget(null);
        setTargetError('');
        setSelection(null);
        setCatalog(null);

        const loadDraft = async () => {
            if (guided) return null;
            const active = await inquiryDraftRepository.load(activeDraftKey);
            if (active) return active;
            const legacy = await inquiryDraftRepository.load(draftKey);
            if (!signal.aborted && legacy && inquiryDraftRepository.saveSync(activeDraftKey, legacy.payload)) {
                await inquiryDraftRepository.clear(draftKey);
            }
            return legacy;
        };
        Promise.all([settingsRepository.load(sourceRoomId, { signal }), loadDraft()]).then(([{ settings }, draft]) => {
            if (signal.aborted) return;
            const payload = draft?.payload || {};
            const definitions = selectInquiryCreationFields(settings.fields);
            const defaults = getInitialFields(definitions, settings.general);
            const rooms = { ...payload.rooms };
            if (payload.context?.roomId && payload.fields && !rooms[payload.context.roomId]) {
                rooms[payload.context.roomId] = payload.fields;
            }
            draftMemory.current = { rooms, attempts: { ...payload.attempts } };
            const sourceAttemptKey = [sourceRoomId, sourceRoomId].join('/');
            creationAttempt.current = payload.attempts?.[sourceAttemptKey]
                || (!payload.attempts && payload.context?.roomId === sourceRoomId ? payload.creationAttempt : null);
            priorityEdited.current = payload.priorityEdited ?? Boolean(payload.fields?.priority);
            setFields(reconcileDependentDraft(definitions, fieldsForDestination(defaults, definitions, {
                ...payload, rooms, priorityEdited: priorityEdited.current,
                fields: removeRetiredInquiryDraftValues(payload.fields || {})
            }, sourceRoomId)));
            setChatDraft(payload.chatDraft || '');
            setChatMessages(Array.isArray(payload.chatMessages) ? payload.chatMessages : []);
            setDraftNotice(payload.fields ? 'טיוטה שוחזרה' : '');
            const initialConfiguration = { room: activeRoom, settings };
            sourceSettings.current = initialConfiguration;
            setConfiguration(initialConfiguration);
            setInitialState({ key: initialKey });
        }).catch((error) => {
            if (!signal.aborted) setInitialState({ key: initialKey, error });
        });

        return () => {
            controller.abort();
            targetRequest.current?.abort();
            targetRequest.current = null;
        };
    }, [activeDraftKey, draftKey, guided, initialKey, sourceRoomId]);

    useEffect(() => {
        if (!isHistoryOpen || !fields.personalId.trim() || fields.personalId.length > 10) {
            setOpenCustomerInquiries([]);
            setHistoryStatus('idle');
            setHistoryError('');
            return undefined;
        }
        const controller = new AbortController();
        setOpenCustomerInquiries([]);
        setHistoryStatus('loading');
        setHistoryError('');
        ticketsApi.list({
            view: 'OPEN',
            page: 1,
            limit: 100,
            customerId: normalizePersonalNumberSearch(fields.personalId.trim()),
            sortBy: 'updatedAt',
            sortDirection: 'desc'
        }, { signal: controller.signal }).then((response) => {
            if (controller.signal.aborted) return;
            setOpenCustomerInquiries((response.data?.items || []).map((ticket) => customerHistoryItem(ticket, priorityLabels)));
            setHistoryStatus('ready');
        }).catch((error) => {
            if (controller.signal.aborted || error?.name === 'AbortError') return;
            setOpenCustomerInquiries([]);
            setHistoryStatus('error');
            setHistoryError(historyLoadError(error));
        });
        return () => controller.abort();
    }, [fields.personalId, historyRevision, isHistoryOpen]);

    useEffect(() => {
        if (!assignmentEnabled || !ticketId) {
            setAssignedUsers([]);
            return undefined;
        }
        let alive = true;
        personalAssignmentService.getAssignment(ticketId).then((record) => {
            if (alive) setAssignedUsers(record?.assignedUsers || []);
        }).catch(() => {
            if (alive) setAssignedUsers([]);
        });
        return () => {
            alive = false;
        };
    }, [assignmentEnabled, assignmentRevision, ticketId]);

    useEffect(() => {
        if (!draftNotice) return undefined;
        const timer = window.setTimeout(() => setDraftNotice(''), 2600);
        return () => window.clearTimeout(timer);
    }, [draftNotice]);

    const draftPayload = () => ({
        context: { userId: currentUserId, environmentId, subEnvironmentId, roomId },
        ...draftMemory.current, rooms: { ...draftMemory.current.rooms, [roomId]: fields },
        attempts: { ...draftMemory.current.attempts, [attemptKey]: creationAttempt.current },
        fields, chatDraft, chatMessages, priorityEdited: priorityEdited.current, creationAttempt: creationAttempt.current
    });
    useEffect(() => {
        if (guided || initialState?.key !== initialKey || initialState.error) return;
        draftAutosaverRef.current.schedule(activeDraftKey, draftPayload(), () => setDraftNotice('שגיאה בשמירת טיוטה'));
    }, [chatDraft, chatMessages, currentUserId, initialState, initialKey, environmentId, fields, guided, roomId, subEnvironmentId]);

    const requiredKeys = useMemo(() => {
        const keys = ['personalId', 'customerName', 'phone', 'priority'];
        if (incidentDescriptionSettings.required) keys.push('description');
        keys.push(...requiredInquiryFieldIds(dynamicFields, fields));
        return keys;
    }, [dynamicFields, fields, incidentDescriptionSettings.required]);

    const requiredDone = useMemo(() => requiredKeys.filter((key) => {
        const value = fields[key];
        return filledFieldValue(value);
    }).length, [fields, requiredKeys]);
    const assignedUsersSummary = useMemo(() => assignedUsers.map((user) => user.name).join(', '), [assignedUsers]);

    const discardCreatedContext = () => {
        workflowGuard.current.invalidate();
        setCreatedTicket(null);
        setAssignedUsers([]);
        recommendationResolver.current?.({ cancel: true });
        recommendationResolver.current = null;
        setAssignmentRecommendation(null);
    };

    const setField = (name, value) => {
        setSubmissionError('');
        if (createdTicket || publishingRef.current) discardCreatedContext();
        if (['personalId', 'phone'].includes(name) && (typeof value !== 'string' || value.length > 10)) {
            const message = 'מספר אישי וטלפון של לקוח מוגבלים לעד 10 תווים. יש להזין את הערך הנכון.';
            setDraftNotice(message); notifyError(message);
            return;
        }
        if (name === 'priority') priorityEdited.current = true;
        setFields(current => pruneDependentValues(dynamicFields, { ...current, [name]: value }, name));
    };

    const openDestination = () => {
        if (guided || publishingRef.current) return;
        setSelection(pendingTarget || targetRoom);
        setCatalogLoading(true);
        setCatalogError('');
        setIsTemplateOpen(false);
        setIsPublishConfirmOpen(false);
        setIsClearConfirmOpen(false);
        setIsShortcutsOpen(false);
        setActiveTab('destination');
    };

    const closeDestination = () => {
        setSelection(null);
        setActiveTab('form');
    };

    const setSelectionEnvironment = (id) => {
        const environment = environments.find(item => item.id === id);
        if (!environment) return;
        const sub = environment.subEnvironments[0];
        setSelection({ environmentId: id, subEnvironmentId: sub?.id, id: sub?.rooms[0]?.id });
    };

    const setSelectionSubEnvironment = (id) => {
        const sub = selectionEnvironment?.subEnvironments.find(item => item.id === id);
        if (!sub) return;
        setSelection({ environmentId: selectionEnvironment.id, subEnvironmentId: id, id: sub.rooms[0]?.id });
    };

    const changeDestination = async (nextRoom) => {
        if (guided || publishingRef.current || !nextRoom) return;
        closeDestination();
        targetRequest.current?.abort();
        targetRequest.current = null;
        setTargetError('');
        setSubmissionError('');
        setGuidelinesDialog(null);
        if (nextRoom.id === roomId) {
            setPendingTarget(null);
            return;
        }

        const controller = new AbortController();
        targetRequest.current = controller;
        setPendingTarget(nextRoom);
        try {
            const returning = nextRoom.id === sourceRoomId;
            const options = { signal: controller.signal };
            const { settings } = returning ? await settingsRepository.load(sourceRoomId, options)
                : await settingsRepository.loadForTicketCreation(sourceRoomId, nextRoom.id, options);
            if (targetRequest.current !== controller) return;
            const room = returning ? activeRoom : latestAvailableRooms.current.get(nextRoom.id);
            if (!room || (settings.roomId && settings.roomId !== room.id)) {
                throw new Error('Destination settings are unavailable');
            }

            const values = latestFields.current;
            const definitions = selectInquiryCreationFields(settings.fields);
            const defaults = getInitialFields(definitions, settings.general);
            const rooms = { ...draftMemory.current.rooms, [roomId]: values };
            const attempts = { ...draftMemory.current.attempts, [attemptKey]: creationAttempt.current };
            draftMemory.current = { rooms, attempts };
            creationAttempt.current = attempts[[sourceRoomId, room.id].join('/')] || null;
            setFields(reconcileDependentDraft(definitions, fieldsForDestination(defaults, definitions, {
                fields: values, rooms, priorityEdited: priorityEdited.current
            }, room.id)));
            const nextConfiguration = { room, settings };
            if (room.id === sourceRoomId) sourceSettings.current = nextConfiguration;
            setConfiguration(nextConfiguration);
        } catch {
            if (targetRequest.current === controller) {
                setTargetError('לא ניתן לטעון את הגדרות חדר היעד. אפשר לבחור את היעד ולנסות שוב.');
            }
        } finally {
            if (targetRequest.current === controller) {
                targetRequest.current = null;
                setPendingTarget(null);
            }
        }
    };

    const selectTemplate = (template) => {
        const templateText = typeof template === 'string' ? template : template?.content;
        if (!templateText) return;
        setField('description', fields.description ? `${fields.description}\n${templateText}` : templateText);
        setIsTemplateOpen(false);
    };

    const sendChatMessage = () => {
        if (guided) return;
        const text = chatDraft.trim();
        if (!text) return;
        if (createdTicket || publishingRef.current) discardCreatedContext();
        setChatMessages((current) => [
            ...current,
            {
                id: createClientMessageId(),
                authorId: currentUser?.id,
                createdAt: new Date().toISOString(),
                author: currentUser?.displayName || 'המשתמש המחובר',
                time: new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }),
                text
            }
        ]);
        setChatDraft('');
    };

    const resetFormInputs = (nextConfiguration = configuration) => {
        const definitions = selectInquiryCreationFields(nextConfiguration.settings.fields);
        priorityEdited.current = false;
        setFields(reconcileDependentDraft(definitions, getInitialFields(definitions, nextConfiguration.settings.general)));
        setChatDraft('');
        setChatMessages([]);
        setDraftNotice('');
        setIsClearConfirmOpen(false);
    };

    const resetFormContent = async () => {
        if (guided || publishingRef.current || targetRequest.current) return;
        discardCreatedContext();
        const scope = workflowGuard.current.capture();
        creationAttempt.current = null;
        draftAutosaverRef.current.discard(activeDraftKey);
        await inquiryDraftRepository.clear(activeDraftKey);
        if (workflowGuard.current.isCurrent(scope) && !targetRequest.current) {
            delete draftMemory.current.rooms[roomId];
            delete draftMemory.current.attempts[attemptKey];
            resetFormInputs();
            setActiveTab('form');
        }
    };

    const publishInquiry = async ({closeAfter = false, guidelinesVersion} = {}) => {
        if (guided || publishingRef.current) return null;
        if (initialState?.key !== initialKey || initialState.error || !sourceRoomId || targetBlocked
            || targetRequest.current || activeTab === 'destination') return null;
        if (sending) closeAfter = false;
        setSubmissionError('');
        if (fields.personalId.length > 10 || fields.phone.length > 10) {
            setSubmissionError('מספר אישי וטלפון של לקוח מוגבלים לעד 10 תווים.');
            return null;
        }
        if (!roomId || requiredDone < requiredKeys.length) {
            setDraftNotice('יש להשלים את כל שדות החובה לפני הפרסום');
            setSubmissionError('יש להשלים את כל שדות החובה לפני הפרסום');
            return null;
        }
        const typedError = firstCreationFieldError(dynamicFields, fields);
        if (typedError) { setSubmissionError(typedError); return null; }
        const summaryError = closeAfter ? closureSummaryError(fields.closureSummary) : '';
        if (summaryError) {
            setDraftNotice(summaryError);
            setSubmissionError(summaryError);
            return null;
        }
        if (closeAfter && treatmentRequiredForClosure && !fields.treatmentMode.trim()) {
            const treatmentError = 'יש למלא אופן טיפול בפנייה לפני פרסום וסגירה.';
            setDraftNotice(treatmentError);
            setSubmissionError(treatmentError);
            return null;
        }
        if (!numberReservation?.id) {
            setDraftNotice(numberReservationError || 'ממתין להקצאת מספר פנייה ייחודי');
            setSubmissionError(numberReservationError || 'ממתין להקצאת מספר פנייה ייחודי');
            return null;
        }
        publishingRef.current = true;
        setPublishing(true);
        const scope = workflowGuard.current.capture();
        const isCurrent = () => workflowGuard.current.isCurrent(scope);
        try {
            const reconciledFields = reconcileDependentDraft(dynamicFields, fields);
            const dynamicValues = Object.fromEntries(dynamicFields
                .filter(field => field.type !== 'link' && !isDependencyUnavailable(field, reconciledFields))
                .map(field => [field.id, reconciledFields[field.id]]));
            const input = {
                roomId: sourceRoomId,
                ...(sending ? { destinationRoomId: roomId } : {}),
                reservationId: numberReservation.id,
                ...(closeAfter ? { publishAndClose: true, closureSummary: fields.closureSummary.normalize('NFKC').trim() } : {}),
                subject: fields.customerName.trim() ? `פנייה עבור ${fields.customerName.trim()}` : fields.description.trim().slice(0, 200),
                description: fields.description.trim(),
                priority: priorityValues[fields.priority] || 'MEDIUM',
                fieldValues: {
                    ...dynamicValues,
                    customerId: fields.personalId.trim(),
                    customerName: fields.customerName.trim(),
                    phone: fields.phone.trim(),
                    treatment: fields.treatmentMode || ''
                }
            };
            const fingerprint=JSON.stringify({...input,reservationId:undefined});
            const retrying = creationAttempt.current?.fingerprint === fingerprint && creationAttempt.current.input;
            if (sending && !retrying) {
                if (!guidelinesVersion) {
                    const { settings } = await settingsRepository.loadForTicketCreation(sourceRoomId, roomId);
                    if (!isCurrent()) return null;
                    if (JSON.stringify([settings.fields, settings.general.incidentDescription])
                        !== JSON.stringify([settingsFields, generalSettings.incidentDescription])) {
                        const definitions = selectInquiryCreationFields(settings.fields);
                        const defaults = getInitialFields(definitions, settings.general);
                        setFields(current => reconcileDependentDraft(definitions, fieldsForDestination(defaults, definitions, {
                            fields: current, rooms: { [roomId]: current }, priorityEdited: priorityEdited.current
                        }, roomId)));
                        setConfiguration({ room: targetRoom, settings });
                        setSubmissionError('טופס חדר היעד עודכן. בדקו את השדות לפני השליחה.');
                        return null;
                    }
                    const guidelines = settings.submissionGuidelines;
                    if (guidelines?.items.length) {
                        setGuidelinesDialog({ guidelines, errors: guidelineFieldErrors(guidelines, {
                            ...input.fieldValues, description: input.description, priority: input.priority
                        }) });
                        return null;
                    }
                } else {
                    input.guidelinesVersion = guidelinesVersion;
                }
            } else if (sending && retrying.guidelinesVersion) {
                input.guidelinesVersion = retrying.guidelinesVersion;
            }
            setGuidelinesDialog(null);
            if (
                !sending && !retrying && generalSettings.duplicateWarning === 'פעילה'
                && fields.personalId.trim()
            ) {
                const duplicateResponse = await ticketsApi.list({
                    view: 'OPEN',
                    page: 1,
                    limit: 5,
                    roomId,
                    customerId: normalizePersonalNumberSearch(fields.personalId.trim()),
                    sortBy: 'updatedAt',
                    sortDirection: 'desc'
                });
                const duplicates = duplicateResponse.data?.items || [];
                if (!isCurrent()) return null;
                if (
                    duplicates.length > 0
                    && !await askDialog({ title: 'פניות פתוחות ללקוח', message: `קיימות ${duplicates.length} פניות פתוחות ללקוח זה בחדר. להמשיך וליצור פנייה נוספת?`, confirmLabel: 'יצירת פנייה נוספת' })
                ) {
                    setDraftNotice('יצירת הפנייה בוטלה בעקבות זיהוי כפילות');
                    return null;
                }
            }

            if (!isCurrent()) return null;
            if (creationAttempt.current?.fingerprint !== fingerprint) creationAttempt.current = { fingerprint, id: createClientMessageId() };
            const attempt = creationAttempt.current;
            if(attempt.input)input.reservationId=attempt.input.reservationId;
            input.clientRequestId=attempt.id;
            if(attempt.confirmation)input.assignmentConfirmation=attempt.confirmation;
            else if(!sending && !attempt.decided && assignmentEnabled && generalSettings.automaticAssignmentEnabled && managesCreationRoom && !assignedUsers.length){
                const choicePromise=new Promise(resolve=>{recommendationResolver.current=resolve;});
                await loadAssignmentRecommendation();
                const choice=await choicePromise;
                if(choice.cancel || !isCurrent())return null;
                attempt.decided=true;
                if(choice.token){input.assignmentConfirmation=choice.token;attempt.confirmation=choice.token;}
            }
            if (!isCurrent()) return null;
            attempt.input={...input};
            draftAutosaverRef.current.schedule(activeDraftKey, draftPayload());
            draftAutosaverRef.current.flush(activeDraftKey);
            const ticket = (await ticketsApi.create(input, { notifyOnError: false })).data;
            if (!isCurrent()) return ticket;
            if (!attempt.phoneWriteStarted) {
                attempt.phoneWriteStarted = true;
                const contactController = new AbortController();
                contactWrites.current.add(contactController);
                const unconfirmedPhone = () => {
                    if (isCurrent() && !contactController.signal.aborted) notifyError('הפנייה נשמרה. שמירת הטלפון בספר הטלפונים לא אושרה.');
                };
                const contactDeadline = setTimeout(() => {
                    unconfirmedPhone();
                    contactController.abort();
                    contactWrites.current.delete(contactController);
                }, 10000);
                void customerContactService.rememberPhone(input.fieldValues.customerId, input.fieldValues.phone, { signal: contactController.signal })
                    .then(result => { if (!result.saved) unconfirmedPhone(); }, unconfirmedPhone)
                    .finally(() => { clearTimeout(contactDeadline); contactWrites.current.delete(contactController); });
            }
            const pendingMessages = [...chatMessages];
            if (chatDraft.trim()) {
                if (attempt.lastChatDraft?.text !== chatDraft.trim()) {
                    attempt.lastChatDraft = { id: createClientMessageId(), text: chatDraft.trim() };
                }
                pendingMessages.push(attempt.lastChatDraft);
            }
            if (pendingMessages.length) {
                draftAutosaverRef.current.schedule(activeDraftKey, draftPayload());
                draftAutosaverRef.current.flush(activeDraftKey);
                const results = await Promise.allSettled(pendingMessages.map(message => ticketMessagesApi.createTicketMessage({
                    ticketId: ticket.id, clientMessageId: message.id, content: message.text
                })));
                if (results.some(result => result.status === 'rejected')) {
                    if (isCurrent()) notifyError('הפנייה נשמרה, אך שליחת ההודעות לא אושרה. הטיוטה נשמרה לניסיון נוסף.');
                    return null;
                }
            }
            if (!isCurrent()) return ticket;
            draftAutosaverRef.current.discard(activeDraftKey);
            await inquiryDraftRepository.clear(activeDraftKey);
            if (!isCurrent()) return ticket;
            draftMemory.current = { rooms: {}, attempts: {} };
            resetFormInputs(sending ? sourceSettings.current : configuration);
            setIsPublishConfirmOpen(false);
            const successTitle = closeAfter ? 'הפנייה פורסמה ונסגרה בהצלחה' : sending
                ? 'הפנייה נשלחה בהצלחה'
                : 'הפנייה נפתחה בהצלחה';

            notifySuccess(
                ticket?.ticketNumber ? `מספר פנייה: ${ticket.ticketNumber}` : '',
                { title: successTitle, duration: 5000 }
            );

            creationAttempt.current=null;
            setCreatedTicket(!sending && assignmentEnabled && !closeAfter ? {
                ...ticket, assignmentRoomId: roomId, assignmentRoomName: targetRoom?.name || currentRoomName, scope
            } : null);
            if (sending) setConfiguration(sourceSettings.current);
            setAssignedUsers([]);
            // Retain the created ticket for an explicit assignment click, while
            // leaving the freshly reset form ready for the next inquiry.
            setActiveTab('form');
            setNumberReservation(null);
            setReservationRevision((revision) => revision + 1);
            if (closeAfter) navigate('open_complaints');
            return ticket;
        } catch (error) {
            if (!isCurrent()) return null;
            if (!error?.applicationDenied && (error?.status === 409 || error?.statusCode === 409 || /STALE|DISABLED|FORBIDDEN/.test(error?.code || ''))) {
                creationAttempt.current = null;
            }
            if (error?.code === 'TICKET_NUMBER_RESERVATION_INVALID') {
                setNumberReservation(null);
                setReservationRevision(revision => revision + 1);
                draftAutosaverRef.current.schedule(activeDraftKey, { ...draftPayload(), creationAttempt: null });
                draftAutosaverRef.current.flush(activeDraftKey);
                setDraftNotice(error.message);
                setSubmissionError(error.message);
                return null;
            }
            setSubmissionError(inquirySubmissionError(error, 'לא ניתן לפרסם את הפנייה כעת.'));
            return null;
        } finally {
            publishingRef.current = false;
            setPublishing(false);
        }
    };

    const refreshAssignment = (id) => {
        if (id === createdTicket?.id && workflowGuard.current.isCurrent(createdTicket.scope)) setAssignmentRevision((revision) => revision + 1);
    };
    const initialLoading = initialState?.key !== initialKey;
    const initialLoadError = initialLoading ? null : initialState.error;
    const reloadInitialData = () => setLoadRevision((revision) => revision + 1);
    useEffect(() => {
        if (!initialLoadError && !numberReservationError) return;
        const recover = () => {
            if (initialLoadError) setLoadRevision(revision => revision + 1);
            else setReservationRevision(revision => revision + 1);
        };
        window.addEventListener('tamar:api-recovered', recover);
        return () => window.removeEventListener('tamar:api-recovered', recover);
    }, [initialLoadError, numberReservationError]);

    const openChat = () => setActiveTab('chat');
    const closeChat = () => setActiveTab('form');
    const openAssignment = () => assignmentEnabled && setActiveTab('assignment');
    const closeAssignment = (id = ticketId) => {
        if (id !== ticketId || (createdTicket && !workflowGuard.current.isCurrent(createdTicket.scope))) return;
        discardCreatedContext();
        setActiveTab('form');
    };

    return {
        sending,
        assignmentRecommendation,chooseRecommendedAssignment,loadAssignmentRecommendation,
        initialLoading,
        initialLoadError,
        reloadInitialData,
        activeTab,
        setActiveTab,
        openChat,
        closeChat,
        openAssignment,
        closeAssignment,
        inquiryId,
        inquiryNumber,
        numberReservationError,
        ticketId,
        assignmentRoomId: createdTicket?.assignmentRoomId || roomId,
        assignmentRoomName: createdTicket?.assignmentRoomName || targetRoom?.name || currentRoomName,
        currentUser,
        currentRoomName,
        fields,
        treatmentRequiredForClosure,
        treatmentFieldForClosure,
        dynamicFields,
        creationLayout: configuration?.settings.inquiryCreationLayout,
        setField,
        destination: {
            room: targetRoom,
            environment: selectedEnvironment,
            subEnvironment: selectedSubEnvironment
        },
        pendingTarget,
        returningToCurrent: pendingTarget?.id === sourceRoomId,
        targetError: destinationUnavailable ? 'חדר היעד אינו זמין עוד לבחירה.' : targetError,
        targetBlocked,
        openDestination,
        closeDestination,
        returnToCurrentRoom: () => changeDestination(activeRoom),
        destinationSelection: {
            loading: catalogLoading,
            error: catalogError,
            environments,
            selectedEnvironment: selectionEnvironment,
            selectedSubEnvironment: selectionSubEnvironment,
            selectedRoom: selectedDestination,
            setEnvironmentId: setSelectionEnvironment,
            setSubEnvironmentId: setSelectionSubEnvironment,
            setRoomId: id => setSelection(selectionSubEnvironment?.rooms.find(room => room.id === id) || selection),
            confirm: () => changeDestination(selectedDestination)
        },
        requiredDone,
        requiredTotal: requiredKeys.length,
        templates: pendingTarget ? [] : templates,
        isTemplateOpen,
        setIsTemplateOpen,
        selectTemplate,
        isHistoryOpen,
        setIsHistoryOpen,
        openCustomerInquiries,
        historyStatus,
        historyError,
        refreshHistory: () => setHistoryRevision((revision) => revision + 1),
        isShortcutsOpen,
        setIsShortcutsOpen,
        isPublishConfirmOpen,
        setIsPublishConfirmOpen,
        isClearConfirmOpen,
        setIsClearConfirmOpen,
        resetFormContent,
        publishInquiry,
        publishing,
        draftNotice,
        submissionError,
        guidelinesDialog,
        closeGuidelines: () => setGuidelinesDialog(null),
        draftKey,
        assignmentEnabled,
        assignmentReady,
        assignedUsers,
        assignedUsersSummary,
        refreshAssignment,
        generalSettings,
        incidentDescriptionSettings,
        chatDraft,
        setChatDraft: (value) => {
            if (createdTicket || publishingRef.current) discardCreatedContext();
            setChatDraft(value);
        },
        chatMessages,
        sendChatMessage
    };
}
