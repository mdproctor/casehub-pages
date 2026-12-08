export type VariableConstraint =
  | { kind: 'string'; required: boolean }
  | { kind: 'enum'; values: Set<string>; required: boolean };

export class CompiledTemplate {
  constructor(
    readonly template: string,
    private readonly pattern: RegExp,
    readonly variableNames: string[],
    private readonly groupNameToVarName: Record<string, string>,
  ) {}

  extract(input: string, constraints: Record<string, VariableConstraint> = {}): Record<string, string> | null {
    const m = this.pattern.exec(input);
    if (!m) return null;

    const result: Record<string, string> = {};
    for (const [groupName, varName] of Object.entries(this.groupNameToVarName)) {
      const value = m.groups?.[groupName];
      if (value !== undefined) result[varName] = value;
    }

    for (const [name, constraint] of Object.entries(constraints)) {
      if (!this.variableNames.includes(name)) continue;
      const value = result[name];
      if (value === undefined || value === '') {
        if (constraint.required) return null;
        continue;
      }
      if (constraint.kind === 'enum') {
        if (![...constraint.values].some(v => v.toLowerCase() === value.toLowerCase())) return null;
      }
    }

    return result;
  }
}

const VAR_PATTERN_SRC = '\\$\\{([^}]+)}';

interface Segment {
  text: string;
  optional: boolean;
  lastVarIsLast: boolean;
}

function sanitizeGroupName(name: string): string {
  if (!name.includes('.') && !name.includes('-') && !name.includes('_')) return name;
  return name.replace(/\./g, '0DOT0').replace(/-/g, '0HYPHEN0').replace(/_/g, '0US0');
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseSegments(template: string): Segment[] {
  const segments: Segment[] = [];
  let current = '';
  let inOptional = false;

  for (let i = 0; i < template.length; i++) {
    const c = template[i]!;
    if (c === '\\' && i + 1 < template.length) {
      const next = template[i + 1]!;
      if (next === '[' || next === ']') { current += next; i++; continue; }
    }
    if (c === '[') {
      if (inOptional) throw new Error('Nested optional segments are not supported');
      if (current) { segments.push({ text: current, optional: false, lastVarIsLast: false }); current = ''; }
      inOptional = true;
    } else if (c === ']') {
      if (!inOptional) throw new Error("Unexpected ']' without matching '['");
      segments.push({ text: current, optional: true, lastVarIsLast: false });
      current = '';
      inOptional = false;
    } else {
      current += c;
    }
  }
  if (inOptional) throw new Error('Unclosed optional segment');
  if (current) segments.push({ text: current, optional: false, lastVarIsLast: false });
  if (segments.length > 0) {
    const last = segments[segments.length - 1]!;
    segments[segments.length - 1] = { ...last, lastVarIsLast: true };
  }
  return segments;
}

function buildSegmentRegex(
  text: string, names: string[], seen: Set<string>,
  sanitizedToOriginal: Map<string, string>,
  groupNameToVarName: Record<string, string>,
  lastVarIsGlobal: boolean,
): string {
  const segNames: string[] = [];
  const segGroupNames: string[] = [];
  const positions: [number, number][] = [];

  const re = new RegExp(VAR_PATTERN_SRC, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const name = m[1]!;
    if (seen.has(name)) throw new Error(`Duplicate variable name: ${name}`);
    seen.add(name);
    segNames.push(name);
    const groupName = sanitizeGroupName(name);
    const previous = sanitizedToOriginal.get(groupName);
    if (previous !== undefined) {
      throw new Error(`Sanitized group name collision: '${name}' and '${previous}' both resolve to '${groupName}'`);
    }
    sanitizedToOriginal.set(groupName, name);
    segGroupNames.push(groupName);
    positions.push([m.index, m.index + m[0].length]);
  }

  let result = '';
  let lastEnd = 0;
  for (let i = 0; i < segNames.length; i++) {
    const [start, end] = positions[i]!;
    if (start > lastEnd) result += escapeRegex(text.substring(lastEnd, start));
    const isLast = i === segNames.length - 1;
    const quantifier = isLast && lastVarIsGlobal ? '.*' : '.*?';
    result += `(?<${segGroupNames[i]!}>${quantifier})`;
    groupNameToVarName[segGroupNames[i]!] = segNames[i]!;
    lastEnd = end;
  }
  if (lastEnd < text.length) result += escapeRegex(text.substring(lastEnd));

  names.push(...segNames);
  return result;
}

export class RegexTemplateCompiler {
  private constructor() {}

  static compile(template: string): CompiledTemplate {
    const segments = parseSegments(template);
    const names: string[] = [];
    const seen = new Set<string>();
    const sanitizedToOriginal = new Map<string, string>();
    const groupNameToVarName: Record<string, string> = {};

    let regex = '';
    for (const segment of segments) {
      if (segment.optional) regex += '(?:';
      regex += buildSegmentRegex(segment.text, names, seen, sanitizedToOriginal, groupNameToVarName, segment.lastVarIsLast);
      if (segment.optional) regex += ')?';
    }

    const compiled = new RegExp('^' + regex + '$');
    return new CompiledTemplate(template, compiled, [...names], { ...groupNameToVarName });
  }
}
