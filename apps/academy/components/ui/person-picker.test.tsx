import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PersonPicker, type PickerOption } from './person-picker';

const PEOPLE: PickerOption[] = [
  { value: 'a', label: 'Ayesha Khan (GR 101)', testId: 'pick-101' },
  { value: 'b', label: 'Bilal Ahmed (GR 102)', testId: 'pick-102' },
  { value: 'c', label: 'Chandni Rao (GR 103)', testId: 'pick-103' },
  { value: 'd', label: 'Danish Ali (GR 204)', testId: 'pick-204', disabled: true },
];

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let picked: string[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no layout, so scrolling an entry into view is a no-op here.
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  picked = [];
});

function Harness({ start }: { start?: string }) {
  const [value, setValue] = useState(start ?? '');
  return (
    <form data-testid="form">
      <PersonPicker
        id="who"
        value={value}
        onValueChange={(v) => {
          picked.push(v);
          setValue(v);
        }}
        options={PEOPLE}
        placeholder="Choose a student"
        name="studentId"
        data-testid="who-trigger"
      />
    </form>
  );
}

function mount(start?: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Harness start={start} />));
}
const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const trigger = () => $('[data-testid="who-trigger"]') as HTMLButtonElement;
const box = () => $('[data-testid="who-trigger-search"]') as HTMLInputElement | null;
const names = () => [...document.querySelectorAll('[role="option"]')].map((li) => li.textContent);
const key = (el: Element, k: string) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));
function type(text: string) {
  const el = box()!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('PersonPicker', () => {
  it('shows the placeholder, and every entry that can be chosen when opened', () => {
    mount();
    expect(trigger().textContent).toBe('Choose a student');
    expect(box()).toBeNull();
    act(() => trigger().click());
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(box());
    expect(names()).toEqual(['Ayesha Khan (GR 101)', 'Bilal Ahmed (GR 102)', 'Chandni Rao (GR 103)']);
  });

  it('narrows the list to what is typed, by name or GR number, and Enter takes the first', () => {
    mount();
    act(() => trigger().click());
    type('ahm');
    expect(names()).toEqual(['Bilal Ahmed (GR 102)']);
    type('103');
    expect(names()).toEqual(['Chandni Rao (GR 103)']);
    key(box()!, 'Enter');
    expect(picked).toEqual(['c']);
    expect(trigger().textContent).toBe('Chandni Rao (GR 103)');
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    // The hidden field carries the choice in a plain form post.
    expect(new FormData($('[data-testid="form"]') as HTMLFormElement).get('studentId')).toBe('c');
  });

  it('says so when nothing matches, and Enter then chooses nothing', () => {
    mount();
    act(() => trigger().click());
    type('zzz');
    expect(names()).toEqual([]);
    expect(document.body.textContent).toContain('Nothing matches “zzz”.');
    key(box()!, 'Enter');
    expect(picked).toEqual([]);
  });

  it('moves with the arrow keys from the entry already chosen', () => {
    mount('a');
    act(() => trigger().click());
    key(box()!, 'ArrowDown');
    key(box()!, 'ArrowDown');
    key(box()!, 'ArrowDown');
    key(box()!, 'Enter');
    expect(picked).toEqual(['c']);
  });

  it('opens with the letter typed on the closed dropdown, and Escape closes without choosing', () => {
    mount();
    trigger().focus();
    key(trigger(), 'c');
    expect(box()?.value).toBe('c');
    key(box()!, 'Escape');
    expect(box()).toBeNull();
    expect(picked).toEqual([]);
    expect(document.activeElement).toBe(trigger());
  });

  it('is chosen by a click on an entry, and a press elsewhere closes it', () => {
    mount();
    act(() => trigger().click());
    act(() => ($('[data-testid="pick-102"]') as HTMLElement).click());
    expect(picked).toEqual(['b']);
    act(() => trigger().click());
    act(() => void document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })));
    expect(box()).toBeNull();
  });

  it('never offers an entry that is switched off', () => {
    mount();
    act(() => trigger().click());
    type('danish');
    expect(names()).toEqual([]);
  });
});
