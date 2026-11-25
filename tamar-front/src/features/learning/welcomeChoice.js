const prefix = 'tamar:learning:welcome:';
const sessionChoices = new Map();

export const welcomeChoiceKey = userId => prefix + userId;

export function hasWelcomeChoice(userId) {
    if (sessionChoices.get(userId) === 'unsaved') return true;
    try {
        return window.localStorage.getItem(welcomeChoiceKey(userId)) === 'seen';
    } catch {
        return sessionChoices.has(userId);
    }
}

export function acknowledgeWelcome(userId) {
    try {
        window.localStorage.setItem(welcomeChoiceKey(userId), 'seen');
        sessionChoices.set(userId, 'saved');
    } catch {
        sessionChoices.set(userId, 'unsaved');
    }
}
