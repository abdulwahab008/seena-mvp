import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useForm } from 'react-hook-form';
import type { GrLookup, GrStudent } from '@/lib/students/gr-lookup';

const STUDENTS: GrStudent[] = [
  { gr: '101', name: 'Ayesha Khan', className: 'Class 5 Blue', status: 'active' },
  { gr: '1015', name: 'Ayesha Noor', className: 'Class 7 Red', status: 'active' },
  { gr: '102', name: 'Bilal Ahmed', className: '', status: 'left' },
];

// The server action is replaced by the same rule over a fixed list: exact GR number first, then
// GR numbers that start with the text and names that contain it.
const lookup = vi.fn(async (q: string): Promise<GrLookup> => {
  const exact = STUDENTS.find((s) => s.gr === q) ?? null;
  const t = q.toLowerCase();
  const matches = STUDENTS.filter((s) => s !== exact && (s.gr.startsWith(q) || (q.length >= 2 && s.name.toLowerCase().includes(t))));
  return { exact, matches };
});
vi.mock('@/lib/students/gr-lookup-actions', () => ({ lookupStudentByGr: (q: string) => lookup(q) }));

const { StudentGrInput } = await import('./student-gr-input');

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let sent: Record<string, string>[] = [];
let resetForm: (() => void) | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers();
  lookup.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  sent = [];
  resetForm = null;
  vi.useRealTimers();
});

function Harness() {
  const form = useForm<{ grNumber: string }>({ defaultValues: { grNumber: '' } });
  resetForm = () => form.reset({ grNumber: '' });
  return (
    <form data-testid="form" onSubmit={form.handleSubmit((v) => void sent.push(v))}>
      <label htmlFor="gr">GR number</label>
      <StudentGrInput id="gr" data-testid="gr" {...form.register('grNumber')} />
      <button type="submit">Save</button>
    </form>
  );
}

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Harness />));
}
const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const box = () => $('#gr') as HTMLInputElement;
const options = () => [...document.querySelectorAll('[role="option"]')].map((li) => li.textContent);
const key = (k: string) => act(() => void box().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
function type(text: string) {
  act(() => {
    box().focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), text);
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
/** Past the pause after typing, and the answer back. */
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}

describe('StudentGrInput', () => {
  it('names the student when the GR number is theirs', async () => {
    mount();
    type('101');
    expect(lookup).not.toHaveBeenCalled();
    await settle();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect($('[data-testid="gr-who"]')?.textContent).toBe('Ayesha Khan · Class 5 Blue');
    expect(box().getAttribute('aria-describedby')).toBe('gr-who');
    // An exact match lists nothing, though 1015 also starts with 101.
    expect(options()).toEqual([]);
    expect(box().getAttribute('aria-expanded')).toBe('false');
  });

  it('asks once after typing stops, not once per key', async () => {
    mount();
    type('1');
    type('10');
    type('101');
    await settle();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith('101');
  });

  it('says so when no student has the number and no name matches', async () => {
    mount();
    type('999');
    await settle();
    expect($('[data-testid="gr-none"]')?.textContent).toBe('No student has GR number “999”, and no name matches it.');
    expect($('[data-testid="gr-who"]')).toBeNull();
  });

  it('lists students by name, and Enter puts the chosen GR number in the box instead of sending', async () => {
    mount();
    type('ayesha');
    await settle();
    expect(box().getAttribute('aria-expanded')).toBe('true');
    expect(options()).toEqual(['Ayesha Khan · GR 101 · Class 5 Blue', 'Ayesha Noor · GR 1015 · Class 7 Red']);
    expect($('[data-testid="gr-none"]')?.textContent).toContain('2 students match');

    key('ArrowDown');
    key('ArrowDown');
    expect(box().getAttribute('aria-activedescendant')).toBe('gr-list-1');
    key('Enter');
    expect(box().value).toBe('1015');
    expect(options()).toEqual([]);
    expect($('[data-testid="gr-who"]')?.textContent).toBe('Ayesha Noor · Class 7 Red');

    // The form got the number: react-hook-form heard the change.
    await act(async () => {
      ($('[data-testid="form"]') as HTMLFormElement).requestSubmit();
      await vi.runAllTimersAsync();
    });
    expect(sent).toEqual([{ grNumber: '1015' }]);
  });

  it('a click on a student chooses them too, and Escape only closes the list', async () => {
    mount();
    type('ay');
    await settle();
    key('Escape');
    expect(options()).toEqual([]);
    expect(box().value).toBe('ay');
    type('aye');
    await settle();
    act(() => ($('[data-testid="gr-option-101"]') as HTMLElement).click());
    expect(box().value).toBe('101');
    expect(document.activeElement).toBe(box());
  });

  it('shows the status of a student who has left', async () => {
    mount();
    type('102');
    await settle();
    expect($('[data-testid="gr-who"]')?.textContent).toBe('Bilal Ahmed · no current class · left');
  });

  it('clears the line when the form is reset after a save', async () => {
    mount();
    type('101');
    await settle();
    expect($('[data-testid="gr-who"]')).not.toBeNull();
    act(() => resetForm!());
    expect(box().value).toBe('');
    expect($('[data-testid="gr-who"]')).toBeNull();
  });
});
