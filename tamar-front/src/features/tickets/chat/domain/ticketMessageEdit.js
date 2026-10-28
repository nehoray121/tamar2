// An edit is based on the revision the author actually read, never the latest
// realtime message. Only an explicit new edit may capture a newer revision.
export const beginTicketMessageEdit = (message) => Object.freeze({
    id: message.id,
    ticketId: message.ticketId,
    content: message.content || '',
    messageVersion: message.messageVersion,
    messageEtag: message.messageEtag
});
