import type { ReactNode } from "react";

type PageHeaderProps = { title: string; badge?: ReactNode; text?: ReactNode; actions?: ReactNode };

export function PageHeader({ title, badge, text, actions }: PageHeaderProps) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold break-words">{title}</h1>
          {badge}
        </div>
        {text && <p className="mt-1 text-muted-foreground">{text}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
