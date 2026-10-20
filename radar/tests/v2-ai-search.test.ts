import test from "node:test";
import assert from "node:assert/strict";
import { parseResponsesSearch } from "../src/lib/v2/ai";

const answer = (url: string) => ({
  type: "message",
  content: [{
    type: "output_text",
    text: JSON.stringify({ results: [{ title: "Source", url, summary: "Relevant finding", date: "" }] }),
  }],
});

test("Responses search accepts only URLs confirmed by a completed search call", () => {
  const body = {
    output: [
      { type: "web_search_call", status: "completed", action: { sources: [{ type: "url", url: "https://example.com/report" }] } },
      answer("https://example.com/report"),
    ],
  };
  assert.deepEqual(parseResponsesSearch(body).map((row) => row.url), ["https://example.com/report"]);
  assert.throws(() => parseResponsesSearch({ output: [answer("https://example.com/report")] }), /未执行 web_search/);
  assert.throws(() => parseResponsesSearch({ ...body, output: [body.output[0], answer("https://example.com/invented")] }), /URL 与搜索来源不一致/);
});
