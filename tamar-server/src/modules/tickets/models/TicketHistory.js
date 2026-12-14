const mongoose = require('mongoose');
const AppError = require('../../../shared/errors/AppError.js');
const { TICKET_HISTORY_EVENT_VALUES } = require('../domain/constants.js');
const { externalActorSchema, EXTERNAL_REQUESTER_ROLE, EXTERNAL_PROFESSIONAL_ROLE, EXTERNAL_CONNECTION_ROLE, externalActorRole, externalActorSource } = require('../domain/ticketClosureActor.js');

const objectId = mongoose.Schema.Types.ObjectId;
const ticketHistorySchema = new mongoose.Schema({
    ticketId: { type: objectId, ref: 'Ticket', required: true, immutable: true },
    ticketNumber: { type: String, required: true, immutable: true },
    systemId: { type: objectId, required: true, immutable: true },
    environmentId: { type: objectId, required: true, immutable: true },
    subEnvironmentId: { type: objectId, required: true, immutable: true },
    roomId: { type: objectId, required: true, immutable: true },
    eventType: { type: String, enum: TICKET_HISTORY_EVENT_VALUES, required: true, immutable: true },
    actorUserId: { type: objectId, ref: 'User', required: function () { return !this.externalActor; }, immutable: true },
    actorDisplayName: { type: String, immutable: true },
    externalActor: { type: externalActorSchema, immutable: true },
    actorRoleContext: { type: String, required: true, maxlength: 64, immutable: true },
    versionBefore: { type: Number, required: true, min: 0, immutable: true },
    versionAfter: { type: Number, required: true, min: 1, immutable: true },
    changedFields: { type: [String], default: [], immutable: true },
    changes: { type: mongoose.Schema.Types.Mixed, default: {}, immutable: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {}, immutable: true }
}, { collection: 'ticketHistory', timestamps: { createdAt: true, updatedAt: false }, strict: 'throw', versionKey: false });

ticketHistorySchema.pre('validate', function validateHistoryActor() {
    if (this.externalActor && (this.actorUserId || this.eventType !== 'TICKET_CLOSED'
        || this.actorRoleContext !== externalActorRole(this.externalActor) || this.metadata?.source !== externalActorSource(this.externalActor))) {
        throw new Error('External requester attribution is valid only for requester closure history');
    }
    if (!this.externalActor && [EXTERNAL_REQUESTER_ROLE, EXTERNAL_PROFESSIONAL_ROLE, EXTERNAL_CONNECTION_ROLE].includes(this.actorRoleContext)) {
        throw new Error('External requester history requires a verified identity binding');
    }
});

const immutableError = () => { throw new AppError({ statusCode: 405, code: 'TICKET_HISTORY_IMMUTABLE', message: 'Ticket history is append-only' }); };
for (const hook of ['updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete']) {
    ticketHistorySchema.pre(hook, immutableError);
}

ticketHistorySchema.index({ ticketId: 1, createdAt: 1 }, { name: 'ticket_history_chronology' });
ticketHistorySchema.index({ ticketId: 1, versionAfter: 1 }, { name: 'ticket_history_version' });
ticketHistorySchema.index({ actorUserId: 1, createdAt: -1 }, { name: 'ticket_history_actor' });
ticketHistorySchema.index({ actorUserId: 1, eventType: 1, createdAt: -1 }, { name: 'ticket_history_actor_action_time' });
ticketHistorySchema.index({ eventType: 1, createdAt: -1 }, { name: 'ticket_history_event' });

ticketHistorySchema.index({ roomId: 1, createdAt: -1 }, {name:'ticket_history_room_time'});
const TicketHistory = require('../../../infrastructure/database/modelFactory.js').registerModel('TicketHistory', ticketHistorySchema, {"database":"environment","collection":"events","recordKind":"TICKET_HISTORY","route":"ticket"});


module.exports = TicketHistory;
