const { hasGlobalAdministratorGrant } = require('../../shared/auth/policy/authority.js');
const mongoose = require('mongoose');
const { AsyncLocalStorage } = require('node:async_hooks');
const { createHash } = require('node:crypto');
const { DATABASES, environmentDatabaseName, isEnvironmentDatabaseName, SUFFIX_LENGTHS, prepareDatabase } = require('./topology.js');
const contextStorage = new AsyncLocalStorage();
const definitions = new Map();
const validationConnection = mongoose.createConnection();
const SYSTEM_TASKS = new Set(['BOOTSTRAP', 'TEST_FIXTURE', 'MIGRATION', 'SLA_WORKER', 'CUSTOMER_EMAIL_WORKER', 'ITZI_OPERATIONS_WORKER', 'TRANSFER_TARGET_LOOKUP', 'TICKET_REFERENCES', 'USER_LIFECYCLE', 'ACCESS_OPTIONS']);
const oid = value => new mongoose.Types.ObjectId(String(value));
const keyOf = value => value == null ? '' : String(value);
const failure = (code, message, statusCode = 503) => Object.assign(new Error(message), { code, statusCode });

function withDatabaseContext(input, fn) {
    if (input.systemTask && !SYSTEM_TASKS.has(input.systemTask)) throw failure('INVALID_DATABASE_TASK', 'Unknown server task');
    const context = Object.freeze({
        ...input,
        environmentIds: input.environmentIds ? Object.freeze(input.environmentIds.map(keyOf)) : undefined,
        systemIds: input.systemIds ? Object.freeze(input.systemIds.map(keyOf)) : undefined,
        roomIds: input.roomIds ? Object.freeze(input.roomIds.map(keyOf)) : undefined,
        cache: new Map()
    });
    return contextStorage.run(context, async () => await fn());
}
function withActorDatabaseContext(actorId, fn, options = {}) {
    return withDatabaseContext({ actorId: keyOf(actorId), session: options.session }, fn);
}
function getDatabaseContext() { return contextStorage.getStore(); }
function enterTestDatabaseContext() {
    if (process.env.NODE_ENV !== 'test' || !process.env.TAMAR_TEST_OWNERSHIP) throw failure('TEST_CONTEXT_FORBIDDEN', 'Owned test fixture context required');
    contextStorage.enterWith(Object.freeze({ systemTask: 'TEST_FIXTURE', cache: new Map() }));
}
function connectionFor(scope) {
    if (!DATABASES[scope]) throw failure('INVALID_DATABASE_SCOPE', 'Unknown central scope');
    return mongoose.connection.useDb(DATABASES[scope], { useCache: true });
}
function getDirectoryCollection() { return connectionFor('management').collection('ticketDirectory'); }
function registryCollection() { return connectionFor('management').collection('organizationRegistry'); }
function inSession(options = {}) { return options.session ? { session: options.session } : {}; }

async function registryRows(context = getDatabaseContext(), options = {}) {
    if (mongoose.connection.readyState !== 1) throw failure('DATABASE_NOT_READY', 'Database connection is unavailable');
    if (!context) throw failure('DATABASE_CONTEXT_REQUIRED', 'An explicit authorized request or server task context is required', 403);
    const session = options.session || context.session;
    const cached = context.cache?.get('registry');
    if (cached) return cached;
    const resolve = async () => {
        let filter = { recordKind: 'ENVIRONMENT', provisioningState: 'READY' };
        if (context.environmentIds) filter._id = { $in: context.environmentIds.map(oid) };
        else if (context.systemIds) filter.systemId = { $in: context.systemIds.map(oid) };
        else if (context.systemTask === 'USER_LIFECYCLE') {
            if (typeof context.targetUserId === 'number' || !mongoose.isValidObjectId(context.targetUserId)) throw failure('INVALID_LIFECYCLE_TARGET', 'Lifecycle target required');
            const target = oid(context.targetUserId);
            const memberships = await connectionFor('users').collection('memberships').find({ userId: target }, inSession({ session })).toArray();
            const locations = await getDirectoryCollection().find({ activeAssigneeIds: target }, { ...inSession({ session }), projection: { storageEnvironmentId: 1, currentEnvironmentId: 1 } }).toArray();
            const envIds = [...new Set([...locations.flatMap(row => [row.storageEnvironmentId, row.currentEnvironmentId]), ...memberships.map(m => m.environmentId)].filter(Boolean).map(keyOf))];
            const systems = memberships.filter(m => m.role === 'SUPER_ADMIN').map(m => m.systemId).filter(Boolean);
            filter.$or = [{ _id: { $in: envIds.map(oid) } }, { systemId: { $in: systems } }];
        } else if (!context.systemTask) {
            if (typeof context.actorId === 'number' || !mongoose.isValidObjectId(context.actorId)) throw failure('DATABASE_CONTEXT_FORBIDDEN', 'Authenticated account required', 403);
            const user = await connectionFor('users').collection('users').findOne({ _id: oid(context.actorId), isActive: true }, { ...inSession({ session }), projection: { _id: 1, isActive: 1, globalAdminGrant: 1 } });
            if (!user) return [];
            const memberships = await connectionFor('users').collection('memberships').find({ userId: user._id, isActive: true, revokedAt: null, revokedBy: null }, inSession({ session })).toArray();
            const envIds = memberships.map(m => m.environmentId).filter(Boolean);
            const systems = memberships.filter(m => m.role === 'SUPER_ADMIN').map(m => m.systemId).filter(Boolean);
            if (!hasGlobalAdministratorGrant(user)) filter.$or = [{ _id: { $in: envIds } }, { systemId: { $in: systems } }];
        }
        const rows = await registryCollection().find(filter, { ...inSession({ session }), projection: { _id: 1, systemId: 1, databaseName: 1, connectionKey: 1, provisioningState: 1, schemaVersion: 1 } }).sort({ _id: 1 }).toArray();
        for (const row of rows) {
            if (!isEnvironmentDatabaseName(row.databaseName, row._id) || row.connectionKey !== 'primary' || row.schemaVersion !== 1) throw failure('ENVIRONMENT_ROUTING_INVALID', 'Registry routing metadata is invalid');
        }
        return rows;
    };
    const pending = resolve();
    context.cache?.set('registry', pending);
    try { return await pending; } catch (error) { context.cache?.delete('registry'); throw error; }
}

function valuesFor(filter, name) {
    if (!filter || typeof filter !== 'object') return [];
    const direct = filter[name];
    const values = direct && typeof direct === 'object' && !(direct instanceof mongoose.Types.ObjectId)
        ? direct.$in || (direct.$eq ? [direct.$eq] : []) : direct ? [direct] : [];
    return [...values, ...(filter.$and || []).flatMap(row => valuesFor(row, name))].filter(Boolean);
}
function referenceFilter(definition, filter) {
    const context = getDatabaseContext();
    if (context?.systemTask !== 'TICKET_REFERENCES' || definition.name !== 'Room') return filter;
    if (!context.roomIds?.length || !context.systemIds?.length) throw failure('TICKET_REFERENCE_SCOPE_REQUIRED','Exact ticket hierarchy references are required',403);
    return {$and:[filter,{_id:{$in:context.roomIds.map(oid)},systemId:{$in:context.systemIds.map(oid)}}]};
}
function routeFilter(filter, ticketModel) {
    if (!filter || typeof filter !== 'object') return {};
    const permitted = new Set(ticketModel ? ['systemId','environmentId','currentRoomId','originalRoomId','visibleRoomIds','activeAssigneeIds','ticketNumber','sequenceNumber','activeTransferId','creationRequestKey'] : ['systemId']);
    const result = {};
    for (const [key, value] of Object.entries(filter)) {
        if (key === '$and' || key === '$or') result[key] = value.map(row => routeFilter(row, ticketModel));
        else if (key === '_id' && ticketModel) result._id = castDirectoryIds(value);
        else if (key === 'ticketId' && !ticketModel) result._id = castDirectoryIds(value);
        else if (permitted.has(key)) result[key === 'environmentId' ? 'currentEnvironmentId' : key] = /Ids?$/.test(key) ? castDirectoryIds(value) : value;
    }
    return result;
}
function castDirectoryIds(value) {
    if (typeof value === 'string' && /^[a-fA-F0-9]{24}$/.test(value)) return oid(value);
    if (Array.isArray(value)) return value.map(castDirectoryIds);
    if (value && typeof value === 'object' && !(value instanceof mongoose.Types.ObjectId) && !(value instanceof Date) && !(value instanceof RegExp)) {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, castDirectoryIds(item)]));
    }
    return value;
}
async function modelsForQuery(definition, filter = {}, options = {}, payload) {
    const context = getDatabaseContext();
    if (context?.systemTask === 'TICKET_REFERENCES' && (payload || !['Room','SubEnvironment'].includes(definition.name))) throw failure('TICKET_REFERENCE_SCOPE_REQUIRED','Ticket reference context permits hierarchy metadata only',403);
    const session = options.session || context?.session;
    let rows;
    const explicit = valuesFor(payload || filter, 'storageEnvironmentId');
    const directEnv = definition.route !== 'ticket' && definition.name !== 'Ticket' ? valuesFor(payload || filter, 'environmentId') : [];
    rows = await registryRows(context, { session });
    if (definition.route === 'ticket' || definition.name === 'Ticket') {
        if (payload && definition.name === 'Ticket') {
            const room = await locateNode(payload.originalRoomId || payload.currentRoomId, rows, { session }, 'ROOM');
            if (!room) throw failure('TICKET_ORIGIN_NOT_FOUND', 'Original room cannot be routed', 404);
            payload.storageEnvironmentId = room.environmentId;
            rows = rows.filter(row => keyOf(row._id) === keyOf(room.environmentId));
        } else if (payload && !payload.ticketId && definition.name !== 'Ticket') {
            const room = await locateNode(payload.roomId, rows, { session }, 'ROOM');
            if (!room) throw failure('EVENT_ROOM_NOT_FOUND', 'Event owner room cannot be routed', 404);
            rows = rows.filter(row => keyOf(row._id) === keyOf(room.environmentId));
        } else {
            let directoryFilter = routeFilter(filter, definition.name === 'Ticket');
            const ids = rows.map(row => row._id);
            if (!context?.systemTask || context.systemTask === 'TRANSFER_TARGET_LOOKUP') {
                directoryFilter = { $and: [directoryFilter, { $or: [{ storageEnvironmentId: { $in: ids } }, { currentEnvironmentId: { $in: ids } }, { visibleEnvironmentIds: { $in: ids } }] }] };
            } else if (context.systemTask === 'USER_LIFECYCLE') {
                directoryFilter = { $and: [directoryFilter, { storageEnvironmentId: { $in: ids } }] };
            } else if (context.environmentIds) {
                directoryFilter = { $and: [directoryFilter, { storageEnvironmentId: { $in: ids } }] };
            } else {
                directoryFilter = { $and: [directoryFilter, { $or: [{storageEnvironmentId:{$in:ids}},{currentEnvironmentId:{$in:ids}},{visibleEnvironmentIds:{$in:ids}}] }] };
            }
            const locations = await getDirectoryCollection().distinct('storageEnvironmentId', directoryFilter, inSession({ session }));
            const locationIds = new Set(locations.map(keyOf));
            // Visibility may route into the immutable origin store outside current operational Environment.
            rows = locations.length ? await registryCollection().find({ recordKind: 'ENVIRONMENT', provisioningState: 'READY', _id: { $in: locations } }, inSession({ session })).toArray() : [];
            rows = rows.filter(row => locationIds.has(keyOf(row._id)));
        }
    } else {
        if (directEnv.length) { const ids = new Set(directEnv.map(keyOf)); rows = rows.filter(row => ids.has(keyOf(row._id))); }
        const systems = valuesFor(payload || filter, 'systemId');
        if (systems.length) { const ids = new Set(systems.map(keyOf)); rows = rows.filter(row => ids.has(keyOf(row.systemId))); }
        const roomIds = definition.route === 'room' ? valuesFor(payload || filter, 'roomId') : [];
        if (definition.name === 'OrganizationSetting' && !roomIds.length && (payload || filter).scopeType === 'ROOM') roomIds.push(...valuesFor(payload || filter, 'scopeId'));
        if (definition.name === 'TamarSlaPolicy' && !roomIds.length) roomIds.push(...valuesFor(payload || filter, '_id'));
        if (roomIds.length) {
            const locations = [];
            for (const id of roomIds) { const room = await locateNode(id, rows, { session }, 'ROOM'); if (room) locations.push(keyOf(room.environmentId)); }
            rows = rows.filter(row => locations.includes(keyOf(row._id)));
        }
    }
    if (explicit.length) { const ids = new Set(explicit.map(keyOf)); rows = rows.filter(row => ids.has(keyOf(row._id))); }
    return rows.map(row => physicalModel(definition, row));
}
async function locateNode(id, rows, options = {}, recordKind) {
    if (typeof id === 'number' || !mongoose.isValidObjectId(id)) return null;
    const context = getDatabaseContext(), cacheKey = 'node:' + keyOf(id);
    const prior = context?.cache.get(cacheKey);
    if (prior) return prior;
    for (const row of rows) {
        const doc = await mongoose.connection.useDb(row.databaseName, { useCache: true }).collection('organizationNodes').findOne({ _id: oid(id), ...(recordKind ? { recordKind } : {}) }, inSession(options));
        if (doc) { context?.cache.set(cacheKey, doc); return doc; }
    }
    return null;
}
function physicalModel(definition, registry) {
    if (!isEnvironmentDatabaseName(registry.databaseName, registry._id) || registry.connectionKey !== 'primary' || registry.provisioningState !== 'READY' || registry.schemaVersion !== 1) throw failure('ENVIRONMENT_NOT_READY', 'Environment is unavailable');
    const connection = mongoose.connection.useDb(registry.databaseName, { useCache: true });
    const model = connection.models[definition.name] || connection.model(definition.name, definition.schema, definition.collection);
    model.$storageEnvironmentId = registry._id;
    return model;
}
async function modelForEnvironment(name, id, options = {}) {
    const definition = definitions.get(name);
    if (!definition || definition.database !== 'environment') throw failure('MODEL_BINDING_MISSING', 'Unknown Environment model');
    const row = await registryCollection().findOne({ _id: oid(id), recordKind: 'ENVIRONMENT', provisioningState: 'READY' }, inSession(options));
    if (!row) throw failure('ENVIRONMENT_NOT_READY', 'Environment is unavailable', 503);
    return physicalModel(definition, row);
}
async function synchronizeDirectory(ticket, session) {
    const value=ticket?.toObject?ticket.toObject():ticket;
    if(!value?._id)return;
    const existing=await getDirectoryCollection().findOne({_id:value._id},inSession({session}));
    if(existing&&keyOf(existing.storageEnvironmentId)!==keyOf(value.storageEnvironmentId))throw failure('IMMUTABLE_TICKET_STORAGE','Ticket storage ownership cannot change',409);
    const environments=[...new Set([...(existing?.visibleEnvironmentIds||[]),value.storageEnvironmentId,value.environmentId].filter(Boolean).map(keyOf))].map(oid);
    const record={
        _id:value._id,systemId:value.systemId,storageEnvironmentId:value.storageEnvironmentId,
        originEnvironmentId:value.storageEnvironmentId,currentEnvironmentId:value.environmentId,
        originalRoomId:value.originalRoomId,currentRoomId:value.currentRoomId,visibleRoomIds:value.visibleRoomIds,
        visibleEnvironmentIds:environments,ticketNumber:value.ticketNumber,sequenceNumber:value.sequenceNumber,
        ...(typeof value.creationRequestKey === 'string' ? {creationRequestKey:value.creationRequestKey} : {}),
        activeAssigneeIds:value.activeAssigneeIds||[],activeTransferId:value.activeTransferId||null,
        status:value.status,version:value.version,createdAt:value.createdAt,updatedAt:value.updatedAt
    };
    await getDirectoryCollection().replaceOne({_id:value._id},record,{...inSession({session}),upsert:true});
}
function compareValues(a, b) {
    if (a == null && b == null) return 0;
    if (a == null) return -1; if (b == null) return 1;
    if (a instanceof Date) a = a.getTime(); else if (typeof a === 'object') a = String(a);
    if (b instanceof Date) b = b.getTime(); else if (typeof b === 'object') b = String(b);
    return a < b ? -1 : a > b ? 1 : 0;
}
const getPath = (value, key) => key.split('.').reduce((row, name) => row?.[name], value);
function sortRows(rows, sort) {
    if (!sort) return rows;
    const entries = typeof sort === 'string' ? sort.split(/\s+/).filter(Boolean).map(k => [k.replace(/^-/, ''), k.startsWith('-') ? -1 : 1]) : Object.entries(sort);
    return rows.sort((a,b) => { for (const [key, direction] of entries) { const order = compareValues(getPath(a,key),getPath(b,key)); if (order) return order * (direction === 'desc' ? -1 : Number(direction)); } return 0; });
}
class RoutedQuery {
    constructor(definition, method, args, raw = false) { Object.assign(this,{definition,method,args,raw,calls:[],options:{}}); }
    session(value) { this.options.session = value; return this; }
    setOptions(value) { Object.assign(this.options,value); return this; }
    option(value) { return this.setOptions(value); }
    getOptions() { return this.options; }
    getFilter() { return this.args[0] || {}; }
    clone() { const query = new RoutedQuery(this.definition,this.method,[...this.args],this.raw); query.calls=[...this.calls];query.options={...this.options};return query; }
    then(resolve,reject) { return this.exec().then(resolve,reject); }
    catch(reject) { return this.exec().catch(reject); }
    finally(fn) { return this.exec().finally(fn); }
    cursor(options = {}) {
        const owner = this;
        let stopped = false, opened = [];
        const iterator = (async function* () {
            const filter = referenceFilter(owner.definition, owner.args[0] || {});
            const models = await modelsForQuery(owner.definition, filter, owner.options);
            try {
                // Keep one document per shard; Mongo cursors retain their configured bounded batches.
                for (const model of models) {
                    let query = model.find(filter).setOptions(owner.options);
                    for (const [name, value] of owner.calls) if (!['skip','limit'].includes(name)) query = query[name](value);
                    const cursor = query.cursor({ batchSize: options.batchSize || 100 });
                    opened.push({ cursor, current: await cursor.next() });
                }
                const sort = owner.calls.find(([name])=>name==='sort')?.[1];
                const skip = owner.calls.find(([name])=>name==='skip')?.[1] || 0;
                const limit = owner.calls.find(([name])=>name==='limit')?.[1] || 0;
                let seen=0, emitted=0;
                while (!stopped) {
                    const available = opened.filter(row=>row.current);
                    if (!available.length || (limit && emitted>=limit)) break;
                    const ordered = sortRows(available.map(row=>row.current), sort);
                    const source = available.find(row=>row.current===ordered[0]);
                    const document=source.current;
                    source.current=await source.cursor.next();
                    if (seen++<skip) continue;
                    emitted++; yield document;
                }
            } finally { for (const entry of opened) await entry.cursor.close(); }
        })();
        return { [Symbol.asyncIterator]:()=>iterator, next:()=>iterator.next().then(row=>row.done?null:row.value), close:async()=>{stopped=true;await iterator.return();for(const entry of opened)await entry.cursor.close();} };
    }
    async exec() { this.promise ??= this.execute(); return this.promise; }
    async execute() {
        let method=this.method,args=[...this.args],filter=args[0]||{};
        if (method === 'findById') { method='findOne'; filter=args[0]={_id:args[0]}; }
        if (method === 'findByIdAndUpdate') { method='findOneAndUpdate';filter=args[0]={_id:args[0]}; }
        if (method === 'findByIdAndDelete') { method='findOneAndDelete';filter=args[0]={_id:args[0]}; }
        if (method === 'aggregate') filter={ $and: args[0].filter(s=>s.$match).map(s=>s.$match) };
        if (method === 'distinct') filter=args[1]||{};
        const scopedFilter = referenceFilter(this.definition, filter);
        if (scopedFilter !== filter) {
            filter = scopedFilter;
            if (method === 'aggregate') args[0] = [{$match:filter}, ...args[0]];
            else args[method === 'distinct' ? 1 : 0] = filter;
        }
        const options={...(args.at(-1)?.session?{session:args.at(-1).session}:{}),...this.options};
        const writes=/^(update|delete|findOneAnd|replace)/.test(method);
        if (this.definition.name === 'Ticket' && writes && !options.session) {
            const session = await mongoose.startSession();
            try {
                let result;
                await session.withTransaction(async () => {
                    const retry = this.clone().session(session);
                    result = await withDatabaseContext({ ...(getDatabaseContext() || {}), session }, () => retry.execute());
                });
                return result;
            } finally { await session.endSession(); }
        }
        const models=await modelsForQuery(this.definition,filter,options);
        if (method === 'aggregate') {
            const pipeline=this.definition.recordKind?[{$match:{recordKind:this.definition.recordKind}},...args[0]]:args[0];
            return require('./distributedAggregate.js')({models,pipeline,options,session:options.session});
        }
        if (writes && (options.upsert||args[2]?.upsert) && models.length!==1) throw failure('AMBIGUOUS_WRITE_ROUTE','Upsert requires one explicit Environment',400);
        const sort=this.calls.find(([name])=>name==='sort')?.[1],skip=this.calls.find(([name])=>name==='skip')?.[1]||0,limit=this.calls.find(([name])=>name==='limit')?.[1]||0;
        const results=[];
        for (const model of models) {
            let result;
            if (this.raw && !(this.definition.name === 'Ticket' && writes)) {
                const rawArgs=[...args];
                if (this.definition.recordKind) rawArgs[0]={...rawArgs[0],recordKind:this.definition.recordKind};
                result=await model.collection[method](...rawArgs);
            } else {
                const innerArgs=[...args];
                if (method==='findOne' && models.length>1) { method='find'; }
                let query=model[method](...innerArgs);
                if (query.setOptions) query.setOptions(options);
                if (this.raw) query.setOptions({ strict: false, timestamps: false });
                for (const [name,value]of this.calls) {
                    if (models.length>1&&['skip','limit'].includes(name)) continue;
                    query=query[name](value);
                }
                if (models.length>1&&limit&&method==='find') query.limit(skip+limit);
                result=await query;
            }
            results.push(result);
            if (/^findOneAnd/.test(method)&&result) break;
            if (['updateOne','deleteOne','replaceOne'].includes(method)&&(result.matchedCount||result.deletedCount)) break;
        }
        if (['find','findOne'].includes(method)) {
            let rows=results.flatMap(row=>Array.isArray(row)?row:row?[row]:[]);
            if(models.length>1){sortRows(rows,sort);rows=rows.slice(skip,limit?skip+limit:undefined);}
            return this.method==='find'||this.method==='findById'&&method==='find'?this.method==='findById'?(rows[0]||null):rows:(rows[0]||null);
        }
        if (['countDocuments','estimatedDocumentCount'].includes(method)) return results.reduce((n,value)=>n+value,0);
        if(method==='distinct')return [...new Map(results.flat().map(value=>[keyOf(value),value])).values()];
        if(/^findOneAnd/.test(method))return results.find(Boolean)||null;
        if(writes)return results.reduce((a,v)=>({acknowledged:a.acknowledged&&v.acknowledged,matchedCount:a.matchedCount+(v.matchedCount||0),modifiedCount:a.modifiedCount+(v.modifiedCount||0),deletedCount:a.deletedCount+(v.deletedCount||0),upsertedCount:a.upsertedCount+(v.upsertedCount||0),...(v.upsertedId?{upsertedId:v.upsertedId}:{})}),{acknowledged:true,matchedCount:0,modifiedCount:0,deletedCount:0,upsertedCount:0});
        return results[0]||null;
    }
}
for (const method of ['select','lean','sort','skip','limit','maxTimeMS','populate','collation','hint']) RoutedQuery.prototype[method]=function(value){this.calls.push([method,method==='lean'&&arguments.length===0?true:value]);return this;};

function applyKind(schema, definition) {
    schema.set('collection',definition.collection);schema.set('autoCreate',false);schema.set('autoIndex',false);
    if (definition.database === 'environment' && !schema.path('storageEnvironmentId')) schema.add({ storageEnvironmentId: { type: mongoose.Schema.Types.ObjectId, immutable: true } });
    if (definition.name === 'Ticket') {
        schema.post('save',async function(document){await synchronizeDirectory(document,document.$session());});
        schema.pre(/^(update|findOneAnd|replace)/,async function(){
            const filter = this.cast(this.model, this.getFilter());
            this._directoryIds=await this.model.collection.find(filter,{...inSession(this.getOptions()),projection:{_id:1}}).toArray();
        });
        schema.post(/^(update|findOneAnd|replace)/,async function(){
            if(!this._directoryIds?.length)return;
            const cursor=this.model.collection.find({_id:{$in:this._directoryIds.map(row=>row._id)}},inSession(this.getOptions()));
            for await(const document of cursor)await synchronizeDirectory(document,this.getOptions().session);
        });
    }
    if (!definition.recordKind) return;
    schema.add({recordKind:{type:String,enum:[definition.recordKind],default:definition.recordKind,required:true,immutable:true}});
    for(const item of schema._indexes){item[1]={...item[1],partialFilterExpression:{...(item[1].partialFilterExpression||{}),recordKind:definition.recordKind}};}
    schema.pre(/^(find|count|update|delete|replace|distinct)/,function(){this.where({recordKind:definition.recordKind});});
    schema.pre('aggregate',function(){this.pipeline().unshift({$match:{recordKind:definition.recordKind}});});
}
function registerModel(name,schema,options) {
    if (definitions.has(name)) return definitions.get(name).exported;
    const definition={name,schema,...options};applyKind(schema,definition);definitions.set(name,definition);
    if(options.database!=='environment'){
        const connection=connectionFor(options.database);
        definition.exported=connection.models[name]||connection.model(name,schema,options.collection);
        if (name === 'Environment') {
            definition.createRaw = definition.exported.create.bind(definition.exported);
            definition.exported.create = async (payload, opts = {}) => {
                const array=Array.isArray(payload), result=[];
                for(const item of array?payload:[payload])result.push(await provisionEnvironment(item,opts));
                return array?result:result[0];
            };
        }
        return definition.exported;
    }
    const Validator=validationConnection.model(name,schema,options.collection);
    function Model(payload){const document=new Validator(payload);document.save=async options=>Model.create(document.toObject(),options);return document;}
    Object.assign(Model,{schema,modelName:name,db:mongoose.connection,hydrate:document=>Validator.hydrate(document)});
    for(const method of ['find','findOne','findById','countDocuments','estimatedDocumentCount','distinct','findOneAndUpdate','findByIdAndUpdate','findOneAndDelete','findByIdAndDelete','updateOne','updateMany','deleteOne','deleteMany','replaceOne','aggregate'])Model[method]=(...args)=>new RoutedQuery(definition,method,args);
    Model.exists=filter=>Model.findOne(filter).select('_id').lean();
    Model.create=async(payload,options={})=>{
        if(name==='Ticket'&&!options.session){
            const session=await mongoose.startSession();
            try{let result;await session.withTransaction(async()=>{result=await Model.create(payload,{...options,session});});return result;}finally{await session.endSession();}
        }
        const array=Array.isArray(payload),documents=array?payload:[payload],result=[];
        for(const input of documents){const value={...input};const models=await modelsForQuery(definition,value,options,value);if(models.length!==1)throw failure('AMBIGUOUS_WRITE_ROUTE','Creation requires one registered Environment',400);value.storageEnvironmentId=oid(models[0].$storageEnvironmentId);const [created]=await models[0].create([value],options);result.push(created);}
        return array?result:result[0];
    };
    Model.insertMany=async(values,options)=>Model.create(values,options);
    Model.createIndexes=Model.syncIndexes=async()=>{
        const models=await modelsForQuery(definition,{});
        for(const model of models)await model.createIndexes();
    };
    Model.createCollection=async()=>undefined;
    Model.collection={name:options.collection,collectionName:options.collection};
    for(const method of ['findOne','updateOne','updateMany','deleteOne','deleteMany','replaceOne','countDocuments'])Model.collection[method]=(...args)=>new RoutedQuery(definition,method,args,true).exec();
    Model.collection.bulkWrite=async(writes,options={})=>{
        let result={acknowledged:true,matchedCount:0,modifiedCount:0,deletedCount:0,insertedCount:0};
        for(const write of writes){const [method,value]=Object.entries(write)[0];if(method==='insertOne'){await Model.create(value.document,options);result.insertedCount++;continue;}const args=[value.filter,...(value.update?[value.update]:[]),{...options,...value}];const item=await Model.collection[method](...args);for(const key of ['matchedCount','modifiedCount','deletedCount'])result[key]+=item[key]||0;}return result;
    };
    Model.collection.createIndexes=async(indexes)=>{for(const model of await modelsForQuery(definition,{}))await model.collection.createIndexes(indexes);};
    definition.exported=Model;return Model;
}
async function prepareTopology() {
    await prepareDatabase(connectionFor('users').db,'users');
    await prepareDatabase(connectionFor('management').db,'management');
    // Startup may enumerate registered stores once; request reads route through
    // authorized registry/directory candidates. Never infer an unregistered DB.
    const environments = registryCollection().find({recordKind:'ENVIRONMENT',provisioningState:'READY'}).batchSize(100);
    for await (const environment of environments) {
        if (!isEnvironmentDatabaseName(environment.databaseName, environment._id) || environment.connectionKey !== 'primary' || environment.schemaVersion !== 1) throw failure('ENVIRONMENT_ROUTING_INVALID','Registry routing metadata is invalid');
        await prepareDatabase(mongoose.connection.useDb(environment.databaseName,{useCache:true}).db,'environment');
    }
}
async function provisionEnvironment(payload,{session,requireNew=false}={}) {
    if(session?.inTransaction())throw failure('PROVISIONING_REQUIRES_SEPARATE_PHASE','Environment DDL cannot run inside an application transaction',409);
    // Validate the raw input before Mongoose can cast or drop an invalid setter
    // value and before any reservation, runtime row, or database is created.
    const ouPolicy = require('../../modules/organization/domain/environmentOu.js');
    if (Object.hasOwn(payload, 'ou')) ouPolicy.requireEnvironmentOu(payload.ou);
    const Environment=definitions.get('Environment')?.exported||require('../../modules/organization/models/Environment.js');
    const normalized = new Environment(payload).toObject();
    const fingerprintParts = [keyOf(normalized.systemId),normalized.key,normalized.name,normalized.description||'',payload.isActive!==false,keyOf(payload.createdBy)];
    // Preserve legacy reservations; configured creations additionally bind their domain.
    if (normalized.emailSettings) fingerprintParts.push(normalized.emailSettings.defaultEmailDomain);
    if (normalized.ou !== undefined) fingerprintParts.push(['ou', normalized.ou]);
    const fingerprint = createHash('sha256').update(JSON.stringify(fingerprintParts)).digest('hex');
    let record = payload._id ? await Environment.findById(payload._id).lean() : await Environment.findOne({systemId:payload.systemId,key:normalized.key}).lean();
    const assertReservation = () => {
        if (!record) return;
        // Public POST is a new creation, not permission to join another
        // request's PREPARING reservation. Trusted bootstrap/recovery callers
        // retain the existing resumable provisioning behavior by default.
        if (requireNew) {
            if (normalized.ou !== undefined && record.ou === normalized.ou) throw ouPolicy.environmentOuConflict();
            throw failure('DUPLICATE_ENVIRONMENT_KEY','Environment key already exists in this System',409);
        }
        if (!isEnvironmentDatabaseName(record.databaseName, record._id) || record.connectionKey !== 'primary' || record.schemaVersion !== 1) throw failure('ENVIRONMENT_ROUTING_CONFLICT','Existing Environment routing mismatch',409);
        if (record.provisioningState === 'READY' && !payload._id) {
            if (normalized.ou !== undefined && record.ou === normalized.ou) throw ouPolicy.environmentOuConflict();
            throw failure('DUPLICATE_ENVIRONMENT_KEY','Environment key already exists in this System',409);
        }
        if (keyOf(record.systemId) !== keyOf(normalized.systemId) || record.key !== normalized.key || (record.provisioningFingerprint && record.provisioningFingerprint !== fingerprint)) throw failure('PROVISIONING_RETRY_CONFLICT','Provisioning retry must match the reserved Environment',409);
        if (record.provisioningState !== 'READY' && record.provisioningFingerprint !== fingerprint) throw failure('PROVISIONING_RETRY_CONFLICT','Provisioning retry must match the reserved Environment',409);
    };
    assertReservation();
    if (record?.provisioningState === 'READY') return Environment.findById(record._id);
    if(!record){
        const proposedId = payload._id || new mongoose.Types.ObjectId();
        const existingDatabases = new Set((await connectionFor('management').db.admin().listDatabases({nameOnly:true})).databases.map(row=>row.name));
        for (const suffixLength of SUFFIX_LENGTHS) {
            const databaseName = environmentDatabaseName(proposedId, normalized.name, {suffixLength});
            if (existingDatabases.has(databaseName) || await registryCollection().findOne({databaseName})) continue;
            try {
                const [created]=await definitions.get('Environment').createRaw([{...payload,_id:proposedId,isActive:false,requestedActive:payload.isActive!==false,provisioningState:'PREPARING',provisioningFingerprint:fingerprint,databaseName,connectionKey:'primary',schemaVersion:1}]);
                record=created.toObject();
                break;
            } catch (error) {
                if (error.code !== 11000) throw error;
                if (ouPolicy.isEnvironmentOuDuplicate(error)) throw ouPolicy.environmentOuConflict(error);
                record = await Environment.findOne({systemId:payload.systemId,key:normalized.key}).lean();
                if (record) { assertReservation(); break; }
                if (!error.keyPattern?.databaseName) throw error;
            }
        }
        if (!record) throw failure('ENVIRONMENT_DATABASE_COLLISION','No unique Environment database name is available',409);
    }
    const id=record._id,name=record.databaseName, runtime=connectionFor('management').collection('runtime');
    await runtime.updateOne({_id:'provision:'+keyOf(id)},{$setOnInsert:{recordKind:'PROVISIONING',environmentId:id,systemId:record.systemId,databaseName:name,createdAt:new Date(),state:'PREPARING',updatedAt:new Date()}},{upsert:true});
    await runtime.updateOne({_id:'provision:'+keyOf(id),state:{$ne:'READY'}},{$set:{state:'PREPARING',updatedAt:new Date()}});
    try{
        const connection=mongoose.connection.useDb(name,{useCache:true});
        await prepareDatabase(connection.db,'environment');
        const transaction = await mongoose.startSession();
        let ready;
        try { await transaction.withTransaction(async () => {
            ready=await Environment.findOneAndUpdate({_id:id,provisioningState:{$ne:'READY'}},{$set:{provisioningState:'READY',isActive:record.requestedActive??false},$unset:{provisioningError:1}},{returnDocument:'after',runValidators:true,session:transaction});
            const transitioned = Boolean(ready);
            if (!ready) ready=await Environment.findById(id).session(transaction);
            await runtime.updateOne({_id:'provision:'+keyOf(id)},{$set:{state:'READY',updatedAt:new Date()}},{session:transaction});
            if (transitioned) await connectionFor('management').collection('auditEvents').insertOne({eventType:'ENVIRONMENT_PROVISIONED',action:'ENVIRONMENT_PROVISIONED',entityType:'ENVIRONMENT',entityId:id,systemId:record.systemId,environmentId:id,actorUserId:record.createdBy||null,createdAt:new Date()},{session:transaction});
        }); } finally { await transaction.endSession(); }
        getDatabaseContext()?.cache.delete('registry');
        return ready;
    }catch(error){
        const failed=await Environment.updateOne({_id:id,provisioningState:{$ne:'READY'}},{$set:{isActive:false,provisioningState:'FAILED',provisioningError:String(error.code||'PROVISIONING_FAILED')}});
        if(failed.modifiedCount)await runtime.updateOne({_id:'provision:'+keyOf(id)},{$set:{state:'FAILED',updatedAt:new Date(),errorCode:String(error.code||'PROVISIONING_FAILED')}});
        throw error;
    }
}
module.exports={registerModel,definitions,connectionFor,getDirectoryCollection,getDatabaseContext,withDatabaseContext,withActorDatabaseContext,modelForEnvironment,modelsForQuery,registryRows,locateNode,prepareTopology,provisionEnvironment,enterTestDatabaseContext};
