'use strict';
// Child-process wiring fixture only. Never packaged or used as a production loader.
require('./no-database.cjs');
const database = require('../../src/infrastructure/database/database.js');
database.connectToDatabase = async () => process.send?.({ fixture: 'database-connect-stub' });
database.disconnectFromDatabase = async () => process.send?.({ fixture: 'database-disconnect-stub' });
require('../../src/modules/sla/slaSchemas.js').ensureSlaStorage = async () => {};
// Real worker scheduling is tested separately; registry reads here use no persistence.
const Environment = require('../../src/modules/organization/models/Environment.js');
Environment.find = () => ({ select() { return this; }, lean() { return this; }, async exec() { return []; } });
const Email = require('../../src/modules/customerNotifications/CustomerNotificationWorker.js');
Email.prototype.cycle = async () => ({ processed: 0 });
