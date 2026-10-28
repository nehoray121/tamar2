'use strict';
// Compatibility tests must never open a MongoDB connection, regardless of env.
const mongoose = require('mongoose');
const denied = () => { throw new Error('DATABASE_ACCESS_FORBIDDEN_IN_COMPATIBILITY_TESTS'); };
mongoose.Connection.prototype.openUri = denied;
mongoose.mongo.MongoClient.prototype.connect = denied;
mongoose.mongo.MongoClient.connect = denied;
