"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";
import { SubmitButton } from "@/components/feedback";
import { authClient } from "@/lib/auth-client";
import { reloadTo } from "@/lib/safe-next";

export function SignOut() {
  const [pending, setPending] = useState(false);
  return (
    <SubmitButton
      variant="outline"
      size="lg"
      pending={pending}
      onClick={async () => {
        setPending(true);
        await authClient.signOut();
        reloadTo("/sign-in");
      }}
    >
      <LogOut /> Sign out
    </SubmitButton>
  );
}
