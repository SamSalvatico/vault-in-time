import type { ReactNode } from "react";

export function RecordSection({ heading, actions, messages, editor, children }: {
  heading?: ReactNode;
  actions?: ReactNode;
  messages?: ReactNode;
  editor: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="records-surface">
      {(heading || actions) && <div className="record-heading">
        {heading}
        <div className="record-heading-actions">{actions}</div>
      </div>}
      {messages}
      <div className="records-body">
        {editor}
        <div className="records-ledger">{children}</div>
      </div>
    </div>
  );
}
