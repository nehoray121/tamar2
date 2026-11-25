// The permitted hierarchy may omit the source room. Transfer details already
// authorize the recipient to read that specific room's name; never infer it or
// widen the hierarchy. Resolve once per missing source, with bounded concurrency.
export async function completeTransferSources(items, rooms, getTransfer, signal) {
    const known = new Set(rooms.map(room => String(room.backendId || room.id)));
    const pending = new Map();
    for (const item of items) {
        const source = String(item.transfer?.sourceRoomId || '');
        if (source && item.transfer?.id && !known.has(source)) pending.set(source, item.transfer.id);
    }
    const names = new Map(), entries = [...pending]; let index = 0;
    await Promise.all(Array.from({ length: Math.min(4, entries.length) }, async () => {
        while (index < entries.length) {
            const [source, transferId] = entries[index++];
            try {
                const { data } = await getTransfer(transferId, { signal });
                if (String(data?.transfer?.id) === String(transferId) && String(data?.sourceRoom?.id) === source
                    && typeof data.sourceRoom.name === 'string') names.set(source, data.sourceRoom);
            } catch (error) {
                // A revoked/deleted transfer must not expose cached foreign names.
                if (![403, 404].includes(error.status)) throw error;
            }
        }
    }));
    return items.map(item => ({ ...item, sourceRoom: names.get(String(item.transfer?.sourceRoomId)) }));
}
