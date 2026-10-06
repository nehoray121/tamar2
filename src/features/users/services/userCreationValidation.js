export const personalNumberHint = (identity = {}) => identity.personalNumberHint
    || 'יש להזין מספר אישי בהתאם לפורמט המוגדר במערכת, כולל אפסים מובילים.';

export const validateUserCreation = (draft, identity = {}) => {
    const errors = {};
    const value = typeof draft.personalNumber === 'string' ? draft.personalNumber : '';
    if (!value.trim()) {
        errors.personalNumber = 'יש להזין מספר אישי.';
    } else if (!identity.personalNumberPattern) {
        errors.personalNumber = 'כללי המספר האישי טרם נטענו. יש להמתין לטעינה או לנסות שוב.';
    } else {
        try {
            const pattern = new RegExp(identity.personalNumberPattern, identity.personalNumberFlags || 'u');
            // The draft and request keep the original string. Never use the search normalizer here.
            if (value.length > 128 || /[\u0000-\u001F\u007F]/u.test(value) || !pattern.test(value)) {
                errors.personalNumber = personalNumberHint(identity);
            }
        } catch {
            errors.personalNumber = 'לא ניתן לטעון את כללי המספר האישי. יש לרענן את אפשרויות היצירה.';
        }
    }
    if (!draft.displayName?.trim() || draft.displayName.trim().length > 200) {
        errors.displayName = 'יש להזין שם מלא (עד 200 תווים).';
    }
    if (draft.email?.trim() && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(draft.email.trim()) || draft.email.trim().length > 320)) {
        errors.email = 'יש להזין כתובת דואר אלקטרוני תקינה או להשאיר את השדה ריק.';
    }
    if (!draft.role || !draft.scope) errors.scope = 'יש לבחור תפקיד ותחום הרשאה תקינים.';
    return errors;
};
