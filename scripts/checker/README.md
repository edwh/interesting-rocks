# The source checker

The checker re-reads the sources the map uses and says what has changed since the data we publish: places
added, removed and changed, for each layer and each source. It runs by itself once a week, or by hand. It
writes a report. With `--auto` (how the timers run it, decision I-91) the routine changes then go onto the map by themselves,
and anything odd waits for the owner; without it nothing published changes, and accepting a result is one explicit command.

Code does the fetching, the comparing and as much of the sorting as rules can do. An optional AI step gives
advice on the few changes rules cannot settle. That advice is written beside the rule's finding and never
changes anything.

## How a check works

1. **Lock and wait.** One check at a time (a lock file holding the process id, the machine's boot id, the script
   and the start time). A lock is stale, and taken over with a line in `notes.log`, when its process has ended,
   when it was written before the machine last started, when its process id now belongs to another program, or
   when it is older than 13 hours. A fetch the dead run left running (its process group is in the lock) is
   stopped first. On a busy machine (five-minute load average over 16) the check waits, looking every 10 minutes,
   and gives up for that run after 4 hours, with a line in `notes.log`.
2. **A copy of the repository.** `git archive HEAD scripts data` into the run's folder. The fetch scripts choose
   their folders partly from the working directory and partly from their own location, so running them in a copy
   keeps everything they write inside it: work files, raw caches, the query files some of them rewrite beside
   themselves, `SOURCES.md` and `data/`. Nothing in the working tree is touched.
3. **What is due.** Every job (one per fetch command in `scripts/layers.config.json`) is due after 7 days
   (`checker.config.json`), the large national registers too: the owner's rule is every source at least weekly
   (decision I-87, and a test holds the settings to it). A job that failed is tried again every day by a second timer
   (`run --failed`). `--force` overrides this for named jobs or sources. Listed buildings in England are asked for the
   date of their last edit first (one small request); if it has not moved since the last good fetch, the fetch is skipped.
4. **OpenStreetMap.** Most layers read OSM from an index of the Geofabrik extract. The checker keeps its own index
   in `osm/` and asks Geofabrik for the extract's MD5 (64 bytes). Only when it differs, and the index is at least a
   week old, does it get the 2.3 GB extract: the shared one in `scripts/work/raw/osm` is used in place when it is
   the current one; otherwise the existing `scripts/osm/fetch-extract.sh` downloads it into `osm/`. The index is
   built in `osm/index.new/` and each file then moved over the old one, so a kept run's copy of the index never
   changes and a failed build leaves the old index whole. The extract is deleted at the end of the run, and an
   extract (or part of one) left by a run that was stopped is deleted at the start of the next. There is never a
   second copy. A download needs 15 GB free besides the extract. The sculpture job looks its OSM elements up by
   id, which needs the full extract: the run's own when it downloaded one, otherwise the shared one in
   `scripts/work/raw/osm` whatever its age (linked into the copy, never copied), and only when there is neither
   does it ask Overpass, as its script does by itself without an extract (one query; the report's notes say which).
5. **The fetches.** The due jobs run one at a time, with the same commands the pipeline uses, at the lowest CPU
   and disk priority, with a time limit (150 minutes each). Raw caches start empty, so a source is really re-read;
   the only seeds are caches of photo look-ups an ordinary refresh would reuse (`sculpture/photos.json`,
   `plaques/commons-*.json`, `milestones/commons_cats.json`) and the photo dates the build reads. The Geograph
   photo-hosting step is not run. The state is written after every job.
6. **Health.** A source is a **failed check** when its command exits with an error, takes too long, writes no
   readable file, prints a line showing that part of it failed, returns over 10 percent fewer records than its
   accepted copy (at least 10 records) or none at all, or had to retry and returns over 1 percent fewer (at least
   5). The lines are the scripts' own: `fetch failed` (interests, greenman Geograph), `layer failed`,
   `WIKIDATA FAILED` (rocks), `Traceback`, `stop <query> <page> <error>` (ghost signs; not with `HTTP Error 400`,
   which is how Geograph ends a search at 1,000 results), `pc fail` (regions not looked up), `photo lookup failed`
   (sculpture), `Overpass failed` and `Overpass unavailable` (plaques), and a few more in `lib/rules.mjs`. Not
   sculpture's `OSM elements not found ... check by hand`: that is a real deletion, and a hand-listed place losing
   its source record needs judgement anyway. A failed source is never reported as removals: its accepted copy is
   used for the build, and every layer that draws on it says "not checked". (The follies job reads the caves
   query too, so a failed caves query fails both.)
7. **The build.** `scripts/build-layers.mjs` runs in the copy. Then the app's data build
   (`scripts/app/build-app-db.mjs`) runs on the result with its real baseline, into the run's folder. It stops at
   the first threshold rule it would refuse, so the checker accepts each rule in turn and runs it again, to list
   them all. Each is an alarm.
8. **Two comparisons.** (a) Each source's records against its accepted copy, by source reference (Wikidata item,
   OSM element, list entry and so on; by id for the hand-curated layers). The first check takes the present
   `scripts/work/layers/` files as its starting point (copied). (b) Each place the map would show against the
   committed `data/layers/*.json`, by id. The same records in another order give the same report.
9. **Sorting.** Each change is routine, needs judgement, or is an alarm, with the reasons written down. See below.
10. **The report** goes into `runs/<name>/report.json` and `report.md`. Text from the sources, the scripts' logs and
    the AI step is escaped in `report.md`, so a place name cannot make a link, an image or a table cell there; and
    the page lists the alarms without a ready-made command that names them all. The copy of the repository is deleted;
    the fetched source files, the built layers and the OSM index the run used are kept for accepting.
11. **The AI step** (optional) gives advice on queued judgement items. See below.

**Time limit and interruptions.** A run has its own deadline, 11 hours (`deadlineHours`), under the timer's
12-hour limit: no job starts after it, and a job under way is stopped at it (that source is "not checked", due
again next time), so the build, the report and the state are always written. Ctrl-C, a hang-up or a stop
(SIGINT, SIGHUP, SIGTERM) stops the fetch under way (it runs in a process group of its own, which a terminal's
Ctrl-C does not reach), removes the copy of the repository, keeps the state, releases the lock and exits with
128 plus the signal's number. A run killed outright keeps the jobs it finished: the next run uses their fetched
files (when the starting point is unchanged) instead of fetching them again, and says so in its notes.

**Exit codes.** `run` exits 0 when it finished, also with alarms (they are in the report, and logged at warning
priority under the timer), and when it stood down for a busy machine or a live run; 1 when it could check nothing
(the dry-run build failed, or jobs were due and no source was checked; logged at error priority), so the timer's
unit shows as failed. `status` shows the last run's outcome and warns when no check has finished for two weeks.

## Kinds of change

Added; removed; moved (with the distance); renamed; kind, group, tier or grade changed; text changed; links
changed; photos added, removed or re-credited; access changed; the record's own licence changed; the same source
record under a new id; the same place under a new source record (re-identified, with an alias candidate for
`scripts/layers/id-aliases.json`); merged at the source (a record gone whose reference now sits in another, or a
same-name twin close by); split at the source (a new record sharing a reference with one that was there before);
moved to another layer (a layer claims places from another, or drops duplicates of another's: one finding, in the
layer it left). An OSM node replaced by a way, and a change of Wikidata item, are told apart.

Changes that mean nothing are counted under "quiet" and kept out of the lists: spacing and letter case, a shift
under 3 m, a re-ordered list, a new fetch date.

## The rules

| Finding | Class | Why |
|---|---|---|
| A source failed, answered in part or shrank sharply | alarm `failed:<source>` | Its layers are not checked |
| A source or layer loses over 3 percent of its places (at least 10), or 100 or more; places gone beside a same-name record count | alarm `loss:source:<name>`, `loss:layer:<key>` | Real mass removals are rare |
| Over 3 percent (at least 10), or 100 or more, under a new source reference or id, each still paired | alarm `churn:source:<name>`, `churn:layer:<key>` | Ids are a contract: people's marks are keyed by them |
| As many lose all their photos, or their description | alarm `photos:...`, `about:...` | A failed batch look-up; accepting would strip them |
| A photo's licence or credit, or a record's licence, changed | alarm `credit:<layer>` | The rights rules |
| The app's data build would refuse the data | alarm `app:<rule>` | It would not ship |
| The build failed, the settings miss a fetch command, no OSM index | alarm | |
| Re-identified (a removal and an addition that are one place) | judgement | An alias may be needed |
| Gone, with only a same-name record close by that did not take its reference | judgement | Merged, or removed beside a namesake? |
| A rename that shares no word with the old name, or looks like vandalism | judgement | Real rename or vandalism? |
| A new record of a kind the layer never had | judgement | The edge of what the layer is for |
| A move of over 2 km; marks that would be orphaned by a change | judgement | |
| The same source record under a new id | judgement | An alias may be needed |
| A record losing its photos or description in a fetch that had to retry | judgement | Possibly a failed look-up |
| A hand-listed place whose source record vanished | judgement | |
| A record named in `scripts/layers/overrides.json` changed | judgement | The source caught up with, contradicted or removed the owner's correction |
| A place named in `scripts/layers/id-aliases.json` changed | judgement | |
| Anything else | routine | |

For every removed, re-identified, merged or far-moved place the report says what a phone would do with a
person's mark on it, by the reconciliation rules of `docs/app/design/data.md` section 7, looking among every place
of the built map as a phone does: kept, carried (by alias, or to a same-name place within 150 m, or asking the
person when there are two), or orphaned.

**Hand-curated layers.** Gormley and land art are re-read by their own script, so a listed place whose OSM
element vanished or moved shows up. Candidates for these layers (and for Goldsworthy) come only from what the
existing fetches already bring in: works in the bulk layers credited to the layer's artists (those named in the
settings, or with at least two works on the layer's list), not near or named like a listed work. The writers'
layer is not checked: its inputs are private, and its work file holds a field derived from them that the map never
publishes. The checker keeps no copy of a source that only unchecked layers read (one an earlier version kept is
deleted, with a line in `notes.log`); the build in the copy gets that work file with only the fields the published
data already carries. Goldsworthy has no source records to re-read.

## The AI step

It takes queued judgement items of five kinds (re-identified, rename, edge of the layer, candidate for a curated
layer, the owner's correction caught up with or contradicted) and asks the `claude` command-line tool, headless,
for a verdict (yes, no or unsure, answering the item's question) and a one-sentence reason. It runs with no
tools, no settings or MCP servers, a fixed prompt and a JSON schema. Names and descriptions from the sources are
fenced in the prompt as untrusted data (and cannot close the fence). Limits per run: 60 items in at most 3 calls,
1 US dollar a call. An answer that fails validation is discarded whole, not repaired. If the tool is missing,
fails, is slow (5 minutes) or the limit is reached, the items stay queued for the next run and the check still
succeeds. The verdict, reason, model and date go into the report beside the rule's finding; nothing the AI says
changes data.

The queue: the owner's corrections first and candidates last, the newest run first within a case. A run drops a
queued item it could have found again and did not (a layer's item after a run that checked that layer's sources;
an override item after a run that fetched its source; a candidate after any run whose build worked), so nobody
pays for advice on a change that was accepted or went away. At most 200 items are kept (`judge.maxQueue`).

It runs from the timer (`judge.onTimer`): a run of the timer's own service on 9 December 2026 found the tool and
judged 3 items in 2 calls. Switch it off with `"enabled": false` (or `"onTimer": false`) in the settings, or per
run with `--no-judge`.

## Commands

```
node scripts/checker/check.mjs run                      # a check: what is due; ends with the AI step
node scripts/checker/check.mjs run --force all          # re-read everything now
node scripts/checker/check.mjs run --only listed-wales  # only some jobs or sources
node scripts/checker/check.mjs run --no-judge --judge-limit 20
node scripts/checker/check.mjs judge [RUN] [--limit N]  # the AI step on its own
node scripts/checker/check.mjs status
node scripts/checker/check.mjs accept RUN [--layers a,b] [--alarm CODE]...
node scripts/checker/check.mjs undo [ACCEPT]
```

**Accepting** puts the run's already-fetched source files in place of the working ones in
`scripts/work/layers/` (and, when it refreshed them, the OSM index files), runs `scripts/build-layers.mjs`, and
stops. It commits, pushes and publishes nothing. It refuses while an alarm that applies has not been named with
`--alarm CODE`, and when a working file changed since the check. With `--layers`, the alarms that apply are those
of the chosen layers and of every other layer the accept changes (a layer that claims places from a chosen one,
or drops duplicates of its places): the build is run, the changed layers are found, and if an alarm on any of
them is unnamed everything is put back and nothing is changed. Everything an accept changes is backed up in
`accepts/<id>/`. `undo` undoes the newest accept not yet undone, byte for byte; accepts are undone newest first
only, and undo refuses when a file changed since the accept (a refresh, a rebuild or a commit would be
overwritten). After accepting: look at `git diff --stat data/`, run `make verify-data`, host new Geograph
photos with `node scripts/photos/geograph.mjs` if the build says so, and commit by hand.

## Routine changes go on by themselves (`--auto`)

`lib/auto.mjs` runs after a finished check. A **whole layer** waits when one of the alarms above says that many of its places would go,
get new ids, or lose their photos or descriptions (with any layer it takes places from). **One place** waits, and the rest of its
layer does not, when its photo's credit or licence changed, its new name shares no word with the old one, it moved more than 2 km or
was renamed and moved, it clashes with a correction made by hand, or it would go although somebody has marked it or added something
to it. A layer whose source failed is left as it is. Everything else is accepted; then the old ids are worked out again, the app's
data is built (its own rules can still refuse) and `CHECKER_PUBLISH_COMMAND` publishes the website and the place pages
(`scripts/site/publish-data.sh`, which puts the old ones back if the live pages do not answer). If any step fails, everything is put back
as it was. Phones get the data with the next version of the app.

The owner gets one email when something new waits, in the design of the server's own emails (`lib/mail.mjs`), with a suggestion for
each; what waits is in `held.json`. When `CHECKER_REVIEW_COMMAND` runs `rocks-server` on the server's host, the list goes to its page
`/review/data` and the email has a button that signs the owner in and opens it (`lib/answers.mjs`). The answers are read before every
run, the daily one too: a yes goes on by the next morning; a no keeps what we have, and is not asked again unless the source offers
something else. An answer counts only for the version of the change that was shown.

```
node scripts/checker/check.mjs approve 2                # by the email's number, by key, or all; goes on at the next daily run
```

`CHECKER_USED_COMMAND` prints the ids of the places people have something on, one a line. If it fails, no place is taken off.

### Places people add in the app

Before each run with `--auto`, the daily one too, `lib/places.mjs` brings the places added in the app up to the server's list
(`rocks-server places-current`, decision I-92). The list is whole each time, so a refused place comes off and a failed run loses
nothing. It is kept in `scripts/layers/app-places.live.json`, out of git, which the build uses instead of `app-places.json`. After
the live pages have been read back the server is told what is on them (`places-published`). A list that loses over 20 places and
over half of them at once is not applied, and the owner is written to. On only with `CHECKER_APP_PLACES=1` in the settings.

## The timer

`scripts/checker/systemd/install.sh` writes a user service and a weekly timer (Sunday 03:30, up to 30 minutes
later at random, catching up after the machine was off) into `~/.config/systemd/user`, filling in the full paths
of Node and the folders of `python3` and the `claude` tool (a user service has no login shell), and checks them
with `systemd-analyze`. Add `--enable` to start the timer. The service runs at the lowest CPU and disk priority
with a 12-hour limit. Run `install.sh` again after Node is upgraded (its path is written into the service). It
refuses a Node that cannot load the checker (`check-node.sh`): the checker imports TypeScript files from `core/`,
which needs Node 22.18 or newer.

It is installed and enabled on the maintainer's machine since 9 December 2026 (lingering is on, so it runs
without a login). See it with `systemctl --user list-timers rocks-source-check.timer` and
`journalctl --user -u rocks-source-check`.

- Switch it off (keeping the files): `systemctl --user disable --now rocks-source-check.timer`
- Switch it on again: `systemctl --user enable --now rocks-source-check.timer`
- Remove it: `scripts/checker/systemd/uninstall.sh` (the checker's folder is left as it is)
- One run of the service now with other options (here one source and at most 5 AI items):

  ```
  systemctl --user set-environment CHECKER_ARGS='--only greenman --force greenman --judge-limit 5'
  systemctl --user start --no-block rocks-source-check.service
  systemctl --user unset-environment CHECKER_ARGS   # once it shows as activating; otherwise every run gets them
  ```

## Files

Everything the checker writes is under `scripts/work/checker/` (outside git):

| Path | What |
|---|---|
| `state.json` | when each job last ran and whether it worked; the hash of each working file it last read; fetched files a stopped run left for the next to use; the last run's outcome |
| `baseline/<source>.json` | the accepted copy of each source (the starting point of comparison a) |
| `osm/` | the checker's OSM index (about 60 MB); the extract only during a run that downloads it |
| `runs/<name>/` | `report.md`, `report.json`, `run.json`, `logs/`, `sources/` (fetched files), `build/`, `osm/`, `app/` |
| `latest`, `LATEST` | the newest run |
| `queue.json`, `judged.json` | AI items waiting, and the verdicts given |
| `accepts/<id>/` | what an accept replaced, for undo, and what it left |
| `lock`, `notes.log` | the lock; runs that stood down, stale locks taken over, interruptions, old runs removed |

At most 8 runs and 6 GB are kept; the oldest go first. Only the newest 5 accepts keep their backups
(`keepAccepts`; each holds the data files and the accepted work files, some 80 to 130 MB), so only those can be
undone. Lines of `notes.log` and verdicts in `judged.json` are kept for a year (`keepDays`).

## When a source goes dead

The owner is emailed when a job has failed for a day (two tries or more), once a week while it stays that way, and when it works
again; and when no weekly run has finished for eight and a half days. Each source has its own record in `state.json`, so one never
holds back another, and an email that cannot be sent is tried the next day (`lib/alert.mjs`). The address and the command that
sends are not in the repository: the timers read `CHECKER_MAIL_TO`, `CHECKER_MAIL_FROM` and `CHECKER_MAIL_COMMAND` (it takes a
whole message on its standard input) from `~/.config/rocks-source-check.env`. `check.mjs test-alert` sends a test.

`CHECKER_ARGS` in the same file holds options for every run. On the owner's machine they name the checkout that keeps the Milestone
Society's records, which are published but never committed: `--repo DIR --tool-dir DIR --data-as-is` compares with that checkout's
own `data/`, uncommitted as it is. Without it every one of those records looks new, or lost, each week.

## Settings

`checker.config.json`: the jobs (commands, the source files they write, interval, OSM use, seeds, probe), the
limits (kept runs, disk, free space, load, time per job and per run), the AI step, the curated layers' artists,
and the layers and commands that are not checked, each with its reason. A test fails when a fetch command in
`scripts/layers.config.json` is not covered, or when a job runs a command the layers do not list: the checker
only ever runs commands the pipeline already has. When a layer or fetch command is added, add a job.

## Rules it keeps

It re-reads only the sources the map already uses, with the requests the existing fetch commands make, plus two
tiny questions (Geofabrik's MD5, the NHLE edit date). It identifies itself exactly as the fetch scripts do. One
fetch at a time. It never reads `scripts/work/private/`. Requests per service are counted (a pass-through proxy
for Python and curl, a fetch counter for Node) and shown in the report.

## Tests

`node --test scripts/checker/test/*.test.mjs` (part of `make verify-data`): every kind of change from small
fixtures, quiet changes, the same findings from records in another order, failed and shrunken sources and each
fetch script's failure line, each alarm (loss, churn, photos and descriptions, credit), the overrides and alias
flags, the mark forecast and places moving between layers, the same bytes from the same inputs, the report page,
the AI step with a stand-in and its queue, the lock (stale by process, boot, program or age), the load wait, kept
runs, the OSM index swap and a left-over extract, accept and undo (layers changed through claims, newest first,
files changed since), Ctrl-C during a fetch, a lock with a fetch left running, a run killed outright and resumed,
the run's deadline, the exit codes and status warning, and one run through the command line from fixture sources
to a finished report. `guards.test.mjs` holds a test for each guard a deliberately broken copy of the code once got
past (accept after a later accept or with a failing build, undo of a data file an accept made, the AI step's
spending cap and the AI step in a run, the accepted copy standing in for a failed or not-due source, pruning, the
time limit stopping a command's children, the request counting, same-name pairing, the fetch environment, a working
file changed by hand); `osm-run.test.mjs` runs the OpenStreetMap step through the command line with a stand-in
Geofabrik; `unchecked.test.mjs` the writers' layer; `keep.test.mjs` the limits on accepts, notes and verdicts.
No network; the clock is `CHECKER_NOW`.
