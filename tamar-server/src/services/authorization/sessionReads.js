// MongoDB does not support parallel operations on one transaction session.
// Accept lazy operations so even exec() cannot start before its predecessor ends.
const sessionReads = async (operations, { session } = {}) => {
    if (!session) return Promise.all(operations.map((operation) => operation()));
    const results = [];
    for (const operation of operations) results.push(await operation());
    return results;
};

module.exports = { sessionReads };
