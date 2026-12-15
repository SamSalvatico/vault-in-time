import { useLayoutEffect, useRef, useState } from "react";

export function useRecordEditor(initialOpen = false) {
  const [isOpen, setOpen] = useState(initialOpen);
  const panelRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const origin = useRef<{ element: HTMLElement; top: number } | null>(null);
  const [focus, setFocus] = useState<{ target: "form" | "origin"; field?: string } | null>(null);

  useLayoutEffect(() => {
    if (!focus) return;
    if (focus.target === "form") {
      const input = panelRef.current?.querySelector<HTMLInputElement>(
        focus.field ? `[name="${focus.field}"]` : "input, select, textarea",
      );
      input?.focus();
      if (focus.field === "date") input?.select();
    } else {
      const saved = origin.current;
      const element = saved?.element.isConnected ? saved.element : toggleRef.current;
      element?.focus({ preventScroll: true });
      // Keep the triggering row at the same viewport position after the form collapses.
      if (element && saved?.element === element) window.scrollBy(0, element.getBoundingClientRect().top - saved.top);
    }
  }, [focus]);

  function show(trigger?: HTMLElement, field?: string) {
    const element = trigger ?? (!origin.current ? toggleRef.current : null);
    if (element) origin.current = { element, top: element.getBoundingClientRect().top };
    setOpen(true);
    setFocus({ target: "form", field });
  }

  function close(returnToAdd = false) {
    if (returnToAdd) origin.current = null;
    setOpen(false);
    setFocus({ target: "origin" });
  }

  function reveal() {
    setOpen(true);
  }

  return { isOpen, panelRef, toggleRef, show, close, reveal };
}
