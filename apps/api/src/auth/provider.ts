/**
 * Sign-in is pluggable. Exactly ONE provider is active (EmailCodeProvider).
 * To add Google Sign-In (OIDC) implement this interface, verify the ID token's `email_verified`, and return the
 * allow-listed user id. Routes and sessions do not change.
 */
export interface AuthProvider {
  readonly name: string;
  /** Start a sign-in for this email. Must behave identically (and not reveal) whether or not the email is allow-listed. */
  begin(email: string, ip: string): Promise<void>;
  /** Check proof (e.g. the one-time code). Returns the user id or null. */
  complete(email: string, proof: string): Promise<string | null>;
}
