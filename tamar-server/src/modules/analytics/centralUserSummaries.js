'use strict';

const User = require('../users/models/User.js');

// One central query per authorized page. No cross-database populate and no
// per-event user query; deleted actors retain their immutable identity reference.
async function attachActorSummaries(events, { session } = {}) {
    const ids = [...new Set(events.map(event => event.actorUserId?._id || event.actorUserId).filter(Boolean).map(String))];
    if (!ids.length) return events;
    const users = await User.find({ _id: { $in: ids } }).select('_id displayName email')
        .session(session || null).lean().exec();
    const byId = new Map(users.map(user => [String(user._id), user]));
    return events.map(event => ({ ...event,
        actorUserId: byId.get(String(event.actorUserId?._id || event.actorUserId)) || event.actorUserId
    }));
}

async function attachWorkloadSummaries(rows, { session } = {}) {
    const ids = [...new Set(rows.map(row => row.userId || row._id).filter(Boolean).map(String))];
    if (!ids.length) return [];
    const users = await User.find({ _id: { $in: ids }, isActive: true }).select('_id displayName')
        .session(session || null).lean().exec();
    const byId = new Map(users.map(user => [String(user._id), user]));
    return rows.flatMap(row => {
        const userId = String(row.userId || row._id); const user = byId.get(userId);
        return user ? [{ userId, name: user.displayName, total: row.total, urgent: row.urgent, slaBreached: row.slaBreached }] : [];
    }).sort((left, right) => right.total - left.total || String(left.name).localeCompare(String(right.name)));
}

module.exports = { attachActorSummaries, attachWorkloadSummaries };
