"use client";

import { useEffect, useRef } from "react";
import { ChevronDown } from "lucide-react";

/** Keep information-table filters consistent with the v1 multi-select control. */
export function TableMultiSelectFilter({
  label,
  values,
  selected,
  onChange,
}: {
  label: string;
  values: string[];
  selected: string[];
  onChange: (values: string[]) => void;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  useEffect(() => {
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!detailsRef.current?.contains(event.target as Node)) {
        cancelClose();
        if (detailsRef.current) detailsRef.current.open = false;
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      cancelClose();
    };
  }, []);
  const toggle = (value: string) =>
    onChange(
      selected.includes(value)
        ? selected.filter((item) => item !== value)
        : [...selected, value],
    );
  return (
    <details
      ref={detailsRef}
      className="app-multi-filter"
      onPointerEnter={cancelClose}
      onPointerLeave={(event) => {
        if (event.pointerType !== "mouse") return;
        cancelClose();
        closeTimer.current = setTimeout(() => {
          if (detailsRef.current) detailsRef.current.open = false;
          closeTimer.current = null;
        }, 200);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          cancelClose();
          if (detailsRef.current) detailsRef.current.open = false;
          detailsRef.current?.querySelector("summary")?.focus();
        }
      }}
    >
      <summary>
        <span>{label}</span>
        {selected.length > 0 && <em>{selected.length}</em>}
        <ChevronDown size={14} aria-hidden="true" />
      </summary>
      <div>
        {values.map((value) => (
          <label key={value}>
            <input
              type="checkbox"
              checked={selected.includes(value)}
              onChange={() => toggle(value)}
            />
            <span>{value}</span>
          </label>
        ))}
        {selected.length > 0 && (
          <button type="button" onClick={() => onChange([])}>
            清除筛选
          </button>
        )}
      </div>
    </details>
  );
}
