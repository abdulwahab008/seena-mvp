import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Screens anyone can use: rules every screen has to keep (docs/architecture.md, "Screens anyone
 * can use"). They are checked by reading the source, so a new screen that forgets one fails here
 * rather than in front of someone using a keyboard or a screen reader.
 */
const ROOT = path.resolve(__dirname, '..');

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) tsxFiles(file, out);
    else if (name.endsWith('.tsx') && !name.includes('.test.')) out.push(file);
  }
  return out;
}

const FILES = [...tsxFiles(path.join(ROOT, 'app')), ...tsxFiles(path.join(ROOT, 'components'))];
const rel = (file: string) => path.relative(ROOT, file);

type Tag = ts.JsxOpeningElement | ts.JsxSelfClosingElement;
const isTag = (node: ts.Node): node is Tag => ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node);

function parse(file: string) {
  const text = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const tagName = (el: Tag) => el.tagName.getText(sf);
  const attrs = (el: Tag) => {
    const found = new Map<string, string | true>();
    let spread = false;
    for (const a of el.attributes.properties) {
      if (ts.isJsxSpreadAttribute(a)) spread = true;
      else found.set(a.name.getText(sf), a.initializer ? (ts.isStringLiteral(a.initializer) ? a.initializer.text : `{${a.initializer.getText(sf)}}`) : true);
    }
    return { found, spread };
  };
  const line = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const walk = (visit: (node: ts.Node) => void) => {
    const go = (node: ts.Node) => {
      visit(node);
      ts.forEachChild(node, go);
    };
    go(sf);
  };
  return { text, sf, tagName, attrs, line, walk };
}

const CONTROLS = new Set(['input', 'select', 'textarea', 'Input', 'Textarea', 'Select', 'DatePicker', 'DateTimePicker', 'Checkbox', 'PasswordInput']);

describe('screens anyone can use', () => {
  it('every form field has a name a screen reader can say', () => {
    const unnamed: string[] = [];
    for (const file of FILES) {
      const { text, tagName, attrs, line, walk } = parse(file);
      const shared = rel(file).startsWith('components/ui/');
      const labelTargets = new Set([...text.matchAll(/htmlFor=(?:"([^"]+)"|\{['"`]([^'"`}]+)['"`]\})/g)].map((m) => m[1] ?? m[2]));
      // A label whose target is worked out in code (htmlFor={`lc-${name}`}) can point at any id in the file.
      const labelsWorkedOut = /htmlFor=\{(?!['"`][^'"`}]+['"`]\})/.test(text);
      const insideLabel = (node: ts.Node) => {
        for (let p = node.parent; p; p = p.parent) if (ts.isJsxElement(p) && /^(label|Label)$/.test(tagName(p.openingElement))) return true;
        return false;
      };
      walk((node) => {
        if (!isTag(node) || !CONTROLS.has(tagName(node))) return;
        let target: Tag = node;
        if (tagName(node) === 'Select') {
          // The shared dropdown: its button (SelectTrigger) is what carries the name.
          let trigger: Tag | null = null;
          const find = (n: ts.Node) => {
            if (trigger) return;
            if (isTag(n) && tagName(n) === 'SelectTrigger') trigger = n;
            else ts.forEachChild(n, find);
          };
          if (ts.isJsxOpeningElement(node)) node.parent.children.forEach(find);
          if (!trigger) return;
          target = trigger;
        }
        const { found, spread } = attrs(target);
        const type = found.get('type');
        if (type === 'hidden' || type === 'submit' || type === 'button' || found.has('hidden') || found.has('aria-hidden')) return;
        const id = found.get('id');
        const named =
          found.has('aria-label') ||
          found.has('aria-labelledby') ||
          found.has('title') ||
          // an id that a label in the same file points at; an id worked out in code is trusted to be one
          (typeof id === 'string' && (id.startsWith('{') || labelTargets.has(id) || labelsWorkedOut)) ||
          insideLabel(node) ||
          // the shared parts pass the caller's own name straight through
          (shared && spread);
        if (!named) unnamed.push(`${rel(file)}:${line(node)} <${tagName(node)}>`);
      });
    }
    expect(unnamed, 'give each of these a <label htmlFor>, a wrapping <label>, or an aria-label').toEqual([]);
  }, 120_000);

  it('no button holds only an icon without saying what it does', () => {
    const silent: string[] = [];
    for (const file of FILES) {
      const { tagName, attrs, line, walk } = parse(file);
      const hasWords = (el: ts.JsxElement) => {
        let words = false;
        const look = (n: ts.Node) => {
          if (words) return;
          if (ts.isJsxText(n) && n.text.trim()) words = true;
          else if (ts.isJsxExpression(n) && n.expression && !ts.isJsxElement(n.expression) && !ts.isJsxSelfClosingElement(n.expression) && n.expression.kind !== ts.SyntaxKind.NullKeyword) words = true;
          else ts.forEachChild(n, look);
        };
        el.children.forEach(look);
        return words;
      };
      walk((node) => {
        if (!ts.isJsxElement(node) || !/^(button|Button)$/.test(tagName(node.openingElement))) return;
        const { found } = attrs(node.openingElement);
        if (found.has('aria-label') || found.has('aria-labelledby') || found.has('title') || hasWords(node)) return;
        silent.push(`${rel(file)}:${line(node)}`);
      });
    }
    expect(silent, 'add aria-label="what the button does"').toEqual([]);
  }, 120_000);

  it('every table header cell says whether it heads a column or a row', () => {
    const bare: string[] = [];
    for (const file of FILES) {
      const { tagName, attrs, line, walk } = parse(file);
      walk((node) => {
        if (isTag(node) && tagName(node) === 'th' && !attrs(node).found.has('scope')) bare.push(`${rel(file)}:${line(node)}`);
      });
    }
    expect(bare, 'write <th scope="col"> (or scope="row"); <TableHead> does it for you').toEqual([]);
  }, 120_000);

  it('every page names itself in the browser tab', () => {
    const untitled = FILES.filter((file) => path.basename(file) === 'page.tsx').filter((file) => {
      const text = readFileSync(file, 'utf8');
      return !/export const metadata\b/.test(text) && !/export (?:async function|function|const) generateMetadata\b/.test(text);
    });
    expect(untitled.map(rel), "add `export const metadata = { title: 'What this screen is' }`").toEqual([]);
  });

  it('every shell starts with the skip link and marks where the page begins', () => {
    for (const layout of ['app/(app)/layout.tsx', 'app/portal/layout.tsx', 'app/student/layout.tsx', 'app/platform/layout.tsx']) {
      const text = readFileSync(path.join(ROOT, layout), 'utf8');
      expect(text, `${layout} renders <SkipLink />`).toMatch(/<SkipLink\b/);
      expect(text, `${layout} has <main id={MAIN_CONTENT_ID} tabIndex={-1}>`).toMatch(/<main id=\{MAIN_CONTENT_ID\} tabIndex=\{-1\}/);
    }
  });
});
