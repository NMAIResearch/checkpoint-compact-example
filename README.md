# Checkpoint compaction for Claude Code (worked example)

A Claude Code plugin that lets a session compact its own conversation at a point it chooses, after it has written down
where it stands.

When a long session reaches a clean point in its work, a step finished and nothing in flight, it writes a resume file:
what it was doing, what is done and what comes next. It then calls the plugin's tool, `checkpoint_compact`, with the
file's path and SHA-256. The plugin's checker accepts the file only if the path is absolute and leads to a Markdown file
inside the records folder, the SHA-256 matches, the file was last changed within the past hour, and the session's own id
is in its first 10 lines. When the session's turn ends, the checker runs again on the same file. If it still accepts it,
the plugin asks Claude Code to compact the conversation; if not, the request is refused. Afterwards a note in the
conversation names the file, and a queued prompt asks the session to read it before it goes on. The moment is the
model's own judgement: the plugin cannot tell a clean point from any other.

The plugin does not switch off or delay Claude Code's own automatic compaction. If the conversation reaches Claude
Code's compaction threshold before the session has called the tool, Claude Code compacts it in the usual way, with no
resume file. A session therefore compacts at a moment it chose only when it reaches its checkpoint first, and that
depends on how it is told to checkpoint and on Claude Code's compaction settings. By [Claude Code's
documentation](https://code.claude.com/docs/en/model-config#default-auto-compact-thresholds), as read on 23 December
2026, current models with a native window of 1M tokens compact near 400,000 tokens by default since version 2.1.334, and
others at their context limit; `/autocompact` shows and sets a session's window. In the paired test below, the plugin's
runs had the window raised to 700,000 tokens with `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, so that automatic compaction would
not come first.

Claude Code also compacts a long conversation you leave idle, by default from 200,000 tokens. To keep that from coming
before your checkpoint, set `"idleCompaction": false` in `~/.claude/settings.json`, inside its outer `{ }`. That is from its
documentation and was not tried here.

What the plugin gives is the moment and a checked file, not a better memory. In one small test, sessions compacted by the
plugin answered 18, 20 and 19 of 20 questions about earlier work, and sessions compacted by Claude Code itself 19, 19 and
19; see [The paired test](#the-paired-test).

It is shared as a worked example of one workstation's practice, not as a general product. Read the code and adapt it
to your own workflow before relying on it. To set it up, go to [Requirements](#requirements) and [Install](#install).

## Requirements

- Claude Code in the terminal. The tests, the validation and the install of this version passed on 2.1.357; other versions
  of Claude Code have not been tested with it. The documentation calls this kind of plugin a mod. It names 2.1.299 as the
  first version in which a subagent's turn says that it is one, and the plugin relies on that. For the other calls the
  plugin makes, `session.compact` and `session.append` among them, it gives no lowest version. The package also ran in
  isolated terminal sessions of 2.1.357, against a scripted stand-in for the API and with no model.
- Linux. The checker reads where an open file is from `/proc/self/fd`, and the reminder locks its state with `fcntl`.
- Python 3, standard library only, for the checker and the reminder. Their tests passed with 3.11, 3.14 and 3.15;
  other versions have not been tested.

## Install

The repository is a plugin marketplace holding the one plugin, `checkpoint-compact`. From a clone, or the folder a
release ZIP unzips to:

```sh
claude plugin marketplace add /path/to/checkpoint-compact-example
claude plugin install checkpoint-compact@checkpoint-compact-example
mkdir -p ~/.local/state/checkpoint-compact && chmod 700 ~/.local/state/checkpoint-compact
```

Claude Code reads the plugin from your clone afterwards, so keep it. The last line makes the records folder, private to
you; the checker refuses while it does not exist.

Start a new session, or run `/reload-plugins` in an open one. Then type `/plugin`: the dim line under the tabs should
name `checkpoint-compact`. (`claude plugin details` shows no hooks for this kind of plugin.) If the name is missing, look
for `disableAllHooks` in your settings or a rule of your organisation.

To make a checkpoint, a session reads its own id, and writes and reads in the records folder, which lies outside your
project. Terminal sessions start in auto mode by default, where Claude Code's own safety check looks at such steps instead
of asking you. In Manual mode it asks you. Three rules allow these steps beforehand. By [Claude Code's
documentation](https://code.claude.com/docs/en/permission-modes), as read on 23 December 2026, such a rule also comes before
the safety check. Auto mode was not tried here, and neither was a real model that follows the text below.

The rules go into `~/.claude/settings.json`. If the file already has settings, put them inside its outer `{ }`, not in a
second `{ }` block after it. If it already has a `permissions` part with an `allow` list, add only the three lines to that
list:

```json
{
  "permissions": {
    "allow": [
      "Edit(~/.local/state/checkpoint-compact/**)",
      "Read(~/.local/state/checkpoint-compact/**)",
      "Bash(printenv CLAUDE_CODE_SESSION_ID)"
    ]
  }
}
```

Then tell your sessions how to checkpoint. Add this to `~/.claude/CLAUDE.md`, for all your projects, or to the `CLAUDE.md`
in one project's folder. If the file is not there, make it; if it is, keep what it says:

```text
Checkpoints. In the main conversation only, when a step of long work is finished and you are waiting for no result:
1. Write a new file ~/.local/state/checkpoint-compact/PROJECT/RESUME_DATE-TIME.md. Its first line is "Session: " and
   the id that `printenv CLAUDE_CODE_SESSION_ID` prints. Then the task, what is done, what is open, the next step and
   the files that matter.
2. Run sha256sum on it.
3. Call checkpoint_compact with the file's absolute path (no ~), that sum and one line on why this is a clean point.
   Then end your turn.
If the call is refused, mend what the refusal names, take the sum again and call again; if it names another session id,
use that one. Do not change the file after an accepted call.
```

If you set `CHECKPOINT_COMPACT_ROOT`, change the folder in the text and in the first two rules. A rule for an absolute
path starts with two slashes, as in `Edit(//srv/records/**)`. If your home folder or a folder below it is a link, add
those two rules for the real path as well; `readlink -f ~/.local/state/checkpoint-compact` shows it.

## How it works

1. When a session starts, the plugin registers the tool `checkpoint_compact`. It takes `resume_path`,
   `resume_sha256`, a one-line `reason` and, optionally, `keep`: anything the summary must keep that the resume file
   does not hold.
2. The session writes its resume file and calls the tool. The plugin runs its checker, `checker/checkpoint.py check` in
   the plugin's folder, as a local process from an argument list, with no shell. A refused call says why and changes
   nothing; the session can fix the file and call again. A subagent's call is refused, and so is a call in a headless
   session (`claude -p` or the SDK), which then goes on with its work.
3. An accepted call waits for the end of the session's turn. The checker then runs again, and a file changed since the
   call is not compacted on. While another turn of the main loop is under way, whether before that check or after it,
   the request waits for the next turn end, four times at most in all. A subagent's turn end does nothing. A call
   accepted after an earlier one replaces it; when two calls are checked at the same time, the first to be accepted
   stands and the other is refused. The session's end drops the request, but a compaction already asked of Claude Code
   is not called back. Pressing Esc drops it too, in the turn it waits for or during the compaction. When an accepted
   request is dropped and the session goes on, a note with the reason is added to the conversation; after Esc it says not
   to call again for that checkpoint unless asked. It is read at the next turn; an idle session is not woken.
4. The plugin asks Claude Code to compact the conversation, with instructions that the summary begin with a line
   naming the resume file and its SHA-256, and keep what the session asked to keep.
5. After the compaction, the plugin adds a note naming the resume file to the conversation and queues a prompt asking
   the session to read the file in full and confirm its SHA-256 before it continues. The prompt says when it is out of
   date, and it is dropped once a turn of the main loop has started since the note was added; the plugin cannot tell
   whether that turn read it.

The checker judges every condition on one open file: its place with symlinks followed, its size (1 MiB at most), its
times, its digest and its text. It refuses a file that changes while it is read, and it writes nothing.
`python3 plugins/checkpoint-compact/checker/checkpoint.py --help` describes both of its commands.

### Resume files

- Put each one in a folder one level inside the records folder, with a name that starts `RESUME_` and ends `.md`, for
  example `~/.local/state/checkpoint-compact/project-a/RESUME_first-checkpoint.md`. The checker accepts any Markdown
  file inside the records folder; the optional pointer below looks one level down, at names of that form only.
- Write the session's own id as a whole token in the first 10 lines, before any other session id. Commands a session
  runs with its Bash tool see that id in `CLAUDE_CODE_SESSION_ID`; by the documentation it may hold another one after
  `--continue`. A file without the right id is refused, and the reason names the id the checker expected.
- Write a new file for each checkpoint. A verdict holds for the bytes that were checked, and a file changed afterwards
  needs a new check. The session should take the SHA-256 from `sha256sum`, not type it from memory.
- Resume files can hold private details of your work. Keep the records folder to yourself: owned by you, with mode
  700 (`stat -c '%U %a'` on the folder shows both).

## Settings

Each setting is an environment variable. Set them in the environment Claude Code starts in; whether Claude Code's own
`env` settings reach the plugin has not been tested here.

| Variable | Default | What it sets |
|---|---|---|
| `CHECKPOINT_COMPACT_ROOT` | `~/.local/state/checkpoint-compact` | The records folder. The checker and the pointer read it, and the plugin passes it to the checker as `--root` when it is set. Give an absolute path. |
| `CHECKPOINT_COMPACT_PYTHON` | `python3`, found on the `PATH` | The Python the plugin runs the checker with. |
| `CHECKPOINT_COMPACT_CHECKER` | `checker/checkpoint.py` in the plugin's own folder | The checker the plugin runs, as an absolute path. |
| `CHECKPOINT_COMPACT_QUIET_PROMPT` | unset | With the value `1`, the long prompt queued after a compaction is shown as one dim line naming the resume file, unless the row is expanded. The model is given the same prompt either way. Read when a session starts. |
| `CONTEXT_NUDGE_WINDOW_TOKENS` | Claude Code's own window, as "Optional hooks" below says | The window the reminder measures against, a whole number up to 1,000,000,000. |
| `CONTEXT_NUDGE_SETTINGS_PATH` | `settings.json` in the folder `CLAUDE_CONFIG_DIR` names, else in `~/.claude` | The Claude Code settings file the reminder reads the window from. |
| `CONTEXT_NUDGE_STATE_DIR` | `~/.local/state/context-nudge` | Where the reminder keeps one small state file per session. It must be owned by the user who runs the reminder, and no one else may write to it. No part of the path may be a symlink, or the reminder stays silent; give the real path. |

The plugin and the checker treat an empty value as unset. The reminder treats a value of `CONTEXT_NUDGE_WINDOW_TOKENS` or
`CONTEXT_NUDGE_STATE_DIR` that it cannot use, an empty one included, as an error, and then stays silent. An empty
`CONTEXT_NUDGE_SETTINGS_PATH` counts as unset, and a settings file or a Claude Code window it cannot use counts as not set.

## Optional hooks

Two scripts in `plugins/checkpoint-compact/checker/` can run as ordinary Claude Code hooks. Put them in
`~/.claude/settings.json`, with the path of your clone or of the installed plugin. If the file already has settings, put
these inside its outer `{ }`, and if it already has a `hooks` part, into that part:

```json
{
  "hooks": {
    "SessionStart": [
      {"matcher": "compact", "hooks": [{"type": "command", "timeout": 10,
        "command": "python3 -I -B /path/to/checker/checkpoint.py pointer --hook"}]}
    ],
    "PostToolUse": [
      {"matcher": ".*", "hooks": [{"type": "command", "timeout": 5,
        "command": "python3 -I -B /path/to/checker/context_nudge.py"}]}
    ],
    "UserPromptSubmit": [
      {"hooks": [{"type": "command", "timeout": 5,
        "command": "python3 -I -B /path/to/checker/context_nudge.py"}]}
    ]
  }
}
```

- **The pointer** runs after any compaction, the plugin's, `/compact` or automatic. It names the newest `RESUME_*.md`
  one level below the records folder that names the session as its writer, with its SHA-256, and asks the session to
  read it before it continues. It follows no symlink below the records folder; a records folder that is itself a
  symlink is opened through it. It always exits 0.
- **The reminder** reads the latest request's input tokens from the session's own transcript, after the last
  compaction, and adds one line suggesting a checkpoint at 50 and 60 per cent of the window and at every 5 points from
  80, once for each band, and afresh after a compaction. It makes no model, checkpoint or network call. The window is the
  first of these that is there:
  1. `CONTEXT_NUDGE_WINDOW_TOKENS`;
  2. `CLAUDE_CODE_AUTO_COMPACT_WINDOW`;
  3. the window in your Claude Code user settings, which `/autocompact` writes, for the model or for all models;
  4. Claude Code's documented default: 400,000 tokens for a model with a native 1M window, 200,000 for one without.

  Before 2.1.334 that 400,000 was 1M, and it still is for a conversation resumed past 400,000 tokens, until it compacts.

  An older model run with extended context, and a name the script does not know, as some providers and gateways use,
  count as 200,000 in step 4. For such a name that is this script's careful figure: Claude Code assumes 1M for a name it
  cannot match, since 2.1.323. In all these cases, if the reminder comes too early, set `CONTEXT_NUDGE_WINDOW_TOKENS`.

  Claude Code caps a set window at what the model holds. The reminder does so only with
  `CLAUDE_CODE_DISABLE_1M_CONTEXT=1`, where steps 2 to 4 count at most 200,000. So set no larger window for an older
  model, or the reminder stays silent until Claude Code has compacted.

  Claude Code compacts a little before its window is full, by its documentation at about 367,000 tokens of 400,000. The
  reminder cannot see a window set with `--autocompact`, in project or managed settings, or by
  `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`; in such a session set `CONTEXT_NUDGE_WINDOW_TOKENS`. The defaults can change, and
  then this script has to follow.

## What it does not do

- It does not stop Claude Code compacting by itself; see the top of this file.
- A checkpoint the tool accepted but has not yet compacted on survives a compaction the plugin did not ask for
  (Claude Code's automatic one, or `/compact`): at the next turn end the plugin can compact again, on the resume file
  written before that compaction. This is read from the code; it has not been seen in a live session.
- It does not compact a headless session (see the known behaviours below).
- It checks a resume file's place, size, digest, age and opening lines, not whether what the file says is right or
  enough.
- It does not show that a compaction keeps more of the session; see the paired test below.
- It keeps nothing between sessions and calls no network service. The checker writes nothing; the optional reminder
  writes one small state file per session.
- It assumes the records folder is not renamed or replaced while sessions run. The pointer checks the files it names
  through the folder it opened, not through the path it prints, so a folder put in the records folder's place during a
  read could make the printed path lead to a different file from the one whose SHA-256 it gives. An independent
  re-check found this, and it was accepted as a written limit.

## Known behaviours

Version numbers are the Claude Code versions each was seen on.

- In a headless session (`claude -p`) Claude Code refuses a plugin's compaction; in an interactive session it runs. Seen
  on 2.1.317, 2.1.318 and 2.1.356, with a local stand-in for the API. The tool therefore refuses a headless call. Up to
  0.3.0 it accepted one, and a run that ended its turn for it stopped there with nothing compacted.
- If you press Esc in the short gap between a turn's end and the compaction (about 30 milliseconds, while the checker runs),
  the compaction still starts, because Claude Code tells the plugin of the stop only afterwards. Press Esc again while the
  conversation is being compacted to cancel it. Seen on 2.1.357, with a checker slowed down on purpose.
- That Esc stopped a compaction is known only by Claude Code's exact message, "Compaction canceled.", as seen on 2.1.356 and
  2.1.357. Its documentation does not give this wording. If another version uses other words, the compaction is tried once
  more when the next turn ends.
- When an interactive session loads the plugin from a folder (`--plugin-dir`), Claude Code writes type files into
  `.claude-plugin/types/` in that folder, which ignores itself in git (its `.gitignore` holds `*`). Their bytes can
  change with no change to the plugin, and a headless start does not write them. Seen on 2.1.318. The plugin's
  `tsconfig.json` points at them, for authoring only.
- The optional reminder can, once and straight after a compaction, show the usage figure from before it. Seen once in 22
  compactions of one session, and in 2 of 3 runs on the stand-in, those on 2.1.318. The likely cause: its hook can run
  before Claude Code has written the compaction to the session file, as in 3 of 3 runs on the stand-in with 2.1.356.

## Why this workstation uses it

A tie to know first: Claude sessions built this plugin, ran the paired test below and wrote this page, and Anthropic
makes both Claude Code and the Claude models those sessions ran on.

On the workstation this comes from, several Claude Code sessions run long pieces of work side by side, and each keeps
its state in shared records that the other sessions and the person running them can read. The plugin was built so that
a session could compact at a clean point, with its state saved to those records first, without anyone typing
`/compact` in each window.

What it gives is the timing and the file, not a better summary. A session compacts after a step is finished rather than
in the middle of one, and the resume file it leaves is checked, kept and can be read by anyone, so the work can be taken
up from it, by the same session or another. The paired test below found no difference in what a session remembered
afterwards; the plugin is kept for these two reasons.

It is in daily use there. Counted on 12 November 2026 in 48 session files of the workstation's main project folder:
711 calls of the tool, 664 of them accepted. The closing step, from the call to the compaction, cost 0.34 dollars at
list prices at the median, and all closing steps together 1.52 per cent of those sessions' use at list. One model had
no row of its own in the price table, and its requests were priced at the table's highest Claude row.

## The paired test

One small test, reported on 12 November 2026, and it is exploratory. The measured runs used Claude Opus 5.5. Every run
started from one saved session state of about 400,000 tokens, built from the workstation's own records, and after one
compaction answered 20 questions about the earlier work.

- **Two probes came first.** With nothing compacted, a run answered 20 of 20 right; after one normal automatic
  compaction, 17 of 20. The planned, larger test needed these two at least 4 apart to have room to show a gain, so it
  stopped there, and the three pairs below were run as a smaller follow-up.
- **Three pairs.** In each, one run used this plugin with its pointer, its reminder and its resume turn, and the other
  Claude Code's normal automatic compaction. The plugin's runs answered 18, 20 and 19 of 20 right, and the automatic
  runs 19, 19 and 19. No run gave a stale or a wrong answer; the rest were left unanswered.
- **Time and cost.** The plugin's runs took longer (21.5 to 26.1 minutes, against 14.4 to 18.8) and their recorded
  requests cost more at list prices, $2.61 to $6.34 more a pair, without the compaction calls, which the session files
  do not hold; part of the difference may come from caching, an inference the test did not check.

Only runs in which the session reached its checkpoint would have counted, and repeated compactions in one session were
not tested. The test does not show that the plugin keeps more of a session than automatic compaction does.

## Tests

From the repository's top folder:

```sh
cd plugins/checkpoint-compact
claude plugin test .
cd checker
python3 -B -m unittest discover -s tests -v
```

The plugin's tests run against stubs in place of Claude Code: no model, process, file or network. One fake host has no
`session.append`, so the tests that use it take the plugin's fallback path for the note. The checker's and the
reminder's tests work in temporary folders only; some change a file at the moment it is opened or read, and some make
a FIFO. They do not show how the plugin behaves in a live session.

## Review status and AI assistance

**AI disclosure.** Written with AI assistance. Anthropic's Claude Opus 5.5, in Claude Code
sessions, wrote the plugin, the checker and their tests, and made this package. OpenAI Codex wrote the first version of
the optional reminder and its tests. Claude sessions set up and ran the paired test above: Claude Opus 5.5 sessions
built its tools and made the measured runs, and a Claude Fable 5.2 session drew their order and launched them. A model
cannot independently accept its own work. Models are not authors. Version 0.3.0, with the reminder's window, the quiet
prompt line and the shorter transcript lines, was made by Claude Opus 5.6 in Claude Code. Google's Gemini 4 Neon read its
changes without running them, called them fit after changes and named four points. They are mended here, and the mends
were not read again.

Version 0.4.0, of 23 December 2026, was made by Claude Opus 5.6 in Claude Code. Another session of the same model tried
to break it, and its findings were mended. Before release, Gemini 4 Neon, a model of Google, read the changes in this
version without running them, and then the mends that followed from its reading. Its last points were mended after that and
not read again. The changes:

- A call of the tool by a subagent or in a headless session is refused.
- A checkpoint dropped after it was accepted is told to the session, with the reason. Esc drops it, in the
  turn or during the compaction.
- The reminder starts afresh after each compaction. It reads the settings in `CLAUDE_CONFIG_DIR` and counts at most
  200,000 tokens with `CLAUDE_CODE_DISABLE_1M_CONTEXT=1`.

Earlier versions were reviewed by OpenAI's GPT-6 Astra and GPT-6.1 Sol, whose lab also wrote the reminder's first
version, and by Google's Gemini 4 Argon. Still open: what "What it does not do" lists, two narrow test gaps and one error
message's wording; the last three wording mends were not read again. No general claim about agent quality or security is
made.

## Licence

Code under the MIT licence, documentation under CC BY 4.0; see `LICENSE.md`. Shared by NMAI Research.
