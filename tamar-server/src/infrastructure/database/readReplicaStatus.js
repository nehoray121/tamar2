'use strict';

// MongoDB 4.2.0 predates the hello command. Newer servers also support
// isMaster and return the legacy primary flag when invoked by this name.
async function readReplicaStatus(admin) {
    const status = await admin.command({ isMaster: 1 });
    return { ...status, isWritablePrimary: status.ismaster === true };
}

module.exports = { readReplicaStatus };
