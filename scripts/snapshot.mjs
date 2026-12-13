// Regenerates the bundled CSES task list and Codeforces problem pool.
// Run: npm run snapshot
import { writeFileSync } from "node:fs";

const csesHtml = await (await fetch("https://cses.fi/problemset/list/")).text();
const tasks = [];
let section = null;
const re = /<h2>([^<]*)<\/h2>|<a href="\/problemset\/task\/(\d+)\/?">([^<]*)<\/a>/g;
for (const m of csesHtml.matchAll(re)) {
  if (m[1] !== undefined) section = m[1].trim();
  else tasks.push({ id: Number(m[2]), name: m[3].trim(), section });
}
if (tasks.length < 300) throw new Error(`CSES parse looks wrong: ${tasks.length} tasks`);
writeFileSync("src/data/cses-tasks.json", JSON.stringify(tasks));

const cf = await (await fetch("https://codeforces.com/api/problemset.problems")).json();
if (cf.status !== "OK") throw new Error("CF API failed");
const pool = cf.result.problems
  .filter((p) => p.contestId >= 1500 && p.rating && !p.tags.includes("*special"))
  .map((p) => [p.contestId, p.index, p.rating, p.tags, p.name]);
writeFileSync("src/data/cf-pool.json", JSON.stringify(pool));
console.log(`CSES tasks: ${tasks.length}, CF pool: ${pool.length}`);
