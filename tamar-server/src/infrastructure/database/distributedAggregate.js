'use strict';

const { BSON } = require('mongodb');

const MAX_MERGE_BYTES = 14 * 1024 * 1024;
const valueAt = (row, path) => String(path).split('.').reduce((value, key) => value?.[key], row);
const keyOf = value => BSON.EJSON.stringify(value, { relaxed: false });
const comparable = value => value?._bsontype === 'ObjectId' ? value.toHexString() : value;
function compareValues(left, right) {
    left = comparable(left); right = comparable(right);
    if (left === right) return 0;
    if (left == null) return -1;
    if (right == null) return 1;
    if (left instanceof Date && right instanceof Date) return left.getTime() - right.getTime();
    return left < right ? -1 : left > right ? 1 : 0;
}
function comparator(sort) {
    return (left, right) => {
        for (const [path, direction] of Object.entries(sort || {})) {
            const difference = compareValues(valueAt(left, path), valueAt(right, path));
            if (difference) return difference * direction;
        }
        return 0;
    };
}
function bounded(rows) {
    if (BSON.calculateObjectSize({ rows }) > MAX_MERGE_BYTES) {
        const error = new Error('Distributed aggregation exceeds its bounded merge budget');
        error.code = 'AGGREGATION_RESULT_TOO_LARGE'; error.statusCode = 413; throw error;
    }
    return rows;
}
function expression(value, row) {
    if (typeof value === 'string' && value.startsWith('$')) return valueAt(row, value.slice(1));
    if (!value || typeof value !== 'object' || value instanceof Date || value._bsontype) return value;
    if (Array.isArray(value)) return value.map(item => expression(item, row));
    if ('$literal' in value) return value.$literal;
    if ('$toString' in value) {
        const resolved = expression(value.$toString, row);
        return resolved == null ? null : String(resolved);
    }
    if (Object.keys(value).some(key => key.startsWith('$'))) throw new Error('Unsupported distributed post-group expression');
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, expression(entry, row)]));
}
function project(rows, fields) {
    const included = Object.entries(fields).filter(([key, value]) => key !== '_id' && value !== 0);
    if (!included.length && Object.values(fields).every(value => value === 0)) {
        return rows.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => fields[key] !== 0)));
    }
    return rows.map(row => {
        const result = fields._id === 0 ? {} : { _id: row._id };
        for (const [field, value] of included) {
            const resolved = value === 1 ? valueAt(row, field) : expression(value, row);
            if (resolved !== undefined) result[field] = resolved;
        }
        return result;
    });
}
function afterMerge(rows, stages) {
    let output = rows;
    for (const stage of stages) {
        if (stage.$sort) output = output.sort(comparator(stage.$sort));
        else if (stage.$skip !== undefined) output = output.slice(stage.$skip);
        else if (stage.$limit !== undefined) output = output.slice(0, stage.$limit);
        else if (stage.$project) output = project(output, stage.$project);
        else if (stage.$count) output = output.length ? [{ [stage.$count]: output.length }] : [];
        else throw new Error(`Unsupported distributed post-merge stage: ${Object.keys(stage)[0]}`);
    }
    return bounded(output);
}

// Plan each partition before dispatch: grouping happens on Mongo, not on an
// unbounded collection copied into Node. Only grouped outputs or a page window
// cross the process boundary. Facets are merged as global queries, never appended.
function plan(pipeline, inheritedSort = null) {
    const facetIndex = pipeline.findIndex(stage => stage.$facet);
    const groupIndex = pipeline.findIndex(stage => stage.$group);
    const countIndex = pipeline.findIndex(stage => stage.$count);
    if (facetIndex !== -1 && (groupIndex === -1 || facetIndex < groupIndex)) {
        const prefix = pipeline.slice(0, facetIndex);
        const sort = [...prefix].reverse().find(stage => stage.$sort)?.$sort || inheritedSort;
        const facets = Object.fromEntries(Object.entries(pipeline[facetIndex].$facet)
            .map(([name, stages]) => [name, plan(stages, sort)]));
        return {
            pipeline: [...prefix, { $facet: Object.fromEntries(Object.entries(facets)
                .map(([name, child]) => [name, child.pipeline])) }],
            merge(partitions) {
                const row = Object.fromEntries(Object.entries(facets).map(([name, child]) =>
                    [name, child.merge(partitions.map(result => result[0]?.[name] || []))]));
                return afterMerge([row], pipeline.slice(facetIndex + 1));
            }
        };
    }
    if (groupIndex !== -1) {
        const group = pipeline[groupIndex].$group;
        const localGroup = { ...group };
        const sort = [...pipeline.slice(0, groupIndex)].reverse().find(stage => stage.$sort)?.$sort || inheritedSort;
        const accumulators = Object.entries(group).filter(([name]) => name !== '_id');
        for (const [name, accumulator] of accumulators) {
            const operation = Object.keys(accumulator)[0];
            if (!['$sum', '$avg', '$min', '$max', '$first', '$last', '$push', '$addToSet'].includes(operation)) {
                throw new Error(`Unsupported distributed accumulator: ${operation}`);
            }
            if (operation === '$avg') {
                localGroup[`__merge_sum_${name}`] = { $sum: accumulator.$avg };
                const numeric = { $in: [{ $type: accumulator.$avg }, ['double', 'int', 'long', 'decimal']] };
                localGroup[`__merge_count_${name}`] = { $sum: { $cond: [numeric, 1, 0] } };
            }
        }
        if (sort && accumulators.some(([, accumulator]) => accumulator.$first !== undefined || accumulator.$last !== undefined)) {
            const sortValue = Object.fromEntries(Object.keys(sort).map((field, index) => [`k${index}`, `$${field}`]));
            localGroup.__merge_first = { $first: sortValue };
            localGroup.__merge_last = { $last: sortValue };
        }
        return {
            pipeline: [...pipeline.slice(0, groupIndex), { $group: localGroup }],
            merge(partitions) {
                const groups = new Map();
                const sortSpec = sort && Object.fromEntries(Object.values(sort).map((direction, index) => [`k${index}`, direction]));
                const compareKeys = comparator(sortSpec);
                for (const rows of partitions) for (const row of rows) {
                    const key = keyOf(row._id); let target = groups.get(key);
                    if (!target) { target = { _id: row._id }; groups.set(key, target); }
                    const firstWins = !target.__merge_seen || (sortSpec && compareKeys(row.__merge_first, target.__merge_first) < 0);
                    const lastWins = !target.__merge_seen || !sortSpec || compareKeys(row.__merge_last, target.__merge_last) > 0;
                    for (const [name, accumulator] of accumulators) {
                        const operation = Object.keys(accumulator)[0];
                        if (operation === '$sum') target[name] = (target[name] || 0) + (row[name] || 0);
                        else if (operation === '$avg') {
                            target[`__merge_sum_${name}`] = (target[`__merge_sum_${name}`] || 0) + (row[`__merge_sum_${name}`] || 0);
                            target[`__merge_count_${name}`] = (target[`__merge_count_${name}`] || 0) + (row[`__merge_count_${name}`] || 0);
                        } else if (operation === '$push') target[name] = [...(target[name] || []), ...(row[name] || [])];
                        else if (operation === '$addToSet') target[name] = [...new Map([...(target[name] || []), ...(row[name] || [])].map(value => [keyOf(value), value])).values()];
                        else if (operation === '$first' && firstWins || operation === '$last' && lastWins) target[name] = row[name];
                        else if (operation === '$min' || operation === '$max') {
                            // Mongo ignores null/missing partial values when a
                            // different partition has a non-null accumulator.
                            if (!Object.hasOwn(target, name)) target[name] = row[name] ?? null;
                            else if (row[name] != null && (target[name] == null
                                || (operation === '$min' ? compareValues(row[name], target[name]) < 0 : compareValues(row[name], target[name]) > 0))) target[name] = row[name];
                        }
                    }
                    if (firstWins) target.__merge_first = row.__merge_first;
                    if (lastWins) target.__merge_last = row.__merge_last;
                    target.__merge_seen = true;
                }
                const merged = [...groups.values()].map(row => {
                    for (const [name, accumulator] of accumulators) if (accumulator.$avg !== undefined) {
                        const count = row[`__merge_count_${name}`];
                        row[name] = count ? row[`__merge_sum_${name}`] / count : null;
                    }
                    return Object.fromEntries(Object.entries(row).filter(([name]) => !name.startsWith('__merge_')));
                });
                return afterMerge(merged, pipeline.slice(groupIndex + 1));
            }
        };
    }
    if (countIndex !== -1) {
        const field = pipeline[countIndex].$count;
        return { pipeline: pipeline.slice(0, countIndex + 1), merge(partitions) {
            const count = partitions.reduce((sum, rows) => sum + (rows[0]?.[field] || 0), 0);
            return afterMerge(count ? [{ [field]: count }] : [], pipeline.slice(countIndex + 1));
        } };
    }
    const pageIndex = pipeline.findIndex(stage => stage.$skip !== undefined || stage.$limit !== undefined);
    const sortIndex = pipeline.findLastIndex(stage => stage.$sort);
    const sort = sortIndex !== -1 ? pipeline[sortIndex].$sort : inheritedSort;
    if (pageIndex !== -1) {
        const beforePage = pipeline.slice(0, pageIndex);
        const tail = pipeline.slice(pageIndex);
        const skip = tail.find(stage => stage.$skip !== undefined)?.$skip || 0;
        const limit = tail.find(stage => stage.$limit !== undefined)?.$limit;
        if (limit === undefined) throw new Error('Distributed pagination requires a bounded limit');
        return { pipeline: [...beforePage, { $limit: skip + limit }], merge(partitions) {
            // Partition windows may together exceed a BSON response even though
            // the requested page is small. Merge their ordered heads, consuming
            // skipped rows without building a second full payload array.
            const compare = comparator(sort); const offsets = partitions.map(() => 0);
            const page = []; let consumed = 0;
            while (page.length < limit) {
                let selected = -1;
                for (let index = 0; index < partitions.length; index++) {
                    const candidate = partitions[index][offsets[index]];
                    if (!candidate) continue;
                    if (selected === -1 || sort && compare(candidate, partitions[selected][offsets[selected]]) < 0) selected = index;
                }
                if (selected === -1) break;
                const row = partitions[selected][offsets[selected]++];
                if (consumed++ >= skip) page.push(row);
            }
            return afterMerge(page, tail.filter(stage => stage.$skip === undefined));
        } };
    }
    // Empty/category-disabled facets, and small metadata aggregates without a
    // reduction. The same bounded result guarantee as Mongo's facet envelope.
    return { pipeline, merge(partitions) {
        const rows = bounded(partitions.flat()); if (sort) rows.sort(comparator(sort)); return rows;
    } };
}

async function distributedAggregate({ models, pipeline, options = {}, session = null, preparePipeline }) {
    if (!Array.isArray(models)) throw new TypeError('Authorized physical models are required');
    const facetIndex = pipeline.findIndex(stage => stage.$facet);
    const groupIndex = pipeline.findIndex(stage => stage.$group);
    const hasPageFacet = facetIndex !== -1 && (groupIndex === -1 || facetIndex < groupIndex)
        && Object.values(pipeline[facetIndex].$facet).some(stages => stages.some(stage => stage.$skip !== undefined));
    if (hasPageFacet) {
        // A native facet would envelope every partition's skipped payloads in a
        // single BSON document. Execute bounded branches in one read snapshot.
        const execute = async readSession => {
            const row = {};
            for (const [name, stages] of Object.entries(pipeline[facetIndex].$facet)) {
                row[name] = await distributedAggregate({ models, pipeline: [...pipeline.slice(0, facetIndex), ...stages],
                    options, session: readSession, preparePipeline });
            }
            return afterMerge([row], pipeline.slice(facetIndex + 1));
        };
        if (session || !models.length) return execute(session);
        const readSession = await models[0].db.startSession(); let result;
        try { await readSession.withTransaction(async () => { result = await execute(readSession); }, { readConcern: { level: 'snapshot' } }); }
        finally { await readSession.endSession(); }
        return result;
    }
    const pageIndex = pipeline.findIndex(stage => stage.$skip !== undefined || stage.$limit !== undefined);
    if (pageIndex !== -1 && facetIndex === -1 && groupIndex === -1 && !pipeline.some(stage => stage.$count)) {
        const tail = pipeline.slice(pageIndex); const skip = tail.find(stage => stage.$skip !== undefined)?.$skip || 0;
        const limit = tail.find(stage => stage.$limit !== undefined)?.$limit;
        if (limit === undefined) throw new Error('Distributed pagination requires a bounded limit');
        const local = [...pipeline.slice(0, pageIndex), { $limit: skip + limit }];
        const sort = [...pipeline.slice(0, pageIndex)].reverse().find(stage => stage.$sort)?.$sort;
        const compare = comparator(sort); const cursors = []; const heads = []; const page = []; let consumed = 0;
        try {
            for (const model of models) {
                const prepared = preparePipeline ? await preparePipeline(local, model) : local;
                const cursor = model.aggregate(prepared).option(options).session(session).cursor({ batchSize: 20 });
                cursors.push(cursor); heads.push(await cursor.next());
            }
            while (page.length < limit) {
                let selected = -1;
                for (let index = 0; index < heads.length; index++) if (heads[index]
                    && (selected === -1 || sort && compare(heads[index], heads[selected]) < 0)) selected = index;
                if (selected === -1) break;
                if (consumed++ >= skip) page.push(heads[selected]);
                heads[selected] = await cursors[selected].next();
            }
            return afterMerge(page, tail.filter(stage => stage.$skip === undefined));
        } finally { for (const cursor of cursors) await cursor.close(); }
    }
    const queryPlan = plan(pipeline); const partitions = [];
    // Always sequential when a session is present; a transaction must not run
    // simultaneous operations on its shared MongoClient session.
    const execute = async model => {
        const partitionPipeline = preparePipeline ? await preparePipeline(queryPlan.pipeline, model) : queryPlan.pipeline;
        return model.aggregate(partitionPipeline).option(options).session(session).exec();
    };
    if (session) { for (const model of models) partitions.push(await execute(model)); }
    else {
        // Bound concurrent server work even for a system administrator.
        for (let index = 0; index < models.length; index += 4) partitions.push(...await Promise.all(models.slice(index, index + 4).map(execute)));
    }
    return queryPlan.merge(partitions);
}

module.exports = distributedAggregate;
module.exports.distributedAggregate = distributedAggregate;
module.exports.plan = plan;
module.exports.comparator = comparator;
module.exports.MAX_MERGE_BYTES = MAX_MERGE_BYTES;
