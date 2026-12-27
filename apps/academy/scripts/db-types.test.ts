// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DATED_PARTITION, compareShapes, mergeTypes, shapeOf } from './db-types-shape.mjs';

// Keeping lib/database.types.ts in step with the database (audit TEST-04). These use small files
// in the generator's layout; the real file is checked against the real database by
// `pnpm check:db-types`, in CI.

type Parts = { tables?: string; views?: string; functions?: string; enums?: string; head?: string; quote?: string };

/** A types file in the generator's layout. `quote` is `"` for what the generator prints. */
function typesFile({ tables = '', views = '', functions = '', enums = '', head = '', quote = "'" }: Parts) {
  const none = '      [_ in never]: never\n';
  const text = `export type Json = string | null
${head}
export type Database = {
  graphql_public: {
    Tables: {
${none}    }
    Views: {
${none}    }
    Functions: {
      graphql: {
        Args: { query?: string }
        Returns: Json
      }
    }
    Enums: {
${none}    }
    CompositeTypes: {
${none}    }
  }
  public: {
    Tables: {
${tables || none}    }
    Views: {
${views || none}    }
    Functions: {
${functions || none}    }
    Enums: {
${enums || none}    }
    CompositeTypes: {
${none}    }
  }
}

export const Constants = {
  public: { Enums: {} },
} as const
`;
  return quote === "'" ? text : text.replace(/'/g, quote);
}

const table = (name: string, columns: string[]) =>
  `      ${name}: {\n        Row: {\n${columns.map((c) => `          ${c}\n`).join('')}        }\n        Relationships: []\n      }\n`;
const fn = (name: string, args: string[], returns = 'string') =>
  `      ${name}: {\n        Args: {\n${args.map((a) => `          ${a}\n`).join('')}        }\n        Returns: ${returns}\n      }\n`;

describe('reading a types file', () => {
  const shape = shapeOf(
    typesFile({
      tables: table('student', ['id: string', 'name_en: string', "status: Database['public']['Enums']['student_status']"]),
      views: table('v_roll', ['id: string | null']),
      functions:
        fn('enrol', ['p_student_id: string', 'p_section_id: string']) +
        "      find:\n        | { Args: { p_name: string }; Returns: string }\n        | { Args: { p_id: string; p_exact?: boolean }; Returns: string }\n" +
        '      today: {\n        Args: never\n        Returns: string\n      }\n',
      enums: "      student_status: 'active' | 'left'\n",
    }),
  );

  it('finds tables, views, functions with every overload, and enum values', () => {
    expect(shape.tables['public.student']).toEqual({ id: 'string', name_en: 'string', status: "Database['public']['Enums']['student_status']" });
    expect(Object.keys(shape.views['public.v_roll'] ?? {})).toEqual(['id']);
    expect(shape.functions['public.enrol']).toEqual([{ args: { p_student_id: 'string', p_section_id: 'string' }, returns: 'string' }]);
    expect(shape.functions['public.find']?.map((o: { args: object }) => Object.keys(o.args))).toEqual([['p_name'], ['p_id', 'p_exact']]);
    expect(shape.functions['public.today']).toEqual([{ args: {}, returns: 'string' }]);
    expect(shape.enums['public.student_status']).toEqual(['active', 'left']);
  });

  it('leaves out what is not built by the migrations', () => {
    expect(Object.keys(shape.functions)).not.toContain('graphql_public.graphql');
  });

  it('reads the generator’s double quotes the same way', () => {
    const doubled = shapeOf(typesFile({ tables: table('student', ["status: Database['public']['Enums']['student_status']"]), quote: '"' }));
    expect(doubled.tables['public.student']?.status).toBe("Database['public']['Enums']['student_status']");
  });
});

describe('comparing the file with the database', () => {
  const database = typesFile({
    tables: table('student', ['id: string', 'name_en: string', 'house: string | null']) + table('transport_vehicle_ping_20261210', ['id: string']),
    views: table('v_roll', ['id: string | null', 'name_en: string | null']),
    functions: fn('enrol', ['p_student_id: string', 'p_section_id: string']) + fn('health_ping', []),
    enums: "      student_status: 'active' | 'left' | 'alumni'\n",
    quote: '"',
  });

  it('passes when the same things are there, whatever was kept by hand', () => {
    const file = typesFile({
      tables: table('student', ['id: string', 'name_en: string', 'house: string | null']),
      // A view's columns are all nullable to the generator; the file may know better.
      views: table('v_roll', ['id: string', 'name_en: string']),
      // The hand-kept part: this function accepts NULL for the section and may return NULL.
      functions: fn('enrol', ['p_student_id: string', 'p_section_id: string | null'], 'string | null') + fn('health_ping', []),
      enums: "      student_status: 'active' | 'left' | 'alumni'\n",
    });
    expect(compareShapes(shapeOf(database), shapeOf(file))).toEqual([]);
  });

  it('names every difference', () => {
    const file = typesFile({
      tables: table('student', ['id: string', 'name_en: string | null', 'old_roll: string']) + table('gone', ['id: string']),
      views: table('v_roll', ['id: string']),
      functions: fn('enrol', ['p_student_id: string', 'p_class_id: string']),
      enums: "      student_status: 'active' | 'left' | 'expelled'\n",
    });
    expect(compareShapes(shapeOf(database), shapeOf(file))).toEqual([
      'table public.gone is in the file and not in the database.',
      'table public.student: column house is in the database and missing from the file.',
      'table public.student: column name_en is string in the database and string | null in the file.',
      'table public.student: column old_roll is in the file and not in the database.',
      'view public.v_roll: column name_en is in the database and missing from the file.',
      'function public.enrol: the database takes p_section_id, p_student_id; the file says p_class_id, p_student_id.',
      'function public.health_ping is in the database and missing from the file.',
      'enum public.student_status: missing from the file: alumni; not in the database: expelled.',
    ]);
  });

  it('does not compare partitions named by date', () => {
    expect(DATED_PARTITION.test('transport_vehicle_ping_20261210')).toBe(true);
    expect(DATED_PARTITION.test('audit_log_2026_12')).toBe(true);
    expect(DATED_PARTITION.test('audit_log_default')).toBe(false);
    expect(DATED_PARTITION.test('exam_2026')).toBe(false);
  });
});

describe('bringing the file up to date', () => {
  const generated = typesFile({
    tables: table('guardian', ['id: string', 'phone: string | null']) + table('student', ['id: string', 'name_en: string', 'house: string | null']) + table('transport_vehicle_ping_20261210', ['id: string']),
    functions: fn('enrol', ['p_student_id: string', 'p_section_id: string']) + fn('find_guardian', ['p_phone: string']) + fn('leave', ['p_student_id: string', 'p_reason: string']),
    enums: "      student_status: 'active' | 'left' | 'alumni'\n",
    head: 'export type Extra = string',
    quote: '"',
  });
  const file = typesFile({
    tables: table('old_thing', ['id: string']) + table('student', ['id: string', 'name_en: string']) + table('transport_vehicle_ping_20260930', ['id: string']),
    functions:
      // Arguments unchanged: the hand-written nullability must survive.
      fn('enrol', ['p_student_id: string', 'p_section_id: string | null'], 'string | null') +
      // Arguments changed in the database: the generator's text is taken.
      fn('leave', ['p_student_id: string | null']) +
      fn('retired', ['p_x: string']),
    enums: "      student_status: 'active' | 'left'\n",
  });
  const { text, changes } = mergeTypes(generated, file);

  it('leaves nothing for the check to complain about', () => {
    expect(compareShapes(shapeOf(generated), shapeOf(text))).toEqual([]);
  });

  it('keeps hand-written text where the arguments did not change', () => {
    expect(text).toContain('p_section_id: string | null');
    expect(shapeOf(text).functions['public.enrol']?.[0]?.returns).toBe('string | null');
  });

  it('takes the generator’s text for what is new or changed, in the file’s quote style', () => {
    const shape = shapeOf(text);
    expect(shape.tables['public.guardian']).toEqual({ id: 'string', phone: 'string | null' });
    expect(shape.tables['public.student']?.house).toBe('string | null');
    expect(shape.functions['public.leave']?.[0]?.args).toEqual({ p_student_id: 'string', p_reason: 'string' });
    expect(shape.enums['public.student_status']).toEqual(['active', 'left', 'alumni']);
    expect(text).not.toContain('"');
    expect(text).toContain('export type Extra = string');
  });

  it('drops what the database no longer has, and never lists dated partitions', () => {
    expect(text).not.toContain('old_thing');
    expect(text).not.toContain('retired');
    expect(text).not.toContain('transport_vehicle_ping_');
  });

  it('says what it did', () => {
    expect(changes).toEqual(
      expect.arrayContaining(['added table guardian', 'updated table student', 'removed table old_thing', 'removed table transport_vehicle_ping_20260930', 'added function find_guardian', 'updated function leave', 'removed function retired', 'updated the enums']),
    );
    expect(changes).not.toContain('updated function enrol');
  });

  it('changes nothing the second time', () => {
    const again = mergeTypes(generated, text);
    expect(again.text).toBe(text);
    expect(again.changes).toEqual([]);
  });
});

// Audit DB-16: a foreign key added to a table that already existed never reached the file, because
// the table's columns had not changed. Queries that embed the other table then had no type to follow.
describe('foreign keys', () => {
  const link = (name: string, column: string, other: string) =>
    `          {\n            foreignKeyName: '${name}'\n            columns: ['${column}']\n            isOneToOne: false\n            referencedRelation: '${other}'\n            referencedColumns: ['id']\n          },\n`;
  const linked = (name: string, columns: string[], links: string) =>
    `      ${name}: {\n        Row: {\n${columns.map((c) => `          ${c}\n`).join('')}        }\n        Relationships: [\n${links}        ]\n      }\n`;

  const generated = typesFile({
    tables: linked('salary', ['id: string', 'staff_id: string', 'pay_scale_id: string | null'], link('salary_pay_scale_id_fkey', 'pay_scale_id', 'pay_scale') + link('salary_staff_id_fkey', 'staff_id', 'staff')),
    quote: '"',
  });
  // The file has the same columns, one column narrowed by hand, and only the older of the two links.
  const file = typesFile({
    tables: linked('salary', ['id: string', 'staff_id: string', 'pay_scale_id: string | null // kept by hand'], link('salary_staff_id_fkey', 'staff_id', 'staff')),
  });

  it('are read from each table', () => {
    expect(shapeOf(generated).links['public.salary']).toEqual(['salary_pay_scale_id_fkey > pay_scale', 'salary_staff_id_fkey > staff']);
    expect(shapeOf(typesFile({ tables: table('plain', ['id: string']) })).links['public.plain']).toEqual([]);
  });

  it('are compared: a link missing from the file is named, and so is one the database no longer has', () => {
    expect(compareShapes(shapeOf(generated), shapeOf(file))).toEqual(['table public.salary: the foreign key salary_pay_scale_id_fkey > pay_scale is in the database and missing from the file.']);
    expect(compareShapes(shapeOf(file), shapeOf(generated))).toEqual(['table public.salary: the foreign key salary_pay_scale_id_fkey > pay_scale is in the file and not in the database.']);
  });

  it('are brought up to date without touching the rest of the table', () => {
    const { text, changes } = mergeTypes(generated, file);
    expect(changes).toEqual(['updated the foreign keys of table salary']);
    expect(text).toContain("foreignKeyName: 'salary_pay_scale_id_fkey'");
    expect(text).toContain('// kept by hand');
    expect(compareShapes(shapeOf(generated), shapeOf(text))).toEqual([]);
    expect(mergeTypes(generated, text).changes).toEqual([]);
  });

  it('fill an empty list and empty a full one', () => {
    const none = typesFile({ tables: table('salary', ['id: string', 'staff_id: string', 'pay_scale_id: string | null']) });
    const filled = mergeTypes(generated, none);
    expect(filled.changes).toEqual(['updated the foreign keys of table salary']);
    expect(shapeOf(filled.text).links['public.salary']).toHaveLength(2);
    const emptied = mergeTypes(none, file);
    expect(shapeOf(emptied.text).links['public.salary']).toEqual([]);
    expect(emptied.text).toContain('// kept by hand');
  });
});
