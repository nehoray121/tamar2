// Configured claims are read from the verified JWT payload only. Prototype
// properties must never become identity data or API scope grants.
const readVerifiedClaim = (claims, name) => {
    if (!name || !claims || typeof claims !== 'object' || Array.isArray(claims)) return undefined;
    if (Object.hasOwn(claims, name)) return claims[name];
    return name.split('.').reduce((value, part) => (
        value && typeof value === 'object' && !Array.isArray(value)
            && Object.hasOwn(value, part) ? value[part] : undefined
    ), claims);
};

module.exports = { readVerifiedClaim };
