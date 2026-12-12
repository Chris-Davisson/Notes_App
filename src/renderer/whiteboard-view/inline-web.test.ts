import { describe, expect, it } from 'vitest';
import { extractInlineWebPage, hasExternalWebDeps } from './inline-web';

describe('inline internal web page detection', () => {
  it('renders a raw full HTML document with internal CSS and JS', () => {
    const src = '<!DOCTYPE html><html><head><title>Counter</title><style>body{color:red}</style></head><body><button id="b">0</button><script>b.onclick=()=>b.textContent++</script></body></html>';
    const res = extractInlineWebPage(src);
    expect(res).not.toBeNull();
    expect(res!.title).toBe('Counter');
    expect(res!.html).toBe(src);
  });

  it('renders a raw HTML fragment with internal style/script and visible markup', () => {
    const src = '<style>.box{padding:8px}</style><div class="box">Hi</div><script>console.log(1)</script>';
    const res = extractInlineWebPage(src);
    expect(res).not.toBeNull();
    expect(res!.title).toBe('HTML Page');
    expect(res!.html).toContain('<!doctype html>');
    expect(res!.html).toContain('<div class="box">Hi</div>');
  });

  it('combines fenced html + css + js blocks into one standalone page', () => {
    const src = [
      '```html',
      '<button id="go">Click</button>',
      '```',
      '',
      '```css',
      'button { font-weight: bold; }',
      '```',
      '',
      '```js',
      'document.getElementById("go").onclick = () => alert("ok");',
      '```',
    ].join('\n');
    const res = extractInlineWebPage(src);
    expect(res).not.toBeNull();
    expect(res!.html).toContain('<style>\nbutton { font-weight: bold; }\n</style>');
    expect(res!.html).toContain('<button id="go">Click</button>');
    expect(res!.html).toContain('<script>\ndocument.getElementById("go").onclick');
  });

  it('rejects pages with external script, stylesheet, or CSS @import dependencies', () => {
    expect(hasExternalWebDeps('<script src="https://cdn.example.com/app.js"></script>')).toBe(true);
    expect(hasExternalWebDeps('<link rel="stylesheet" href="./styles.css">')).toBe(true);
    expect(hasExternalWebDeps('<style>@import url("https://fonts.example.com/a.css");</style><div>hi</div>')).toBe(true);
    expect(hasExternalWebDeps('<script src="data:text/javascript,1"></script>')).toBe(false);

    expect(extractInlineWebPage('<!DOCTYPE html><html><head><link rel="stylesheet" href="app.css"></head><body>Hi</body></html>')).toBeNull();
    expect(extractInlineWebPage('<!DOCTYPE html><html><body><script src="./main.js"></script></body></html>')).toBeNull();
  });

  it('ignores normal Markdown, prose with code fences, and bare script tags', () => {
    expect(extractInlineWebPage('# Heading\n\nJust normal **markdown** text.')).toBeNull();
    expect(extractInlineWebPage('<script>alert(1)</script>')).toBeNull();
    expect(extractInlineWebPage('<b>inline bold</b>')).toBeNull();
    expect(extractInlineWebPage('Here is an example:\n```html\n<div>hi</div>\n```\n```css\ndiv{}\n```')).toBeNull();
    expect(extractInlineWebPage('```js\nconsole.log("only js");\n```')).toBeNull();
  });
});
