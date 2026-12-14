import { authenticatedHttpClient } from './authenticatedHttpClient.js';
import { serializeBoardQuery, serializeCategoryQuery } from './boardQuerySerializer.js';
import { requireBoardType } from '../domain/boardTypes.js';
import { invalidateTicketPages } from './ticketPageCache.js';

const encode = (value) => encodeURIComponent(String(value));
const boardPath = (roomId, boardType) => requireBoardType(boardType) === 'INTAKE'
    ? `/api/itzi/rooms/${encode(roomId)}`
    : `/api/rooms/${encode(roomId)}/boards/${encode(boardType)}`;
const withQuery = (path, query) => query ? `${path}?${query}` : path;

export const createTicketBoardsApi = (request = authenticatedHttpClient) => ({
    getBoardItems({ roomId, boardType, query, signal }) {
        return request(withQuery(`${boardPath(roomId, boardType)}/items`, serializeBoardQuery(boardType, query)), { signal, notifyOnError: false });
    },
    getBoardCategories({ roomId, boardType, query, signal }) {
        return request(withQuery(`${boardPath(roomId, boardType)}/categories`, serializeCategoryQuery(query)), { signal, notifyOnError: false });
    },
    createBoardCategory({ roomId, boardType, input, signal }) {
        return request(`${boardPath(roomId, boardType)}/categories`, { method: 'POST', body: input, signal });
    },
    updateBoardCategory({ roomId, boardType, categoryId, input, ifMatch, signal }) {
        return request(`${boardPath(roomId, boardType)}/categories/${encode(categoryId)}`, {
            method: 'PATCH', body: input, signal, headers: { 'If-Match': ifMatch }
        });
    },
    archiveBoardCategory({ roomId, boardType, categoryId, ifMatch, signal }) {
        return request(`${boardPath(roomId, boardType)}/categories/${encode(categoryId)}/archive`, {
            method: 'POST', body: {}, signal, headers: { 'If-Match': ifMatch }
        });
    },
    getBoardItemState({ roomId, boardType, itemId, signal }) {
        return request(`${boardPath(roomId, boardType)}/items/${encode(itemId)}/state`, { signal });
    },
    updateBoardItemState({ roomId, boardType, itemId, input, ifMatch, signal }) {
        return request(`${boardPath(roomId, boardType)}/items/${encode(itemId)}/state`, {
            method: 'PATCH', body: input, signal, headers: { 'If-Match': ifMatch }
        });
    }
});

export const ticketBoardsApi = createTicketBoardsApi(async (path, options) => {
    const result = await authenticatedHttpClient(path, options);
    if (options.method && options.method !== 'GET') {
        const match = /^\/api\/rooms\/([^/]+)\/boards\/([^/]+)\//u.exec(path);
        if (match) invalidateTicketPages([decodeURIComponent(match[1])], decodeURIComponent(match[2]));
    }
    return result;
});
