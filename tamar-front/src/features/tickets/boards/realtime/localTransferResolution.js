export const LOCAL_TRANSFER_RESOLVED_EVENT = 'tamar:transfer-resolved';

export const publishLocalTransferResolution = (action, transfer) => {
    if (!transfer || typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(LOCAL_TRANSFER_RESOLVED_EVENT, {
        detail: {
            eventType: action === 'accept' ? 'transfer:accepted' : 'transfer:cancelled',
            sourceRoomId: transfer.sourceRoomId,
            destinationRoomId: transfer.destinationRoomId
        }
    }));
};
