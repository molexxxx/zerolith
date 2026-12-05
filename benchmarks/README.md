# Benchmarks

zerolith is measured on [js-framework-benchmark](https://github.com/krausest/js-framework-benchmark), the shared public benchmark where every framework renders the same keyed table and performs the same operations, next to hand-written JavaScript and seven popular frameworks. The results below are the newest release's, measured again for every release; [How the results are measured](#how-the-results-are-measured) says how. Two scripts in this folder check a change between releases: [npm run bench](#npm-run-bench) against a hand-written page, and [npm run bench:compare](#npm-run-benchcompare) against an earlier build.

<!-- results: written by `npm run bench:report` from benchmarks/results/ -->
## Results

The newest release, zerolith 1.13.0, measured on 2026-11-19 with the median of 3 sessions on separate GitHub-hosted runners, each with medians of 15 runs, 30 for vanilla, Solid, Svelte, and zerolith, next to hand-written JavaScript and seven popular frameworks. The score is each framework's weighted geometric mean: every operation's time over hand-written JavaScript's, combined with the weights of the official results page, so hand-written JavaScript is 1.00, a score of 1.10 takes 10% longer than it over the nine operations, and lower is faster. The release before, zerolith 1.12.0, ran in the same session on the same machine, so its row compares with the newest like for like.

| Framework | Entry | Version | Score |
| --- | --- | --- | --- |
| vanilla | `vanillajs` | hand-written | 1.00 |
| zerolith | `zerolith` | 1.13.0 | 1.08 |
| Solid | `solid` | 1.9.3 | 1.10 |
| zerolith, the release before | `zerolith` | 1.12.0 | 1.11 |
| Svelte | `svelte` | 5.42.1 | 1.12 |
| Lit | `lit` | 3.2.0 | 1.23 |
| Vue | `vue` | 3.5.39 | 1.23 |
| Preact | `preact-signals` | 11.0.0 + 2.3.1 | 1.36 |
| React | `react-hooks` | 19.2.0 | 1.48 |
| Angular | `angular-cf-signals-nozone` | 22.2.2 | 1.51 |

### Every operation

Each cell is the median duration in milliseconds, with the factor against hand-written JavaScript for that operation in parentheses; below 1.00 is faster than it.

| Operation | vanilla | zerolith | Solid | Svelte | Lit | Vue | Preact | React | Angular |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| create 1,000 rows | 46.5 (1.00) | 52.3 (1.12) | 48.8 (1.05) | 50.3 (1.08) | 52.9 (1.14) | 55.1 (1.18) | 62.8 (1.35) | 54.7 (1.18) | 65.1 (1.40) |
| replace all 1,000 rows | 49.3 (1.00) | 54.7 (1.11) | 55.6 (1.13) | 57.8 (1.17) | 68.3 (1.38) | 59.4 (1.20) | 75.5 (1.53) | 68.8 (1.39) | 84.5 (1.71) |
| update every 10th row (4x slowdown) | 29.5 (1.00) | 34.2 (1.16) | 32.8 (1.11) | 31.7 (1.08) | 27.6 (0.94) | 35.2 (1.20) | 26.5 (0.90) | 42.2 (1.43) | 39.4 (1.34) |
| select a row (4x slowdown) | 6.9 (1.00) | 7.0 (1.02) | 8.4 (1.21) | 11.8 (1.70) | 13.6 (1.97) | 8.9 (1.29) | 9.9 (1.43) | 13.6 (1.97) | 13.3 (1.93) |
| swap 2 rows (4x slowdown) | 33.4 (1.00) | 34.1 (1.02) | 36.0 (1.08) | 34.8 (1.04) | 56.5 (1.69) | 38.2 (1.15) | 56.0 (1.68) | 263.4 (7.90) | 50.0 (1.50) |
| remove one row (2x slowdown) | 25.4 (1.00) | 25.4 (1.00) | 26.1 (1.03) | 26.6 (1.05) | 26.2 (1.03) | 29.5 (1.16) | 28.3 (1.11) | 27.9 (1.10) | 34.1 (1.34) |
| create 10,000 rows | 502.1 (1.00) | 575.3 (1.15) | 548.5 (1.09) | 548.3 (1.09) | 621.4 (1.24) | 602.5 (1.20) | 712.8 (1.42) | 689.1 (1.37) | 710.3 (1.41) |
| append 1,000 rows to 1,000 | 51.0 (1.00) | 56.3 (1.11) | 55.9 (1.10) | 56.7 (1.11) | 64.7 (1.27) | 62.6 (1.23) | 77.3 (1.52) | 70.3 (1.38) | 77.2 (1.52) |
| clear 1,000 rows (4x slowdown) | 22.4 (1.00) | 21.3 (0.95) | 27.1 (1.21) | 25.6 (1.15) | 33.7 (1.51) | 36.1 (1.62) | 44.5 (1.99) | 47.5 (2.13) | 44.0 (1.97) |

### Memory, size, and first paint

Each value is the median of 5 passes, since the benchmark takes one sample of each a pass.

| Measure | vanilla | zerolith | Solid | Svelte | Lit | Vue | Preact | React | Angular |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ready memory, after load (MB) | 0.57 | 0.75 | 0.60 | 0.67 | 0.73 | 0.87 | 0.69 | 1.14 | 1.14 |
| run memory, with 1,000 rows (MB) | 1.88 | 2.79 | 2.69 | 2.87 | 2.81 | 3.92 | 4.90 | 4.43 | 3.61 |
| after creating and clearing 1,000 rows 5 times (MB) | 0.65 | 0.99 | 0.78 | 0.98 | 0.89 | 1.20 | 8.95 | 1.98 | 1.69 |
| size uncompressed (kB) | 11.3 | 29.4 | 11.5 | 26.6 | 22.1 | 64.3 | 23.3 | 190.3 | 110.6 |
| size compressed (kB) | 2.5 | 9.0 | 4.5 | 9.7 | 7.3 | 23.3 | 8.3 | 51.4 | 33.8 |
| first paint (ms) | 68.4 | 85.7 | 66.0 | 82.5 | 79.3 | 143.8 | 74.7 | 336.9 | 203.4 |

### Every run

Each run's scores, the newest release first. A score compares frameworks within its own run, so a change in how the runs were taken moves every framework's score with it.

| Run | vanilla | zerolith | Solid | Svelte | Lit | Vue | Preact | React | Angular | Measured |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1.13.0, 2026-11-19 | 1.00 | 1.08 | 1.10 | 1.12 | 1.23 | 1.23 | 1.36 | 1.48 | 1.51 | the median of 3 sessions on separate GitHub-hosted runners, each with medians of 15 runs, 30 for vanilla, Solid, Svelte, and zerolith |
| 1.12.0, 2026-11-18 | 1.00 | 1.06 | 1.04 | 1.12 | 1.26 | 1.30 | 1.38 | 1.48 | 1.46 | the median of 3 sessions on separate GitHub-hosted runners, each with medians of 15 runs, 30 for vanilla, Solid, Svelte, and zerolith |
| 1.12.0, 2026-11-17 | 1.00 | 1.16 | 1.11 | 1.16 | 1.22 | 1.26 | 1.28 | 1.43 | 1.39 | the median of 3 sessions on separate GitHub-hosted runners, each with medians of 15 runs, 30 for vanilla, Solid, Svelte, and zerolith |
| 1.11.0, 2026-11-16 | 1.00 | 1.10 | 1.09 | 1.12 | 1.16 | 1.24 | 1.25 | 1.38 | 1.34 | the median of 3 sessions on separate GitHub-hosted runners, each with medians of 15 runs, 30 for vanilla, Solid, Svelte, and zerolith |
| 1.10.0, 2026-11-13 | 1.00 | 1.11 | 1.12 | 1.17 | 1.28 | 1.26 | 1.37 | 1.46 | 1.42 | the median of 3 sessions on separate GitHub-hosted runners, each with medians of 15 runs, 30 for vanilla, Solid, Svelte, and zerolith |
| 1.9.0, 2026-11-13 | 1.00 | 1.19 | 1.09 | 1.15 | 1.23 | 1.25 | 1.33 | 1.48 | 1.47 | medians of 15 runs, 30 for vanilla, Solid, Svelte, and zerolith, on a GitHub-hosted runner |
| 1.8.0, 2026-11-12 | 1.00 | 1.15 | 1.09 | 1.12 | 1.22 | 1.27 | 1.33 | 1.44 | 1.41 | medians of 15 runs on a GitHub-hosted runner |
| 1.7.0, 2026-11-12 | 1.00 | 1.13 | 1.11 | 1.15 | 1.26 | 1.25 | 1.32 | 1.47 | 1.44 | medians of 15 runs on a GitHub-hosted runner |
| 1.6.0, 2026-11-08 | 1.00 | 1.12 | 1.10 | 1.15 | 1.25 | 1.27 | 1.34 | 1.47 | 1.40 | medians of 15 runs on a GitHub-hosted runner |
| 1.5.0, 2026-11-08 | 1.00 | 1.12 | 1.10 | 1.15 | 1.22 | 1.27 | 1.36 | 1.48 | 1.35 | medians of 15 runs on a GitHub-hosted runner |
| 1.3.0, 2026-11-07 | 1.00 | 1.15 | 1.12 | 1.17 | 1.27 | 1.29 | 1.38 | 1.51 | 1.43 | medians of 15 runs on a GitHub-hosted runner |
| 1.2.0, 2026-11-07 | 1.00 | 1.10 | 1.09 | 1.13 | 1.23 | 1.27 | 1.35 | 1.49 | 1.41 | medians of 15 runs on a GitHub-hosted runner |
| 1.1.0, 2026-11-06 | 1.00 | 1.10 | 1.10 | 1.14 | 1.24 | 1.27 | 1.35 | 1.49 | 1.45 | medians of 15 runs on a GitHub-hosted runner |
| 1.0.1, 2026-11-06 | 1.00 | 1.14 | 1.11 | 1.16 | 1.27 | 1.28 | 1.37 | 1.51 | 1.42 | medians of 15 runs on a GitHub-hosted runner |
| 1.0.0, 2026-11-05 | 1.00 | 1.15 | 1.13 | 1.17 | 1.27 | 1.26 | 1.37 | 1.46 | 1.43 | medians of 15 runs on a GitHub-hosted runner |
| 0.1.0-alpha.10, 2026-11-04 | 1.00 | 1.13 | 1.13 | 1.16 | 1.27 | 1.26 | 1.40 | 1.53 | 1.41 | medians of 15 runs on a GitHub-hosted runner |
| 0.1.0-alpha.9, 2026-11-03 | 1.00 | 1.13 | 1.10 | 1.14 | 1.24 | 1.30 | 1.36 | 1.46 | 1.41 | medians of 15 runs on a GitHub-hosted runner |
| 0.1.0-alpha.8, 2026-11-03 | 1.00 | 1.13 | 1.14 | 1.18 | 1.27 | 1.29 | 1.40 | 1.50 | 1.43 | medians of 15 runs on a GitHub-hosted runner |
| 0.1.0-alpha.8, 2026-11-02 | 1.00 | 1.08 | 1.07 | 1.10 | 1.18 | 1.19 | 1.27 | 1.40 | 1.29 | medians of 15 runs, held to one group of cores on an idle machine |
| 0.1.0-alpha.6, 2026-11-01 | 1.00 | 1.13 | 1.13 | 1.14 | 1.23 | 1.23 | 1.33 | 1.47 | 1.37 | means of 10 runs, the cores left to the system |
| 0.1.0-alpha.5, 2026-10-31 | 1.00 | 1.12 | 1.11 | 1.14 | 1.23 | 1.26 | 1.34 | 1.44 | 1.42 | means of 10 runs, the cores left to the system |

0.1.0-alpha.6, 2026-11-01: 0.1.0-alpha.7 builds the same bundle byte for byte, so this run stands for it too.
<!-- /results -->

## How the results are measured

Every entry renders a table of rows and performs the same nine operations. The harness clicks a button and measures from the click to the end of the paint it causes, from Chrome's performance trace, so script, style, layout, and paint all count; five operations run with the CPU slowed by Chrome, as the official runs do, and each operation's duration is the median of 15 runs, 25 for selecting a row, as the official results page shows them by default; from 1.9.0, the benchmarks workflow runs the timed operations of hand-written JavaScript, Solid, Svelte, zerolith, and the release before a second time and takes each median over both passes, 30 runs, since those frameworks sit within a run's spread of each other. From 1.10.0, each release is measured in three such sessions on three runners at once, and every result in the table is the median of the three, since the same code scored 1.13 and then 1.09 on two machines, and on another machine the order of two entries reversed. The memory results are what `performance.measureUserAgentSpecificMemory()` reports for the page after an operation and a forced garbage collection, and the size results are the bytes of the entry's files, uncompressed and compressed; the harness takes one sample of each a pass, so the benchmarks workflow repeats them for five passes and keeps the medians, where the runs before 0.1.0-alpha.9 kept the one sample.

Each framework is the keyed entry of the benchmark's repository at the commit [frameworks.json](frameworks.json) names, built from its own lockfile. zerolith is the entry in [js-framework-benchmark/](js-framework-benchmark/), whose `package.json` pins the release exactly, installed by the benchmark's `npm run rebuild` and built with `npm run build-prod`; it updates rows by setting a new array, so the keyed list compares all 1,000 keys to find the changed rows. The 1.8.0 entry kept each row's label in a signal of its own instead, which scored worse on a GitHub-hosted runner and the same on a desktop, so the entry went back to the array. The official results, measured by the benchmark's maintainer, are at https://krausest.github.io/js-framework-benchmark/; they include zerolith, whose entry was merged on 2026-11-14, at the release the benchmark's repository pins, which can be older than the newest one.

Each release is measured once it is published, by the [benchmarks workflow](../.github/workflows/benchmarks.yml), which the release workflow starts; runs go one at a time and only the newest waits, so of two releases made while a run is underway, only the later is measured. On a GitHub-hosted runner, it builds and checks every entry, runs the benchmark in headless Chrome, and commits the run to [results/](results/) with the section above, so the results are always the newest release's; it then deploys the docs site again, whose [benchmarks page](https://zerolith.dev/benchmarks/) renders the same runs. The job that builds and runs the other frameworks' code can change nothing in this repository, and runs on the release's tag, so nothing it could write to the Actions cache reaches a run on main; it hands on only the run's file, and a second job checks every field of it, that it measured the release, and that its frameworks are the ones frameworks.json lists, before it commits the run. A runner is a shared virtual machine, GitHub hands each run whichever one is free, and a change of machine or method moves every framework's score, so each release's run also measures the release before it, the newest `zerolith@` tag below it, from that release's own entry files, in the same session on the same machine: its row in the table above compares with the newest like for like.

The runs from 2026-11-02 and before were taken on a desktop with a Ryzen 9 9950X3D, whose cores differ: a process held to one half of them took 38 to 53% longer than one held to the other (see [npm run bench:compare](#npm-run-benchcompare)), and the benchmark's driver runs each framework in a browser process of its own, so the 2026-11-02 run held the runner to one group of cores, which every browser it starts inherits, on an otherwise idle machine. The runs before it left the cores to the system and took means of 10 runs, and every framework's score in them is higher for it.

### Reproducing

[js-framework-benchmark/README.md](js-framework-benchmark/README.md) lists the steps to run the entry from a checkout of the benchmark. To measure every framework the results show, pass their entries to the runner, held to one group of cores: from a Windows Command Prompt, `start "" /affinity FF /wait /b cmd /c npm run bench -- --headless --framework keyed/vanillajs keyed/zerolith keyed/solid keyed/svelte keyed/vue keyed/react-hooks keyed/angular-cf-signals-nozone keyed/preact-signals keyed/lit` keeps it on the first eight logical processors, and on Linux, `taskset -c 0-7` in front of the same `npm run bench` does the same.

Then, in this repository, `npm run bench:collect -- <checkout>/webdriver-ts/results --date <YYYY-MM-DD> --zerolith <version> --method <text> --machine <text>` writes the run into [results/](results/), and `npm run bench:report` writes the results section above from every run there. A test fails while the section and the runs disagree. The workflow collects its run with `--out <file>` instead, and `npm run bench:report -- --add <file> --pin <version>` takes it in: the file is checked as every kept run is, the entry's pin moves to the release unless it names a later one, and the baseline moves with it unless it names a commit the release does not hold.

## npm run bench

`npm run bench` runs the same operations against two pages in headless Chromium: the zerolith implementation (`web/zerolith.js`, loading the production entry unbundled through an import map) and a hand-written DOM baseline (`web/vanilla.js`), whose rows are copies of one prepared row filled through the text nodes the copy holds, with one listener on the table body for every row's links, as the fastest hand-written entries of js-framework-benchmark are written. It measures the two against each other as [npm run bench:compare](#npm-run-benchcompare) measures two builds: side by side in one page, so both run in one renderer process, alternating sample by sample and trading frames halfway in a new page, each operation under js-framework-benchmark's CPU slowdown, with garbage collected before every sample. Each sample times the operation plus the synchronous style and layout it forces, then waits a frame outside the measurement. The script prints each page's time for every operation, the geometric mean of its median in the two frames, and the geometric mean of the zerolith to vanilla ratios, which leaves out an operation vanilla does in under a millisecond, where a sample is mostly timer resolution. Pass an iteration count as the first argument; the default is 7.

It is a quick check that a change did not make rendering slower, not a substitute for the public benchmark: the baseline here is written for this harness, and the page skips the template prepare pass of the build tools.

### Newest: 0.1.0-alpha.8, 2026-11-02

Windows 11, Chrome Headless Shell 156, 15 iterations, two runs on an otherwise idle machine. On the same machine, js-framework-benchmark itself measured the same release at 1.08 of vanilla, as this page does: the 2026-11-02 run in [Results](#results).

| Operation | Vanilla (ms) | zerolith (ms) | Ratio | Second run |
| --- | --- | --- | --- | --- |
| create 1,000 rows | 21.7 | 24.2 | 1.11 | 1.14 |
| replace all rows | 20.1 | 22.4 | 1.11 | 1.13 |
| update every 10th row | 28.4 | 29.2 | 1.03 | 1.00 |
| select a row | 0.2 | 0.4 | n/a | n/a |
| swap two rows | 12.9 | 13.5 | 1.04 | 1.03 |
| remove a row | 5.8 | 6.1 | 1.06 | 1.03 |
| create 10,000 rows | 225.8 | 245.6 | 1.09 | 1.09 |
| append 1,000 rows | 20.8 | 22.3 | 1.07 | 1.04 |
| clear rows | 12.3 | 13.7 | 1.11 | 1.13 |
| geometric mean | | | 1.08 | 1.07 |

### Every run

| Run | Core gzip | Geometric mean |
| --- | --- | --- |
| 2026-11-02, 0.1.0-alpha.8 | 9,897 B | 1.08 |
| 2026-11-01, 0.1.0-alpha.6 | 9,909 B | 1.03 |
| 2026-10-31, 0.1.0-alpha.5 | 9,548 B | 1.05 |
| 2026-10-31, main at `38d5e74` | 9,512 B | 1.09 |
| 2026-10-30, 0.1.0-alpha.2 | 8,116 B | 1.29 |
| 2026-10-28, first run after the template layer | 6,248 B | 1.26 |

The runs before 2026-11-02 measured each page in a browser of its own, without the CPU slowdowns, against a vanilla page that built each row with `createElement` and gave each link a listener of its own, so they compare with each other but not with the newest. The core grew with hydration, custom elements, and diagnostics, and since 0.1.0-alpha.4 with the rendering work that clones each template from a copy prepared once, locates bindings by position, and gives keyed lists fast paths for creating, appending, replacing, swapping, removing, and clearing rows, and for updating rows that keep their places.

## npm run bench:compare

`npm run bench:compare` measures what a change does to the core's speed. It builds the core at a base commit in a temporary worktree, HEAD unless `--base` names another, then loads that build and the working tree's side by side in one page of a headless Chromium, a frame each, and times every iteration of every operation on both, alternating which goes first, so the two meet the same load and drift between runs cancels. The frames share one renderer process, since two tabs are two processes and where the system runs each shows in the result: with the same build in two tabs on a Ryzen 9 9950X3D, whose two halves of cores differ, a process held to one half took 48 to 53% longer than one held to the other with the machine otherwise idle, and 38 to 40% longer with a game running, up to 2.3 times as long on one operation, and with both held to the same half the tab opened second still took 1.4 to 3.7% longer. Halfway the builds trade frames, in a new page with a renderer process of its own, since in a page loaded after another in the same process one frame ran an operation up to 21% slower; a build's time for an operation is the geometric mean of its median in each frame, so a frame's own speed divides out, and each operation's factor is the change's time over the base's. With the same build on both sides, three runs gave overall factors of -0.4 to +0.4%, with single operations within 7%, so a change of a few percent in one operation needs more `--iterations` than the default 15. The small operations run under js-framework-benchmark's CPU slowdowns, so they take long enough to time. A pass crosses when their geometric mean is more than `--threshold` percent above 1, 5 by default, or one operation's factor is more than `--operation-threshold` percent above 1, 15 by default; a crossing pass is confirmed with fresh samples, and the run fails only when the confirming pass crosses too, so one noisy pass cannot fail a change. The base's build is kept in a cache folder, `ZEROLITH_BENCH_CACHE` or one in the temporary folder, so later runs against the same commit skip its install and build.

CI runs it on every push and pull request against `--base baseline`, the commit [baseline](baseline) names, so slowdowns too small to fail one push cannot add up unnoticed: every push is measured against the same commit. The baseline moves only in a commit that says why: after a change that makes the core faster, to that change, so the gain is kept, and after each release, to the release, in the benchmarks workflow's commit of its run, unless the baseline names a commit the release does not hold; a deliberate slowdown moves it with its reason.
