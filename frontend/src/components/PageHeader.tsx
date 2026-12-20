import type { ReactNode } from "react";

export function PageHeader({ title, highlight, description, action, heading }: { title?: string; highlight?: string; description?: string; action?: ReactNode; heading?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-col justify-between gap-5 md:flex-row md:items-end">
      <div>
        {heading ?? <h1 className="text-2xl font-semibold leading-tight text-foreground">{title} {highlight}</h1>}
        {description && <p className="mt-2 max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  );
}
