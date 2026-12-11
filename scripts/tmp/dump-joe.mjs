// Temporary: prints JOE's new quiz pages (gzipped, base64) so the parser can be updated.
import { gzipSync } from 'node:zlib';
import { get } from '../fetch-page.mjs';
const base = 'https://www.joe.co.uk/quizzes/the-joe-friday-pub-quiz-week-533-2/';
const urls = [base, base + '2/'];
const seen = new Set(urls);
for (let i = 0; i < urls.length && i < 6; i++) {
  let html;
  try {
    html = (await get(urls[i])).html;
  } catch (e) {
    console.log('FAILED', urls[i], e.message);
    continue;
  }
  if (i < 2) {
    // Also grab the quiz's own scripts, to see how answers are checked.
    for (const m of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
      const src = new URL(m[1].replace(/&amp;/g, '&'), urls[i]).href;
      if (/qb|quiz|jdp/i.test(src) && !seen.has(src)) { seen.add(src); urls.push(src); }
    }
  }
  const b64 = gzipSync(html).toString('base64');
  console.log(`=====BEGIN ${urls[i]}`);
  for (let j = 0; j < b64.length; j += 4000) console.log('B64 ' + b64.slice(j, j + 4000));
  console.log('=====END');
}
