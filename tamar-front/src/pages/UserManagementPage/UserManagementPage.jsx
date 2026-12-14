import useAppDialog from '../../components/common/useAppDialog.js';
import useLocalFormDraft from '../../features/drafts/useLocalFormDraft.js';
import DraftRecoveryNotice from '../../features/drafts/DraftRecoveryNotice.jsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import CustomerContactLookup from '../../components/ui/CustomerContactLookup.jsx';
import './userManagementContrast.css';
import Icon from '../../components/common/Icon.jsx';
import useDialogFocus from '../../components/common/useDialogFocus.js';
import { useUserManagement } from '../../features/users/hooks/useUserManagement.js';
import { useUserManagementCapabilities } from '../../features/users/hooks/useUserManagementCapabilities.js';
import { ROLE_KEYS, roleLabels } from '../../features/users/constants/userRoles.js';
import { useSessionStore } from '../../store/session.store.js';
import { personalNumberHint, validateRoomMembership, validateUserCreation } from '../../features/users/services/userCreationValidation.js';
import { notifySuccess } from '../../features/notifications/notificationBus.js';
import DeleteUserDialog from './DeleteUserDialog.jsx';
import { registerSettingsNavigationGuard } from '../../features/settings/services/settingsNavigationGuard.js';

const SYSTEM_ROLE_GUIDE = [
    {
        id: ROLE_KEYS.ENVIRONMENT_ADMIN,
        label: roleLabels[ROLE_KEYS.ENVIRONMENT_ADMIN],
        summary: 'ניהול מלא של סביבה אחת, כולל תתי־הסביבות והחדרים שלה.',
        scope: 'סביבה אחת וכל תתי־הסביבות והחדרים שבתוכה.',
        capabilities: [
            'יצירת תתי־סביבות וחדרים בתוך הסביבה.',
            'ניהול פניות, משתמשים והרשאות בכל חדרי הסביבה.',
            'ניהול הגדרות החדרים והצגת נתוני הדאשבורד בתחום הסביבה.',
            'אישור בקשות גישה לתפקידי חדר בתחום הסביבה.',
            'ללא גישה למרכז השליטה של מנהל־על וללא יצירת סביבות חדשות.'
        ]
    },
    {
        id: ROLE_KEYS.SYSTEM_ADMIN,
        label: roleLabels[ROLE_KEYS.SYSTEM_ADMIN],
        summary: 'ניהול ממוקד של תת־סביבה אחת וכל החדרים המשויכים אליה.',
        scope: 'תת־סביבה אחת וכל החדרים שבתוכה.',
        capabilities: [
            'ניהול תת־הסביבה והחדרים השייכים אליה.',
            'צפייה וניהול של הפניות והפעילות בכל חדרי תת־הסביבה.',
            'שיוך משתמשים לחדרים וניהול הרשאות בתחום המותר.',
            'ניהול הגדרות ושדות מערכת של החדרים בהתאם לסמכותו.',
            'צפייה בעומסים, SLA ויומן השינויים של תת־הסביבה.'
        ]
    },
    {
        id: ROLE_KEYS.ROOM_MANAGER,
        label: roleLabels[ROLE_KEYS.ROOM_MANAGER],
        summary: 'ניהול תפעולי מלא של חדר אחד או כמה חדרים שהוקצו למנהל.',
        scope: 'חדר אחד או מספר חדרים שהוקצו לו.',
        capabilities: [
            'ניהול הפניות הפתוחות, הסגורות והחיצוניות של החדר.',
            'פתיחה, עריכה, סגירה, שליחה, קבלה והחזרה של פניות.',
            'שיוך פניות למשתמשים ושיוך קטגוריות.',
            'ניהול משתמשי החדר והשיוכים שלהם בהתאם להרשאה.',
            'צפייה בעומס, SLA, פעילות והיסטוריית השינויים של החדר.'
        ]
    },
    {
        id: ROLE_KEYS.ROOM_USER,
        label: roleLabels[ROLE_KEYS.ROOM_USER],
        summary: 'משתמש רגיל בחדר הפועל בתוך התחום שהוגדר לו ללא סמכויות ניהול מערכת.',
        scope: 'החדרים שאליהם המשתמש משויך.',
        capabilities: [
            'צפייה בפניות של החדר ובפרטי הפנייה.',
            'פתיחת פניות ועדכון פניות בהתאם לפעולות המותרות.',
            'צפייה בפניות שהוקצו אליו ובפניות שפתח במשימות שלי.',
            'סגירת פניות בחדר בהתאם לכללי המערכת.',
            'צפייה בהיסטוריה, בקטגוריות ובפניות החיצוניות בחדר.'
        ]
    }
];

const SelectedScopeName = ({ options, value }) => {
    const name = options.find((option) => option.id === value)?.name;
    return name && <bdi aria-hidden="true" className="mt-1 block text-start text-[11px] font-bold text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">{name}</bdi>;
};

const scopeTypeLabel = (scope = {}) => ({
    SYSTEM: 'מערכת',
    ENVIRONMENT: 'סביבה',
    SUB_ENVIRONMENT: 'תת־סביבה',
    ROOM: 'חדר'
}[scope.scopeType] || 'תחום ארגוני');

const findScopeEntity = (entities, id) => id ? entities?.find((item) => item.id === id) : undefined;

const permissionLevels = (scope, options) => {
    switch (scope.scopeType) {
        case 'SYSTEM':
            return [['מערכת', findScopeEntity(options.systems, scope.systemId || scope.scopeId)]];
        case 'ENVIRONMENT':
            return [['סביבה', findScopeEntity(options.environments, scope.environmentId || scope.scopeId)]];
        case 'SUB_ENVIRONMENT':
        case 'ROOM': {
            const isRoom = scope.scopeType === 'ROOM';
            const room = isRoom ? findScopeEntity(options.rooms, scope.roomId || scope.scopeId) : undefined;
            const subId = scope.subEnvironmentId || (isRoom ? room?.subEnvironmentId : scope.scopeId);
            const sub = findScopeEntity(options.subEnvironments, subId);
            const env = findScopeEntity(options.environments, scope.environmentId || sub?.environmentId || room?.environmentId);
            const levels = [['סביבה', env], ['תת־סביבה', sub]];
            if (isRoom) levels.push(['חדר', room]);
            return levels;
        }
        default:
            return [['תחום ארגוני', undefined]];
    }
};

export const PermissionHierarchy = ({ scope, options = {} }) => {
    if (!scope) return 'לא הוגדר תחום';
    return (
        <span dir="rtl" className="permission-hierarchy grid min-w-0 gap-x-2 gap-y-2 text-right [grid-template-columns:repeat(auto-fit,minmax(min(100%,4.75rem),1fr))]">
            {permissionLevels(scope, options).map(([label, entity]) => (
                <span key={label} className="permission-hierarchy-pair flex min-w-0 flex-col items-start gap-0.5 text-start">
                    <span className="permission-hierarchy-badge block w-fit max-w-full rounded-md bg-[var(--color-primary-soft)] px-1.5 py-0.5 text-[10px] font-black leading-tight text-[var(--color-primary)]">{label}</span>
                    <bdi className="w-full pr-1.5 text-right text-[12px] font-bold text-[var(--color-text-primary)] [overflow-wrap:anywhere]">
                        {entity?.name?.trim() || 'שם לא זמין'}
                    </bdi>
                </span>
            ))}
        </span>
    );
};

const buildScope = (role, selection, options) => {
    const system = options.systems.find((item) => item.id === selection.systemId) || options.systems[0];
    const environment = options.environments.find((item) => item.id === selection.environmentId)
        || options.environments.find((item) => !system || item.systemId === system.id);
    const subEnvironment = options.subEnvironments.find((item) => item.id === selection.subEnvironmentId)
        || options.subEnvironments.find((item) => !environment || item.environmentId === environment.id);
    const room = options.rooms.find((item) => item.id === selection.roomId)
        || options.rooms.find((item) => !subEnvironment || item.subEnvironmentId === subEnvironment.id);
    if (role === ROLE_KEYS.SUPER_ADMIN && system) return { scopeType: 'SYSTEM', scopeId: system.id, systemId: system.id };
    if (role === ROLE_KEYS.ENVIRONMENT_ADMIN && environment) {
        return {
            scopeType: 'ENVIRONMENT',
            scopeId: environment.id,
            systemId: environment.systemId,
            environmentId: environment.id
        };
    }
    if (role === ROLE_KEYS.SYSTEM_ADMIN && subEnvironment) {

        return { scopeType: 'SUB_ENVIRONMENT', scopeId: subEnvironment.id, systemId: subEnvironment.systemId, environmentId: subEnvironment.environmentId, subEnvironmentId: subEnvironment.id };
    }
    if ([ROLE_KEYS.ROOM_MANAGER, ROLE_KEYS.ROOM_USER].includes(role) && room) {
        return { scopeType: 'ROOM', scopeId: room.id, systemId: room.systemId, environmentId: room.environmentId, subEnvironmentId: room.subEnvironmentId, roomId: room.id };
    }
    return null;
};

const RoleScopeForm = ({
    role,
    setRole,
    scope,
    setScope,
    roleOptions,
    organizationOptions,
    compact = false
}) => {
    const systems = organizationOptions.systems || [];
    const allEnvironments = organizationOptions.environments || [];
    const allSubEnvironments = organizationOptions.subEnvironments || [];
    const allRooms = organizationOptions.rooms || [];
    const permissions = organizationOptions.permissions || {};
    const fieldLocks = permissions.fieldLocks || {};

    const system = systems.find((item) => item.id === scope.systemId)
        || systems[0];
    const environments = allEnvironments.filter(
        (item) => !system || item.systemId === system.id
    );
    const environment = environments.find(
        (item) => item.id === scope.environmentId
    ) || environments[0];
    const subEnvironments = allSubEnvironments.filter(
        (item) => !environment || item.environmentId === environment.id
    );
    const subEnvironment = subEnvironments.find(
        (item) => item.id === scope.subEnvironmentId
    ) || subEnvironments[0];
    const rooms = allRooms.filter(
        (item) => !subEnvironment
            || item.subEnvironmentId === subEnvironment.id
    );

    const selectClass = compact
        ? 'inquiry-input-surface h-10 w-full rounded-xl px-3 text-[12px] font-black disabled:cursor-not-allowed disabled:bg-[var(--color-surface-muted)] disabled:text-[var(--color-text-muted)] disabled:opacity-80'
        : 'h-10 w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] px-3 text-[12px] font-black disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-[var(--color-text-secondary)]';
    const fieldLabelClass = compact
        ? 'mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] font-black text-[var(--color-text-muted)]'
        : 'mb-1.5 flex items-center justify-between gap-2 text-[11px] font-black text-[var(--color-text-secondary)]';

    const selectedRoleLabel = roleOptions.find(
        (item) => item.id === role
    )?.label || 'לא נבחרה הרשאה';
    const previewScope = buildScope(role, scope, organizationOptions);

    const isLocked = (field, visibleCount) => (
        Boolean(fieldLocks[field])
        || visibleCount <= 1
    );

    const roleLocked = isLocked('role', roleOptions.length);
    const systemLocked = isLocked('system', systems.length);
    const environmentLocked = isLocked('environment', environments.length);
    const subEnvironmentLocked = isLocked(
        'subEnvironment',
        subEnvironments.length
    );
    const roomLocked = isLocked('room', rooms.length);

    const LockLabel = ({ locked }) => locked ? (
        <span className="rounded-md bg-[var(--color-surface-muted)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--color-text-muted)]">
            נעול לפי הרשאה
        </span>
    ) : null;

    return (
        <div>
            <div className={`mb-3 rounded-xl border px-3 py-2 ${compact
                ? 'border-[var(--color-border)] bg-[var(--color-surface-muted)]/45'
                : 'border-[var(--color-border-strong)] bg-[var(--color-surface-muted)]'}`}>
                <p className={`${compact
                    ? 'text-[var(--color-text-secondary)]'
                    : 'text-[var(--color-text-secondary)]'} text-[11px] font-bold leading-5`}>
                    <span className="font-black">רמת הרשאה:</span>{' '}
                    {selectedRoleLabel}
                    <span className="mx-2 text-[var(--color-text-muted)]">
                        ·
                    </span>
                    <span className="font-black">סוג תחום:</span>{' '}
                    {scopeTypeLabel(previewScope || {})}
                </p>
                <p className={`${compact
                    ? 'text-[var(--color-text-muted)]'
                    : 'text-[var(--color-text-secondary)]'} mt-0.5 text-[10px] font-bold`}>
                    האפשרויות מגיעות מהשרת ומוגבלות לתחום הסמכות של המנהל המחובר. שדות עם אפשרות חוקית אחת בלבד נעולים ומציגים את הערך המותר.
                </p>
            </div>

            <div className={`grid gap-3 ${compact
                ? 'md:grid-cols-2'
                : 'md:grid-cols-2 xl:grid-cols-5'}`}>
                <label className="min-w-0">
                    <span className={fieldLabelClass}>
                        <span>רמת הרשאה</span>
                        <LockLabel locked={roleLocked} />
                    </span>
                    <select
                        value={role}
                        disabled={roleLocked}
                        onChange={(event) => setRole(event.target.value)}
                        className={selectClass}
                    >
                        {roleOptions.map((item) => (
                            <option key={item.id} value={item.id}>
                                {item.label}
                            </option>
                        ))}
                    </select>
                </label>

                <label className="min-w-0">
                    <span className={fieldLabelClass}>
                        <span>מערכת</span>
                        <LockLabel locked={systemLocked} />
                    </span>
                    <select
                        value={scope.systemId || system?.id || ''}
                        disabled={systemLocked}
                        onChange={(event) => setScope({
                            systemId: event.target.value
                        })}
                        className={selectClass}
                    >
                        {systems.map((item) => (
                            <option key={item.id} value={item.id}>
                                {item.name}
                            </option>
                        ))}
                    </select>
                </label>

                {role !== ROLE_KEYS.SUPER_ADMIN && (
                    <label className="min-w-0">
                        <span className={fieldLabelClass}>
                            <span>סביבה</span>
                            <LockLabel locked={environmentLocked} />
                        </span>
                        <select
                            value={
                                scope.environmentId
                                || environment?.id
                                || ''
                            }
                            disabled={environmentLocked}
                            onChange={(event) => setScope({
                                systemId: system?.id,
                                environmentId: event.target.value
                            })}
                            className={selectClass}
                        >
                            {environments.map((item) => (
                                <option key={item.id} value={item.id} dir="auto">
                                    {item.name}
                                </option>
                            ))}
                        </select>
                        {compact && <SelectedScopeName options={environments} value={scope.environmentId || environment?.id} />}
                    </label>
                )}

                {![ROLE_KEYS.SUPER_ADMIN, ROLE_KEYS.ENVIRONMENT_ADMIN]
                    .includes(role) && (
                    <label className="min-w-0">
                        <span className={fieldLabelClass}>
                            <span>תת־סביבה</span>
                            <LockLabel locked={subEnvironmentLocked} />
                        </span>
                        <select
                            value={
                                scope.subEnvironmentId
                                || subEnvironment?.id
                                || ''
                            }
                            disabled={subEnvironmentLocked}
                            onChange={(event) => setScope({
                                ...scope,
                                systemId: system?.id,
                                environmentId: environment?.id,
                                subEnvironmentId: event.target.value
                            })}
                            className={selectClass}
                        >
                            {subEnvironments.map((item) => (
                                <option key={item.id} value={item.id} dir="auto">
                                    {item.name}
                                </option>
                            ))}
                        </select>
                        {compact && <SelectedScopeName options={subEnvironments} value={scope.subEnvironmentId || subEnvironment?.id} />}
                    </label>
                )}

                {[ROLE_KEYS.ROOM_MANAGER, ROLE_KEYS.ROOM_USER]
                    .includes(role) && (
                    <label className="min-w-0">
                        <span className={fieldLabelClass}>
                            <span>חדר</span>
                            <LockLabel locked={roomLocked} />
                        </span>
                        <select
                            value={scope.roomId || rooms[0]?.id || ''}
                            disabled={roomLocked}
                            onChange={(event) => setScope({
                                ...scope,
                                systemId: system?.id,
                                environmentId: environment?.id,
                                subEnvironmentId: subEnvironment?.id,
                                roomId: event.target.value
                            })}
                            className={selectClass}
                        >
                            {rooms.map((item) => (
                                <option key={item.id} value={item.id} dir="auto">
                                    {item.name}
                                </option>
                            ))}
                        </select>
                        {compact && <SelectedScopeName options={rooms} value={scope.roomId || rooms[0]?.id} />}
                    </label>
                )}
            </div>
        </div>
    );
};

const PermissionsExplanationCard = ({ compact = false, expanded = false }) => {
    const [activeRoleIndex, setActiveRoleIndex] = useState(0);
    const visibleRoles = useMemo(
        () => SYSTEM_ROLE_GUIDE,
        []
    );

    const sectionTitleClass = compact
        ? 'text-[11px] text-[var(--color-text-muted)]'
        : 'text-[11px] text-[var(--color-text-secondary)]';
    const bodyTextClass = compact
        ? 'text-[12px] leading-5 text-[var(--color-text-secondary)]'
        : 'text-xs leading-[1.45rem] text-[var(--color-text-secondary)]';

    const activeRole = visibleRoles[activeRoleIndex] || visibleRoles[0];
    const totalRoles = visibleRoles.length;

    const goNext = () => {
        if (!totalRoles) return;
        setActiveRoleIndex((current) => (current + 1) % totalRoles);
    };

    const goPrevious = () => {
        if (!totalRoles) return;
        setActiveRoleIndex(
            (current) => (current - 1 + totalRoles) % totalRoles
        );
    };

    const handleKeyDown = (event) => {
        if (event.key === 'ArrowRight') {
            event.preventDefault();
            goNext();
        }

        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            goPrevious();
        }
    };

    return (
        <section
            className={compact
                ? 'rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-4 shadow-none'
                : 'rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-4 shadow-sm'}
            onKeyDown={handleKeyDown}
        >
            <div className="mb-3 flex items-center justify-between gap-3">
                <h2
                    className={`${compact
                        ? 'text-[16px] text-[var(--color-text-primary)]'
                        : 'text-base text-[var(--color-text-primary)]'} font-black`}
                >
                    הסבר הרשאות מערכת
                </h2>

                <div
                    className="flex items-center gap-1.5"
                    aria-label="בחירת סוג הרשאה"
                >
                    {visibleRoles.map((role, index) => (
                        <button
                            key={role.id}
                            type="button"
                            onClick={() => setActiveRoleIndex(index)}
                            className={`h-2.5 rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]/30 ${activeRoleIndex === index
                                    ? 'w-5 bg-[var(--color-primary)]'
                                    : 'w-2.5 bg-[var(--color-border-strong)] hover:bg-[var(--color-primary)]/45'
                                }`}
                            aria-label={`הצג הרשאה ${role.label}`}
                            aria-current={activeRoleIndex === index ? 'true' : undefined}
                        />
                    ))}
                </div>
            </div>

            {activeRole ? (
                <div
                    tabIndex={0}
                    aria-label="הסבר הרשאות מערכת לפי תפקידים"
                    className={`flex flex-col outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]/30 ${expanded
                            ? (compact ? 'min-h-[420px]' : 'min-h-[520px]')
                            : (compact ? 'min-h-[300px]' : 'min-h-[320px]')
                        }`}
                >
                    <article
                        key={activeRole.id}
                        className="permission-role-slide flex-1 py-3"
                    >
                        <header className="mb-2 flex items-center gap-3">
                            <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--color-primary)]"
                                aria-hidden="true"
                            />
                            <h3
                                className={`${compact
                                    ? 'text-[13px] text-[var(--color-text-primary)]'
                                    : 'text-sm text-[var(--color-text-primary)]'} font-black`}
                            >
                                {activeRole.label}
                            </h3>
                        </header>

                        <p className={`${bodyTextClass} mb-2 font-bold`}>
                            {activeRole.summary}
                        </p>

                        <div className="mb-3 rounded-xl bg-[var(--color-surface-muted)]/35 px-3 py-2">
                            <span className={`${sectionTitleClass} block font-black`}>
                                תחום הרשאה
                            </span>
                            <span className={`${bodyTextClass} mt-1 block font-bold`}>
                                {activeRole.scope}
                            </span>
                        </div>

                        <div>
                            <h4 className={`${sectionTitleClass} mb-1 font-black`}>
                                מה ניתן לבצע
                            </h4>
                            <ul className={`${bodyTextClass} list-disc space-y-1 pr-4 font-bold marker:text-[var(--color-primary)]`}>
                                {activeRole.capabilities.map((item) => (
                                    <li key={item}>{item}</li>
                                ))}
                            </ul>
                        </div>
                    </article>

                    <div className="mt-auto flex items-center justify-between gap-3 border-t border-[var(--color-border)] pt-3">
                        <button
                            type="button"
                            onClick={goPrevious}
                            disabled={totalRoles <= 1}
                            className="inquiry-control inline-flex h-9 w-11 items-center justify-center rounded-xl text-lg font-black text-[var(--color-primary)] disabled:cursor-not-allowed disabled:opacity-35"
                            aria-label="להרשאה הבאה"
                            title="להרשאה הבאה"
                        >
                            →
                        </button>

                        <span className="text-[10px] font-black text-[var(--color-text-muted)]">
                            {activeRoleIndex + 1} מתוך {totalRoles}
                        </span>

                        <button
                            type="button"
                            onClick={goNext}
                            disabled={totalRoles <= 1}
                            className="inquiry-control inline-flex h-9 w-11 items-center justify-center rounded-xl text-lg font-black text-[var(--color-primary)] disabled:cursor-not-allowed disabled:opacity-35"
                            aria-label="להרשאה הקודמת"
                            title="להרשאה הקודמת"
                        >
                            ←
                        </button>
                    </div>
                </div>
            ) : (
                <div className="flex min-h-[180px] items-center justify-center text-center text-xs font-bold text-[var(--color-text-muted)]">
                    אין מידע על הרשאות להצגה.
                </div>
            )}
        </section>
    );
};

const CreateUserForm = ({
    initialId = '',
    onCancel,
    onCreated,
    managementApi: api,
    onSubmittingChange
}) => {
    const capabilities = useUserManagementCapabilities(api.options);
    const roleOptions = capabilities.allowedRoles;
    const [personalNumber, setPersonalNumber] = useState(initialId || '');
    const [displayName, setDisplayName] = useState('');
    const [role, setRole] = useState('');
    const [scope, setScope] = useState({});
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    const [fieldErrors, setFieldErrors] = useState({});
    const submissionPending = useRef(false);

    useEffect(() => { if (!role && roleOptions[0]?.id) setRole(roleOptions[0].id); }, [role, roleOptions]);

    const submitUser = async (assignExisting) => {
        if (submissionPending.current) return;
        const canonicalScope = buildScope(role, scope, api.options);
        const payload = { personalNumber, role, scope: canonicalScope };
        const errors = assignExisting ? validateRoomMembership(payload) : validateUserCreation({ ...payload, displayName });
        if (assignExisting && ![ROLE_KEYS.ROOM_MANAGER, ROLE_KEYS.ROOM_USER].includes(role)) {
            errors.scope = 'לשיוך משתמש קיים יש לבחור תפקיד בחדר.';
        }
        setFieldErrors(errors);
        setError('');
        if (Object.keys(errors).length) {
            return;
        }
        submissionPending.current = true;
        setSubmitting(true);
        onSubmittingChange?.(true);
        try {
            const user = assignExisting
                ? await api.addRoomMembershipByPersonalNumber(payload)
                : await api.createUser({ ...payload, displayName: displayName.trim() });
            onCreated?.(user);
        } catch (failure) {
            setError(failure?.message || (assignExisting ? 'לא ניתן לשייך את המשתמש לחדר.' : 'לא ניתן ליצור את המשתמש.'));
            setFieldErrors(failure?.fieldErrors || {});
        } finally {
            submissionPending.current = false;
            setSubmitting(false);
            onSubmittingChange?.(false);
        }
    };

    const clearFieldError = (field) => setFieldErrors((current) => ({ ...current, [field]: '' }));
    const scopeError = fieldErrors.scope || fieldErrors.role || Object.entries(fieldErrors).find(([key]) => key.startsWith('scope.'))?.[1];

    return (
        <form noValidate onSubmit={(event) => { event.preventDefault(); void submitUser(false); }} className="user-management-surface flex min-h-0 flex-1 flex-col" aria-label="יצירת משתמש חדש" aria-busy={submitting}>
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            <fieldset disabled={submitting} className="min-w-0 space-y-3 px-1 py-1">
                <div className="grid gap-3 md:grid-cols-2">
                    <label className="block text-xs font-black text-[var(--color-text-primary)]">שם מלא<input value={displayName} onChange={(event) => { setDisplayName(event.target.value); clearFieldError('displayName'); }} aria-invalid={Boolean(fieldErrors.displayName)} aria-describedby={fieldErrors.displayName ? 'create-name-error' : undefined} className="inquiry-input-surface mt-1 h-11 w-full rounded-xl px-3 text-sm font-bold" />{fieldErrors.displayName && <span id="create-name-error" role="alert" className="mt-1 block text-red-700 dark:text-red-300">{fieldErrors.displayName}</span>}</label>
                    <div>
                        <label htmlFor="create-personal-number" className="block text-xs font-black text-[var(--color-text-primary)]">מספר אישי</label>
                        <input id="create-personal-number" type="text" dir="auto" autoComplete="off" value={personalNumber}
                            onChange={(event) => { setPersonalNumber(event.target.value); clearFieldError('personalNumber'); }}
                            aria-invalid={Boolean(fieldErrors.personalNumber)} aria-describedby="create-personal-hint create-personal-error"
                            className="inquiry-input-surface mt-1 h-11 w-full rounded-xl px-3 text-sm font-bold" />
                        <span id="create-personal-hint" className="mt-1 block text-xs font-black text-[var(--color-text-muted)]">{personalNumberHint(api.options.identity)}</span>
                        {fieldErrors.personalNumber && <span id="create-personal-error" role="alert" className="mt-1 block text-xs font-black text-red-700 dark:text-red-300">{fieldErrors.personalNumber}</span>}
                        <CustomerContactLookup personalNumber={personalNumber} name={displayName}
                            onName={value => { setDisplayName(value); clearFieldError('displayName'); }} />
                    </div>
                </div>
                <RoleScopeForm role={role} setRole={setRole} scope={scope} setScope={setScope} roleOptions={roleOptions} organizationOptions={api.options} compact />
                {scopeError && <p role="alert" className="text-xs font-bold text-red-700 dark:text-red-300">{scopeError}</p>}
                {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 dark:border-red-400/25 dark:bg-red-500/10 dark:text-red-300">{error}</div>}
            </fieldset>
            </div>
            <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] px-1 pt-3">
                <button type="button" disabled={submitting} onClick={onCancel} className="inquiry-control inline-flex h-11 items-center justify-center rounded-xl px-5 text-[13px] font-black disabled:opacity-60">ביטול</button>
                {capabilities.canManageMemberships && (
                    <button type="button" disabled={submitting} onClick={() => void submitUser(true)} className="inquiry-control inline-flex h-11 items-center justify-center rounded-xl px-5 text-[13px] font-black disabled:opacity-60">שייך משתמש קיים לחדר</button>
                )}
                <button type="submit" disabled={submitting || !capabilities.canCreateUsers} className="inline-flex h-11 items-center justify-center rounded-xl bg-[var(--color-primary)] px-5 text-[13px] font-black text-[var(--user-action-text)] disabled:cursor-not-allowed disabled:opacity-60">{submitting ? 'שומר...' : 'צור משתמש'}</button>
            </div>
        </form>
    );
};

const StandaloneCreateUserPanel = (props) => {
    const api = useUserManagement();
    return <CreateUserForm {...props} managementApi={api} />;
};

export const CreateUserPanel = (props) => props.managementApi
    ? <CreateUserForm {...props} />
    : <StandaloneCreateUserPanel {...props} />;
const UserCard = ({ user, onOpen, options }) => (
    <article className="rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-3 text-center shadow-sm">
        <span className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-blue-50 text-blue-500"><Icon name="user" className="h-5 w-5" /></span>
        <h3 className="text-base font-black text-[var(--color-text-primary)]">{user.name}</h3>
        <p className="text-xs font-bold text-[var(--color-text-secondary)]">מזהה: <bdi>{user.personalNumber || user.id}</bdi></p>
        <div className="mt-2 flex justify-center gap-1.5">
            <span className={`rounded-lg px-2 py-1 text-xs font-black ${user.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{user.status === 'active' ? 'פעיל' : 'מושבת'}</span>
            <span className="rounded-lg bg-blue-50 px-2 py-1 text-xs font-black text-blue-700">{roleLabels[user.primaryRole] || user.primaryScope?.roleLabel || 'ללא תפקיד'}</span>
        </div>
        <div className="mt-2 min-h-[24px] text-xs font-bold text-[var(--color-text-secondary)]">
            <PermissionHierarchy scope={user.primaryScope} options={options} />
        </div>
        <button type="button" onClick={() => onOpen(user.id)} className="mt-3 h-9 w-full rounded-lg bg-[var(--color-primary)] px-3 text-xs font-black text-[var(--user-action-text)]">ניהול משתמש</button>
    </article>
);

export const UserDetailPanel = ({ user, api, roleOptions, onBack, onDeleted, onBusyChange, compact = false, draftScope }) => {
    const askDialog = useAppDialog(user.id);
    const initialRole = user.primaryRole || roleOptions[0]?.id || '';
    const [assignmentRole, setAssignmentRole] = useState(initialRole);
    const [assignmentScope, setAssignmentScope] = useState(user.primaryScope || {});
    const [displayName, setDisplayName] = useState(user.name || '');
    const [busyAction, setBusyAction] = useState('');
    const [operationError, setOperationError] = useState('');
    const [operationSuccess, setOperationSuccess] = useState('');
    const [deletionPreview, setDeletionPreview] = useState(null);
    const [deletionError, setDeletionError] = useState('');
    const [deleteNeedsRefresh, setDeleteNeedsRefresh] = useState(false);
    const deleteTriggerRef = useRef(null);
    const actionPending = useRef(false);
    const [profileBaseline, setProfileBaseline] = useState(user);
    const profileSave = useRef(null);
    const profileDraft = useRef({ displayName });
    profileDraft.current = { displayName };
    const currentUserId = useRef(user.id);
    currentUserId.current = user.id;
    const profileDirty = displayName !== (profileBaseline.name || '');
    const latestDraftState = useRef(null);
    latestDraftState.current = { dirty: profileDirty, busy: Boolean(busyAction) };
    const leaveProfile = async (action) => {
        if (latestDraftState.current.busy) return false;
        if (latestDraftState.current.dirty && !await askDialog({ title: 'שינויים שלא נשמרו', message: 'יש שינויים שלא נשמרו בפרופיל. לצאת ולוותר על השינויים?', confirmLabel: 'יציאה ללא שמירה' })) return false;
        if (latestDraftState.current.dirty) latestDraftState.current.recovery.clear();
        return action();
    };

    useEffect(() => registerSettingsNavigationGuard(leaveProfile), [askDialog]);


    useEffect(() => {
        if (profileBaseline.id === user.id && (profileDirty || profileSave.current)) return;
        setProfileBaseline(user);
        setDisplayName(user.name || '');
        if (profileBaseline.id !== user.id) { setOperationError(''); setOperationSuccess(''); }
    }, [user.id, user.name, user.version]);

    useEffect(() => {
        setAssignmentRole(user.primaryRole || roleOptions[0]?.id || '');
        setAssignmentScope(user.primaryScope || {});
    }, [user.id]);

    const sectionClass = compact
        ? 'rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-4 shadow-none'
        : 'rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-4 shadow-sm';
    const assignmentCardClass = compact
        ? 'rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-muted)]/45 p-3'
        : 'rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-surface-muted)] p-3';

    const memberships = Array.isArray(user.memberships) && user.memberships.length
        ? user.memberships
        : [
            user.primaryScope,
            ...(Array.isArray(user.assignments) ? user.assignments : [])
        ].filter(Boolean);

    const managementPermissions = { ...api.options?.permissions, ...user.permissions };
    const canEditProfile = api.options?.permissions?.canEditUserProfile !== false
        && user.permissions?.canEditUserProfile === true;
    const canDeleteUsers = Boolean(managementPermissions.canDeleteUsers);
    const canManageMemberships = managementPermissions.canManageMemberships !== false;
    const roomManagerOnly = Boolean(managementPermissions.roomManagerOnly);
    const recovery = useLocalFormDraft({ form: 'user-profile', recordId: user.id, scope: draftScope, label: 'פרופיל המשתמש', ready: canEditProfile,
        validate: data => data?.baseline?.id === user.id && Number.isFinite(data.baseline.version) && typeof data.values?.displayName === 'string',
        alreadySaved: data => data.values.displayName.trim() === (user.name || ''),
        onRestore: data => { setProfileBaseline(data.baseline); profileDraft.current = { displayName: data.values.displayName }; setDisplayName(data.values.displayName); }
    });
    latestDraftState.current.recovery = recovery;
    const profileContext = useRef(recovery.key); profileContext.current = recovery.key;
    useEffect(() => {
        setProfileBaseline(user); setDisplayName(user.name || '');
        profileDraft.current = { displayName: user.name || '' };
    }, [recovery.key]);
    const persistProfile = (values, baseline = profileBaseline) => recovery.write({ values, baseline: { id: baseline.id, name: baseline.name || '', version: baseline.version } });
    const changeProfile = patch => {
        const next = { ...profileDraft.current, ...patch };
        if (!persistProfile(next)) return;
        profileDraft.current = next; setDisplayName(next.displayName);
    };

    const runAction = async (actionName, successMessage, operation) => {
        if (actionPending.current) return null;

        actionPending.current = true;
        setBusyAction(actionName);
        onBusyChange?.(true);
        setOperationError('');
        setOperationSuccess('');

        try {
            const result = await operation();
            setOperationSuccess(successMessage);
            return result;
        } catch (actionError) {
            setOperationError(
                actionError?.message
                || 'הפעולה נכשלה. בדקו את הרשאות המנהל ונסו שוב.'
            );
            return null;
        } finally {
            actionPending.current = false;
            setBusyAction('');
            onBusyChange?.(false);
        }
    };

    const handleProfileSave = () => {
        if (recovery.blocked) { void recovery.offer(); return; }
        if (!canEditProfile) {
            setOperationSuccess('');
            setOperationError(
                'למנהל חדר מותר לנהל שיוכי חדר בלבד. עריכת פרטי המשתמש אינה זמינה בהרשאה זו.'
            );
            return;
        }

        const normalizedName = displayName.trim();

        if (!normalizedName) {
            setOperationSuccess('');
            setOperationError('יש להזין שם משתמש.');
            return;
        }

        const updates = {};

        if (normalizedName !== (profileBaseline.name || '')) {
            updates.displayName = normalizedName;
        }

        if (!Object.keys(updates).length) {
            recovery.clear();
            setOperationError('');
            setOperationSuccess('לא נמצאו שינויים בפרטי המשתמש.');
            return;
        }

        const snapshot = { id: user.id, displayName, version: profileBaseline.version, context: recovery.key };
        const draftToken = recovery.token();
        runAction(
            'profile',
            'פרטי המשתמש נשמרו בהצלחה.',
            async () => {
                profileSave.current = snapshot;
                try {
                    const saved = await api.updateUserProfile(snapshot.id, updates, snapshot.version);
                    recovery.clear(draftToken);
                    if (currentUserId.current === snapshot.id && profileContext.current === snapshot.context) {
                        setProfileBaseline(saved);
                        if (profileDraft.current.displayName === snapshot.displayName) {
                            setDisplayName(saved.name || '');
                        } else persistProfile(profileDraft.current, saved);
                    }
                    return saved;
                } finally { if (profileSave.current === snapshot) profileSave.current = null; }
            }
        );
    };

    const discardProfileDraft = () => runAction('profile-refresh', 'הפרטים רועננו. ניתן לערוך מחדש.', async () => {
        const id = user.id;
        const fresh = await api.refreshUser(id);
        recovery.clear();
        if (currentUserId.current === id) {
            setProfileBaseline(fresh);
            setDisplayName(fresh.name || '');
        }
        return fresh;
    });

    const handleAddAssignment = () => {
        if (!canManageMemberships) {
            setOperationSuccess('');
            setOperationError('אין הרשאה להוסיף שיוכים למשתמש.');
            return;
        }

        const canonicalScope = buildScope(
            assignmentRole,
            assignmentScope,
            api.options
        );

        if (!assignmentRole || !canonicalScope) {
            setOperationSuccess('');
            setOperationError(
                'יש לבחור רמת הרשאה ותחום ארגוני תקינים.'
            );
            return;
        }

        const duplicate = memberships.some((membership) => (
            membership?.role === assignmentRole
            && String(membership?.scopeId)
                === String(canonicalScope.scopeId)
        ));

        if (duplicate) {
            setOperationSuccess('');
            setOperationError(
                'השיוך הזה כבר קיים למשתמש.'
            );
            return;
        }

        runAction(
            'assignment',
            'השיוך נוסף למשתמש. שיוכים קיימים נשמרו.',
            () => api.addAssignment(user.id, {
                role: assignmentRole,
                scope: canonicalScope
            })
        );
    };

    const handleRemoveAssignment = async (membership) => {
        if (!membership?.id) return;

        if (!canManageMemberships) {
            setOperationSuccess('');
            setOperationError('אין הרשאה להסיר את השיוך הזה.');
            return;
        }

        if (membership.role === ROLE_KEYS.SUPER_ADMIN) {
            setOperationSuccess('');
            setOperationError(
                'הרשאת מנהל־על מוגנת ואינה ניתנת להסרה מהמסלול הרגיל.'
            );
            return;
        }

        const roleName = membership.roleLabel || roleLabels[membership.role] || membership.role;
        const message = (
            <>
                להסיר את השיוך <bdi>{roleName}</bdi>?
                <span className="mt-2 block"><PermissionHierarchy scope={membership} options={api.options} /></span>
            </>
        );
        if (!await askDialog({ title: 'הסרת שיוך', message, confirmLabel: 'הסרת השיוך', danger: true })) return;

        runAction(
            `remove-${membership.id}`,
            'השיוך הוסר בהצלחה.',
            () => api.removeAssignment(user.id, membership.id)
        );
    };

    const handleDeletionPreview = async () => {
        if (!canDeleteUsers) {
            setOperationSuccess('');
            setOperationError('אין לך הרשאה למחיקת משתמשים לצמיתות.');
            return;
        }
        const preview = await runAction('delete-preview', '', async () => {
            try {
                const next = await api.deletionPreview(user.id);
                if (next?.userId !== user.id || !next.confirmationToken) throw new Error('לא ניתן לקבל אישור מחיקה עדכני עבור המשתמש. יש לרענן ולנסות שוב.');
                return next;
            } catch (error) {
                if (deletionPreview) setDeletionError(error.message);
                throw error;
            }
        });
        if (preview) {
            setDeletionPreview(preview);
            setDeletionError('');
            setDeleteNeedsRefresh(false);
        }
    };

    const handlePermanentDelete = async () => {
        if (actionPending.current || !deletionPreview || deleteNeedsRefresh) return;
        actionPending.current = true;
        setBusyAction('delete');
        onBusyChange?.(true);
        setDeletionError('');
        try {
            const result = await api.deleteUser(deletionPreview.userId, deletionPreview.confirmationToken);
            setDeletionPreview(null);
            notifySuccess(`המשתמש נמחק לצמיתות. הוסרו ${result.counts?.activeAssignments ?? 0} שיוכי משימות; הפניות וההיסטוריה נשמרו.`);
            (onDeleted || onBack)?.(result);
        } catch (error) {
            setDeletionError(error?.message || 'המחיקה לא אושרה. יש לבדוק את החיבור ולנסות שוב.');
            if (error?.code === 'USER_DELETE_STALE_CONFIRMATION' || error?.status === 428 || error?.status === 403) setDeleteNeedsRefresh(true);
        } finally {
            actionPending.current = false;
            setBusyAction('');
            onBusyChange?.(false);
        }
    };

    return (
        <div className={`user-management-surface min-w-0 ${compact ? '[overflow-wrap:anywhere]' : 'h-full overflow-y-auto p-3'}`} dir="rtl">
            {deletionPreview && <DeleteUserDialog returnFocusRef={deleteTriggerRef} preview={deletionPreview} pending={Boolean(busyAction)} error={deletionError} needsRefresh={deleteNeedsRefresh} onCancel={() => { if (!actionPending.current) setDeletionPreview(null); }} onRefresh={handleDeletionPreview} onConfirm={handlePermanentDelete} />}
            <div className={`mx-auto flex w-full flex-col gap-3 ${compact ? '' : 'max-w-[1160px]'}`}>
                {onBack && (
                    <button type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => leaveProfile(onBack)}
                        className={`${compact
                            ? 'inquiry-control h-10 rounded-xl px-4 text-[12px] font-black text-[var(--color-text-secondary)]'
                            : 'w-fit rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] px-2.5 py-1.5 text-[11px] font-black text-[var(--color-text-secondary)]'}`}
                    >
                        חזרה לניהול משתמשים
                    </button>
                )}

                {(operationError || operationSuccess) && (
                    <div className={`rounded-xl border px-3 py-2 text-[11px] font-bold ${
                        operationError
                            ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-400/25 dark:bg-red-500/10 dark:text-red-300'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/10 dark:text-emerald-300'
                    }`}>
                        {operationError || operationSuccess}
                    </div>
                )}

                {roomManagerOnly && (
                    <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] font-bold text-blue-800 dark:border-blue-400/25 dark:bg-blue-500/10 dark:text-blue-200">
                        מנהל חדר יכול לנהל שיוכים רק בחדרים שבתחום סמכותו. מחיקה לצמיתות דורשת בדיקת כל תחומי החשבון בשרת; פרטי המשתמש ושדות שמחוץ לתחום נעולים.
                    </div>
                )}

                <section className={sectionClass}>
                    <div className="mb-4 grid grid-cols-1 items-start gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                        <div className="flex min-w-0 items-start gap-3">
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-500">
                                <Icon name="user" className="h-5 w-5" />
                            </span>
                            <div className="min-w-0">
                                <h1 className={`${compact ? 'text-xl text-[var(--color-text-primary)]' : 'text-lg text-[var(--color-text-primary)]'} font-black [overflow-wrap:anywhere]`}><bdi>{user.name}</bdi></h1>
                                <p className={`${compact ? 'text-[12px] text-[var(--color-text-muted)]' : 'text-xs text-[var(--color-text-secondary)]'} font-bold`}>
                                    מזהה: <bdi>{user.personalNumber || user.id}</bdi>
                                </p>
                                <p className={`${compact ? 'text-[12px] text-[var(--color-text-muted)]' : 'text-xs text-[var(--color-text-secondary)]'} font-bold`}>
                                    {memberships.length} שיוכים פעילים
                                </p>
                            </div>
                        </div>

                        <button
                            type="button"
                            disabled={Boolean(busyAction) || !canDeleteUsers}
                            ref={deleteTriggerRef}
                            onClick={handleDeletionPreview}
                            title={!canDeleteUsers ? 'אין הרשאה למחיקת משתמשים לצמיתות' : undefined}
                            className="justify-self-start rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] font-black text-red-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-red-500/10 dark:text-red-300 sm:justify-self-end"
                        >
                            {busyAction === 'delete-preview' ? 'בודק אפשרות מחיקה...' : 'מחק משתמש לצמיתות'}
                        </button>
                    </div>

                    <DraftRecoveryNotice draft={recovery} />
                    <div className="grid gap-3 md:grid-cols-2">
                        <label className="block text-[11px] font-black text-[var(--color-text-muted)]">
                            שם מלא
                            <input
                                value={displayName}
                                disabled={!canEditProfile || recovery.blocked}
                                onChange={(event) => changeProfile({ displayName: event.target.value })}
                                className="inquiry-input-surface disabled:cursor-not-allowed disabled:opacity-60 mt-1.5 h-10 w-full rounded-xl px-3 text-[12px] font-bold"
                            />
                        </label>
                    </div>

                    <button
                        type="button"
                        disabled={Boolean(busyAction) || !canEditProfile}
                        onClick={handleProfileSave}
                        title={!canEditProfile ? 'אין הרשאה לערוך פרטי משתמש' : undefined}
                        className="mt-3 rounded-lg bg-[var(--color-primary)] px-3 py-2 text-[12px] font-black text-[var(--user-action-text)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {busyAction === 'profile' ? 'שומר...' : 'שמור פרטי משתמש'}
                    </button>
                    {profileDirty && (
                        <button type="button" disabled={Boolean(busyAction)} onClick={discardProfileDraft} className="inquiry-control mx-2 mt-3 rounded-lg px-3 py-2 text-[12px] font-black disabled:opacity-50">
                            בטל שינויים ורענן פרטים
                        </button>
                    )}
                    {profileDirty && user.version !== profileBaseline.version && (
                        <p role="status" className="mt-2 text-xs font-bold text-[var(--color-text-secondary)]">פרטי המשתמש השתנו בשרת. הטיוטה נשמרה; יש לרענן ולערוך מחדש לפני שמירה.</p>
                    )}
                </section>

                <div className={`grid grid-cols-1 gap-3 ${compact ? '' : 'xl:grid-cols-[minmax(0,2.15fr)_minmax(340px,1fr)] xl:items-start'}`}>
                    <div className="min-w-0 space-y-3">
                        <section className={sectionClass}>
                            <div className="mb-3">
                                <h2 className={`${compact ? 'text-[16px] text-[var(--color-text-primary)]' : 'text-base text-[var(--color-text-primary)]'} font-black`}>שיוך משתמש</h2>
                                <p className={`${compact ? 'text-[var(--color-text-muted)]' : 'text-[var(--color-text-secondary)]'} mt-1 text-[11px] font-bold`}>
                                    כל שמירה מוסיפה שיוך נוסף ואינה מחליפה את השיוכים הקיימים. משתמש יכול להיות משויך למספר חדרים או תחומים, בכפוף להרשאות המנהל המחובר.
                                </p>
                            </div>

                            <RoleScopeForm
                                role={assignmentRole}
                                setRole={setAssignmentRole}
                                scope={assignmentScope}
                                setScope={setAssignmentScope}
                                roleOptions={roleOptions}
                                organizationOptions={api.options}
                                compact={compact}
                            />

                            <button
                                type="button"
                                disabled={Boolean(busyAction) || !roleOptions.length || !canManageMemberships}
                                onClick={handleAddAssignment}
                                className="mt-3 rounded-lg bg-[var(--color-primary)] px-3 py-2 text-[12px] font-black text-[var(--user-action-text)] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                {busyAction === 'assignment'
                                    ? 'מוסיף...'
                                    : 'הוסף שיוך משתמש'}
                            </button>

                            <div className="mt-4 border-t border-[var(--color-border)] pt-4">
                                <div className="mb-3 flex items-center justify-between gap-3">
                                    <h3 className={`${compact ? 'text-[var(--color-text-primary)]' : 'text-[var(--color-text-primary)]'} text-[13px] font-black`}>
                                        שיוכים קיימים
                                    </h3>
                                    <span className={`${compact ? 'text-[var(--color-text-muted)]' : 'text-[var(--color-text-secondary)]'} text-[10px] font-bold`}>
                                        {memberships.length} שיוכים פעילים
                                    </span>
                                </div>

                                {memberships.length ? (
                                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                                        {memberships.map((membership) => {
                                            const isPrimary = (
                                                membership.id
                                                && membership.id === user.primaryScope?.id
                                            );

                                            return (
                                                <article
                                                    key={membership.id || `${membership.role}-${membership.scopeId}`}
                                                    className={assignmentCardClass}
                                                >
                                                    <div className="mb-2 flex flex-wrap items-start gap-2">
                                                        {isPrimary && (
                                                            <span className="rounded-lg border border-[var(--color-border)] px-2 py-1 text-[9px] font-black text-[var(--color-text-muted)]">
                                                                ראשי
                                                            </span>
                                                        )}

                                                        {membership.role === ROLE_KEYS.SUPER_ADMIN ? (
                                                            <span className="ms-auto text-[9px] font-black text-[var(--color-text-muted)]">
                                                                הרשאה מוגנת
                                                            </span>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                disabled={Boolean(busyAction)}
                                                                onClick={() => handleRemoveAssignment(membership)}
                                                                className="ms-auto shrink-0 rounded-md bg-red-50 px-2 py-1 text-[10px] font-black text-red-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-red-500/10 dark:text-red-300"
                                                            >
                                                                {busyAction === `remove-${membership.id}`
                                                                    ? 'מסיר...'
                                                                    : 'הסר שיוך'}
                                                            </button>
                                                        )}
                                                    </div>

                                                    <div className="grid min-w-0 gap-1">
                                                        <div>
                                                            <span className="me-1 text-[10px] font-bold text-[var(--color-text-muted)]">
                                                                רמת הרשאה
                                                            </span>
                                                            <strong className="text-[12px] text-[var(--color-text-primary)]">
                                                                {membership.roleLabel || roleLabels[membership.role] || membership.role}
                                                            </strong>
                                                        </div>
                                                        <PermissionHierarchy scope={membership} options={api.options} />
                                                    </div>
                                                </article>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <div className={`${compact
                                        ? 'border-[var(--color-border)] bg-[var(--color-surface-muted)]/30 text-[var(--color-text-muted)]'
                                        : 'border-[var(--color-border-strong)] bg-[var(--color-surface-muted)] text-[var(--color-text-secondary)]'} rounded-xl border border-dashed px-3 py-4 text-center text-[11px] font-bold`}>
                                        אין למשתמש שיוכים פעילים.
                                    </div>
                                )}
                            </div>
                        </section>
                    </div>

                    <div className="space-y-3">
                        <PermissionsExplanationCard compact={compact} expanded />
                    </div>
                </div>
            </div>
        </div>
    );
};

const UserManagementPage = () => {
    const canReviewRequests = useSessionStore((state) => Boolean(state.capabilities.reviewAccessRequests));
    const navigate = useSessionStore((state) => state.navigate);
    const api = useUserManagement();
    const capabilities = useUserManagementCapabilities(api.options);
    const [creating, setCreating] = useState(false);
    const [creationPending, setCreationPending] = useState(false);
    const createDialogRef = useRef(null);
    const handleCreateDialogKeyDown = useDialogFocus({
        dialogRef: createDialogRef, open: creating, onClose: () => setCreating(false), closeDisabled: creationPending
    });
    const selectedUser = api.selectedUser;

    if (selectedUser) {
        return <UserDetailPanel key={selectedUser.id} user={selectedUser} api={api} onBack={() => api.selectUser(null)} roleOptions={capabilities.allowedRoles} />;
    }

    return (
        <div className="user-management-surface flex h-full min-h-0 flex-col p-6 wave-bg" dir="rtl">
            <div className="mb-3 flex shrink-0 flex-wrap items-center justify-start gap-2">
                {canReviewRequests && <button type="button" onClick={() => navigate('access_requests')} className="inquiry-control h-10 rounded-xl px-4 text-xs font-black">ניהול בקשות גישה</button>}
                <button
                    type="button"
                    onClick={() => navigate('hierarchy')}
                    className="inquiry-control inline-flex h-9 items-center gap-2 rounded-xl px-3 text-[12px] font-black text-[var(--color-text-secondary)]"
                >
                    <span aria-hidden="true">→</span>
                    חזרה לתתי־סביבות
                </button>
            </div>

            <header className="mb-4 flex shrink-0 flex-wrap items-end justify-between gap-3 border-b border-[var(--color-border-strong)] pb-4">
                <div>
                    <h1 data-learning-anchor="users-heading" className="mb-1 text-[26px] font-black tracking-tight text-[#1E3A8A]">ניהול משתמשי הסביבה</h1>
                    <p className="text-sm font-bold text-[#1E4DB7]">יצירת מנהלי מערכת ושיוך הרשאות לפי היררכיית הסביבה.</p>
                </div>
                <div className="flex w-full max-w-[460px] gap-2">
                    <input type="text" dir="auto" value={api.query} onChange={(event) => api.setQuery(event.target.value)} className="h-10 min-w-0 flex-1 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] px-4 text-sm font-bold shadow-sm outline-none" placeholder="חיפוש לפי שם או מספר אישי" aria-label="חיפוש לפי שם או מספר אישי" />
                    <button type="button" onClick={api.search} className="rounded-full bg-[var(--color-primary)] px-5 text-sm font-black text-[var(--user-action-text)]">חפש</button>
                </div>
            </header>
            {api.searched && api.query && !api.filteredUsers.length && (
                <div className="mb-4 rounded-2xl border border-dashed border-blue-200 bg-blue-50 px-4 py-3 text-sm font-black text-blue-700">
                    לא נמצאו תוצאות בתחום ההרשאה שלך עבור {api.query}. בטופס ניתן ליצור משתמש או לשייך משתמש קיים לחדר.
                </div>
            )}            {api.error && (
                <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-black text-red-700">
                    <span>{api.error}</span>
                    <button type="button" onClick={api.retry} className="rounded-lg border border-red-200 px-3 py-1.5 text-xs">ניסיון נוסף</button>
                </div>
            )}
            {api.status === 'loading' && <div className="mb-4 text-sm font-bold text-[var(--color-text-secondary)]">טוען משתמשים ממסד הנתונים…</div>}
            {api.selectedUserId && !selectedUser && (
                <div role="status" className="mb-4 flex flex-wrap items-center gap-3 text-sm font-bold text-[var(--color-text-secondary)]">
                    <span>{api.detailError || 'טוען פרטי משתמש…'}</span>
                    {api.detailError && <button type="button" onClick={api.retryDetail} className="inquiry-control rounded-lg px-3 py-2">רענן פרטי משתמש</button>}
                    <button type="button" onClick={() => api.selectUser(null)} className="inquiry-control rounded-lg px-3 py-2">חזרה לרשימה</button>
                </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto pb-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
                    {capabilities.canCreateUsers && (
                        <button type="button" onClick={() => setCreating(true)} className="flex min-h-[154px] flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#CBD5E1] bg-transparent p-4 text-center transition hover:border-[#1E4DB7] hover:bg-[var(--color-surface-raised)]">
                            <span className="mb-2 flex h-10 w-10 items-center justify-center rounded-full border bg-[var(--color-surface-raised)]"><Icon name="plus" className="h-5 w-5 text-blue-600" /></span>
                            <span className="text-base font-black text-[var(--color-text-primary)]">צור משתמש חדש</span>
                        </button>
                    )}
                    {api.filteredUsers.map((user) => <UserCard key={user.id} user={user} onOpen={api.selectUser} options={api.options} />)}
                </div>
                {api.pagination.totalPages > 1 && (
                    <nav className="mt-4 flex items-center justify-center gap-3" aria-label="עימוד משתמשים">
                        <button type="button" disabled={!api.pagination.hasPrevious || api.status === 'loading'} onClick={() => api.goToPage(api.page - 1)} className="h-9 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] px-4 text-xs font-black text-[var(--color-text-secondary)] disabled:opacity-40">הקודם</button>
                        <span className="text-xs font-black text-[var(--color-text-secondary)]">עמוד {api.pagination.page} מתוך {api.pagination.totalPages}</span>
                        <button type="button" disabled={!api.pagination.hasNext || api.status === 'loading'} onClick={() => api.goToPage(api.page + 1)} className="h-9 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] px-4 text-xs font-black text-[var(--color-text-secondary)] disabled:opacity-40">הבא</button>
                    </nav>
                )}
            </div>
            {creating && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-900/30 p-4" dir="rtl">
                    <div ref={createDialogRef} tabIndex={-1} onKeyDown={handleCreateDialogKeyDown} role="dialog" aria-modal="true" aria-label="יצירת משתמש חדש" className="flex max-h-[calc(100dvh-2rem)] w-full min-w-0 max-w-2xl flex-col rounded-3xl bg-[var(--color-surface-raised)] p-4 shadow-2xl sm:p-5">
                        <div className="mb-3 flex shrink-0 items-center justify-between">
                            <button type="button" disabled={creationPending} aria-label="סגירת טופס יצירה" onClick={() => setCreating(false)} className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--color-border-strong)] text-[var(--color-text-secondary)] disabled:opacity-50"><Icon name="close" className="h-4 w-4" /></button>
                            <h2 className="text-lg font-black text-[var(--color-text-primary)]">צור משתמש חדש</h2>
                        </div>
                        <CreateUserPanel
                            initialId={api.query}
                            managementApi={api}
                            onSubmittingChange={setCreationPending}
                            onCancel={() => setCreating(false)}
                            onCreated={(user) => {
                                setCreating(false);
                                api.selectUser(user.id, user);
                            }}
                        />
                    </div>
                </div>
            )}
        </div>
    );
};

export default UserManagementPage;
