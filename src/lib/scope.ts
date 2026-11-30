/** A permission scope as sent to the browser: every workplace, or a list of workplace ids. */
export type ClientScope = "all" | string[];

export const inScope = (scope: ClientScope, workplaceId: string | null | undefined) =>
  scope === "all" || (!!workplaceId && scope.includes(workplaceId));

export const isEmptyScope = (scope: ClientScope) => scope !== "all" && scope.length === 0;
