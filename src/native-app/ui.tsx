import type { ReactNode } from "react";
import { ArrowLeft, ImageOff, RotateCw } from "lucide-react";

export function AppHeader({ title, back }: { title: string; back?: string }) {
  return (
    <header className="page-header">
      {back && (
        <a className="icon-button" href={back} aria-label="Go back">
          <ArrowLeft size={23} />
        </a>
      )}
      <h1>{title}</h1>
    </header>
  );
}

export function Notice({
  title,
  children,
  retry,
}: {
  title: string;
  children?: ReactNode;
  retry?: () => void;
}) {
  return (
    <section className="notice" aria-live="polite">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {retry && (
        <button className="button secondary" onClick={retry}>
          <RotateCw size={16} /> Try again
        </button>
      )}
    </section>
  );
}

export function Photo({ url, className = "" }: { url?: string | null; className?: string }) {
  return (
    <div className={`photo ${className}`}>
      <ImageOff size={22} aria-hidden="true" />
      {url?.startsWith("https://") && (
        <img
          src={url}
          alt=""
          loading="lazy"
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
      )}
    </div>
  );
}
