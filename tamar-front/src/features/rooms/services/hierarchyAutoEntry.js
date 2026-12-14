import { canCreateRoomFor, canCreateSubEnvironmentFor } from './hierarchyCreationCapabilities.js';

/**
 * Single-choice navigation over the COMPLETE hierarchy returned by the existing
 * authenticated organization API. This is a navigation policy, not authorization.
 * Never pass a search/filter result or an untrusted catalog to this policy.
 */
const active = (items) => (Array.isArray(items) ? items : []).filter(
    (item) => item && typeof item.id === 'string' && item.id && item.isActive !== false
);
const sameSystem = (parent, child) => !parent.systemId || !child.systemId
    || parent.systemId === child.systemId;

export const getEntryHierarchy = (hierarchy = {}) => {
    const environments = active(hierarchy.environments);
    const environmentById = new Map(environments.map((item) => [item.id, item]));
    const subEnvironments = active(hierarchy.subEnvironments).filter((sub) => {
        const environment = environmentById.get(sub.environmentId);
        return environment && sameSystem(environment, sub);
    });
    const subEnvironmentById = new Map(subEnvironments.map((item) => [item.id, item]));
    const rooms = active(hierarchy.rooms).filter((room) => {
        const sub = subEnvironmentById.get(room.subEnvironmentId);
        const environment = environmentById.get(room.environmentId);
        return sub && environment && sub.environmentId === room.environmentId
            && sameSystem(sub, room) && sameSystem(environment, room);
    });
    return { environments, subEnvironments, rooms };
};

// Resolve IDs to canonical objects only. Old display names cannot grant access.
export const findValidatedSelection = (hierarchy, selection = {}) => {
    const { environments, subEnvironments, rooms } = getEntryHierarchy(hierarchy);
    const requested = selection || {};
    if (requested.intent === 'environments') return { environment: null, subEnvironment: null, room: null };
    let room = requested.intent === 'directory' ? null : rooms.find((item) => item.id === requested.roomId) || null;
    const environmentId = requested.environmentId || room?.environmentId;
    const environment = environments.find((item) => item.id === environmentId) || null;
    if (!environment) return { environment: null, subEnvironment: null, room: null };
    if (room?.environmentId !== environment.id) room = null;
    const subEnvironmentId = requested.subEnvironmentId || room?.subEnvironmentId;
    const subEnvironment = subEnvironments.find((item) => item.id === subEnvironmentId
        && item.environmentId === environment.id) || null;
    if (!subEnvironment || room?.subEnvironmentId !== subEnvironment.id) room = null;
    const directoryRoom = requested.intent === 'directory' && rooms.find((item) =>
        item.id === requested.directoryRoomId && item.environmentId === environment.id
        && (!subEnvironment || item.subEnvironmentId === subEnvironment.id));
    return { environment, subEnvironment, room, ...(directoryRoom ? { directoryRoom } : {}) };
};

export const resolveSingleChoiceEntry = (hierarchy, requested = {}, capabilities = {}, { preserveCreationDirectory = false } = {}) => {
    const { environments, subEnvironments, rooms } = getEntryHierarchy(hierarchy);
    const explicit = ['environments', 'directory', 'room'].includes(requested?.intent);
    let { environment, subEnvironment, room } = findValidatedSelection(hierarchy, explicit
        ? requested : { environmentId: requested?.environmentId });
    // Intentional browsing and explicit room links are distinct from automatic
    // entry; a stale direct link must never substitute another available room.
    if (explicit) {
        return { environment, subEnvironment, room };
    }
    const roomEnvironmentIds = new Set(rooms.map((item) => item.environmentId));
    const choices = roomEnvironmentIds.size ? environments.filter((item) => roomEnvironmentIds.has(item.id)) : environments;
    if (!environment && choices.length === 1) environment = choices[0];
    if (!environment) return { environment: null, subEnvironment: null, room: null };
    const children = subEnvironments.filter((item) => item.environmentId === environment.id);
    const canCreate = preserveCreationDirectory && (children.some((sub) => canCreateRoomFor({
        selectedEnvironment: environment, subEnvironment: sub, capabilities
    })) || Boolean(capabilities?.canCreateRoom && canCreateSubEnvironmentFor({
        selectedEnvironment: environment, capabilities
    })));
    const roomChoices = rooms.filter((item) => item.environmentId === environment.id);
    if (roomChoices.length === 1 && !canCreate) {
        room = roomChoices[0];
        subEnvironment = children.find((item) => item.id === room.subEnvironmentId);
        return { environment, subEnvironment, room };
    }
    const roomParentIds = new Set(roomChoices.map((item) => item.subEnvironmentId));
    if (!preserveCreationDirectory && roomParentIds.size > 0) {
        return {
            environment,
            subEnvironment: roomParentIds.size === 1 ? children.find((item) => roomParentIds.has(item.id)) : null,
            room: null,
            ...(roomParentIds.size > 1 ? { directoryView: 'sub_envs' } : {})
        };
    }
    return { environment, subEnvironment: null, room: null };
};

