// Pulls the answer's text out of a model stream as it arrives, in either format the gateway sends.
/** feed(chunk) returns the complete events' data as objects; a partial line waits for the next chunk. */
export function sseReader() {
  const dec = new TextDecoder(); let buf = '';
  return chunk => {
    buf += typeof chunk === 'string' ? chunk : dec.decode(chunk, { stream: true });
    if (buf.length > 8 * 1024 * 1024) buf = '';
    const out = []; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
      if (line.startsWith('data:')) try { out.push(JSON.parse(line.slice(5))); } catch {}
    }
    return out;
  };
}
export const textOf = e => (e?.type === 'content_block_delta' ? e.delta?.type === 'text_delta' && e.delta.text : e?.choices?.[0]?.delta?.content) || '';
export function createLiveText(onText) {
  const read = sseReader();
  return chunk => { for (const e of read(chunk)) { const t = textOf(e); if (typeof t === 'string' && t) onText(t); } };
}
