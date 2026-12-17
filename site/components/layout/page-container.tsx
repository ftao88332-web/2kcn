import type { ReactNode } from "react";

/** 全站唯一页面容器：统一最大宽度、左右留白、区块间距。 */
export function PageContainer({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`sk-container py-5 sm:py-6 ${className}`}>{children}</div>;
}

/** 页面标题区：标题 + 说明 + 右侧操作，全站同一套字号与间距。 */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  meta,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1 basis-full sm:basis-0">
        {eyebrow && <p className="sk-eyebrow mb-1.5">{eyebrow}</p>}
        <h1 className="text-xl font-black leading-tight text-ink sm:text-2xl">{title}</h1>
        {description && <p className="mt-1.5 text-xs leading-5 text-muted sm:text-[13px]">{description}</p>}
        {meta && <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">{meta}</div>}
      </div>
      {actions && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{actions}</div>}
    </header>
  );
}

/** 页面内的模块卡片（带标题栏）。 */
export function Section({
  id,
  title,
  en,
  extra,
  actions,
  children,
  className = "",
  bodyClassName = "",
}: {
  id?: string;
  title?: ReactNode;
  en?: string;
  extra?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      id={id}
      style={id ? { scrollMarginTop: 118 } : undefined}
      className={`sk-panel overflow-hidden ${className}`}
    >
      {(title || actions) && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-court-600/70 px-4 pb-2.5 pt-3.5 sm:px-5">
          {title && <h2 className="sk-section-title">{title}</h2>}
          {en && <span className="text-[10px] uppercase tracking-widest text-slate-500">{en}</span>}
          {extra && <span className="text-[11px] text-muted">{extra}</span>}
          {actions && <div className="ml-auto flex flex-wrap items-center gap-1.5">{actions}</div>}
        </div>
      )}
      <div className={`px-4 pb-4 pt-3 sm:px-5 sm:pb-5 ${bodyClassName}`}>{children}</div>
    </section>
  );
}
