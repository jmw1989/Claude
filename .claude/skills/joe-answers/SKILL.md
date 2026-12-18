---
name: joe-answers
description: Work out and add this week's answers for the JOE Friday Pub Quiz so it can be played in the Quiz Night app. Use when the user asks for "this week's JOE answers", "do the JOE quiz", "the JOE quiz isn't playable" or runs /joe-answers. Optionally takes a JOE quiz link or week number.
---

# Add this week's JOE Friday Pub Quiz answers

Since December 2026 JOE's quiz pages (joe.co.uk/quizzes/the-joe-friday-pub-quiz-week-N-…) no
longer include the correct answers: JOE's server marks each tap. The weekly workflow
(`.github/workflows/joe-quiz.yml`) still imports the questions, but saves the week with
`"status": "needs-answers"` and the app only links to JOE. This skill works out the answers,
saves them in `data/joe/answers/week-N.json` and re-runs the fetch so the quiz becomes playable.

Never get the answers from JOE's own marking API (`wp-json/jdp/v1/quiz/...`), by submitting
guesses as a fake player, or by getting round JOE's Cloudflare protection. Work the answers out
from general knowledge, the question pictures and web searches.

## Setup (any Claude Code session)

This skill works from any Claude Code session, with or without the quiz repo attached.

- **Repo:** `jmw1989/Claude`. Check whether it's already checked out in the session, for example
  as the working directory or a folder whose `data/joe/index.json` exists. If it isn't, attach it
  with the `add_repo` tool (owner `jmw1989`, repo `Claude`, access `push`). Then clone it as that
  tool's result says, into the working directory or the scratchpad, and do everything below in
  that clone.
- **Live branch:** `claude/mobile-quiz-app-joe-friday-pm9gaa`. It's the repo's default branch,
  and GitHub Pages and the weekly workflow run from it. Fetch it and work on top of it.
- **Pushing:** the user has agreed that commits for this task are pushed to the live branch. If
  the session also has its own development branch for this repo, push there too.
- **GitHub API:** use `gh api` (REST).
- **Pictures:** the question pictures are on `assets.joe.co.uk`. The user's "Claude quiz app"
  cloud environment allows that host. If a download is refused by the network proxy, call
  `get_environment` and switch to that environment with `switch_environment`, as its
  `saved_for_session_repositories` list suggests. If that isn't possible, ask the user to start
  the session in the "Claude quiz app" environment. Don't answer picture questions without
  seeing the picture.

## Steps

1. **Find the week.** Fetch the live branch and read `data/joe/index.json`. The newest entry is
   this week's quiz.
   - `status: "ok"`: it's already playable. Tell the user and stop, unless they want answers fixed.
   - `status: "needs-answers"`: the questions are in `data/joe/week-N.json`. Go to step 2.
   - `status: "link-only"`, or the week is missing: the questions weren't imported. If the user
     gave a link, start the workflow with it (step 5 command), wait for it, then re-check. If the
     page still can't be read, the parser needs updating: look at the run log's page outline.
2. **Read every question** from `data/joe/week-N.json`: `q`, `options[].text`, `image`, `category`
   and `n` (question number, 1-based).
3. **Answer each one.** Don't guess silently.
   - **General knowledge:** answer directly.
   - **Picture questions** ("Which country is this?", "Who is this?", "What is this fruit?"):
     download the image and look at it. `assets.joe.co.uk` is allowed in the "Claude quiz app"
     cloud environment. Shrink big PNGs (Pillow, about 700px) before reading them.
   - **Recent news, sport and entertainment** ("this week", "just last week", "earlier this
     year", awards, fixtures, new releases): check with WebSearch. Your training data may be
     out of date. Example: "the only country to have won the men's World Cup once" was England,
     not Spain, because Spain won again in July 2026.
   - If the question is ambiguous or nothing settles it, pick the best answer and tell the user
     which ones you're unsure of.
4. **Write `data/joe/answers/week-N.json`**, keyed by question number. Values are the 0-based
   option index (0 = A):

   ```json
   {
     "week": 533,
     "url": "https://www.joe.co.uk/quizzes/the-joe-friday-pub-quiz-week-533-2",
     "answeredBy": "Claude (from general knowledge, the question pictures and news searches)",
     "note": "JOE's new quiz pages don't include answers. Keys are question numbers; values are the index of the correct option (0 = A).",
     "answers": { "1": 0, "2": 1, "...": 0 }
   }
   ```

   Check it covers every question and each index is in range, for example by printing each
   question next to `options[answer].text`.
5. **Commit and push** to the working branch and the live branch, then start the fetch for that
   quiz:

   ```sh
   gh api -X POST repos/jmw1989/Claude/actions/workflows/joe-quiz.yml/dispatches \
     -f ref=claude/mobile-quiz-app-joe-friday-pm9gaa -f 'inputs[url]=<the week's quiz url>'
   ```

   Wait for the run to finish, re-fetch the live branch, and check that `data/joe/index.json`
   shows the week as `"status": "ok"` with 25 questions. The run can show a red ❌ because of
   another source (for example BBC Sport). Check the JOE step's log lines
   (`Added answers from answers/week-N.json`, `Parsed N questions … (ok)`), not just the run's
   overall result.
6. **Report back** in plain words: the quiz is playable, the answers as a short numbered list,
   which ones came from pictures or searches (with sources for searches), and any you're unsure
   of. Remind the user to close and reopen the app if it still shows the old state.

## Fixing a wrong answer

If the user says an answer is wrong, change that question's index in
`data/joe/answers/week-N.json`. Then run the workflow with the same URL plus `-f 'inputs[force]=true'`,
because a week saved as `ok` is skipped otherwise.
