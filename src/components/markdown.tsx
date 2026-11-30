import { Fragment } from "react";

function inline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((p, i) =>
    p.startsWith("**") && p.endsWith("**") ? (
      <strong key={i}>{p.slice(2, -2)}</strong>
    ) : (
      <Fragment key={i}>{p}</Fragment>
    ),
  );
}

/** Minimal Markdown (headings, bullet lists, bold, paragraphs) for admin-authored notices. Renders text only, never HTML. */
export function Markdown({ source }: { source: string }) {
  const blocks = source.trim().split(/\n{2,}/);
  return (
    <div className="grid gap-3 text-sm leading-relaxed">
      {blocks.map((block, i) => {
        const lines = block.split("\n");
        if (lines.every((l) => l.startsWith("- "))) {
          return (
            <ul key={i} className="grid list-disc gap-1 pl-5">
              {lines.map((l, j) => (
                <li key={j}>{inline(l.slice(2))}</li>
              ))}
            </ul>
          );
        }
        if (block.startsWith("## "))
          return (
            <h3 key={i} className="pt-2 text-base font-semibold">
              {inline(block.slice(3))}
            </h3>
          );
        if (block.startsWith("# "))
          return (
            <h2 key={i} className="text-lg font-semibold">
              {inline(block.slice(2))}
            </h2>
          );
        return <p key={i}>{inline(block)}</p>;
      })}
    </div>
  );
}
