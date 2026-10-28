'use strict';
const Room = require('../../../organization/models/Room.js');
const SubEnvironment = require('../../../organization/models/SubEnvironment.js');
const Environment = require('../../../organization/models/Environment.js');
const System = require('../../../organization/models/System.js');

const compare = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const matches = (expression, value) => {
    expression.lastIndex = 0;
    return expression.test(String(value || ''));
};

class TicketTransferTargetRepository {
    // The caller has checked transfer authority on a ticket in this System.
    // Resolve its operational registry first, then query only those Environment
    // databases. An ordinary Mongo $lookup cannot join the central registry.
    async list({ systemId, excludedRoomId, environmentId, subEnvironmentId, search, page, limit }) {
        const system = await System.findOne({ _id: systemId, isActive: true, archivedAt: null }).lean().exec();
        if (!system) return { items: [], totalItems: 0 };
        const environments = await Environment.find({ systemId, isActive: true, archivedAt: null,
            ...(environmentId ? { _id: environmentId } : {}) }).lean().exec();
        if (!environments.length) return { items: [], totalItems: 0 };
        const environmentIds = environments.map(environment => environment._id);
        const subs = await SubEnvironment.find({ systemId, environmentId: { $in: environmentIds },
            isActive: true, archivedAt: null, ...(subEnvironmentId ? { _id: subEnvironmentId } : {}) }).lean().exec();
        if (!subs.length) return { items: [], totalItems: 0 };
        const rooms = await Room.find({ systemId, environmentId: { $in: environmentIds },
            subEnvironmentId: { $in: subs.map(sub => sub._id) }, _id: { $ne: excludedRoomId },
            isActive: true, archivedAt: null }).lean().exec();
        const environmentsById = new Map(environments.map(environment => [String(environment._id), environment]));
        const subsById = new Map(subs.map(sub => [String(sub._id), sub]));
        const rows = rooms.flatMap(room => {
            const sub = subsById.get(String(room.subEnvironmentId));
            const environment = environmentsById.get(String(room.environmentId));
            if (!sub || !environment || String(sub.environmentId) !== String(environment._id)
                || String(sub.systemId) !== String(system._id)) return [];
            if (search && ![room.name, room.key, sub.name, environment.name].some(value => matches(search, value))) return [];
            return [{ _id: room._id, key: room.key, name: room.name,
                environment: { _id: environment._id, name: environment.name },
                subEnvironment: { _id: sub._id, name: sub.name } }];
        });
        rows.sort((left, right) => compare(left.environment.name, right.environment.name)
            || compare(left.subEnvironment.name, right.subEnvironment.name)
            || compare(left.name, right.name) || compare(String(left._id), String(right._id)));
        return { items: rows.slice((page - 1) * limit, page * limit), totalItems: rows.length };
    }
}

module.exports = TicketTransferTargetRepository;
