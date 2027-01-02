"use client";

import { useEffect, useRef, useState } from "react";
import { Input } from "@slide-solution/ui";

export function NumberField({
  value,
  label,
  disabled,
  min,
  max,
  step = 1,
  normalize,
  dataField,
  onValue,
  onBlur,
}: {
  value: number;
  label: string;
  disabled?: boolean;
  min?: number;
  max?: number;
  step?: number;
  normalize?: (value: number) => number;
  dataField?: string;
  onValue: (value: number) => void;
  onBlur: () => void;
}) {
  const [raw, setRaw] = useState(String(value));
  const expected = useRef<{ value: number } | null>(null);
  useEffect(() => {
    const ownChange = expected.current !== null && Object.is(expected.current.value, value);
    expected.current = null;
    if (!ownChange) setRaw(String(value));
  }, [value]);
  return (
    <div className="w-24">
      <Input
        size="sm"
        type="number"
        aria-label={label}
        data-graphic-number-field={dataField}
        value={raw}
        disabled={disabled}
        min={min}
        max={max}
        step={step}
        onBlur={() => {
          expected.current = null;
          if (normalize) setRaw(String(value));
          onBlur();
        }}
        onChange={(event) => {
          const next = event.target.value === "" ? Number.NaN : Number(event.target.value);
          const normalized = normalize && Number.isFinite(next) ? normalize(next) : next;
          expected.current = { value: normalized };
          setRaw(event.target.value);
          onValue(normalized);
        }}
      />
    </div>
  );
}
