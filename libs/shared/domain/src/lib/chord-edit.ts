// Chord editing — pure source rewrites the Chord button drives
// Spec: docs/PARSER-GRAMMAR.md §Authoring notes. A destructive SOURCE rewrite,
// like transpose (transpose.ts) and for the same reason: the text is the truth, so
// an editing action edits the text and the AST follows on the next reparse.

import {
  bracketAt,
  findClosingBracket,
  findClosingDoubleBracket,
  findLabelDelimiter,
} from './chords';

/**
 * Cycle the chord bracket the caret sits in: `[C]` → `[[C]]` → `C`.
 *
 * The second and third states of the Chord button. The first — wrapping the
 * selection or the word at the caret in a fresh `[…]` — belongs to the editor,
 * which is the only thing that knows what "the word at the caret" is; this handles
 * the two the source text can answer on its own. Returns null when the caret is in
 * no bracket, which is the editor's cue to do the wrapping instead.
 *
 * So the button has one meaning that reads round: bracket the word, make it
 * inline, take the brackets away. Nothing is disabled and nothing is unreachable
 * — which is why the Chord button no longer greys out inside a bracket the way
 * §No nesting once required it to.
 *
 * `caret` is where the caret should land: the same character it was on, shifted by
 * whatever the rewrite put in front of it.
 */
export function cycleChordAt(
  content: string,
  index: number,
): { content: string; caret: number } | null {
  const span = bracketAt(content, index);
  if (!span) {
    return null;
  }
  const inner = content.slice(span.start + (span.inline ? 2 : 1), span.end);
  if (span.inline) {
    // Take both brackets off, leaving the chord as plain text.
    return {
      content:
        content.slice(0, span.start) + inner + content.slice(span.end + 2),
      caret: Math.max(span.start, index - 2),
    };
  }
  // Double the brackets, which is what makes the chord inline.
  return {
    content:
      content.slice(0, span.start) +
      '[[' +
      inner +
      ']]' +
      content.slice(span.end + 1),
    caret: index + 1,
  };
}

/**
 * The words without their chords: every bracket on a content line taken out,
 * `[…]` and `[[…]]` alike, annotations (`[Solo]`) with them, since they sit
 * where the chords do.
 *
 * What the brackets leave is tidied so the words read as typed: a chord that
 * stood between two words leaves one space, not two, and a line that held only
 * chords goes, because a whitespace line would be a block boundary nobody wrote.
 * A blank line that was already there stays.
 *
 * Titles and label text are literal, so their brackets are text and stay, as do
 * an escaped `\[` and an unterminated `[`.
 */
export function removeChords(content: string): string {
  const lines: string[] = [];
  for (const line of content.split('\n')) {
    if (/^\s*\*/.test(line)) {
      lines.push(line);
      continue;
    }
    const delimiter = findLabelDelimiter(line);
    const head = line.slice(0, delimiter + 1);
    const body = stripBrackets(line.slice(delimiter + 1));
    if (body === null) {
      lines.push(line);
      continue;
    }
    const stripped = head + body;
    if (stripped.trim() !== '') {
      lines.push(stripped);
    }
  }
  return lines.join('\n');
}

/** `text` without its brackets, or null when it had none to take out. */
function stripBrackets(text: string): string | null {
  let out = '';
  let hasRemoved = false;
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\\') {
      out += text.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (text[i] === '[') {
      const inline = text[i + 1] === '[';
      const close = inline
        ? findClosingDoubleBracket(text, i)
        : findClosingBracket(text, i);
      if (close === -1) {
        out += '['; // unterminated: a literal bracket, keep scanning inside it
        i += 1;
        continue;
      }
      hasRemoved = true;
      i = close + (inline ? 2 : 1);
      // A chord between two spaces leaves one of them, not both.
      if ((out === '' || /\s$/.test(out)) && text[i] === ' ') {
        i += 1;
      }
      continue;
    }
    out += text[i];
    i += 1;
  }
  return hasRemoved ? out.trimEnd() : null;
}
