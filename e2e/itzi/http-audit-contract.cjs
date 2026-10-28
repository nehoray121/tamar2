'use strict';

// A deliberately bounded JSON Schema response checker for this audit. It never
// includes response values in diagnostics and performs no HTTP, DB or file I/O.
const { isDeepStrictEqual } = require('node:util');

const SUPPORTED_KEYWORDS = Object.freeze([
  '$ref', 'type', 'required', 'properties', 'additionalProperties', 'items',
  'anyOf', 'allOf', 'oneOf', 'not', 'if', 'then', 'else', 'enum', 'const', 'pattern',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'minLength', 'maxLength', 'minItems', 'maxItems', 'uniqueItems',
  'minProperties', 'maxProperties', 'format', 'nullable',
]);
const ANNOTATIONS = new Set([
  '$schema', '$id', '$anchor', '$comment', '$defs', 'definitions',
  'title', 'description', 'default', 'examples', 'example', 'deprecated',
  'readOnly', 'writeOnly', 'externalDocs', 'discriminator', 'xml',
]);
const SUPPORTED_FORMATS = Object.freeze(['uuid', 'date-time']);
const LIMITATIONS = Object.freeze([
  'Response JSON only: request bodies, query/header serialization, security, headers and database invariants are not validated.',
  'Only local #/ JSON Pointer refs are supported. External refs and unknown assertion keywords/formats fail explicitly.',
  'String lengths follow JSON Schema Unicode code-point semantics; custom UTF-16 length annotations are not executed.',
  'UUID checks canonical hyphenated hexadecimal form; date-time checks RFC3339 calendar/time/offset form without leap-second support.',
  'No content negotiation or streaming/binary response validation. The application/json response schema is required.',
  'At most 100 diagnostics and 128 nested validation levels; exceeding limits fails rather than passing silently.',
]);
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const pointer = value => String(value).replace(/~/g, '~0').replace(/\//g, '~1');
const append = (base, key) => `${base}/${pointer(key)}`;
const diagnostic = (path, schemaPath, keyword, message) => ({ path, schemaPath, keyword, message });
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function isDateTime(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match) return false;
  const [, year, month, day, hour, minute, second, , offsetHour, offsetMinute] = match;
  const y = Number(year), m = Number(month), d = Number(day);
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return m >= 1 && m <= 12 && d >= 1 && d <= days[m - 1]
    && Number(hour) <= 23 && Number(minute) <= 59 && Number(second) <= 59
    && (offsetHour === undefined || (Number(offsetHour) <= 23 && Number(offsetMinute) <= 59));
}

function typeMatches(value, type) {
  switch (type) {
    case 'null': return value === null;
    case 'object': return plainObject(value);
    case 'array': return Array.isArray(value);
    case 'integer': return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'string': return typeof value === 'string';
    default: return false;
  }
}

function resolveLocal(document, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return undefined;
  try {
    return decodeURIComponent(ref.slice(2)).split('/').map(key => key.replace(/~1/g, '/').replace(/~0/g, '~'))
      .reduce((current, key) => current && has(current, key) ? current[key] : undefined, document);
  } catch { return undefined; }
}

function validateSchema(value, schema, document, dataPath = '$', schemaPath = '#', depth = 0) {
  const errors = [];
  const add = (keyword, message, location = dataPath, specLocation = append(schemaPath, keyword)) => {
    if (errors.length < 100) errors.push(diagnostic(location, specLocation, keyword, message));
  };
  const child = (data, spec, location, specLocation) => {
    if (errors.length < 100) errors.push(...validateSchema(data, spec, document, location, specLocation, depth + 1).slice(0, 100 - errors.length));
  };
  if (depth > 128) return [diagnostic(dataPath, schemaPath, 'validationLimit', 'Maximum validation depth exceeded')];
  if (schema === true) return [];
  if (schema === false) return [diagnostic(dataPath, schemaPath, 'falseSchema', 'Value is forbidden by the schema')];
  if (!plainObject(schema)) return [diagnostic(dataPath, schemaPath, 'schema', 'A valid schema object or boolean is required')];
  for (const key of Object.keys(schema)) {
    if (!SUPPORTED_KEYWORDS.includes(key) && !ANNOTATIONS.has(key) && !key.startsWith('x-')) {
      add('unsupportedKeyword', 'Schema contains an unsupported assertion keyword', dataPath, append(schemaPath, key));
    }
  }
  if (has(schema, '$ref')) {
    const target = resolveLocal(document, schema.$ref);
    if (target === undefined) add('$ref', 'Local schema reference cannot be resolved');
    else child(value, target, dataPath, schema.$ref);
  }
  if (has(schema, 'type')) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!(value === null && schema.nullable === true) && !types.some(type => typeMatches(value, type))) add('type', 'Value does not have an allowed JSON type');
  }
  if (has(schema, 'const') && !isDeepStrictEqual(value, schema.const)) add('const', 'Value does not match the constant');
  if (Array.isArray(schema.enum) && !schema.enum.some(item => isDeepStrictEqual(item, value))) add('enum', 'Value is not a member of the allowed enumeration');
  for (const [keyword, expected] of [['anyOf', 'at least one'], ['oneOf', 'exactly one']]) {
    if (!Array.isArray(schema[keyword])) continue;
    const matches = schema[keyword].filter((branch, index) => validateSchema(value, branch, document, dataPath, append(append(schemaPath, keyword), index), depth + 1).length === 0).length;
    if (keyword === 'anyOf' ? matches === 0 : matches !== 1) add(keyword, `Value must match ${expected} alternative schema`);
  }
  if (Array.isArray(schema.allOf)) schema.allOf.forEach((branch, index) => child(value, branch, dataPath, append(append(schemaPath, 'allOf'), index)));
  if (has(schema, 'if')) {
    const conditionErrors = validateSchema(value, schema.if, document, dataPath, append(schemaPath, 'if'), depth + 1);
    // Unsupported predicates are not evidence that an otherwise valid `if`
    // condition is false. Fail explicitly instead of choosing an else branch.
    const invalid = conditionErrors.filter(error => ['unsupportedKeyword', 'unsupportedFormat', '$ref', 'schema', 'validationLimit'].includes(error.keyword));
    if (invalid.length) errors.push(...invalid.slice(0, 100 - errors.length));
    else {
      const branch = conditionErrors.length ? 'else' : 'then';
      if (has(schema, branch)) child(value, schema[branch], dataPath, append(schemaPath, branch));
    }
  }
  if (has(schema, 'not') && validateSchema(value, schema.not, document, dataPath, append(schemaPath, 'not'), depth + 1).length === 0) add('not', 'Value matches the forbidden schema');
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (has(schema, 'minimum') && value < schema.minimum) add('minimum', 'Number is below the minimum');
    if (has(schema, 'maximum') && value > schema.maximum) add('maximum', 'Number exceeds the maximum');
    if (has(schema, 'exclusiveMinimum') && value <= schema.exclusiveMinimum) add('exclusiveMinimum', 'Number is below or equal to the exclusive minimum');
    if (has(schema, 'exclusiveMaximum') && value >= schema.exclusiveMaximum) add('exclusiveMaximum', 'Number is above or equal to the exclusive maximum');
    if (has(schema, 'multipleOf') && (schema.multipleOf <= 0 || Math.abs(value / schema.multipleOf - Math.round(value / schema.multipleOf)) > 1e-10)) add('multipleOf', 'Number is not an allowed multiple');
  }
  if (typeof value === 'string') {
    const length = Array.from(value).length;
    if (has(schema, 'minLength') && length < schema.minLength) add('minLength', 'String is shorter than the minimum');
    if (has(schema, 'maxLength') && length > schema.maxLength) add('maxLength', 'String exceeds the maximum length');
    if (has(schema, 'pattern')) {
      try { if (!new RegExp(schema.pattern, 'u').test(value)) add('pattern', 'String does not match the required pattern'); }
      catch { add('pattern', 'Schema pattern is invalid or unsupported'); }
    }
    if (has(schema, 'format')) {
      if (!SUPPORTED_FORMATS.includes(schema.format)) add('unsupportedFormat', 'Schema contains an unsupported format');
      else if (schema.format === 'uuid' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) add('format', 'String does not match UUID format');
      else if (schema.format === 'date-time' && !isDateTime(value)) add('format', 'String does not match supported RFC3339 date-time format');
    }
  }
  if (Array.isArray(value)) {
    if (has(schema, 'minItems') && value.length < schema.minItems) add('minItems', 'Array has too few entries');
    if (has(schema, 'maxItems') && value.length > schema.maxItems) add('maxItems', 'Array has too many entries');
    if (schema.uniqueItems && value.some((item, index) => value.slice(0, index).some(prior => isDeepStrictEqual(item, prior)))) add('uniqueItems', 'Array entries must be unique');
    if (has(schema, 'items')) value.forEach((item, index) => child(item, schema.items, append(dataPath, index), append(schemaPath, 'items')));
  }
  if (plainObject(value)) {
    if (has(schema, 'minProperties') && Object.keys(value).length < schema.minProperties) add('minProperties', 'Object has too few properties');
    if (has(schema, 'maxProperties') && Object.keys(value).length > schema.maxProperties) add('maxProperties', 'Object has too many properties');
    for (const key of schema.required || []) if (!has(value, key)) add('required', 'Required property is missing', append(dataPath, key));
    const properties = schema.properties || {};
    for (const key of Object.keys(value)) {
      if (has(properties, key)) child(value[key], properties[key], append(dataPath, key), append(append(schemaPath, 'properties'), key));
      else if (schema.additionalProperties === false) add('additionalProperties', 'Property is not allowed', append(dataPath, key));
      else if (plainObject(schema.additionalProperties) || schema.additionalProperties === true) child(value[key], schema.additionalProperties, append(dataPath, key), append(schemaPath, 'additionalProperties'));
    }
  }
  return errors;
}

function matchOperation(method, path, document) {
  let pathname;
  try { pathname = new URL(path, 'http://contract.invalid').pathname; }
  catch { return null; }
  const matches = [];
  for (const [template, pathItem] of Object.entries(document.paths || {})) {
    const expression = template.split('/').map(segment => /^\{[^}]+\}$/.test(segment) ? '[^/]+' : escapeRegex(segment)).join('/');
    if (new RegExp(`^${expression}/?$`).test(pathname) && pathItem[String(method).toLowerCase()]) {
      matches.push({ template, operation: pathItem[String(method).toLowerCase()], specificity: template.split('/').filter(segment => !/^\{[^}]+\}$/.test(segment)).length });
    }
  }
  return matches.sort((left, right) => right.specificity - left.specificity)[0] || null;
}

/** Return only data/schema paths and fixed diagnostic messages, never values. */
function validateResponse(method, path, status, body, document) {
  if (!plainObject(document)) return [diagnostic('$', '#', 'document', 'An OpenAPI document is required')];
  const matched = matchOperation(method, path, document);
  if (!matched) return [diagnostic('$', '#/paths', 'operation', 'No documented operation matches the request')];
  const responses = matched.operation.responses || {};
  const statusKey = has(responses, String(status)) ? String(status) : has(responses, `${String(status)[0]}XX`) ? `${String(status)[0]}XX` : has(responses, 'default') ? 'default' : null;
  const responsePath = `#/paths/${pointer(matched.template)}/${String(method).toLowerCase()}/responses`;
  if (statusKey === null) return [diagnostic('$', responsePath, 'status', 'Response status is not documented for the operation')];
  let response = responses[statusKey];
  if (response?.$ref) response = resolveLocal(document, response.$ref);
  const schema = response?.content?.['application/json']?.schema;
  if (schema === undefined) return [diagnostic('$', append(responsePath, statusKey), 'schema', 'No application/json response schema is documented')];
  return validateSchema(body, schema, document, '$', `${append(responsePath, statusKey)}/content/application~1json/schema`);
}

module.exports = { validateResponse, SUPPORTED_KEYWORDS, SUPPORTED_FORMATS, LIMITATIONS };

if (require.main === module) {
  const assert = require('node:assert/strict');
  let assertions = 0;
  const check = (condition, label) => { assert.ok(condition, label); assertions += 1; };
  const document = schema => ({ paths: { '/test/{id}': { get: { responses: { 200: { content: { 'application/json': { schema } } } } } } }, components: { schemas: { Value: { type: 'integer', minimum: 1 } } } });
  const run = (schema, value) => validateResponse('GET', '/test/value?ignored=yes', 200, value, document(schema));
  check(run({ type: 'object', required: ['value'], additionalProperties: false, properties: { value: { $ref: '#/components/schemas/Value' } } }, { value: 2 }).length === 0, 'local ref valid');
  check(run({ type: 'object', required: ['value'] }, {}).some(error => error.keyword === 'required'), 'missing required');
  check(run({ type: 'object', additionalProperties: false }, { unexpected: 'secret-body' }).some(error => error.keyword === 'additionalProperties'), 'extra property');
  check(!JSON.stringify(run({ type: 'integer' }, 'secret-body')).includes('secret-body'), 'no response values in errors');
  check(run({ $ref: '#/components/schemas/Value' }, 0).some(error => error.keyword === 'minimum'), 'ref constraints');
  check(run({ $ref: '#/components/schemas/Value', maximum: 1 }, 2).some(error => error.keyword === 'maximum'), 'ref siblings');
  check(run({ anyOf: [{ type: 'null' }, { type: 'string' }] }, null).length === 0, 'anyOf valid');
  check(run({ anyOf: [{ type: 'null' }, { type: 'string' }] }, 2).some(error => error.keyword === 'anyOf'), 'anyOf invalid');
  check(run({ oneOf: [{ type: 'integer' }, { type: 'number' }] }, 2).some(error => error.keyword === 'oneOf'), 'oneOf ambiguity');
  check(run({ allOf: [{ type: 'integer' }, { minimum: 2 }] }, 1).some(error => error.keyword === 'minimum'), 'allOf');
  check(run({ not: { const: 2 } }, 2).some(error => error.keyword === 'not'), 'not');
  check(run({ enum: ['LOW'], const: 'LOW' }, 'HIGH').length === 2, 'enum and const');
  check(run({ type: ['string', 'null'] }, null).length === 0, 'type union');
  check(run({ type: 'array', minItems: 2, maxItems: 4, uniqueItems: true, items: { type: 'integer' } }, [1, 1]).some(error => error.keyword === 'uniqueItems'), 'array uniqueness');
  check(run({ type: 'array', minItems: 2, items: { type: 'integer' } }, ['wrong']).length === 2, 'array size and item type');
  check(run({ type: 'object', additionalProperties: { type: 'boolean' } }, { item: 'wrong' }).some(error => error.keyword === 'type'), 'map values');
  check(run({ type: 'string', minLength: 1, maxLength: 1 }, '😀').length === 0, 'Unicode code-point length');
  check(run({ type: 'string', pattern: '^[A-Z]+$', maxLength: 2 }, 'wrong').length === 2, 'pattern and length');
  check(run({ type: 'string', format: 'date-time' }, '2024-02-29T12:34:56.123Z').length === 0, 'valid calendar');
  check(run({ type: 'string', format: 'date-time' }, '2025-02-29T12:34:56Z').some(error => error.keyword === 'format'), 'invalid calendar');
  check(run({ type: 'string', format: 'uuid' }, '12345678-1234-1234-1234-123456789abc').length === 0, 'UUID');
  check(run({ inventedConstraint: true }, {}).some(error => error.keyword === 'unsupportedKeyword'), 'unknown assertion fails');
  check(run({ $ref: 'https://example.invalid/schema' }, {}).some(error => error.keyword === '$ref'), 'remote ref fails');
  check(validateResponse('GET', '/test/value', 201, {}, document({})).some(error => error.keyword === 'status'), 'unknown status');
  check(validateResponse('POST', '/test/value', 200, {}, document({})).some(error => error.keyword === 'operation'), 'unknown operation');
  check(run(false, {}).some(error => error.keyword === 'falseSchema'), 'boolean false schema');
  const conditional = { if: { properties: { mode: { const: 'ON_BEHALF' } }, required: ['mode'] }, then: { required: ['deviceRelationship'] }, else: { not: { required: ['deviceRelationship'] } } };
  check(run(conditional, { mode: 'ON_BEHALF' }).some(error => error.keyword === 'required'), 'matching if applies then');
  check(run(conditional, { mode: 'ON_BEHALF', deviceRelationship: 'UNKNOWN' }).length === 0, 'matching if valid then');
  check(run(conditional, { mode: 'SELF' }).length === 0, 'nonmatching if valid else');
  check(run(conditional, { mode: 'SELF', deviceRelationship: 'UNKNOWN' }).some(error => error.keyword === 'not'), 'nonmatching if applies else');
  check(run({ then: false, else: false }, {}).length === 0, 'then and else without if ignored');
  check(run({ if: { inventedConstraint: true }, else: true }, {}).some(error => error.keyword === 'unsupportedKeyword'), 'unsupported predicate fails explicitly');
  console.log(JSON.stringify({ assertions, pass: assertions, fail: 0, scope: 'validator unit self-check only; no HTTP or Mongo evidence' }));
}
