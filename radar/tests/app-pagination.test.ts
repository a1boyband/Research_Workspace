import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppPagination } from "../src/app/app-pagination";

test("分页显示总量和每页条数，并在首尾页禁用对应按钮", () => {
  const first = renderToStaticMarkup(React.createElement(AppPagination, { page: 1, count: 629, pageSize: 20, onPage: () => {} }));
  assert.match(first, /^<div class="app-info-pagination" role="navigation"/);
  assert.match(first, /第 1 \/ 32 页 · 共 629 条 · 每页 20 条/);
  assert.match(first, /disabled=""[^>]*>首页/);
  assert.match(first, /disabled=""[^>]*>上一页/);
  const last = renderToStaticMarkup(React.createElement(AppPagination, { page: 32, count: 629, pageSize: 20, onPage: () => {} }));
  assert.match(last, /disabled=""[^>]*>下一页/);
  assert.match(last, /disabled=""[^>]*>尾页/);
});
