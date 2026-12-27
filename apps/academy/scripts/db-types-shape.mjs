// Reads a Supabase types file (lib/database.types.ts, or what `supabase gen types` prints) and
// compares two of them: the one in the repository against one generated from the database.
//
// Pure functions; scripts/check-db-types.mjs is the command and scripts/db-types.test.ts the tests.
//
// Why not simply regenerate the file and compare the text: lib/database.types.ts is kept by hand
// on top of the generator's output, on purpose. The generator cannot know that a database function
// accepts NULL for an argument or may return NULL, so those are written as `string | null` by hand,
// and the code relies on them. What must never differ is the list of things: tables, columns,
// functions, their arguments, and the values of each enum.
import ts from 'typescript';

const text = (node, source) => node.getText(source).replace(/"/g, "'").replace(/\s+/g, ' ').trim();
const nameOf = (member, source) => (member.name ? member.name.getText(source).replace(/^['"]|['"]$/g, '') : null);

/** The members of a `{ ... }` type as [name, type node] pairs; empty for anything else. */
function members(node, source) {
  if (!node || !ts.isTypeLiteralNode(node)) return [];
  return node.members.filter((m) => ts.isPropertySignature(m) && m.type && nameOf(m, source) !== null).map((m) => [nameOf(m, source), m.type]);
}

const member = (node, source, name) => members(node, source).find(([n]) => n === name)?.[1];

/** `{ a: string; b?: number }` as { a: 'string', b: 'number' }. */
function fields(node, source) {
  return Object.fromEntries(members(node, source).map(([name, type]) => [name, text(type, source)]));
}

/** A function is written as one `{ Args, Returns }` or, when it is overloaded, as a union of them. */
function overloads(node, source) {
  const forms = ts.isUnionTypeNode(node) ? node.types : [node];
  return forms.map((form) => {
    const args = member(form, source, 'Args');
    const returns = member(form, source, 'Returns');
    return { args: args && ts.isTypeLiteralNode(args) ? fields(args, source) : {}, returns: returns ? text(returns, source) : '' };
  });
}

/**
 * The foreign keys a table or view lists under `Relationships`, as `constraint name > other table`.
 * Queries that embed another table (`staff:staff_id(full_name)`) are typed from this list: a link
 * missing here is a query the types cannot follow, and the usual way out is an `as any`.
 */
function links(node, source) {
  if (!node || !ts.isTupleTypeNode(node)) return [];
  return node.elements
    .map((el) => {
      const f = fields(el, source);
      return f.foreignKeyName && f.referencedRelation ? `${f.foreignKeyName.replace(/'/g, '')} > ${f.referencedRelation.replace(/'/g, '')}` : null;
    })
    .filter(Boolean)
    .sort();
}

function enumValues(node) {
  const parts = ts.isUnionTypeNode(node) ? node.types : [node];
  return parts.filter((p) => ts.isLiteralTypeNode(p) && ts.isStringLiteral(p.literal)).map((p) => p.literal.text);
}

/**
 * @param {string} sourceText a Supabase types file
 * @returns {{ tables: Record<string, Record<string, string>>, views: Record<string, Record<string, string>>, functions: Record<string, { args: Record<string, string>, returns: string }[]>, enums: Record<string, string[]>, composites: Record<string, Record<string, string>>, links: Record<string, string[]> }}
 *   every name is written `schema.name`; `links` holds the foreign keys of each table and view
 */
export function shapeOf(sourceText) {
  const source = ts.createSourceFile('types.ts', sourceText, ts.ScriptTarget.Latest, true);
  const database = source.statements.find((s) => ts.isTypeAliasDeclaration(s) && s.name.text === 'Database');
  if (!database) throw new Error('No `export type Database` in the file.');
  const shape = { tables: {}, views: {}, functions: {}, enums: {}, composites: {}, links: {} };
  for (const [schema, schemaNode] of members(database.type, source)) {
    // Not part of the database the migrations build.
    if (schema === 'graphql_public' || schema === '__InternalSupabase') continue;
    for (const [table, node] of members(member(schemaNode, source, 'Tables'), source)) {
      shape.tables[`${schema}.${table}`] = fields(member(node, source, 'Row'), source);
      shape.links[`${schema}.${table}`] = links(member(node, source, 'Relationships'), source);
    }
    for (const [view, node] of members(member(schemaNode, source, 'Views'), source)) {
      shape.views[`${schema}.${view}`] = fields(member(node, source, 'Row'), source);
      shape.links[`${schema}.${view}`] = links(member(node, source, 'Relationships'), source);
    }
    for (const [fn, node] of members(member(schemaNode, source, 'Functions'), source)) shape.functions[`${schema}.${fn}`] = overloads(node, source);
    for (const [name, node] of members(member(schemaNode, source, 'Enums'), source)) shape.enums[`${schema}.${name}`] = enumValues(node);
    for (const [name, node] of members(member(schemaNode, source, 'CompositeTypes'), source)) shape.composites[`${schema}.${name}`] = fields(node, source);
  }
  return shape;
}

const argNames = (o) => Object.keys(o.args).sort().join(', ') || '(none)';

/**
 * Partitions named by day or month (`transport_vehicle_ping_20261210`, `audit_log_2026_12`). Which
 * of them exist depends on the day the database was built, so they are not compared, and the file
 * should not list them: code reads and writes the parent table.
 */
export const DATED_PARTITION = /_(\d{8}|\d{4}_\d{2})$/;

/**
 * What the repository's file says that the database does not, and the other way round.
 *
 * @param {ReturnType<typeof shapeOf>} generated from the database
 * @param {ReturnType<typeof shapeOf>} committed lib/database.types.ts
 * @returns {string[]} one sentence per difference
 */
export function compareShapes(generated, committed) {
  const problems = [];
  const both = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();

  for (const [kind, word] of [['tables', 'table'], ['views', 'view'], ['composites', 'composite type']]) {
    for (const name of both(generated[kind], committed[kind])) {
      if (kind === 'tables' && DATED_PARTITION.test(name)) continue;
      const db = generated[kind][name];
      const file = committed[kind][name];
      if (!file) problems.push(`${word} ${name} is in the database and missing from the file.`);
      else if (!db) problems.push(`${word} ${name} is in the file and not in the database.`);
      else {
        for (const column of both(db, file)) {
          if (!(column in file)) problems.push(`${word} ${name}: column ${column} is in the database and missing from the file.`);
          else if (!(column in db)) problems.push(`${word} ${name}: column ${column} is in the file and not in the database.`);
          // A table's columns are known exactly; a view's are all reported as nullable by the
          // generator, so the file may say more than it does.
          else if (kind === 'tables' && db[column] !== file[column]) problems.push(`${word} ${name}: column ${column} is ${db[column]} in the database and ${file[column]} in the file.`);
        }
        if (kind !== 'composites') {
          const dbLinks = generated.links?.[name] ?? [];
          const fileLinks = committed.links?.[name] ?? [];
          for (const link of dbLinks) if (!fileLinks.includes(link)) problems.push(`${word} ${name}: the foreign key ${link} is in the database and missing from the file.`);
          for (const link of fileLinks) if (!dbLinks.includes(link)) problems.push(`${word} ${name}: the foreign key ${link} is in the file and not in the database.`);
        }
      }
    }
  }

  for (const name of both(generated.functions, committed.functions)) {
    const db = generated.functions[name];
    const file = committed.functions[name];
    if (!file) problems.push(`function ${name} is in the database and missing from the file.`);
    else if (!db) problems.push(`function ${name} is in the file and not in the database.`);
    else {
      const dbForms = db.map(argNames).sort();
      const fileForms = file.map(argNames).sort();
      if (dbForms.join(' | ') !== fileForms.join(' | ')) problems.push(`function ${name}: the database takes ${dbForms.join(' or ')}; the file says ${fileForms.join(' or ')}.`);
    }
  }

  for (const name of both(generated.enums, committed.enums)) {
    const db = generated.enums[name];
    const file = committed.enums[name];
    if (!file) problems.push(`enum ${name} is in the database and missing from the file.`);
    else if (!db) problems.push(`enum ${name} is in the file and not in the database.`);
    else if ([...db].sort().join('|') !== [...file].sort().join('|')) {
      const missing = db.filter((v) => !file.includes(v));
      const extra = file.filter((v) => !db.includes(v));
      problems.push(`enum ${name}: ${[missing.length ? `missing from the file: ${missing.join(', ')}` : '', extra.length ? `not in the database: ${extra.join(', ')}` : ''].filter(Boolean).join('; ')}.`);
    }
  }
  return problems;
}

// ── bringing the file up to date ─────────────────────────────────────────────────────────────

const ENTRY = /^ {6}([A-Za-z_]\w*|\[_ in never\]):/;

/** Where schema `public` and its sections sit in a types file, and the lines of each entry. */
function layout(sourceText) {
  const lines = sourceText.split('\n');
  const schemaStart = lines.indexOf('  public: {');
  if (schemaStart === -1) throw new Error('No `public: {` schema in the types file.');
  const sections = {};
  let i = schemaStart + 1;
  for (; i < lines.length && lines[i] !== '  }'; i += 1) {
    const m = /^ {4}(\w+): \{$/.exec(lines[i]);
    if (!m) continue;
    const start = i;
    const entries = new Map();
    let current = null;
    for (i += 1; lines[i] !== '    }'; i += 1) {
      if (i >= lines.length) throw new Error(`Section ${m[1]} of the types file never ends.`);
      const e = ENTRY.exec(lines[i]);
      if (e) {
        current = e[1];
        entries.set(current, []);
      }
      if (current === null) throw new Error(`Unexpected line ${i + 1} in section ${m[1]} of the types file.`);
      entries.get(current).push(lines[i]);
    }
    sections[m[1]] = { start, end: i, entries };
  }
  const tail = lines.findIndex((l, n) => n > i && /^(export )?(type|const) /.test(l));
  return { lines, sections, schemaStart, tail: tail === -1 ? lines.length : tail };
}

/** The generator writes "double" quotes; the repository's file uses 'single'. */
const inFileStyle = (text) => (text.includes("'") ? text : text.replace(/"/g, "'"));

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The lines of an entry's `Relationships: [...]` block: [first, last], or null when it has none. */
function relationshipLines(entry) {
  const first = entry.findIndex((l) => /^ {8}Relationships: \[/.test(l));
  if (first === -1) return null;
  if (/\]\s*;?\s*$/.test(entry[first])) return [first, first];
  const last = entry.findIndex((l, n) => n > first && /^ {8}\]/.test(l));
  return last === -1 ? null : [first, last];
}

/** The file's text for a table or view, with the generator's list of foreign keys. */
function withRelationshipsOf(inFile, generated) {
  const f = relationshipLines(inFile);
  const g = relationshipLines(generated);
  if (!f || !g) return generated;
  return [...inFile.slice(0, f[0]), ...generated.slice(g[0], g[1] + 1), ...inFile.slice(f[1] + 1)];
}
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

/**
 * The repository's file brought up to date with the database, keeping what is kept by hand.
 *
 * For each table, view and function of schema `public`: when the file already has it with the same
 * columns (or arguments), the file's text stays, hand-written `| null` included. When it is new, or
 * its columns or arguments changed, the generator's text is taken. When only its foreign keys
 * changed, the file's text stays and its `Relationships` list is the generator's. What the database
 * no longer has is dropped. Enums, and everything before schema `public` and after the `Database` type, are
 * always the generator's.
 *
 * @param {string} generatedText what `supabase gen types typescript` printed
 * @param {string} committedText lib/database.types.ts
 * @returns {{ text: string, changes: string[] }}
 */
export function mergeTypes(generatedText, committedText) {
  const generated = inFileStyle(generatedText);
  const gen = layout(generated);
  const file = layout(committedText);
  const genShape = shapeOf(generated);
  const fileShape = shapeOf(committedText);
  const changes = [];
  const replacement = {};

  const kinds = { Tables: ['tables', 'table'], Views: ['views', 'view'], Functions: ['functions', 'function'] };
  for (const [section, [kind, word]] of Object.entries(kinds)) {
    const g = gen.sections[section];
    const f = file.sections[section];
    if (!g || !f) throw new Error(`Section ${section} is missing from one of the two types files.`);
    const out = [];
    for (const [name, lines] of g.entries) {
      if (section === 'Tables' && DATED_PARTITION.test(name)) continue;
      const key = `public.${name}`;
      const inFile = f.entries.get(name);
      let keep = false;
      if (inFile && name !== '[_ in never]') {
        if (kind === 'tables') keep = same(sorted(genShape.tables[key] ?? {}), sorted(fileShape.tables[key] ?? {}));
        else if (kind === 'views') keep = same(Object.keys(genShape.views[key] ?? {}).sort(), Object.keys(fileShape.views[key] ?? {}).sort());
        else keep = same((genShape.functions[key] ?? []).map(argNames).sort(), (fileShape.functions[key] ?? []).map(argNames).sort());
      }
      // Same columns, different foreign keys: the file's own text stays, with the database's list of links.
      const relink = keep && kind !== 'functions' && !same(genShape.links[key] ?? [], fileShape.links[key] ?? []);
      if (!inFile) changes.push(`added ${word} ${name}`);
      else if (!keep && name !== '[_ in never]') changes.push(`updated ${word} ${name}`);
      else if (relink) changes.push(`updated the foreign keys of ${word} ${name}`);
      out.push(...(relink ? withRelationshipsOf(inFile, lines) : keep ? inFile : lines));
    }
    for (const name of f.entries.keys()) {
      if (!g.entries.has(name) || (section === 'Tables' && DATED_PARTITION.test(name))) changes.push(`removed ${word} ${name}`);
    }
    replacement[f.start] = { end: f.end, lines: out };
  }
  for (const section of ['Enums', 'CompositeTypes']) {
    const g = gen.sections[section];
    const f = file.sections[section];
    if (!g || !f) continue;
    const lines = [...g.entries.values()].flat();
    if (!same(lines, [...f.entries.values()].flat())) changes.push(`updated ${section === 'Enums' ? 'the enums' : 'the composite types'}`);
    replacement[f.start] = { end: f.end, lines };
  }

  const genHead = gen.lines.slice(0, gen.schemaStart);
  if (!same(genHead, file.lines.slice(0, file.schemaStart))) changes.push('updated the start of the file (the part before schema public)');
  const out = [...genHead];
  for (let i = file.schemaStart; i < file.tail; i += 1) {
    out.push(file.lines[i]);
    if (replacement[i]) {
      out.push(...replacement[i].lines);
      i = replacement[i].end - 1;
    }
  }
  const genTail = gen.lines.slice(gen.tail);
  if (!same(genTail, file.lines.slice(file.tail))) changes.push('updated the helper types and constants at the end of the file');
  out.push(...genTail);
  return { text: out.join('\n'), changes };
}
