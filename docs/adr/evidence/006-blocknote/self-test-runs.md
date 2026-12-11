# ADR-006 evidence: self-test runs

One line per run of « Lancer les vérifications automatiques » (runbook § 1). The JSON files are kept exactly as the
app produced them; what is wrong with one is written here, never fixed in the file.

| Run | Date | File | Schema | macOS | Valid | Invalid |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2026-12-11 | `self-test-report-macos26.0.json` | 1 | 26.0 | `csp`, `paste`, `fixture` | `latency`, `autosave` |
| 2 | 2026-12-11 | `self-test-report-macos26.0-run2.json` | 2 | 26.0 | all (native drop handler on) | none |
| 3 | 2026-12-11 | `self-test-report-macos26.0-run3.json` | 2 | 26.0 | all (native drop handler off) | none |

## Run 1: why `latency` is invalid

Every position reports p50 67 ms, p95 68 ms and max 68 to 73 ms over 200 samples: two frames at 30 fps (or four at
60 Hz), with almost no spread. Schema 1 ended each sample after a double `requestAnimationFrame`, and each sample
started right after the previous one's frame. So every sample lasted a whole number of frames, and the numbers show
the frame clock, not the editor's cost. They cannot tell a display throttled to 30 fps (Low Power Mode, heat) from
real 33 ms frames with the 50-page document loaded. Do not quote them, not even as an upper bound for the editor.

Schema 2 (`api-contract.md` §3) replaces them with `processing` and `paint` per position, a random 0 to 16 ms start
offset, and the idle frame interval (`display`) on the empty and on the 50-page document.

`autosave.p95SerializeMs` (4 ms) comes from a single save (`runs: 1`): a value, not a percentile.

Machine, power source and display rate were not noted for run 1.

Runs 2 and 3: frame interval 33 ms (median) idle and with the fixture, so the window ran at 30 fps; the machine is a
MacBook Pro M3 8 GB, display rate, power source and Low Power Mode not noted. The cause of the 30 fps is not established
(ADR-006 open question 4).
