import { assert, describe, it } from '@effect/vitest'
import { entry, type Mention, mentions } from './refs.ts'

const HOME = 'o/r'
const url = (n: number, repo = HOME) => `https://github.com/${repo}/issues/${n}`
const k = (n: number, repo = HOME) => `${repo}#${n}`
// The plain logic of refs.ts: the mentions of a text and what a lookup gave, made safe to show.
// ../live.spec.ts runs the library's resolveRefs, ../app/resolve.spec.ts the use case.

// The references a text cites, in order, once each: what a lookup is asked.
const refsIn = (text: string, repository: string | null = HOME) => [
  ...new Set(mentions(text, repository).flatMap((m) => (m.ref ? [m.ref] : []))),
]

describe('the numbers a message cites', () => {
  it('each #N outside code, once', () => {
    assert.deepStrictEqual(refsIn('do #138, then #134 and #138 again\n'), [k(138), k(134)])
  })

  it('#0 is not a reference: GitHub numbers from 1', () => {
    assert.deepStrictEqual(refsIn('#0 and #01 and #10\n'), [k(10)])
  })

  it('not inside a code span, a fence, a URL or an HTML entity', () => {
    const text = 'see `#12` and https://x.org/issues/9#13 and &#39;\n```\n#14\n```\n'
    assert.deepStrictEqual(mentions(text, HOME), [])
  })

  it('a fence opened earlier in the text keeps what follows as code, until it closes', () => {
    assert.deepStrictEqual(refsIn('```sh\ngh issue view #138\n```\nNow #134.\n'), [k(134)])
  })

  it('each mention says where the reference starts and where a title would go', () => {
    const text = 'Start with #138, then [#134](https://x.org/1) and o/r#7.'
    const at = (s: string) => text.indexOf(s)
    assert.deepStrictEqual(mentions(text, HOME), [
      { text: '#138', ref: k(138), index: at('#138'), after: at('#138') + 4 },
      { text: '#134', ref: k(134), index: at('#134'), after: at(') and') + 1 },
      { text: 'o/r#7', ref: k(7), index: at('o/r#7'), after: text.length - 1 },
    ])
  })

  it('positions count UTF-16 units of the whole text, across lines', () => {
    const text = 'é 👨‍👩‍👧\n`x` then #5'
    const [m] = mentions(text, HOME) as [Mention]
    assert.strictEqual(text.slice(m.index, m.after), '#5')
  })
})

describe('references to other repositories', () => {
  it('owner/repo#N is that repository; repo#N is a reference only for the session repository', () => {
    assert.deepStrictEqual(refsIn('r#5, x/pelion#3, starter#94 and #65\n'), [k(5), k(3, 'x/pelion')])
  })

  it('after a reference to another repository, a bare #N cannot be told: it may mean either', () => {
    const found = mentions('#65 first, then x/pelion#3, then #65 and #7 again.\n', HOME)
    assert.deepStrictEqual(
      found.map((m) => [m.text, m.ref]),
      [
        ['#65', k(65)],
        ['x/pelion#3', k(3, 'x/pelion')],
        ['#65', null],
        ['#7', null],
      ],
    )
  })

  it('a reference to another repository on an earlier line keeps the next lines bare', () => {
    assert.deepStrictEqual(refsIn('see x/pelion#3\nthen #7\n'), [k(3, 'x/pelion')])
  })

  it('a reference to the session repository written in full does not make the text foreign', () => {
    assert.deepStrictEqual(refsIn('o/r#7 then #8\n'), [k(7), k(8)])
  })

  it('without the session repository, only owner/repo#N is read', () => {
    assert.deepStrictEqual(refsIn('#5, r#6 and o/r#7\n', null), [k(7)])
  })

  it('without the session repository, a bare #N after any reference stays unknown', () => {
    assert.deepStrictEqual(refsIn('see x/pelion#3\nthen #8\n', null), [k(3, 'x/pelion')])
  })
})

describe('what is not a reference to another repository', () => {
  it('a short word before # makes no reference, and leaves the text as it was: C#5, F#1, PR#2', () => {
    assert.deepStrictEqual(refsIn('C#5, F#1, PR#2, ui#4, 3d-engine#6 and #7\n'), [k(7)])
  })

  it('a word#N that is no reference is still a mention, with no ref', () => {
    assert.deepStrictEqual(mentions('C#5 here', HOME), [{ text: 'C#5', ref: null, index: 0, after: 3 }])
  })

  it('a word that may be another repository makes no reference, and keeps later bare numbers bare', () => {
    assert.deepStrictEqual(refsIn('starter#94 and #7\n'), [])
  })

  for (const word of ['issue', 'fix', 'jira', 'v1.2', 'next.js', 'café', 'naïve']) {
    it(`${word}#3 makes no reference, and the #7 after it stays bare`, () => {
      assert.deepStrictEqual(refsIn(`${word}#3 and #7\n`), [])
    })
  }

  it('. and .. are never a name', () => {
    assert.deepStrictEqual(refsIn('x/..#5 and ../r#6 then #7\n'), [k(7)])
  })

  it('names are not case-sensitive: O/R#7 and R#9 are the session repository', () => {
    assert.deepStrictEqual(refsIn('O/R#7, R#9\n'), [k(7), k(9)])
  })
})

describe('references in Markdown links', () => {
  it('a reference just before a link: its title goes beside it', () => {
    const [m] = mentions('#138[a](u) end\n', HOME) as [Mention]
    assert.strictEqual(m.after, 4)
  })

  it('a link whose text holds code is still found, and the title goes after it', () => {
    const text = '[`x` #138](https://x.org/1) end\n'
    const [m] = mentions(text, HOME) as [Mention]
    assert.strictEqual(m.ref, k(138))
    assert.strictEqual(m.after, text.indexOf(' end'))
  })

  it("a link's URL is not read for references", () => {
    assert.deepStrictEqual(mentions('[here](https://x.org/a#134) and [docs](https://x.org/b/#138)\n', HOME), [])
  })
})

describe('what a lookup gave, made safe to show', () => {
  it('control characters in a title are dropped, so it cannot write to the terminal', () => {
    assert.deepStrictEqual(entry('ok\u001b]0;pwned\u0007 title', url(6)), { title: 'ok]0;pwned title', url: url(6) })
  })

  it('characters that reorder or hide text are dropped too, at both ends of each range', () => {
    const hidden = [
      0x0, 0x1f, 0x7f, 0x9f, 0xad, 0x34f, 0x200b, 0x200f, 0x2028, 0x2029, 0x202a, 0x202e, 0x2060, 0x2066, 0x2069,
      0xfe00, 0xfe0f, 0xfeff, 0xe0001, 0xe0041, 0xe007f, 0xe0100, 0xe01ef,
    ]
    for (const cp of hidden) {
      assert.deepStrictEqual(
        entry(`a${String.fromCodePoint(cp)}b`, url(6)),
        { title: 'ab', url: url(6) },
        cp.toString(16),
      )
      assert.strictEqual(entry('ok', `https://x.org/1${String.fromCodePoint(cp)}`), null, cp.toString(16))
    }
    for (const cp of [0x20, 0xa0, 0x200a, 0x2030, 0xfdff, 0xfe10, 0xe0200]) {
      assert.strictEqual(
        entry(`a${String.fromCodePoint(cp)}b`, url(6))?.title,
        `a${String.fromCodePoint(cp)}b`,
        cp.toString(16),
      )
    }
  })

  it('a title of control characters only, or a URL that is not plain https, gives nothing', () => {
    assert.strictEqual(entry('\u001b\u0007', url(6)), null)
    assert.strictEqual(entry('ok', 'http://x.org/1'), null)
    assert.strictEqual(entry('ok', 'https://x.org/1\u001b[2m'), null)
    assert.strictEqual(entry('ok', 'https://x.org/a b'), null)
    assert.strictEqual(entry('ok', undefined), null)
  })
})

// A fake machine: git answers the git directory (or fails) and the remotes gh resolves
// from (`remotes`: their config lines, an exit code or an Error to throw), gh answers
// `repo view` from `home` and each issue from `gh` (by owner/repo#N: a result, an Error
// to throw, or a function returning a promise). `now` is the clock. Every command run is
// recorded.
