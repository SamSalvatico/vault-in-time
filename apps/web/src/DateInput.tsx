import { useAppLanguage } from "./AppLanguage.tsx";
import { useId, useRef, useState, type InputHTMLAttributes } from "react";
import { displayDate, parseDate } from "@financial-life/domain/input";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  allowISO?: boolean;
  iso?: boolean;
};

// Keep raw text in the owner's draft; only calendar selections are formatted here.
export function DateInput({ label, value, onChange, allowISO = false, iso = false, min, max, ...props }: Props) {
  const { t: appText } = useAppLanguage();
  const id = useId();
  const calendar = useRef<HTMLInputElement>(null);
  const calendarOpen = useRef(false);
  const [fallback, setFallback] = useState(false);
  let selected = "";
  try { selected = parseDate(value, allowISO || iso); } catch { /* Invalid and partial drafts stay editable. */ }
  const openCalendar = () => {
    calendarOpen.current = true;
    if (calendar.current?.showPicker) calendar.current.showPicker();
    else {
      setFallback(true);
      requestAnimationFrame(() => calendar.current?.focus());
    }
  };
  const calendarLabel = appText("openCalendarForLabel", { label });
  const format = iso ? "YYYY-MM-DD" : "DD/MM/YYYY";
  return <span className="date-control" onKeyDownCapture={event => {
    // Escape dismisses the calendar before it can cancel the enclosing editor.
    if (event.key === "Escape" && calendarOpen.current) {
      calendarOpen.current = false;
      event.stopPropagation();
    }
  }}>
    <span className="date-input-row">
      <input {...props} aria-label={label} value={value} placeholder={props.placeholder ?? format}
        aria-describedby={[id, props["aria-describedby"]].filter(Boolean).join(" ")}
        autoComplete="off" aria-keyshortcuts="Alt+ArrowDown"
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          if (event.altKey && event.key === "ArrowDown") {
            event.preventDefault(); event.stopPropagation(); openCalendar();
          } else {
            calendarOpen.current = false;
            props.onKeyDown?.(event);
          }
        }} />
      <button type="button" className="calendar-button" tabIndex={-1} disabled={props.disabled}
        aria-label={calendarLabel} title={calendarLabel + " (Alt+Down)"} onClick={openCalendar}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 11h18" />
        </svg>
      </button>
      <input ref={calendar} type="date" className={fallback ? "date-fallback" : "date-native"}
        aria-label={fallback ? calendarLabel : undefined} aria-hidden={fallback ? undefined : true}
        tabIndex={fallback ? 0 : -1} value={selected} min={min} max={max} disabled={props.disabled}
        onKeyDown={event => event.stopPropagation()}
        onChange={event => {
          calendarOpen.current = false;
          onChange(event.target.value ? iso ? event.target.value : displayDate(event.target.value) : "");
          setFallback(false);
        }} />
    </span>
    <span id={id} className="date-format">{format}{allowISO && !iso ? appText("orYyyyMmDd") : ""}</span>
  </span>;
}
