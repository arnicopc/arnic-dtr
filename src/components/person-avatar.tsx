import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

export function PersonAvatar({
  userId,
  name,
  hasPhoto = true,
  className,
}: {
  userId: string;
  name: string;
  hasPhoto?: boolean;
  className?: string;
}) {
  return (
    <Avatar className={cn("size-10", className)}>
      {hasPhoto && <AvatarImage src={`/api/users/${userId}/photo`} alt="" />}
      <AvatarFallback className="bg-accent text-sm font-semibold text-accent-foreground">
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
