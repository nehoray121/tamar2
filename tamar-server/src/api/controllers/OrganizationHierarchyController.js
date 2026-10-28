const {
    ORGANIZATION_LIMITS
} = require('../../modules/organization/domain/constants.js');
const {
    assertExactKeys,
    optionalString,
    requireObjectId,
    requireString
} = require('../../shared/validation/strictValidation.js');
const AppError = require('../../shared/errors/AppError.js');
const { parseEnvironmentEmailSettings } = require('../../modules/organization/domain/environmentEmailSettings.js');
const { requireEnvironmentOu } = require('../../modules/organization/domain/environmentOu.js');

const parseCreateInput = (body) => {
    assertExactKeys(body, ['name', 'description']);
    return {
        name: requireString(body.name, 'name', {
            maxLength: ORGANIZATION_LIMITS.NAME_MAX
        }),
        description: optionalString(body.description, 'description', {
            maxLength: ORGANIZATION_LIMITS.DESCRIPTION_MAX
        })
    };
};

const parseCreateEnvironmentInput = (body) => {
    assertExactKeys(body, ['name', 'description', 'ou', 'emailSettings', 'defaultEmailDomain']);
    const input = parseCreateInput({ name: body.name, description: body.description });
    input.ou = requireEnvironmentOu(body.ou);
    if (body.emailSettings !== undefined && body.defaultEmailDomain !== undefined) {
        throw new AppError({ statusCode: 400, code: 'VALIDATION_ERROR', message: 'Specify emailSettings or defaultEmailDomain, not both' });
    }
    const settings = body.emailSettings === undefined && body.defaultEmailDomain !== undefined
        ? { defaultEmailDomain: body.defaultEmailDomain } : body.emailSettings;
    if (settings !== undefined) input.emailSettings = parseEnvironmentEmailSettings(settings);
    return input;
};

const parseEmailSettingsVersion = (request) => {
    const raw = request.headers['if-match'];
    if (!raw) throw new AppError({ statusCode: 428, code: 'PRECONDITION_REQUIRED', message: 'If-Match is required' });
    const match = String(raw).match(/^(?:(?:W\/)?"(\d+)"|(\d+))$/u);
    const version = match ? Number(match[1] ?? match[2]) : NaN;
    if (!Number.isSafeInteger(version) || version >= Number.MAX_SAFE_INTEGER) {
        throw new AppError({ statusCode: 400, code: 'INVALID_VERSION', message: 'If-Match must contain an email settings version' });
    }
    return version;
};

function createOrganizationHierarchyController({ mutationService }) {
    return {
        getEnvironmentOu: async (request, response) => {
            assertExactKeys(request.query, [], 'query');
            const data = await mutationService.getEnvironmentOu(request.user._id, requireObjectId(request.params.environmentId, 'environmentId'));
            response.setHeader('Cache-Control', 'no-store'); response.setHeader('ETag', `"${data.version}"`);
            response.json({ success: true, data });
        },
        updateEnvironmentOu: async (request, response) => {
            assertExactKeys(request.query, [], 'query');
            assertExactKeys(request.body, ['ou']);
            const data = await mutationService.updateEnvironmentOu(request.user._id, requireObjectId(request.params.environmentId, 'environmentId'),
                { ou: requireEnvironmentOu(request.body.ou) }, parseEmailSettingsVersion(request));
            response.setHeader('Cache-Control', 'no-store'); response.setHeader('ETag', `"${data.version}"`);
            response.json({ success: true, data });
        },
        getEnvironmentEmailSettings: async (request, response) => {
            const data = await mutationService.getEnvironmentEmailSettings(
                request.user._id, requireObjectId(request.params.environmentId, 'environmentId')
            );
            response.json({ success: true, data });
        },

        updateEnvironmentEmailSettings: async (request, response) => {
            const data = await mutationService.updateEnvironmentEmailSettings(
                request.user._id,
                requireObjectId(request.params.environmentId, 'environmentId'),
                parseEnvironmentEmailSettings(request.body),
                parseEmailSettingsVersion(request)
            );
            response.json({ success: true, data });
        },

        createEnvironment: async (request, response) => {
            const systemId = requireObjectId(
                request.params.systemId,
                'systemId'
            );
            const input = parseCreateEnvironmentInput(request.body);
            const data = await mutationService.createEnvironment(
                request.user._id,
                systemId,
                input
            );
            response.status(201).json({ success: true, data });
        },

        createSubEnvironment: async (request, response) => {
            const environmentId = requireObjectId(
                request.params.environmentId,
                'environmentId'
            );
            const input = parseCreateInput(request.body);
            const data = await mutationService.createSubEnvironment(
                request.user._id,
                environmentId,
                input
            );
            response.status(201).json({ success: true, data });
        },

        listFieldCopySources: async (request, response) => {
            const data = await mutationService.listFieldCopySources(request.user._id, requireObjectId(request.params.subEnvironmentId, 'subEnvironmentId'));
            response.json({success:true,data});
        },

        createRoom: async (request, response) => {
            const subEnvironmentId = requireObjectId(
                request.params.subEnvironmentId,
                'subEnvironmentId'
            );
            assertExactKeys(request.body, ['name', 'description', 'requestId', 'fieldCopies']);
            const input = {...parseCreateInput({name:request.body.name,description:request.body.description}),
                requestId: request.body.requestId === undefined ? undefined : requireString(request.body.requestId, 'requestId', {maxLength:100}),
                fieldCopies: request.body.fieldCopies === undefined ? [] : request.body.fieldCopies};
            const data = await mutationService.createRoom(
                request.user._id,
                subEnvironmentId,
                input
            );
            response.status(201).json({ success: true, data });
        }
    };
}

module.exports = createOrganizationHierarchyController;
module.exports.parseCreateInput = parseCreateInput;
module.exports.parseCreateEnvironmentInput = parseCreateEnvironmentInput;
module.exports.parseEmailSettingsVersion = parseEmailSettingsVersion;
