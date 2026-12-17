const normalize = text => text.replace(/\r\n?/g, '\n');

// A textarea always returns LF, even when the document used CRLF. Preserve
// unchanged lines at both ends and use the local convention for new lines.
export function keepLineEndings(original, text) {
  if (!original.includes('\r')) return text;
  const old = normalize(original);
  if (old === text) return original;
  const breaks = original.match(/\r\n|\r|\n/g);
  const lines = text.split('\n');
  const previous = old.split('\n');
  const { start, tail } = changedRange(previous, lines);
  const fallback = breaks[start] ?? breaks[start - 1] ?? breaks[0];
  return lines.map((line, i) => {
    if (i === lines.length - 1) return line;
    const index = i >= lines.length - tail ? i + previous.length - lines.length : i;
    return line + (breaks[index] ?? fallback);
  }).join('');
}

function changedRange(old, updated) {
  const limit = Math.min(old.length, updated.length);
  let start = 0, tail = 0;
  while (start < limit && old[start] === updated[start]) start++;
  while (tail < limit - start && old.at(-1 - tail) === updated.at(-1 - tail)) tail++;
  return { start, tail };
}

// Tiptap normalizes tables, links and unsupported Markdown when parsing.
// A unique text match can still belong to a hidden or unrelated source block.
// Every candidate must parse back to the actual edited document.
export function richEdit(original, before, after, matchesEditor) {
  if (before === after) return { content: original };
  const source = normalize(original);
  const trailing = source.match(/\n*$/)[0];
  const body = source.slice(0, source.length - trailing.length);
  const review = () => ({ content: keepLineEndings(original, after + trailing), review: original });
  const result = value => {
    const content = keepLineEndings(original, value + trailing);
    try {
      if (matchesEditor?.(content, after) === true) return { content };
    } catch { /* An unparseable candidate must never overwrite the source automatically. */ }
    return review();
  };
  if (body === before) return result(after);
  // A trailing editable paragraph (for example after an image) belongs to
  // the editor's projection. If it becomes an interior line, keep its gap.
  const beforeBody = before.replace(/\n+$/, '');
  if (beforeBody && after.startsWith(beforeBody + '\n')) return result(body + after.slice(beforeBody.length));

  const old = before.split('\n'), updated = after.split('\n');
  const { start, tail } = changedRange(old, updated);
  const removed = old.slice(start, old.length - tail);
  if (removed.some(line => line.trim())) {
    const block = '\n' + removed.join('\n') + '\n';
    const padded = '\n' + body + '\n';
    const base = '\n' + before + '\n';
    const atEnd = tail === 0 && padded.endsWith(block);
    const position = atEnd ? padded.length - block.length : padded.indexOf(block);
    const unique = position >= 0 && position === padded.lastIndexOf(block) && base.indexOf(block) === base.lastIndexOf(block);
    if (atEnd || unique) {
      const lines = body.split('\n');
      const index = padded.slice(0, position).split('\n').length - 1;
      return result([...lines.slice(0, index), ...updated.slice(start, updated.length - tail),
        ...lines.slice(index + removed.length)].join('\n'));
    }
  }
  return review();
}
