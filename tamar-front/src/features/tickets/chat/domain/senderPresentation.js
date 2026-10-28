export const senderHue = id => [...String(id || 'unknown')].reduce((hash, char) => ((hash * 31) + char.codePointAt(0)) >>> 0, 0) % 360;
export const senderStyle = (id, own) => ({background: own ? 'var(--color-primary-soft)' : `color-mix(in srgb, hsl(${senderHue(id)} 52% 58%) 16%, var(--color-surface-raised))`, borderColor: own ? 'var(--color-primary)' : `color-mix(in srgb, hsl(${senderHue(id)} 52% 58%) 45%, var(--color-border))`});
export const isOwnMessage = (senderId, currentUserId) => Boolean(senderId && currentUserId && String(senderId) === String(currentUserId));
