"use client";

import { useEffect, useState } from "react";

import { hhmm, parseClockInput } from "@/lib/booking-check";

/**
 * 24-hour time field ("14:05"). The browser's time input follows the device locale and often
 * shows AM/PM; staff hours are always 24-hour. Reports "HH:MM" once the typed text is a time.
 */
export function ClockInput({ value, onChange, className, disabled, required, min, id, ...rest }: {
  value: string;
  onChange: (event: { target: { value: string } }) => void;
  className?: string;
  disabled?: boolean;
  required?: boolean;
  min?: string;
  id?: string;
  "aria-label"?: string;
  name?: string;
}) {
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setText(value); }, [focused, value]);
  const normalized = (raw: string) => {
    const minutes = parseClockInput(raw);
    return minutes === null || minutes >= 1440 ? null : hhmm(minutes);
  };
  const invalid = Boolean(text) && normalized(text) === null;
  return (
    <input
      {...rest}
      aria-invalid={invalid || undefined}
      autoComplete="off"
      className={className}
      data-min={min}
      disabled={disabled}
      id={id}
      inputMode="numeric"
      maxLength={5}
      onBlur={() => {
        setFocused(false);
        const next = normalized(text);
        if (next) { setText(next); if (next !== value) onChange({ target: { value: next } }); }
      }}
      onChange={(event) => {
        setText(event.target.value);
        // Commit as soon as a full hh:mm is typed so Save sees it without a blur.
        if (/^\d{1,2}[:.]\d{2}$/.test(event.target.value.trim())) {
          const next = normalized(event.target.value);
          if (next) onChange({ target: { value: next } });
        }
      }}
      onFocus={() => setFocused(true)}
      placeholder="hh:mm"
      required={required}
      type="text"
      value={text}
    />
  );
}
