import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('next/navigation', () => ({ usePathname: () => '/portal/home' }));

import { forgetOfflineCopy, OfflineCopy, OfflineNotice } from './offline-copy';

// Audits FE-03 and UX-11: the parent portal's offline copy is off until the parent ticks it, says
// when a page is the kept copy, and is deleted without leaving another person's pages behind.

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  localStorage.clear();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(navigator, 'onLine');
});

function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
}

/** A browser that can keep pages: two registered workers (the portal's and another) and three stores. */
function fakeBrowser() {
  const stores = new Set(['portal-pages-v1', 'portal-code-v1', 'portal-meta-v1', 'someone-elses-store']);
  const portal = { scope: 'http://localhost/portal', unregister: vi.fn(async () => true), active: { postMessage: vi.fn() } };
  const other = { scope: 'http://localhost/', unregister: vi.fn(async () => true) };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistrations: async () => [portal, other],
      getRegistration: async () => undefined,
      register: vi.fn(async () => portal),
      ready: new Promise(() => undefined),
    },
  });
  vi.stubGlobal('caches', { delete: vi.fn(async (name: string) => stores.delete(name)) });
  return { stores, portal, other };
}

describe('OfflineCopy', () => {
  it('shows nothing where the browser cannot keep pages', () => {
    mount(<OfflineCopy userId="u1" lang="en" />);
    expect(document.querySelector('[data-testid="offline-copy"]')).toBeNull();
  });

  it('is off until this parent ticks it, even when another parent ticked it on this phone', async () => {
    fakeBrowser();
    localStorage.setItem('portal-offline-copy', 'someone-else');
    mount(<OfflineCopy userId="u1" lang="ur" />);
    const box = document.querySelector<HTMLInputElement>('[data-testid="offline-copy-toggle"]')!;
    expect(box.checked).toBe(false);
    expect(document.querySelector('[data-testid="offline-copy"]')!.textContent).toContain('محفوظ');
    expect(navigator.serviceWorker.register).not.toHaveBeenCalled();
  });

  it('starts keeping pages for the parent who chose it', async () => {
    fakeBrowser();
    localStorage.setItem('portal-offline-copy', 'u1');
    mount(<OfflineCopy userId="u1" lang="en" />);
    expect(document.querySelector<HTMLInputElement>('[data-testid="offline-copy-toggle"]')!.checked).toBe(true);
    expect(navigator.serviceWorker.register).toHaveBeenCalledWith('/portal-sw.js', { scope: '/portal' });
  });
});

describe('forgetOfflineCopy', () => {
  it('deletes the kept pages and the portal worker, and nothing else', async () => {
    const { stores, portal, other } = fakeBrowser();
    localStorage.setItem('portal-offline-copy', 'u1');
    await forgetOfflineCopy();
    expect([...stores]).toEqual(['someone-elses-store']);
    expect(portal.active.postMessage).toHaveBeenCalledWith({ type: 'forget' });
    expect(portal.unregister).toHaveBeenCalled();
    expect(other.unregister).not.toHaveBeenCalled();
    expect(localStorage.getItem('portal-offline-copy')).toBeNull();
  });

  it('keeps the choice when the sign-in page clears up, so the parent picks up where they left off', async () => {
    const { stores } = fakeBrowser();
    localStorage.setItem('portal-offline-copy', 'u1');
    await forgetOfflineCopy({ keepChoice: true });
    expect(stores.has('portal-pages-v1')).toBe(false);
    expect(localStorage.getItem('portal-offline-copy')).toBe('u1');
  });
});

describe('OfflineNotice', () => {
  it('says the page may be out of date while there is no connection, and goes when it returns', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    mount(<OfflineNotice lang="en" />);
    expect(document.querySelector('[data-testid="offline-notice"]')!.textContent).toMatch(/No internet connection/);
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(document.querySelector('[data-testid="offline-notice"]')).toBeNull();
  });
});
