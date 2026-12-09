import base from './playwright.config';
export default { ...base, projects: [{ name: 'chrome', use: { ...(base.projects?.[0]?.use ?? {}), channel: 'chrome' } }] };
