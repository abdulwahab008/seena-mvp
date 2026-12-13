import { describe, expect, it } from 'vitest';
import { assertProvenance, DevPaperGenerator, getPaperGenerator, NO_PAPER_GENERATOR, paperGeneratorAvailable, paperPayloadSchema, UnconfiguredPaperGenerator, type PaperPayload } from './generator';
import { processPaperRequests } from './process-requests';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U5 = '55555555-5555-4555-8555-555555555555';
const T1 = '33333333-3333-4333-8333-333333333333';

const payload: PaperPayload = paperPayloadSchema.parse({
  request_id: '99999999-9999-4999-8999-999999999999',
  title: 'Term 1',
  metadata_filter: { syllabus_unit_id: [U1, U2] },
  units: [
    { id: U1, sequence: 1, title: 'Motion', source_chapters: [{ book: 'Physics 9', chapter: 'Ch 2' }], topics: [{ id: T1, title: 'Speed' }] },
    { id: U2, sequence: 2, title: 'Force', source_chapters: [], topics: [] },
  ],
});

describe('DevPaperGenerator (FR-H09)', () => {
  it('draws one question per topic, or per unit with no topics, citing only the requested units', async () => {
    const questions = await new DevPaperGenerator().generate(payload);
    expect(questions).toHaveLength(2);
    expect(questions.map((q) => q.syllabus_unit_id)).toEqual([U1, U2]);
    expect(questions[0]?.syllabus_topic_id).toBe(T1);
    expect(questions[0]?.source_chapter).toBe('Physics 9 / Ch 2');
    expect(() => assertProvenance(payload, questions)).not.toThrow();
  });

  it('assertProvenance refuses a question from a unit outside the scope', () => {
    expect(() => assertProvenance(payload, [{ question_text: 'What is a wave?', marks: 1, syllabus_unit_id: U5 }])).toThrow(/outside the requested scope/);
  });

  it('assertProvenance refuses an empty paper', () => {
    expect(() => assertProvenance(payload, [])).toThrow(/no questions/);
  });

  it('the payload schema rejects an empty unit filter', () => {
    expect(paperPayloadSchema.safeParse({ ...payload, metadata_filter: { syllabus_unit_id: [] } }).success).toBe(false);
  });
});

describe('which generator answers (a real school never gets placeholder questions)', () => {
  const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;

  it('uses the placeholder generator on a developer machine and on a test server only', () => {
    expect(getPaperGenerator(env({ NODE_ENV: 'development' }))).toBeInstanceOf(DevPaperGenerator);
    expect(getPaperGenerator(env({ NODE_ENV: 'test' }))).toBeInstanceOf(DevPaperGenerator);
    expect(getPaperGenerator(env({ NODE_ENV: 'production', ACADEMY_TEST_TOOLS: '1' }))).toBeInstanceOf(DevPaperGenerator);
    expect(paperGeneratorAvailable(env({ NODE_ENV: 'production', ACADEMY_TEST_TOOLS: '1' }))).toBe(true);
  });

  it('has nothing to offer a production server, and says so instead of inventing questions', async () => {
    for (const production of [env({ NODE_ENV: 'production' }), env({ NODE_ENV: 'production', ACADEMY_TEST_TOOLS: '0' }), env({ NODE_ENV: 'production', ACADEMY_TEST_TOOLS: 'true' })]) {
      expect(paperGeneratorAvailable(production)).toBe(false);
      const generator = getPaperGenerator(production);
      expect(generator).toBeInstanceOf(UnconfiguredPaperGenerator);
      await expect(generator.generate(payload)).rejects.toThrow(NO_PAPER_GENERATOR);
    }
  });

  it('a request already waiting ends as failed with that reason, and no question is stored', async () => {
    const calls: { fn: string; args: Record<string, unknown> }[] = [];
    let claimed = false;
    const db = {
      rpc: async (fn: string, args: Record<string, unknown> = {}) => {
        calls.push({ fn, args });
        if (fn === 'claim_exam_paper_request') {
          if (claimed) return { data: [], error: null };
          claimed = true;
          return { data: [{ request_id: payload.request_id, tenant_id: 't', payload }], error: null };
        }
        return { data: null, error: null };
      },
    };
    const result = await processPaperRequests(db as never, new UnconfiguredPaperGenerator());
    expect(result).toEqual({ generated: 0, failed: 1 });
    expect(calls.some((c) => c.fn === 'record_generated_paper')).toBe(false);
    expect(calls.find((c) => c.fn === 'fail_exam_paper_request')?.args).toEqual({ p_request_id: payload.request_id, p_error: NO_PAPER_GENERATOR });
  });
});
