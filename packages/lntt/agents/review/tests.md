Read the tests the change adds or touches, and the code they cover, and judge whether
they would catch the code being wrong. What can be computed is already above, in the
results of `lntt check tests` (levels, focus, rules): do not redo it, and do
not re-report a FAIL there; judge what it cannot.

- **Each test against a change to the line:** pick the lines whose behaviour the change adds
  or alters, and for each ask which change to that line a good test must catch: a polarity
  flipped, an argument dropped, a guard or early return removed, the optimistic constant
  returned, the call removed. Wiring before units: first the line that connects the parts,
  then the functions. Judge by reading the tests: nothing runs them during the review. A
  test you suspect would still pass with the line wrong is a note that says, in words,
  which change no test would catch:

  ```
  - [note] path:line — no test fails when <the change to the line> — <the test to add>
  ```

  A path that holds a space goes between backticks, as in every finding: `` `docs/my notes.md:12` ``.
  Only for a line whose failure someone would feel (wrong output, lost data, a check that
  passes when it should not), at most a handful, the ones most likely to go unnoticed.
- **Level:** whether a test sits at the lowest level where its assertion can fail for
  the right reason (the levels are in the results above); a jsdom test that drives a
  stub of the Web API instead of the code, an expected value copied from the output
  instead of the contract.
- **Intent instead of edges:** tests that restate what the code was designed to do and
  never try an empty, missing or malformed input, a failure halfway, or a second call.
- **Untested behaviour:** a branch, an error path or an exit code in the change that
  no test reaches: look for the tests that import the changed file or run its command, and
  read what they assert.
- **The project's rules for tests,** from its records, beyond the patterns `rules`
  already checks.
