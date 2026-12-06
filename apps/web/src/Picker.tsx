import { useAppLanguage } from "./AppLanguage.tsx";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
export type PickerOption = {
  id: string;
  name: string;
  isin?: string | null;
  detail?: string;
};
export function Picker({
  label,
  destination,
  options,
  valueId,
  onChange,
  invalid = false,
  initialText = "",
  onQueryChange,
}: {
  label: string;
  destination: "Accounts" | "Instruments";
  options: PickerOption[];
  valueId: string;
  onChange: (id: string) => void;
  invalid?: boolean;
  initialText?: string;
  onQueryChange?: (text: string) => void;
}) {
  const { t: appText } = useAppLanguage();
  const listId = useId(),
    input = useRef<HTMLInputElement>(null);
  const selected = options.find((o) => o.id === valueId);
  const labelFor = (o: PickerOption) =>
    o.isin
      ? `${o.name} · ${o.isin}`
      : options.filter((item) => item.name === o.name).length > 1
        ? `${o.name} · ${o.id}`
        : o.name;
  const [editingText, setEditingText] = useState(false);
  const [text, setText] = useState(selected ? labelFor(selected) : initialText),
    [open, setOpen] = useState(false),
    [active, setActive] = useState(0),
    [position, setPosition] = useState({ top: 0, left: 0, width: 200 });
  useEffect(() => {
    if (selected && !editingText) setText(labelFor(selected));
  }, [valueId, selected?.name, selected?.isin, editingText]);
  useEffect(() => {
    if (!open) return;
    const update = () => {
      const r = input.current!.getBoundingClientRect();
      setPosition({
        top: r.bottom + 4,
        left: r.left,
        width: Math.max(r.width, 260),
      });
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open]);
  const query = text.toLocaleLowerCase();
  const matches = options.filter(
    (o) =>
      !text ||
      (!editingText && text === (selected ? labelFor(selected) : "")) ||
      [o.name, o.isin, o.id].some((v) =>
        v?.toLocaleLowerCase().includes(query),
      ),
  );
  const choose = (option: PickerOption) => {
    onChange(option.id);
    setEditingText(false);
    setText(labelFor(option));
    setOpen(false);
    input.current?.focus();
  };
  return (
    <>
      <input
        ref={input}
        name={
          label === "Account"
            ? "accountId"
            : label === "Instrument"
              ? "instrumentId"
              : label
        }
        aria-label={label}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          open && matches[active] ? `${listId}-${active}` : undefined
        }
        aria-invalid={invalid}
        value={text}
        autoComplete="off"
        placeholder={appText("searchValue1", { value1: label.toLowerCase() })}
        onChange={(e) => {
          setEditingText(true);
          setText(e.target.value);
          onQueryChange?.(e.target.value);
          onChange("");
          setOpen(true);
          setActive(0);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
            setActive((n) =>
              Math.max(
                0,
                Math.min(
                  matches.length - 1,
                  n + (open ? (e.key === "ArrowDown" ? 1 : -1) : 0),
                ),
              ),
            );
          }
          if (e.key === "Enter" && open) {
            e.preventDefault();
            e.stopPropagation();
            if (matches[active]) choose(matches[active]);
          }
          if (e.key === "Escape" && open) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      {open &&
        createPortal(
          <div
            id={listId}
            role="listbox"
            aria-label={appText("labelMatches", { label: label })}
            className="picker-list"
            style={{ position: "fixed", ...position }}
          >
            {matches.length ? (
              matches.map((o, i) => (
                <div
                  id={`${listId}-${i}`}
                  key={o.id}
                  role="option"
                  aria-selected={i === active}
                  className={i === active ? "selected" : ""}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    choose(o);
                  }}
                >
                  {labelFor(o)}
                  <small>
                    {o.detail ? o.detail + " · " : ""}
                    {o.id}
                  </small>
                </div>
              ))
            ) : (
              <p>{appText("noMatchCheckDestinationUnderManage", { destination: destination })}</p>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
