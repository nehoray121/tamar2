const AppError = require('../../shared/errors/AppError.js');
const { hasSystemAuthority } = require('../../shared/auth/policy/authority.js');
const { tourSteps, version } = require('./catalog.js');
const { courseCatalog, courseSteps, validCourse } = require('./courses.js');
const LearningProgress = require('./LearningProgress.js');
const { defaultIncidentDescriptionTemplates } = require('../settings/services/defaultRoomSettings.js');

const fail = (statusCode, code, message) => { throw new AppError({ statusCode, code, message }); };
const id = value => String(value?._id || value?.id || value || '');
const includes = (values, value) => (values || []).some(item => id(item) === id(value));
const objectId = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);

const permission = async work => {
    try { await work(); return true; } catch (error) { if (error.statusCode === 403) return false; throw error; }
};

class LearningService {
    constructor({ scopeResolver, organization, ticketAuthorizationService, settingsService, itziService, progressModel = LearningProgress }) {
        Object.assign(this, { scopeResolver, organization, ticketAuthorizationService, settingsService, itziService, progressModel });
    }

    async context(userId, query = {}) {
        if (Object.keys(query).some(key => !['roomId', 'environmentId', 'subEnvironmentId'].includes(key))
            || Object.values(query).some(value => !objectId(value))) fail(400, 'LEARNING_CONTEXT_INVALID', 'הקשר הלמידה אינו תקין.');
        const access = await this.scopeResolver.resolveEffectiveAccess(userId);
        if (!access.isActive) fail(403, 'LEARNING_FORBIDDEN', 'אין הרשאה ללמידה בחשבון זה.');
        let lineage;
        const integrity = this.organization.integrityService;
        if (query.roomId) lineage = await integrity.resolveRoom(query.roomId, { requireOperational: true });
        else if (query.subEnvironmentId) lineage = await integrity.resolveSubEnvironment(query.subEnvironmentId, { requireOperational: true });
        else if (query.environmentId) lineage = await integrity.resolveEnvironment(query.environmentId, { requireOperational: true });
        const system = Boolean(lineage && hasSystemAuthority(access, lineage.system._id));
        if (lineage && ((!system && !includes(access.roomIds, query.roomId) && query.roomId)
            || (!system && !includes(access.environmentIds, lineage.environment?._id))
            || (query.subEnvironmentId && id(lineage.subEnvironment) !== query.subEnvironmentId)
            || (query.environmentId && id(lineage.environment) !== query.environmentId)
            || (!query.roomId && query.subEnvironmentId && !system && !includes(access.subEnvironmentIds, query.subEnvironmentId)))) {
            fail(403, 'LEARNING_SCOPE_FORBIDDEN', 'ההדרכה אינה זמינה בהקשר שנבחר. חזרו לחדר מורשה.');
        }
        const capabilities = { learn: true, system };
        let roomSettings = null;
        if (lineage?.room) {
            const ticket = { systemId: id(lineage.system), environmentId: id(lineage.environment),
                subEnvironmentId: id(lineage.subEnvironment), currentRoomId: id(lineage.room), status: 'OPEN', activeTransferId: null };
            const auth = this.ticketAuthorizationService;
            capabilities.view = auth.canView(access, ticket);
            capabilities.create = auth.canCreate(access, { ...ticket, roomId: ticket.currentRoomId });
            capabilities.edit = auth.canEdit(access, ticket);
            capabilities.close = auth.canClose(access, ticket);
            capabilities.transfer = auth.canTransfer(access, ticket);
            capabilities.reopen = auth.canReopen(access, { ...ticket, status: 'CLOSED' });
            capabilities.chat = auth.canWriteChat(access, ticket);
            capabilities.settings = await permission(() => this.settingsService.authorize(userId, query.roomId, { write: true }));
            const settings = (await this.settingsService.get(userId, query.roomId)).value;
            capabilities.assign = auth.canAssign(access, ticket) && settings.general?.userAssignmentEnabled !== false;
            capabilities.manageUsers = auth.hasManagementAuthority(access, ticket);
            capabilities.intake = false;
            if (capabilities.manageUsers && this.itziService) {
                capabilities.intake = Boolean((await this.itziService.availability(userId, query.roomId)).enabled);
            }
            const description = (settings.fields || []).find(field => field.key === 'incidentDescription' || field.role === 'incident-description' || field.id === 'description');
            const configuredTemplates = settings.general?.incidentDescriptionTemplates;
            roomSettings = {
                description: { label: settings.general?.incidentDescription?.label || description?.name || 'תיאור תקלה',
                    required: settings.general?.incidentDescription?.required ?? description?.required ?? true },
                hasTemplates: (Array.isArray(configuredTemplates) ? configuredTemplates : defaultIncidentDescriptionTemplates).some(template =>
                    template.enabled !== false && template.id && String(template.content || '').trim()),
                // Metadata only. No customer records, templates with real examples, or integration secrets.
                fields: (settings.fields || []).filter(field => field.group !== 'system' && field.active !== false
                    && field.visible !== false && field.showInNewInquiry !== false
                    && !['priority', 'customerId', 'customerName', 'customerEmail', 'treatment', 'phone', 'description', 'status', 'openDate', 'closingDate'].includes(field.id)
                    && field.key !== 'incidentDescription' && field.role !== 'incident-description')
                    .map(({ id, name, type, parentId, required }) => ({ id, name, type, parentId, required: Boolean(required) }))
            };
        }
        if (lineage?.subEnvironment) capabilities.createRoom = await permission(() => this.organization.authorizationService.assertCanCreateRoom(userId, id(lineage.subEnvironment)));
        if (lineage?.environment) capabilities.createSubEnvironment = await permission(() => this.organization.authorizationService.assertCanCreateSubEnvironment(userId, id(lineage.environment)));
        const names = { environment: lineage?.environment?.name || '', subEnvironment: lineage?.subEnvironment?.name || '', room: lineage?.room?.name || '' };
        return { capabilities, names, roomSettings, scope: query };
    }


    progressKey(scope, course) {
        const prefix = course === 'full' ? 'guided-tour:' : 'guided-course:' + course + ':';
        if (scope.roomId) return prefix + 'room:' + scope.roomId;
        if (scope.subEnvironmentId) return prefix + 'sub:' + scope.subEnvironmentId;
        if (scope.environmentId) return prefix + 'environment:' + scope.environmentId;
        return prefix + 'directory';
    }

    async courseContext(userId, { course = 'full', ...scope }) {
        if (!validCourse(course)) fail(400, 'LEARNING_CONTEXT_INVALID', 'ההדרכה שנבחרה אינה מוכרת.');
        const context = await this.context(userId, scope);
        const all = tourSteps(context);
        const steps = courseSteps(all, course);
        if (!steps.length) fail(403, 'LEARNING_FORBIDDEN', 'ההדרכה אינה זמינה בהקשר שנבחר.');
        return { context, all, steps, scope, course };
    }

    async tour(userId, query) {
        const { context, all, steps, scope, course } = await this.courseContext(userId, query);
        const row = await this.progressModel.findOne({ userId, lessonId: this.progressKey(scope, course) }).lean().exec();
        const stored = row?.lessonVersion === version && steps.some(step => step.id === row.stepId);
        return { version, steps, courses: courseCatalog(all), room: context.names.room, form: context.capabilities.create ? context.roomSettings : null,
            progress: { stepId: stored ? row.stepId : steps[0].id, finished: Boolean(stored && row.finished), revision: row?.revision || 0 } };
    }

    async save(userId, query, input) {
        const { steps, scope, course } = await this.courseContext(userId, query);
        if (!input || typeof input !== 'object' || Array.isArray(input)
            || Object.keys(input).some(key => !['stepId', 'revision', 'version', 'finished'].includes(key))
            || !Number.isSafeInteger(input.revision) || input.revision < 0 || typeof input.finished !== 'boolean'
            || typeof input.stepId !== 'string') fail(400, 'LEARNING_PROGRESS_INVALID', 'נקודת ההדרכה אינה תקינה.');
        if (input.version !== version) fail(409, 'LEARNING_VERSION_CHANGED', 'ההדרכה עודכנה. יש לטעון אותה מחדש.');
        if (!steps.some(step => step.id === input.stepId)) fail(403, 'LEARNING_FORBIDDEN', 'שלב זה אינו זמין בחדר הנוכחי.');
        if (input.finished && input.stepId !== 'finish') fail(400, 'LEARNING_PROGRESS_INVALID', 'אפשר לסמן סיום בשלב האחרון.');
        const key = { userId, lessonId: this.progressKey(scope, course) };
        const update = { stepId: input.stepId, lessonVersion: version, finished: input.finished };
        let row;
        try {
            if (input.revision === 0) row = await this.progressModel.create({ ...key, ...update, revision: 1 });
            else row = await this.progressModel.findOneAndUpdate({ ...key, revision: input.revision },
                { $set: update, $inc: { revision: 1 } }, { new: true, runValidators: true }).lean().exec();
        } catch (error) { if (error.code !== 11000) throw error; }
        if (!row) fail(409, 'LEARNING_PROGRESS_CONFLICT', 'ההתקדמות השתנתה בחלון אחר. יש לטעון את ההדרכה מחדש.');
        return { stepId: row.stepId, revision: row.revision, finished: row.finished };
    }
}
module.exports = LearningService;
