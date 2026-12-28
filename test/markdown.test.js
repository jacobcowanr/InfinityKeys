// Model output is untrusted: the page may only ever get the few tags written here, with every character escaped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markdown } from '../src/renderer/markdown.js';

test('headings, lists, emphasis, code and tables', () => {
  assert.equal(markdown('# Hi\n\nA **b** *c* `d`\nnext'), '<h3>Hi</h3><p>A <strong>b</strong> <em>c</em> <code>d</code><br>next</p>');
  assert.equal(markdown('- a\n- b\n\n1. x\n2. y'), '<ul><li>a</li><li>b</li></ul><ol><li>x</li><li>y</li></ol>');
  assert.equal(markdown('3. x'), '<ol start="3"><li>x</li></ol>');
  assert.equal(markdown('> q'), '<blockquote><p>q</p></blockquote>');
  assert.match(markdown('|a|b|\n|---|---|\n|1|2|'), /<table><thead><tr><th>a<\/th><th>b<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table>/);
});

test('code blocks keep their text exactly, also while still streaming', () => {
  assert.match(markdown('```js\nconst a = "<b>" && **x**;\n```\nend'), /<span>js<\/span>.*<pre tabindex="0"><code>const a = &quot;&lt;b&gt;&quot; &amp;&amp; \*\*x\*\*;<\/code><\/pre><\/div><p>end<\/p>$/);
  assert.match(markdown('```\nhalf'), /<code>half<\/code>/);
});

test('nothing a model writes becomes a live tag, link, picture or handler', () => {
  const bad = ['<img src=x onerror=alert(1)>', '<script>1</script>', '[x](javascript:alert(1))', '![x](https://evil.test/?q=1)', '[ok](https://a.test/"onmouseover=1)', '`<b>`', '```"><script>\n<i>\n```', '# <svg onload=1>', '|<a href=x>|b|\n|-|-|\n|<u>|2|', '**<iframe>**', '> <form>', '- <object>'];
  for (const b of bad) for (const [, tag, rest] of markdown(b).matchAll(/<\/?([a-z0-9]+)([^>]*)>/g)) {
    assert.ok(['p', 'br', 'h3', 'h4', 'h5', 'ul', 'ol', 'li', 'strong', 'em', 'code', 'pre', 'div', 'span', 'button', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr'].includes(tag), `${tag} from ${b}`);
    assert.ok(!/\bon\w+\s*=|href|src/i.test(rest), `${rest} from ${b}`);
  }
  assert.match(markdown('[docs](https://a.test/x)'), /docs \(https:\/\/a\.test\/x\)/, 'the address is shown, not hidden behind the words');
});

test('odd and huge input stays quick', () => {
  const at = Date.now(); markdown('*'.repeat(20000)); markdown('`'.repeat(20000)); markdown('['.repeat(20000)); markdown('|'.repeat(5000) + '\n|-|'); markdown('_a'.repeat(20000));
  assert.ok(Date.now() - at < 1500); assert.equal(markdown(''), ''); assert.equal(markdown(null), '');
});
