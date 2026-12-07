import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";

type DataTableProps = ComponentPropsWithoutRef<"table"> & {
  scrollClassName?: string;
  cards?: boolean;
};

export function DataTable({ scrollClassName, className, cards, ...table }: DataTableProps) {
  const region = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);

  useEffect(() => {
    const element = region.current;
    const contents = element?.firstElementChild;
    if (!element || !contents) return;

    const observer = new ResizeObserver(() => {
      setScrollable(element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight);
    });
    observer.observe(element);
    observer.observe(contents);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={region}
      className={scrollClassName ? `table-scroll ${scrollClassName}` : "table-scroll"}
      role="region"
      aria-label={table["aria-label"]}
      aria-labelledby={table["aria-labelledby"]}
      tabIndex={scrollable ? 0 : undefined}
    >
      <table {...table} role={cards ? "table" : table.role} className={["data-table", className, cards && "record-cards"].filter(Boolean).join(" ")} />
    </div>
  );
}
