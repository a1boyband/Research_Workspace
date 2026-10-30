"use client";

export function AppPagination({ page, count, pageSize, onPage, disabled = false, label = "列表分页" }: {
  page: number; count: number; pageSize: number; onPage: (page: number) => void;
  disabled?: boolean; label?: string;
}) {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  return <div className="app-info-pagination" role="navigation" aria-label={label}>
    <span>第 {current} / {pages} 页 · 共 {count} 条 · 每页 {pageSize} 条</span>
    <button type="button" disabled={disabled || current <= 1} onClick={() => onPage(1)}>首页</button>
    <button type="button" disabled={disabled || current <= 1} onClick={() => onPage(current - 1)}>上一页</button>
    <button type="button" disabled={disabled || current >= pages} onClick={() => onPage(current + 1)}>下一页</button>
    <button type="button" disabled={disabled || current >= pages} onClick={() => onPage(pages)}>尾页</button>
  </div>;
}
