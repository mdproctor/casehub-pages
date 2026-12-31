type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type SchemaObj = Record<string, JsonValue>;

const METADATA_KEYS = new Set(['$schema', '$id', 'title', 'description']);
const STRIPPED_KEYS = new Set(['required', 'additionalProperties', 'propertyNames']);

export function normalizeSchema(schema: SchemaObj): SchemaObj {
  const defs = (schema['$defs'] as Record<string, SchemaObj> | undefined) ?? {};
  const resolved = inlineRefs(schema, defs, new Set());
  const stripped = stripMetadata(resolved);
  const nullFixed = canonicalizeNullability(stripped);
  return sortKeys(nullFixed) as SchemaObj;
}

function inlineRefs(node: JsonValue, defs: Record<string, SchemaObj>, seen: Set<string>): JsonValue {
  if (node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((item) => inlineRefs(item, defs, seen));

  const obj = node as SchemaObj;
  if ('$ref' in obj && typeof obj['$ref'] === 'string') {
    const ref = obj['$ref'] as string;
    const match = ref.match(/^#\/\$defs\/(.+)$/);
    if (!match) return obj;
    const name = match[1];
    if (!(name in defs)) throw new Error(`Unresolved $ref: ${ref} (no $defs entry for "${name}")`);
    if (seen.has(name)) throw new Error(`Circular $ref detected: ${name}`);
    return inlineRefs(defs[name], defs, new Set([...seen, name]));
  }

  const result: SchemaObj = {};
  for (const [key, value] of Object.entries(obj)) {
    if (key === '$defs') continue;
    result[key] = inlineRefs(value, defs, seen);
  }
  return result;
}

function stripMetadata(node: JsonValue): JsonValue {
  if (node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(stripMetadata);

  const result: SchemaObj = {};
  for (const [key, value] of Object.entries(node as SchemaObj)) {
    if (METADATA_KEYS.has(key) || STRIPPED_KEYS.has(key)) continue;
    result[key] = stripMetadata(value);
  }
  return result;
}

function canonicalizeNullability(node: JsonValue): JsonValue {
  if (node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(canonicalizeNullability);

  const obj = node as SchemaObj;
  const result: SchemaObj = {};

  for (const [key, value] of Object.entries(obj)) {
    if (key === 'nullable') continue;
    result[key] = canonicalizeNullability(value);
  }

  if (obj['nullable'] === true && typeof obj['type'] === 'string') {
    result['type'] = [obj['type'] as string, 'null'].sort() as JsonValue;
  }

  if (Array.isArray(result['type'])) {
    const types = [...new Set(result['type'] as string[])].sort();
    result['type'] = types as JsonValue;
  }

  // Canonicalize anyOf with null: anyOf: [{type: "null"}, {$ref or type}] → merge into type array
  if (Array.isArray(obj['anyOf'])) {
    const anyOf = obj['anyOf'] as SchemaObj[];
    const nullVariant = anyOf.find((v) => (v as SchemaObj)['type'] === 'null');
    const otherVariants = anyOf.filter((v) => (v as SchemaObj)['type'] !== 'null');

    if (nullVariant && otherVariants.length === 1) {
      const other = canonicalizeNullability(otherVariants[0]) as SchemaObj;
      if (typeof other['type'] === 'string') {
        const merged = { ...other, type: [other['type'] as string, 'null'].sort() as JsonValue };
        for (const [k, v] of Object.entries(result)) {
          if (k === 'anyOf') continue;
          merged[k] = v;
        }
        return sortKeys(merged) as SchemaObj;
      }
      // If the other variant is a complex type (object with properties), add nullable
      const merged = { ...other, type: ['null', 'object'].sort() as JsonValue };
      for (const [k, v] of Object.entries(other)) {
        if (k === 'type') continue;
        merged[k] = v;
      }
      for (const [k, v] of Object.entries(result)) {
        if (k === 'anyOf') continue;
        if (!(k in merged)) merged[k] = v;
      }
      return sortKeys(merged) as SchemaObj;
    }
    // Keep anyOf as-is if it doesn't match the null pattern
    result['anyOf'] = (obj['anyOf'] as JsonValue[]).map(canonicalizeNullability) as JsonValue;
  }

  return result;
}

function sortKeys(node: JsonValue): JsonValue {
  if (node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(sortKeys);

  const sorted: SchemaObj = {};
  for (const key of Object.keys(node as SchemaObj).sort()) {
    sorted[key] = sortKeys((node as SchemaObj)[key]);
  }
  return sorted;
}
