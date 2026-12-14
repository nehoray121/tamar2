export const personalNumberHint = () => 'יש להזין מזהה משתמש. הערך נשמר כפי שהוזן, ללא הגבלת אורך או סוג תווים.';

export const validateUserCreation = (draft, identity = {}) => {
    const errors = validateRoomMembership(draft);
    if (!draft.displayName?.trim() || draft.displayName.trim().length > 200) {
        errors.displayName = 'יש להזין שם מלא (עד 200 תווים).';
    }
    return errors;
};

export const validateRoomMembership = (draft) => {
    const errors = {};
    if (typeof draft.personalNumber !== 'string' || !draft.personalNumber.trim()) {
        errors.personalNumber = 'יש להזין מספר אישי.';
    }
    if (!draft.role || !draft.scope) errors.scope = 'יש לבחור תפקיד ותחום הרשאה תקינים.';
    return errors;
};
