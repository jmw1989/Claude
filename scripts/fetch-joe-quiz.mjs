// Finds the latest JOE Friday Pub Quiz, converts it to JSON and saves it in
// ../data/joe so the app can play it. Run by .github/workflows/joe-quiz.yml.
//
// Usage: node fetch-joe-quiz.mjs [--url <quiz page url>] [--force]
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describePage } from './describe-page.mjs';
import { ROUTES, fetchText, get, readJson } from './fetch-page.mjs';
import { findQuizEmbeds, findWeeklyQuizLinks, isUkQuizUrl, parseQuizPage, weekFromUrl } from './joe-parser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(HERE, '..', 'data', 'joe');
const DEBUG_DIR = join(HERE, 'debug');

// Only the UK site (joe.co.uk) is used: joe.ie runs a different, Irish version of the quiz.
const LISTING_PAGES = [
  'https://www.joe.co.uk/quizzes',
  'https://www.joe.co.uk/quiz',
  'https://www.joe.co.uk/',
];

// Search engines, used to discover the newest quiz link when JOE's own pages can't be read.
const SEARCHES = [
  'https://html.duckduckgo.com/html/?q=%22JOE+Friday+Pub+Quiz%22+week+site%3Ajoe.co.uk',
  'https://www.bing.com/search?q=%22The+JOE+Friday+Pub+Quiz%22+week+site%3Ajoe.co.uk&count=30',
];

function parseArgs(argv) {
  const args = { url: null, force: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--url') args.url = argv[++i] || null;
    else if (argv[i] === '--force') args.force = true;
  }
  return args;
}

async function findLatest() {
  let best = null;
  const consider = (allLinks, from) => {
    const links = allLinks.filter((link) => isUkQuizUrl(link.url));
    console.log(`${from}: found ${links.length} weekly quiz link(s)${links[0] ? `, newest week ${links[0].week}` : ''}`);
    if (links[0] && (!best || links[0].week > best.week)) best = links[0];
  };

  // The archive's copy of a listing page may be old, so it's only used as a last resort below.
  const liveRoutes = ROUTES.filter(([name]) => name !== 'wayback');
  for (const page of LISTING_PAGES) {
    try {
      const { html, finalUrl, via } = await get(page, { routes: liveRoutes });
      consider(findWeeklyQuizLinks(html, finalUrl), `${page} (via ${via})`);
    } catch (err) {
      console.warn(err.message);
    }
  }

  // Search engines too: a copy of JOE's pages can be out of date, so the newest week found anywhere wins.
  for (const search of SEARCHES) {
    try {
      const html = (await fetchText(search)).replace(/%2F/gi, '/').replace(/%3A/gi, ':');
      consider(findWeeklyQuizLinks(html, 'https://www.joe.co.uk/'), new URL(search).host);
    } catch (err) {
      console.warn(`Search ${new URL(search).host} failed: ${err.message}`);
    }
  }

  if (!best) {
    try {
      const { html } = await get(LISTING_PAGES[0], { routes: ROUTES.filter(([name]) => name === 'wayback') });
      consider(findWeeklyQuizLinks(html, LISTING_PAGES[0]), 'Internet Archive copy of the quiz hub');
    } catch (err) {
      console.warn(err.message);
    }
  }
  if (!best) throw new Error('No JOE Friday Pub Quiz link found (see the log above).');
  return best;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await mkdir(DATA_DIR, { recursive: true });

  const target = args.url ? { url: args.url, week: weekFromUrl(args.url) } : await findLatest();
  const indexPath = join(DATA_DIR, 'index.json');
  const index = await readJson(indexPath, { quizzes: [] });
  if (!isUkQuizUrl(target.url)) console.warn(`::warning::${target.url} is not on joe.co.uk, so it may be the Irish version of the quiz.`);
  const existing = index.quizzes.find((q) => q.week === target.week);
  // A week saved from joe.ie is fetched again so the UK version replaces it.
  if (existing && existing.status === 'ok' && isUkQuizUrl(existing.url) && !args.force) {
    console.log(`Week ${target.week} is already saved (${existing.count} questions). Nothing to do.`);
    return;
  }

  console.log(`Fetching week ${target.week ?? '?'}: ${target.url}`);
  const { html, finalUrl, via } = await get(target.url);
  const parsed = parseQuizPage(html, finalUrl);
  const debugPages = [[`week-${target.week}`, html, via]];
  if (!parsed.questions.length) {
    for (const embedUrl of findQuizEmbeds(html, finalUrl)) {
      console.log(`Questions not in the article; trying embedded quiz ${embedUrl}`);
      try {
        const embed = await get(embedUrl);
        const fromEmbed = parseQuizPage(embed.html, embedUrl);
        if (fromEmbed.questions.length) {
          parsed.questions = fromEmbed.questions;
          parsed.strategy = `embed/${fromEmbed.strategy}`;
          break;
        }
        debugPages.push([`week-${target.week}-embed`, embed.html, embed.via]);
      } catch (err) {
        console.warn(err.message);
      }
    }
  }
  // JOE's new quiz pages split the questions over several pages.
  for (let next = parsed.nextPage, n = 0; next && n < 5; n++) {
    console.log(`Fetching the next page of questions: ${next}`);
    try {
      const page = await get(next);
      const more = parseQuizPage(page.html, next);
      parsed.questions.push(...more.questions);
      next = more.nextPage;
    } catch (err) {
      console.warn(`::warning::Couldn't read ${next}: ${err.message}`);
      parsed.questions = [];
      break;
    }
  }
  // A round can carry on from one page to the next.
  let round = null;
  for (const q of parsed.questions) {
    if (q.category) round = q.category;
    else if (round) q.category = round;
  }
  const week = target.week ?? weekFromUrl(finalUrl) ?? weekFromUrl(parsed.title);

  // JOE's new pages don't include the answers (its server marks each tap), so they're
  // supplied in data/joe/answers/week-<n>.json as { "answers": { "<question number>": <option index> } }.
  const answerFile = await readJson(join(DATA_DIR, 'answers', `week-${week}.json`), null);
  if (answerFile?.answers) {
    parsed.questions.forEach((q, i) => {
      const a = answerFile.answers[q.n ?? i + 1];
      if (q.answer == null && Number.isInteger(a) && a >= 0 && a < q.options.length) q.answer = a;
    });
    console.log(`Added answers from answers/week-${week}.json`);
  }
  const unanswered = parsed.questions.filter((q) => !Number.isInteger(q.answer)).length;
  if (parsed.questions.length && unanswered) {
    console.warn(`::warning::Week ${week}: ${unanswered} of ${parsed.questions.length} questions have no answer yet. Add them to data/joe/answers/week-${week}.json.`);
  }
  const ok = parsed.questions.length > 0 && unanswered === 0;

  const quiz = {
    source: 'JOE',
    week,
    title: parsed.title || `The JOE Friday Pub Quiz: week ${week}`,
    description: parsed.description,
    url: finalUrl,
    image: parsed.image,
    publishedAt: parsed.publishedAt,
    fetchedAt: new Date().toISOString(),
    status: ok ? 'ok' : parsed.questions.length ? 'needs-answers' : 'link-only',
    ...(answerFile?.answeredBy ? { answersFrom: answerFile.answeredBy } : {}),
    parser: parsed.strategy,
    fetchedVia: via,
    questions: parsed.questions,
  };

  if (!parsed.questions.length) {
    // Keep the page so the parser can be fixed; the app still links to JOE.
    await mkdir(DEBUG_DIR, { recursive: true });
    for (const [name, page, pageVia] of debugPages) {
      await writeFile(join(DEBUG_DIR, `${name}.html`), page);
      console.log(`::group::Outline of ${name} (via ${pageVia})\n${describePage(page)}\n::endgroup::`);
    }
    console.warn(`::warning::Found week ${week} but could not read its questions. The app will link to the quiz on JOE instead.`);
  } else {
    console.log(`Parsed ${quiz.questions.length} questions using the ${parsed.strategy} strategy (${quiz.status}).`);
  }

  const file = `week-${week}.json`;
  await writeFile(join(DATA_DIR, file), JSON.stringify(quiz, null, 2) + '\n');
  await writeFile(join(DATA_DIR, 'latest.json'), JSON.stringify(quiz, null, 2) + '\n');

  // Once a UK quiz is saved, drop the Irish (joe.ie) quizzes saved before the switch to joe.co.uk.
  const replaceIrish = ok && isUkQuizUrl(quiz.url);
  const keep = (q) => q.week !== week && (!replaceIrish || isUkQuizUrl(q.url));
  if (replaceIrish) {
    for (const old of index.quizzes.filter((q) => !keep(q) && q.week !== week && q.file)) {
      await rm(join(DATA_DIR, old.file), { force: true });
      console.log(`Removed week ${old.week}, saved from the Irish site (${old.url}).`);
    }
  }
  const entry = { week, title: quiz.title, file, status: quiz.status, count: quiz.questions.length, publishedAt: quiz.publishedAt, url: quiz.url };
  index.quizzes = [entry, ...index.quizzes.filter(keep)].sort((a, b) => b.week - a.week);
  index.updatedAt = quiz.fetchedAt;
  await writeFile(indexPath, JSON.stringify(index, null, 2) + '\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
