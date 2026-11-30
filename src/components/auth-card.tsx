import { BrandMark } from "@/components/shell/mobile-shell";

export function AuthCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-start justify-center bg-gradient-to-b from-accent/60 to-background px-4 pt-16 pb-10 sm:items-center sm:pt-0">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center">
          <BrandMark className="text-lg" />
        </div>
        <div className="rounded-2xl border bg-card p-6 shadow-sm">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </main>
  );
}
