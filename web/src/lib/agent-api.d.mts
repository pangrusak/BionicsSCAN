export function readCollection(
  request: Request,
  resource: string,
  listInventory: (resource: string) => Promise<unknown[]>,
  env?: NodeJS.ProcessEnv,
): Promise<Response>;
