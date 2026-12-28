// The small part of Markdown that chat answers use, as HTML. Everything is escaped first, and only the tags written in
// this file ever come out. Links and pictures become plain text with their address, so nothing is loaded or clickable.
const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function inline(text) {
  return text.split(/(`[^`\n]{1,2000}`)/).map((part, i) => {
    if (i % 2) return `<code>${esc(part.slice(1, -1))}</code>`;
    return esc(part)
      .replace(/!?\[([^[\]\n]{1,300})\]\(([^()\s]{1,1000})\)/g, (_, label, url) => (label === url ? url : `${label} (${url})`))
      .replace(/\*\*([^*\n]{1,2000})\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w*])\*([^*\s][^*\n]{0,1000})\*(?!\w)/g, '$1<em>$2</em>');
  }).join('').replace(/\n/g, '<br>');
}
const cells = row => row.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
const LIST = /^\s{0,6}(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/;

export function markdown(source, copyLabel = 'Copy') {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n'), out = [];
  let para = [];
  const flush = () => { if (para.length) out.push(`<p>${inline(para.join('\n'))}</p>`); para = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], fence = line.match(/^\s{0,3}(```+|~~~+)\s*([\w+#.-]{0,30})/);
    if (fence) {
      flush(); const code = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) code.push(lines[i]);
      out.push(`<div class="ws-code"><div class="ws-code-head"><span>${esc(fence[2])}</span><button type="button" class="btn link sm" data-ws="copyCode">${esc(copyLabel)}</button></div><pre tabindex="0"><code>${esc(code.join('\n'))}</code></pre></div>`); continue;
    }
    if (!line.trim()) { flush(); continue; }
    const head = line.match(/^(#{1,6})\s+(.*)$/);
    if (head) { flush(); const h = Math.min(5, head[1].length + 2); out.push(`<h${h}>${inline(head[2])}</h${h}>`); continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line) && line.length < 200) { flush(); out.push('<hr>'); continue; }
    if (line.startsWith('>')) {
      flush(); const q = []; for (; i < lines.length && lines[i].startsWith('>'); i++) q.push(lines[i].replace(/^>\s?/, '')); i--;
      out.push(`<blockquote><p>${inline(q.join('\n'))}</p></blockquote>`); continue;
    }
    if (line.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] || '') && (lines[i + 1] || '').includes('|')) {
      flush(); const body = [], row = (r, t) => `<tr>${cells(r).map(c => `<${t}>${inline(c)}</${t}>`).join('')}</tr>`;
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) body.push(row(lines[i], 'td')); i--;
      out.push(`<div class="ws-table" tabindex="0"><table><thead>${row(line, 'th')}</thead><tbody>${body.join('')}</tbody></table></div>`); continue;
    }
    const item = line.match(LIST);
    if (item) {
      flush(); const ordered = !item[1], items = [];
      for (; i < lines.length; i++) {
        const m = lines[i].match(LIST);
        if (m && !m[1] === ordered) items.push(m[3]); else if (!m && items.length && /^\s{2,}\S/.test(lines[i])) items[items.length - 1] += '\n' + lines[i].trim(); else break;
      } i--;
      const start = ordered && Number(item[2]) !== 1 ? ` start="${Number(item[2])}"` : '';
      out.push(`<${ordered ? `ol${start}` : 'ul'}>${items.map(t => `<li>${inline(t)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`); continue;
    }
    para.push(line);
  }
  flush(); return out.join('');
}
