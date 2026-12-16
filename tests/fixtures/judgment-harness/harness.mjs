#!/usr/bin/env node
// A harness that calls no model: what `--command` starts, for the tests of the paid path (#277).
// It knows what a real one knows, the prompt on its standard input, and repeats the frozen answers
// about the items that prompt names, in the envelope of `--output-format json`.
//
//   harness.mjs [--model <reported>] [--cost <usd>] [--fault <batch>=<fault>]…
//   faults: exit, truncated, hang; `every=deaf` ends without reading its prompt.
//
// HARNESS_ANSWERS is the file of the answers, HARNESS_LOG the one where each call leaves a line.
// The tests copy both out of the checkout: a command or an environment that names one is refused.
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const text = { type: "string" };
const { values: o } = parseArgs({ options: { model: text, cost: text, "api-key": text, version: { type: "boolean" }, fault: { ...text, multiple: true, default: [] } } });
if (o.version) {
  console.log("fake-harness 1.0");
  process.exit(0);
}
// Ends without reading what it was asked.
if (o.fault.includes("every=deaf")) {
  console.error("not signed in");
  process.exit(4);
}

const prompt = readFileSync(0, "utf8");
const [, phase, batch] = /^# ultra11y ([\w-]+) — batch ([\w-]+)/.exec(prompt);
const ids = /^ITEMS=(.+)$/m.exec(prompt)[1].split(",");
appendFileSync(process.env.HARNESS_LOG, `${JSON.stringify({ batch, cwd: process.cwd(), env: Object.keys(process.env), bytes: Buffer.byteLength(prompt) })}\n`);

const fault = o.fault.find((f) => f.startsWith(`${batch}=`))?.slice(batch.length + 1);
const secret = process.env.PROVIDER_API_KEY;
if (fault === "exit") {
  console.error(`quota exceeded for the key ${secret}`);
  process.exit(3);
}
// A wrapper, whose model call outlives it unless it is killed as well.
if (fault === "hang") {
  const { pid } = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], { stdio: "inherit" });
  appendFileSync(process.env.HARNESS_LOG, `${JSON.stringify({ started: pid })}\n`);
  process.on("SIGTERM", () => {});
  await new Promise((ok) => setTimeout(ok, 60_000));
}

const { answers } = JSON.parse(readFileSync(process.env.HARNESS_ANSWERS, "utf8"));
const items = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(prompt)[1]);
const claim = (it) => [it.kind ?? "nc", it.criteriaId, it.file, it.line, it.selector, ...(it.page ? [it.page] : [])].join(" ");
const said = {
  adjudicate: () => ({ verdicts: answers.adjudicate.filter((v) => ids.includes(v.criteriaId)) }),
  judge: () => ({ entries: answers.judge.filter((e) => ids.includes(e.id)) }),
  "verify-report": () => ({ verdicts: items.flatMap((it) => answers["verify-report"].filter((v) => v.claim === claim(it)).map((v) => ({ n: it.n, verdict: v.verdict, note: `${v.note} ${secret}` }))) }),
}[phase]();
const result = JSON.stringify(said);
console.log(
  JSON.stringify({
    type: "result",
    session_id: "0f0f0f0f-session",
    result: fault === "truncated" ? result.slice(0, result.length / 2) : result,
    ...(o.model ? { modelUsage: { [o.model]: {} } } : {}),
    ...(o.cost ? { total_cost_usd: Number(o.cost) } : {}),
    usage: { input_tokens: 10, output_tokens: 5 },
  }),
);
