const User = require('../../users/models/User.js');
const { Link } = require('../../itzi/models.js');

// Callers supply only references from already-authorized rows. No membership
// filter: an action belongs to its performer even after they leave a room.
async function actorNames(ids, session) {
    const unique = [...new Set(ids.filter(Boolean).map(String))];
    if (!unique.length) return new Map();
    const users = await User.find({ _id: { $in: unique } }).select('_id displayName')
        .session(session || null).lean().exec();
    return new Map(users.map(user => [String(user._id), user.displayName]));
}

async function snapshotName(actorId, session) {
    const names = await actorNames([actorId], session);
    const name = names.get(String(actorId));
    if (!name) throw new Error('Authenticated action actor has no display name');
    return name;
}

function actionActor(reference, event, names) {
    const id = reference || event?.actorUserId;
    const matches = !reference || !event?.actorUserId && !event?.externalActor || String(reference) === String(event?.actorUserId);
    return { id: id ? String(id) : null,
        displayName: (matches && event?.actorDisplayName) || names.get(String(id)) || null };
}

// A historic external closure carries a protected link and subject key. A link
// can be rebound, so matching just the ticket, or just the current owner, is unsafe.
async function linkedExternalNames(entries, session) {
    const ids = [...new Set(entries.filter(e => !e.actorDisplayName && e.externalActor?.linkId)
        .map(e => String(e.externalActor.linkId)))];
    const names = new Map();
    if (!ids.length) return names;
    const links = await Link.find({ _id: { $in: ids } })
        .select('ticketId integrationClientId identityBinding.key identityBinding.displayName requesterBinding.key requesterBinding.displayName')
        .session(session || null).lean().exec();
    for (const link of links) {
        for (const binding of [link.requesterBinding, link.identityBinding]) {
            if (binding?.key && binding.displayName) {
                names.set([link.ticketId, link._id, link.integrationClientId, binding.key].join(':'), binding.displayName);
            }
        }
    }
    return names;
}

const externalReferenceKey = (ticketId, actor) => actor
    ? [ticketId, actor.linkId, actor.integrationClientId, actor.identityKey].join(':') : null;

module.exports = { actorNames, snapshotName, actionActor, linkedExternalNames, externalReferenceKey };
