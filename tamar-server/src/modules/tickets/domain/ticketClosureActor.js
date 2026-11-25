'use strict';

const mongoose = require('mongoose');
const { ticketError } = require('./errors.js');

const EXTERNAL_REQUESTER_ROLE = 'EXTERNAL_REQUESTER';
const EXTERNAL_CLOSE_SOURCE = 'ITZI_SELF_CLOSE';
const EXTERNAL_PROFESSIONAL_ROLE = 'EXTERNAL_PROFESSIONAL';
const EXTERNAL_CONNECTION_ROLE = 'EXTERNAL_CONNECTION';
const PROFESSIONAL_CLOSE_SOURCE = 'ITZI_PROFESSIONAL_CLOSE';
const objectId = mongoose.Schema.Types.ObjectId;

// This pointer identifies the protected, immutable identity binding. Never copy
// JWTs, issuer/subject claims or customer-entered identity into ticket history.
const externalActorSchema = new mongoose.Schema({
    source: { type: String, enum: ['ITZI'], required: true },
    integrationClientId: { type: objectId, required: true },
    identityKey: { type: String, required: true, minlength: 64, maxlength: 64, match: /^[a-f0-9]{64}$/ },
    linkId: { type: objectId, required: true },
    actorKind: { type: String, enum: ['PROFESSIONAL', 'CONNECTION'] }
}, { _id: false, strict: 'throw' });

function normalizeExternalClosureActor(actor) {
    const fail = () => { throw ticketError(500, 'INVALID_TICKET_CLOSURE_ACTOR', 'Ticket closure actor is invalid'); };
    if (!actor || typeof actor !== 'object' || Array.isArray(actor)
        || ![Object.prototype, null].includes(Object.getPrototypeOf(actor))) fail();
    const keys = ['source', 'integrationClientId', 'identityKey', 'linkId'];
    const attributed = ['PROFESSIONAL', 'CONNECTION'].includes(actor.actorKind);
    if (attributed) keys.push('actorKind');
    if (Object.keys(actor).length !== keys.length || Object.keys(actor).some(key => !keys.includes(key))
        || actor.source !== 'ITZI' || typeof actor.identityKey !== 'string'
        || actor.identityKey.length !== 64 || !/^[a-f0-9]{64}$/.test(actor.identityKey)) fail();
    for (const key of ['integrationClientId', 'linkId']) {
        const value = actor[key];
        if (!(typeof value === 'string' || value instanceof mongoose.Types.ObjectId)
            || !/^[a-f0-9]{24}$/i.test(String(value)) || String(value).length !== 24) fail();
    }
    return { source: 'ITZI', integrationClientId: String(actor.integrationClientId),
        identityKey: actor.identityKey, linkId: String(actor.linkId), ...(attributed ? { actorKind: actor.actorKind } : {}) };
}

const externalActorRole = actor => actor?.actorKind === 'CONNECTION' ? EXTERNAL_CONNECTION_ROLE : actor?.actorKind === 'PROFESSIONAL' ? EXTERNAL_PROFESSIONAL_ROLE : EXTERNAL_REQUESTER_ROLE;
const externalActorSource = actor => actor?.actorKind === 'CONNECTION' ? 'ITZI_CONNECTION_CLOSE' : actor?.actorKind === 'PROFESSIONAL' ? PROFESSIONAL_CLOSE_SOURCE : EXTERNAL_CLOSE_SOURCE;
const publicExternalActor = actor => ({ kind: externalActorRole(actor), displayName: actor?.actorKind === 'CONNECTION' ? 'חיבור IT-Zi' : actor?.actorKind === 'PROFESSIONAL' ? 'איש מקצוע (Operations)' : 'מבקש הפנייה (IT-Zi)' });
module.exports = { externalActorSchema, normalizeExternalClosureActor, EXTERNAL_REQUESTER_ROLE, EXTERNAL_CLOSE_SOURCE,
    EXTERNAL_PROFESSIONAL_ROLE, EXTERNAL_CONNECTION_ROLE, PROFESSIONAL_CLOSE_SOURCE, externalActorRole, externalActorSource, publicExternalActor };
