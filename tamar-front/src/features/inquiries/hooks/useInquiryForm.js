import {firstTypedFieldError} from '../domain/typedFieldValues.js';
import { pruneDependentValues } from '../domain/fieldDependencies.js';
import { createInquiryWorkflowGuard, customerHistoryItem, historyLoadError } from '../domain/inquiryWorkflow.js';
import { requiredInquiryFieldIds, reconcileDependentDraft } from '../domain/dependentRequiredness.js';
import { normalizePersonalNumberSearch } from '../../../utils/personalNumberSearch.js';
import { closureSummaryError } from '../../tickets/domain/closureSummary.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSessionStore } from '../../../store/session.store.js';
import { defaultIncidentDescriptionSettings, defaultIncidentDescriptionTemplates, isCanonicalIncidentDescriptionField } from '../../settings/constants/settingsDefaults.js';
import { settingsRepository } from '../../settings/services/settingsRepository.js';
import { isRetiredSystemField, removeRetiredInquiryDraftValues } from '../../settings/utils/retiredSystemFields.js';
import { ticketMessagesApi } from '../../tickets/chat/api/ticketMessagesApi.js';
import { ticketsApi } from '../../tickets/api/ticketsApi.js';
import { buildInquiryDraftKey, inquiryDraftRepository } from '../services/inquiryDraftRepository.js';
import { createDraftAutosaver } from '../services/draftAutosaver.js';
import { restoreInquiryDraftValues } from '../domain/inquiryDraftValues.js';
import { personalAssignmentService } from '../../tickets/services/personalAssignmentService.js';
import { notifyError, notifySuccess } from '../../notifications/notificationBus.js';

const baseInitialFields = {
    personalId: '',
    customerName: '',
    closureSummary: '',
    phone: '',
    priority: 'נמוכה-3',
    description: '',
    treatmentMode: '',
    location: ''
};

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

const handledSettingsFieldIds = new Set([
    'priority', 'customerId', 'customerEmail', 'treatment', 'description', 'phone', 'status',
    'openDate', 'closingDate'
]);

const isNewInquiryVisibleField = (field) => (
    field?.active !== false &&
    field?.visible !== false &&
    field?.showInNewInquiry !== false &&
    !handledSettingsFieldIds.has(field.id) &&
    !isRetiredSystemField(field)
);

const buildEnvironmentOptions = (hierarchy) => hierarchy.environments.map((environment) => ({
    ...environment,
    subEnvironments: hierarchy.subEnvironments
        .filter((subEnvironment) => subEnvironment.environmentId === environment.id)
        .map((subEnvironment) => ({
            ...subEnvironment,
            rooms: hierarchy.rooms.filter((room) => room.subEnvironmentId === subEnvironment.id)
        }))
}));

const getCanonicalIncidentDescriptionField = (settingsFields) => settingsFields.find((field) => isCanonicalIncidentDescriptionField(field) || field.id === 'description');

const normalizeIncidentDescriptionSettings = (generalSettings, settingsFields) => {
    const canonicalField = getCanonicalIncidentDescriptionField(settingsFields);

    return {
        ...defaultIncidentDescriptionSettings,
        ...(canonicalField ? {
            label: canonicalField.name || defaultIncidentDescriptionSettings.label,
            placeholder: canonicalField.placeholder || defaultIncidentDescriptionSettings.placeholder,
            required: canonicalField.required ?? defaultIncidentDescriptionSettings.required
        } : {}),
        ...(generalSettings?.incidentDescription || {}),
        label: String(generalSettings?.incidentDescription?.label || canonicalField?.name || defaultIncidentDescriptionSettings.label).trim() || defaultIncidentDescriptionSettings.label,
        placeholder: String(generalSettings?.incidentDescription?.placeholder || canonicalField?.placeholder || defaultIncidentDescriptionSettings.placeholder).trim() || defaultIncidentDescriptionSettings.placeholder,
        helpText: String(generalSettings?.incidentDescription?.helpText || '').trim(),
        required: generalSettings?.incidentDescription?.required ?? canonicalField?.required ?? defaultIncidentDescriptionSettings.required
    };
};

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
        values[field.id] = field.type === 'checkboxes' ? [] : '';
    });
    return values;
};

const createClientMessageId = () => {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    throw new Error('הדפדפן אינו תומך ביצירת מזהה הודעה מאובטח.');
};

export function useInquiryForm() {
    const memberships=useSessionStore(state=>state.memberships);
    const globalAdministration=useSessionStore(state=>state.capabilities.globalAdministration);
    const [assignmentRecommendation,setAssignmentRecommendation]=useState(null);
    const recommendationResolver=useRef(null);
    const creationAttempt=useRef(null);
    const chooseRecommendedAssignment=useMemo(()=>choice=>{recommendationResolver.current?.(choice);recommendationResolver.current=null;setAssignmentRecommendation(null);},[]);
    const currentUser = useSessionStore((state) => state.currentUser);
    const sessionEnvironment = useSessionStore((state) => state.selectedEnvironment);
    const sessionRoom = useSessionStore((state) => state.selectedRoom);
    const hierarchy = useSessionStore((state) => state.organizationHierarchy);
    const navigate = useSessionStore((state) => state.navigate);
    const environments = useMemo(() => buildEnvironmentOptions(hierarchy), [hierarchy]);

    const [activeTab, setActiveTab] = useState('form');
    const [settingsFields, setSettingsFields] = useState([]);
    const [generalSettings, setGeneralSettings] = useState({});
    const dynamicFields = useMemo(() => settingsFields.filter(isNewInquiryVisibleField), [settingsFields]);
    const treatmentFieldForClosure = settingsFields.find(field => field.id === 'treatment' && field.active !== false && field.visible !== false);
    const treatmentRequiredForClosure = Boolean(treatmentFieldForClosure?.required);
    const incidentDescriptionSettings = useMemo(() => normalizeIncidentDescriptionSettings(generalSettings, settingsFields), [generalSettings, settingsFields]);
    const templates = useMemo(() => normalizeTemplates(generalSettings), [generalSettings]);
    const dynamicFieldKey = useMemo(() => dynamicFields.map((field) => `${field.id}:${field.type}:${field.required ? '1' : '0'}:${field.parentId || ''}:${(field.options || []).join(',')}`).join('|'), [dynamicFields]);
    const [fields, setFields] = useState(() => getInitialFields([], {}));
    const [environmentId, setEnvironmentIdState] = useState(sessionEnvironment?.id || '');
    const [subEnvironmentId, setSubEnvironmentIdState] = useState(sessionRoom?.subEnvironmentId || '');
    const [roomId, setRoomIdState] = useState(sessionRoom?.id || '');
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
    const [settingsLoaded, setSettingsLoaded] = useState(false);
    const [settingsLoadError, setSettingsLoadError] = useState(null);
    const [draftLoaded, setDraftLoaded] = useState(false);
    const [draftLoadError, setDraftLoadError] = useState(null);
    const [loadRevision, setLoadRevision] = useState(0);
    const [reservationRevision, setReservationRevision] = useState(0);
    const [assignmentRevision, setAssignmentRevision] = useState(0);
    const [assignedUsers, setAssignedUsers] = useState([]);
    const [chatDraft, setChatDraft] = useState('');
    const [chatMessages, setChatMessages] = useState([]);
    const [publishing, setPublishing] = useState(false);
    const publishingRef = useRef(false);
    const workflowGuard = useRef(createInquiryWorkflowGuard());
    const draftReadyRef = useRef(false);
    const draftAutosaverRef = useRef(null);
    if (!draftAutosaverRef.current) {
        draftAutosaverRef.current = createDraftAutosaver((key, payload, updatedAt) => {
            inquiryDraftRepository.saveSync(key, payload, updatedAt);
        });
    }

    useEffect(() => {
        const canonicalRoom = hierarchy.rooms.find((room) => room.id === roomId)
            || hierarchy.rooms.find((room) => room.id === sessionRoom?.id)
            || hierarchy.rooms[0];
        if (!canonicalRoom) return;
        setRoomIdState(canonicalRoom.id);
        setSubEnvironmentIdState(canonicalRoom.subEnvironmentId);
        setEnvironmentIdState(canonicalRoom.environmentId);
    }, [hierarchy.rooms, roomId, sessionRoom?.id]);

    const selectedEnvironment = environments.find((item) => item.id === environmentId) || null;
    const selectedSubEnvironment = selectedEnvironment?.subEnvironments.find((item) => item.id === subEnvironmentId) || null;
    const selectedRoom = selectedSubEnvironment?.rooms.find((item) => item.id === roomId) || null;
    const currentRoomName = selectedRoom?.name || sessionRoom?.name || '';
    const ticketId = createdTicket?.id || '';
    const inquiryNumber = numberReservation?.ticketNumber || null;
    const inquiryId = inquiryNumber || 'מקצה מספר...';
    const assignmentEnabled = generalSettings.userAssignmentEnabled !== false;
    const managesCreationRoom=globalAdministration || memberships.some(m=>m.isActive!==false && (
        (m.role==='SUPER_ADMIN' && m.systemId===selectedRoom?.systemId) ||
        (m.role==='ENVIRONMENT_ADMIN' && m.environmentId===selectedRoom?.environmentId) ||
        (m.role==='SYSTEM_ADMIN' && m.subEnvironmentId===selectedRoom?.subEnvironmentId) ||
        (m.role==='ROOM_MANAGER' && m.roomId===roomId)
    ));
    const loadAssignmentRecommendation=async()=>{
        const resolver = recommendationResolver.current;
        const scope = workflowGuard.current.capture();
        setAssignmentRecommendation({loading:true});
        try { const response=await ticketsApi.recommendAssignment(roomId);if(resolver && recommendationResolver.current === resolver && workflowGuard.current.isCurrent(scope))setAssignmentRecommendation(response.data); }
        catch(error){if(resolver && recommendationResolver.current === resolver && workflowGuard.current.isCurrent(scope))setAssignmentRecommendation({error:error?.message||'לא ניתן לקבל המלצה כעת. ניתן לנסות שוב או לפרסם ללא שיוך.'});}
    };
    useEffect(()=>()=>{recommendationResolver.current?.({cancel:true});recommendationResolver.current=null;},[roomId]);
    useEffect(()=>{setAssignmentRecommendation(null);creationAttempt.current=null;},[roomId]);
    const assignmentReady = Boolean(ticketId);
    const currentUserId = String(currentUser?.id || 'anonymous');

    useEffect(() => {
        if (!roomId) return undefined;
        let alive = true;
        setSettingsLoaded(false);
        setSettingsLoadError(null);
        settingsRepository.load(roomId).then((result) => {
            if (!alive) return;
            setSettingsFields(result.settings.fields || []);
            setGeneralSettings(result.settings.general || {});
            setSettingsLoaded(true);
        }).catch((error) => {
            if (!alive) return;
            setSettingsLoadError(error);
        });
        return () => {
            alive = false;
        };
    }, [loadRevision, roomId]);

    useEffect(() => {
        if (!roomId) {
            setNumberReservation(null);
            setNumberReservationError('');
            return undefined;
        }

        const controller = new AbortController();
        setNumberReservation(null);
        setNumberReservationError('');

        ticketsApi.reserveNumber(roomId, { signal: controller.signal })
            .then((response) => { if (!controller.signal.aborted) setNumberReservation(response.data || null); })
            .catch((error) => {
                if (error?.name === 'AbortError') return;
                setNumberReservationError('לא ניתן להקצות מספר פנייה ייחודי');
            });

        return () => controller.abort();
    }, [loadRevision, reservationRevision, roomId]);

    const draftKey = useMemo(() => buildInquiryDraftKey({
        userId: currentUserId,
        environmentId,
        subEnvironmentId,
        roomId
    }), [currentUserId, environmentId, roomId, subEnvironmentId]);
    workflowGuard.current.enter(draftKey);

    useEffect(() => {
        setCreatedTicket(null);
        setAssignedUsers([]);
        setActiveTab('form');
        setIsHistoryOpen(false);
        setIsTemplateOpen(false);
        return () => workflowGuard.current.invalidate();
    }, [draftKey]);

    useEffect(() => {
        const saver = draftAutosaverRef.current;
        const flush = () => saver.flush(draftKey);
        window.addEventListener('pagehide', flush);
        return () => {
            window.removeEventListener('pagehide', flush);
            flush();
        };
    }, [draftKey]);

    useEffect(() => {
        if (!settingsLoaded || !roomId) return undefined;
        let alive = true;
        draftReadyRef.current = false;
        setDraftLoaded(false);
        setDraftLoadError(null);
        const defaults = getInitialFields(dynamicFields, generalSettings);

        inquiryDraftRepository.load(draftKey).then((draft) => {
            if (!alive) return;
            creationAttempt.current=draft?.payload?.creationAttempt || null;
            if (draft?.payload?.fields) {
                setFields(reconcileDependentDraft(dynamicFields, restoreInquiryDraftValues(defaults, removeRetiredInquiryDraftValues(draft.payload.fields))));
                setChatDraft(draft.payload.chatDraft || '');
                setChatMessages(Array.isArray(draft.payload.chatMessages) ? draft.payload.chatMessages : []);
                setDraftNotice('טיוטה שוחזרה');
            } else {
                setFields(defaults);
                setChatDraft('');
                setChatMessages([]);
                setDraftNotice('');
            }
            draftReadyRef.current = true;
            setDraftLoaded(true);
        }).catch((error) => {
            if (!alive) return;
            setDraftLoadError(error);
        });

        return () => {
            alive = false;
        };
    }, [draftKey, dynamicFieldKey, generalSettings.defaultPriority, loadRevision, roomId, settingsLoaded]);

    useEffect(() => {
        if (!isHistoryOpen || !fields.personalId.trim()) {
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

    useEffect(() => {
        if (!draftReadyRef.current) return;
        draftAutosaverRef.current.schedule(draftKey, {
            context: { userId: currentUserId, environmentId, subEnvironmentId, roomId },
            fields,
            chatDraft,
            chatMessages,
            creationAttempt:creationAttempt.current
        }, () => setDraftNotice('שגיאה בשמירת טיוטה'));
    }, [chatDraft, chatMessages, currentUserId, draftKey, environmentId, fields, roomId, subEnvironmentId]);

    const requiredKeys = useMemo(() => {
        const keys = ['personalId', 'customerName', 'phone', 'priority'];
        if (incidentDescriptionSettings.required) keys.splice(4, 0, 'description');
        keys.push(...requiredInquiryFieldIds(dynamicFields, fields));
        return keys;
    }, [dynamicFields, fields, incidentDescriptionSettings.required]);

    const requiredDone = useMemo(() => requiredKeys.filter((key) => {
        const value = fields[key];
        return Array.isArray(value) ? value.length > 0 : String(value ?? '').trim();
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
        if (createdTicket || publishingRef.current) discardCreatedContext();
        setFields(current => pruneDependentValues(dynamicFields, { ...current, [name]: value }, name));
    };

    const setEnvironmentId = (nextEnvironmentId) => {
        const nextEnvironment = environments.find((item) => item.id === nextEnvironmentId);
        if (!nextEnvironment) return;
        discardCreatedContext();
        const nextSubEnvironment = nextEnvironment.subEnvironments[0] || null;
        setEnvironmentIdState(nextEnvironment.id);
        setSubEnvironmentIdState(nextSubEnvironment?.id || '');
        setRoomIdState(nextSubEnvironment?.rooms[0]?.id || '');
    };

    const setSubEnvironmentId = (nextSubEnvironmentId) => {
        const nextSubEnvironment = selectedEnvironment?.subEnvironments.find((item) => item.id === nextSubEnvironmentId);
        if (!nextSubEnvironment) return;
        discardCreatedContext();
        setSubEnvironmentIdState(nextSubEnvironment.id);
        setRoomIdState(nextSubEnvironment.rooms[0]?.id || '');
    };

    const setRoomId = (nextRoomId) => {
        if (nextRoomId === roomId) return;
        discardCreatedContext();
        setRoomIdState(nextRoomId);
    };

    const selectTemplate = (template) => {
        const templateText = typeof template === 'string' ? template : template?.content;
        if (!templateText) return;
        setField('description', fields.description ? `${fields.description}\n${templateText}` : templateText);
        setIsTemplateOpen(false);
    };

    const sendChatMessage = () => {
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

    const resetFormInputs = () => {
        setFields(getInitialFields(dynamicFields, generalSettings));
        setChatDraft('');
        setChatMessages([]);
        setDraftNotice('');
        setIsClearConfirmOpen(false);
    };

    const resetFormContent = async () => {
        if (publishingRef.current) return;
        discardCreatedContext();
        const scope = workflowGuard.current.capture();
        creationAttempt.current = null;
        draftAutosaverRef.current.discard(draftKey);
        await inquiryDraftRepository.clear(draftKey);
        if (workflowGuard.current.isCurrent(scope)) {
            resetFormInputs();
            setActiveTab('form');
        }
    };

    const publishInquiry = async ({closeAfter = false} = {}) => {
        if (publishingRef.current) return null;
        if (!roomId || requiredDone < requiredKeys.length) {
            setDraftNotice('יש להשלים את כל שדות החובה לפני הפרסום');
            notifyError('יש להשלים את כל שדות החובה לפני הפרסום');
            return null;
        }
        const typedError = firstTypedFieldError(dynamicFields, fields);
        if (typedError) {setDraftNotice(typedError);notifyError(typedError);return null;}
        const summaryError = closeAfter ? closureSummaryError(fields.closureSummary) : '';
        if (summaryError) {
            setDraftNotice(summaryError);
            notifyError(summaryError);
            return null;
        }
        if (closeAfter && treatmentRequiredForClosure && !fields.treatmentMode.trim()) {
            const treatmentError = 'יש למלא אופן טיפול בפנייה לפני פרסום וסגירה.';
            setDraftNotice(treatmentError);
            notifyError(treatmentError);
            return null;
        }
        if (closeAfter && fields.treatmentMode && treatmentFieldForClosure?.type === 'select' && treatmentFieldForClosure.options?.length && !treatmentFieldForClosure.options.includes(fields.treatmentMode)) {
            const treatmentError = 'יש לבחור אופן טיפול תקין לפני פרסום וסגירה.';
            setDraftNotice(treatmentError);
            notifyError(treatmentError);
            return null;
        }
        if (!numberReservation?.id) {
            setDraftNotice(numberReservationError || 'ממתין להקצאת מספר פנייה ייחודי');
            notifyError(numberReservationError || 'ממתין להקצאת מספר פנייה ייחודי');
            return null;
        }
        publishingRef.current = true;
        setPublishing(true);
        const scope = workflowGuard.current.capture();
        const isCurrent = () => workflowGuard.current.isCurrent(scope);
try {
    if (
        generalSettings.duplicateWarning === 'פעילה'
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
            && !window.confirm(
                `קיימות ${duplicates.length} פניות פתוחות ללקוח זה בחדר. להמשיך וליצור פנייה נוספת?`
            )
        ) {
            setDraftNotice('יצירת הפנייה בוטלה בעקבות זיהוי כפילות');
            return null;
        }
    }

    const reconciledFields = reconcileDependentDraft(dynamicFields, fields);
    const dynamicValues = Object.fromEntries(dynamicFields.map((field) => [field.id, reconciledFields[field.id] ?? '']));
    const input = {
                roomId,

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
            if(!creationAttempt.current || creationAttempt.current.fingerprint!==fingerprint) creationAttempt.current={fingerprint,id:createClientMessageId()};
            const attempt = creationAttempt.current;
            if(attempt.input)input.reservationId=attempt.input.reservationId;
            input.clientRequestId=attempt.id;
            if(attempt.confirmation)input.assignmentConfirmation=attempt.confirmation;
            else if(!attempt.decided && assignmentEnabled && generalSettings.automaticAssignmentEnabled && managesCreationRoom && !assignedUsers.length){
                const choicePromise=new Promise(resolve=>{recommendationResolver.current=resolve;});
                await loadAssignmentRecommendation();
                const choice=await choicePromise;
                if(choice.cancel || !isCurrent())return null;
                attempt.decided=true;
                if(choice.token){input.assignmentConfirmation=choice.token;attempt.confirmation=choice.token;}
            }
            if (!isCurrent()) return null;
            attempt.input={...input};
            draftAutosaverRef.current.schedule(draftKey,{context:{userId:currentUserId,environmentId,subEnvironmentId,roomId},fields,chatDraft,chatMessages,creationAttempt:creationAttempt.current});
            draftAutosaverRef.current.flush(draftKey);
            const response=await ticketsApi.create(input);
            const ticket = response.data;
            const pendingMessages = [...chatMessages];
            if (chatDraft.trim()) {
                pendingMessages.push({ id: createClientMessageId(), text: chatDraft.trim() });
            }
            await Promise.allSettled(pendingMessages.map((message) => ticketMessagesApi.createTicketMessage({
                ticketId: ticket.id,
                clientMessageId: message.id,
                content: message.text
            })));
            if (!isCurrent()) return ticket;
            draftAutosaverRef.current.discard(draftKey);
        await inquiryDraftRepository.clear(draftKey);
            if (!isCurrent()) return ticket;
            resetFormInputs();
            setIsPublishConfirmOpen(false);
            const sentToAnotherRoom = Boolean(sessionRoom?.id)
                && String(roomId) !== String(sessionRoom.id);
            const successTitle = closeAfter ? 'הפנייה פורסמה ונסגרה בהצלחה' : sentToAnotherRoom
                ? 'הפנייה נשלחה בהצלחה'
                : 'הפנייה נפתחה בהצלחה';

            notifySuccess(
                ticket?.ticketNumber ? `מספר פנייה: ${ticket.ticketNumber}` : '',
                { title: successTitle, duration: 5000 }
            );

            creationAttempt.current=null;
            setCreatedTicket(assignmentEnabled && !closeAfter ? {
                ...ticket, assignmentRoomId: roomId, assignmentRoomName: currentRoomName, scope
            } : null);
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
            if(error?.status===409 || error?.statusCode===409 || /STALE|DISABLED|FORBIDDEN/.test(error?.code||''))creationAttempt.current=null;
            setDraftNotice(error?.message || 'לא ניתן לפרסם את הפנייה כעת');
            notifyError(error?.message || 'לא ניתן לפרסם את הפנייה כעת');
            return null;
        } finally {
            publishingRef.current = false;
            setPublishing(false);
        }
    };

    const refreshAssignment = (id) => {
        if (id === createdTicket?.id && workflowGuard.current.isCurrent(createdTicket.scope)) setAssignmentRevision((revision) => revision + 1);
    };
    const initialLoading = !roomId || !settingsLoaded || !draftLoaded;
    const initialLoadError = settingsLoadError || draftLoadError;
    const reloadInitialData = () => setLoadRevision((revision) => revision + 1);

    const openChat = () => setActiveTab('chat');
    const closeChat = () => setActiveTab('form');
    const openAssignment = () => assignmentEnabled && setActiveTab('assignment');
    const closeAssignment = (id = ticketId) => {
        if (id !== ticketId || (createdTicket && !workflowGuard.current.isCurrent(createdTicket.scope))) return;
        discardCreatedContext();
        setActiveTab('form');
    };

    return {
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
        assignmentRoomName: createdTicket?.assignmentRoomName || currentRoomName,
        currentUser,
        currentRoomName,
        fields,
        treatmentRequiredForClosure,
        treatmentFieldForClosure,
        dynamicFields,
        setField,
        environments,
        selectedEnvironment,
        selectedSubEnvironment,
        selectedRoom,
        environmentId,
        setEnvironmentId,
        subEnvironmentId,
        setSubEnvironmentId,
        roomId,
        setRoomId,
        requiredDone,
        requiredTotal: requiredKeys.length,
        optionalTotal: dynamicFields.length + 3,
        templates,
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
