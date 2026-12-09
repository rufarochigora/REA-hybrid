export type Action =
  | 'scenario:read' | 'scenario:write' | 'scenario:run' | 'scenario:lock'
  | 'design:read' | 'design:write' | 'turbine:read' | 'turbine:write' | 'compare:run'
  | 'user:read' | 'user:write' | 'audit:read' | 'report:read' | 'fault:inject' | 'export' | 'ingest:manage';

export interface Actor { id: string; active: boolean; roleLabel: string }

/**
 * The single permission gate. EVERY active allow-listed user is an administrator with full access
 * (manage users, design parameters, scenarios, audit log). roleLabel is only a descriptive label.
 * To introduce restricted roles later, change this function only.
 */
export function can(user: Actor | undefined | null, _action: Action): boolean {
  return !!user && user.active === true;
}
