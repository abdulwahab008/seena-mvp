import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// The GR number box asks the server who a number belongs to; not needed here.
vi.mock('@/lib/students/gr-lookup-actions', () => ({ lookupStudentByGr: async () => ({ exact: null, matches: [] }) }));

const { SpecForm } = await import('./spec-form');
const { ActionForm } = await import('./action-form');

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
const byTestId = (id: string) => $(`[data-testid="${id}"]`);
function fill(name: string, value: string) {
  const el = $(`[name="${name}"]`) as HTMLInputElement | HTMLSelectElement;
  act(() => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submit(testId: string) {
  await act(async () => {
    byTestId(`${testId}-submit`)!.click();
  });
}

const FIELDS = [
  { name: 'vehicleId', label: 'Vehicle', type: 'select' as const, required: true, options: [{ value: 'v1', label: 'LES-1234' }] },
  { name: 'reason', label: 'Reason (what the papers are waiting on)', required: true },
  { name: 'note', label: 'Note' },
  { name: 'campusId', label: 'Campus', type: 'hidden' as const, required: true, defaultValue: 'c1' },
];

describe.each([
  ['SpecForm', 'spec'],
  ['ActionForm', 'act'],
] as const)('%s', (_name, testId) => {
  function render(action: (values: Record<string, string>) => Promise<{ error: string | null; fieldErrors?: Record<string, string> }>) {
    mount(
      testId === 'spec' ? (
        <SpecForm fields={FIELDS} action={action} submitLabel="Save" testId={testId} />
      ) : (
        <ActionForm fields={FIELDS} action={action} submitLabel="Save" testId={testId} />
      ),
    );
  }

  it('names each empty required field under it, without sending the form', async () => {
    const action = vi.fn(async () => ({ error: null }));
    render(action);
    await submit(testId);
    expect(action).not.toHaveBeenCalled();
    expect(byTestId(`${testId}-vehicleId-error`)?.textContent).toBe('Vehicle is required.');
    expect(byTestId(`${testId}-reason-error`)?.textContent).toBe('Reason is required.');
    expect(byTestId(`${testId}-note-error`)).toBeNull();
    expect(byTestId(`${testId}-error`)).toBeNull();
    // The field is marked and points at its message, and the cursor is in the first one.
    const select = $('[name="vehicleId"]')!;
    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(select.getAttribute('aria-describedby')).toBe(`${testId}-vehicleId-error`);
    expect(document.activeElement).toBe(select);
  });

  it("shows the server's message for a field under that field, and clears it once the field is changed", async () => {
    const action = vi.fn(async () => ({ error: 'Give a reason of at least 10 characters', fieldErrors: { reason: 'Give a reason of at least 10 characters' } }));
    render(action);
    fill('vehicleId', 'v1');
    fill('reason', 'short');
    await submit(testId);
    expect(action).toHaveBeenCalledWith({ vehicleId: 'v1', reason: 'short', note: '', campusId: 'c1' });
    expect(byTestId(`${testId}-reason-error`)?.textContent).toBe('Give a reason of at least 10 characters');
    expect(byTestId(`${testId}-error`)).toBeNull();
    expect(document.activeElement).toBe($('[name="reason"]'));
    fill('reason', 'Fitness renewal booked');
    expect(byTestId(`${testId}-reason-error`)).toBeNull();
  });

  it('keeps a refusal from the database, and a message for a hidden field, under the form', async () => {
    const action = vi
      .fn<(values: Record<string, string>) => Promise<{ error: string | null; fieldErrors?: Record<string, string> }>>()
      .mockResolvedValueOnce({ error: 'Vehicle blocked: fitness certificate expired' })
      .mockResolvedValueOnce({ error: 'Choose a campus', fieldErrors: { campusId: 'Choose a campus' } });
    render(action);
    fill('vehicleId', 'v1');
    fill('reason', 'Fitness renewal booked');
    await submit(testId);
    expect(byTestId(`${testId}-error`)?.textContent).toBe('Vehicle blocked: fitness certificate expired');
    await submit(testId);
    expect(byTestId(`${testId}-error`)?.textContent).toBe('Choose a campus');
  });
});
