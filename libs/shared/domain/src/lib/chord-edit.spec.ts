import { cycleChordAt, removeChords } from './chord-edit';

describe('cycleChordAt — the Chord button’s second and third states', () => {
  it('doubles the brackets of the chord the caret is in', () => {
    expect(cycleChordAt('la [C]la', 4)).toEqual({
      content: 'la [[C]]la',
      caret: 5,
    });
  });

  it('takes both brackets off an inline group', () => {
    expect(cycleChordAt('la [[C]]la', 5)).toEqual({
      content: 'la Cla',
      caret: 3,
    });
  });

  it('rounds a full cycle back to the text it started from', () => {
    const one = cycleChordAt('la [C]la', 4);
    const two = cycleChordAt(one?.content as string, one?.caret as number);
    expect(two?.content).toBe('la Cla');
    expect(
      cycleChordAt(two?.content as string, two?.caret as number),
    ).toBeNull();
  });

  it('keeps every other chord and the surrounding text untouched', () => {
    expect(cycleChordAt('[C]a [G]b', 6)?.content).toBe('[C]a [[G]]b');
    expect(cycleChordAt('Intro: [Am F G]', 9)?.content).toBe(
      'Intro: [[Am F G]]',
    );
  });

  it('returns null when the caret is in no bracket', () => {
    expect(cycleChordAt('lala', 2)).toBeNull();
    expect(cycleChordAt('[C]', 0)).toBeNull(); // on the [ — not yet inside
    expect(cycleChordAt('[C]', 3)).toBeNull(); // past the ] — no longer inside
    expect(cycleChordAt('a\\[C]b', 4)).toBeNull(); // an escaped bracket is text
    expect(cycleChordAt('[C', 2)).toBeNull(); // unterminated
  });
});

describe('removeChords — the words without their chords', () => {
  it('takes every bracket out and joins the word it split', () => {
    expect(removeChords('tr[C]ade [G]words[Am]')).toBe('trade words');
  });

  it('takes an inline group out with both its brackets', () => {
    expect(removeChords('la [[C G]] la')).toBe('la la');
  });

  it('takes annotations out too, they sit where the chords do', () => {
    expect(removeChords('[Solo]la [x2]')).toBe('la');
  });

  it('leaves one space where a chord stood between two words', () => {
    expect(removeChords('a [C] b [D]  c')).toBe('a b  c');
  });

  it('drops a line that held only chords', () => {
    expect(removeChords('one\n[C] [G]\ntwo\n')).toBe('one\ntwo\n');
  });

  it('keeps a blank line, which is a block boundary', () => {
    expect(removeChords('[C]one\n\ntwo')).toBe('one\n\ntwo');
  });

  it('keeps a label, and takes the chords after it', () => {
    expect(removeChords('Intro: [C] [G]\nR: [C]la')).toBe('Intro:\nR: la');
  });

  it('touches no title, no escaped bracket and no unterminated one', () => {
    expect(removeChords('* Title [C]\n\\[C] and [C')).toBe(
      '* Title [C]\n\\[C] and [C',
    );
  });

  it('reads an unterminated double bracket as a literal one before a chord', () => {
    expect(removeChords('[[C]la')).toBe('[la');
  });

  it('keeps the indent of a line', () => {
    expect(removeChords('  [C]la')).toBe('  la');
  });
});
