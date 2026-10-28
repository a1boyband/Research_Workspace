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
  useEffect(() => {
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!detailsRef.current?.contains(event.target as Node)) {
        if (detailsRef.current) detailsRef.current.open = false;
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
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
      onKeyDown={(event) => {
        if (event.key === "Escape") {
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
