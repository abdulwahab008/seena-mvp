import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('@/lib/students/gr-lookup-actions', () => ({ lookupStudentByGr: async () => ({ exact: null, matches: [] }) }));

const { Field, FieldErrorsScope, useFieldErrors } = await import('./field-errors');
const { Input } = await import('./input');
const { Textarea } = await import('./textarea');
const { DatePicker } = await import('./date-picker');
const { PersonPicker } = await import('./person-picker');
const { StudentGrInput } = await import('./student-gr-input');

// Audit UX-08: a form built on plain state hands its action's answer to useFieldErrors(), and
// each message goes under its own field.

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});
function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
}
const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
function type(el: HTMLElement, value: string) {
  act(() => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

type Answer = { error: string | null; fieldErrors?: Record<string, string> };
let answer: Answer = { error: null };
let formLine: string | null = null;

function Form({ withDate = true }: { withDate?: boolean }) {
  const fields = useFieldErrors();
  const [name, setName] = useState('');
  const [staff, setStaff] = useState('');
  return (
    <FieldErrorsScope fields={fields}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          formLine = fields.take(answer);
        }}
        data-testid="form"
      >
        <Input name="name" value={name} onChange={(e) => setName(e.target.value)} data-testid="name" />
        <Textarea name="notes" data-testid="notes" />
        {withDate && <DatePicker name="on" data-testid="on" />}
        <PersonPicker name="staffId" value={staff} onValueChange={setStaff} options={[{ value: 's1', label: 'Ayesha' }]} data-testid="staff" />
        <StudentGrInput name="gr" data-testid="gr" />
        <Field>
          <select name="kind" defaultValue="" data-testid="kind">
            <option value="">Choose</option>
            <option value="a">A</option>
          </select>
        </Field>
        <button type="submit" data-testid="send">
          Send
        </button>
      </form>
    </FieldErrorsScope>
  );
}
function send() {
  act(() => {
    ($('[data-testid="form"]') as HTMLFormElement).requestSubmit();
  });
}
const messageOf = (testId: string) => {
  const el = $(`[data-testid="${testId}"]`)!;
  const id = (el.getAttribute('aria-describedby') ?? '').split(' ').find((d) => d.endsWith('-error'));
  return id ? (document.getElementById(id)?.textContent ?? null) : null;
};

describe('useFieldErrors', () => {
  it('puts each message under its own field, marks it, and moves the cursor to the first on screen', () => {
    mount(<Form />);
    answer = {
      error: 'Kind is required.',
      fieldErrors: { kind: 'Kind is required.', name: 'Name is required.', on: 'Pick a date.', notes: 'Too long.', staffId: 'Choose who.', gr: 'No such GR.' },
    };
    send();
    expect(messageOf('name')).toBe('Name is required.');
    expect(messageOf('notes')).toBe('Too long.');
    expect(messageOf('on')).toBe('Pick a date.');
    expect(messageOf('staff')).toBe('Choose who.');
    expect(messageOf('gr')).toBe('No such GR.');
    expect(messageOf('kind')).toBe('Kind is required.');
    for (const id of ['name', 'notes', 'on', 'staff', 'gr', 'kind']) expect($(`[data-testid="${id}"]`)!.getAttribute('aria-invalid'), id).toBe('true');
    // the message is on a field, so nothing is left for the line under the form
    expect(formLine).toBeNull();
    expect(document.activeElement).toBe($('[data-testid="name"]'));
  });

  it('drops a field’s message once that field is changed, and keeps the others', () => {
    mount(<Form />);
    answer = { error: 'Name is required.', fieldErrors: { name: 'Name is required.', kind: 'Kind is required.' } };
    send();
    type($('[data-testid="name"]')!, 'Ali');
    expect(messageOf('name')).toBeNull();
    expect($('[data-testid="name"]')!.getAttribute('aria-invalid')).toBeNull();
    expect(messageOf('kind')).toBe('Kind is required.');
    type($('[data-testid="kind"]')!, 'a');
    expect(messageOf('kind')).toBeNull();
  });

  it('leaves with the form a refusal that is on no field, and a message for a field the form does not show', () => {
    mount(<Form withDate={false} />);
    answer = { error: 'This vehicle is already assigned.' };
    send();
    expect(formLine).toBe('This vehicle is already assigned.');
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0);
    answer = { error: 'Pick a date.', fieldErrors: { on: 'Pick a date.' } };
    send();
    expect(formLine).toBe('Pick a date.');
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0);
  });

  it('changes nothing outside a scope: no generated id, no message', () => {
    mount(<Input name="name" data-testid="plain" />);
    expect($('[data-testid="plain"]')!.id).toBe('');
    expect($('[data-testid="plain"]')!.getAttribute('aria-describedby')).toBeNull();
  });

  it('keeps a field’s own description beside its message', () => {
    function Described() {
      const fields = useFieldErrors();
      return (
        <FieldErrorsScope fields={fields}>
          <Input name="cnic" id="cnic" aria-describedby="cnic-hint" data-testid="cnic" />
          <button type="button" data-testid="go" onClick={() => fields.show({ cnic: 'Enter 13 digits.' })} />
        </FieldErrorsScope>
      );
    }
    mount(<Described />);
    act(() => $('[data-testid="go"]')!.click());
    expect($('[data-testid="cnic"]')!.getAttribute('aria-describedby')).toBe('cnic-hint cnic-error');
    expect($('#cnic-error')!.textContent).toBe('Enter 13 digits.');
  });
});
