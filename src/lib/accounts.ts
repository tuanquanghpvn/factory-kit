// Who decides (ALLOWED_AUTHORS), and which accounts are the factory itself: the one that gh is signed in
// as, and FACTORY_ACCOUNT, which never decides.
import { config, words } from './config.ts';
import { me } from './github.ts';
import { die } from './io.ts';

/** The account that gh is signed in as; asked once. */
let account: string | null = null;
export const signedIn = (): string => (account ??= me());
export const setSignedIn = (login: string): void => { account = login; };

/** GitHub does not tell upper from lower case in a login. */
export const isFactoryAccount = (login: string): boolean =>
  config.FACTORY_ACCOUNT !== '' && login.toLowerCase() === config.FACTORY_ACCOUNT.toLowerCase();
/** The people who decide. FACTORY_ACCOUNT is never one of them, also when ALLOWED_AUTHORS names it. */
export const allowedAuthors = (): string[] => words(config.ALLOWED_AUTHORS).filter((login) => !isFactoryAccount(login));
export const allowed = (login: string): boolean => allowedAuthors().includes(login);
/** What this account writes with a factory marker is the factory's. */
export const writesForFactory = (login: string): boolean => login !== '' && (isFactoryAccount(login) || login === signedIn());

/** For a command that acts on what people decided: asks who gh is signed in as, and without
 *  ALLOWED_AUTHORS that account decides, unless it is the factory's own. */
export function knowAccounts(): string {
  const login = signedIn();
  config.ALLOWED_AUTHORS ||= login;
  if (config.FACTORY_ACCOUNT && !allowedAuthors().length) {
    die(`FACTORY_ACCOUNT is '${config.FACTORY_ACCOUNT}', and ALLOWED_AUTHORS names nobody else: write the GitHub logins of the people who decide in ALLOWED_AUTHORS, in the hub's config.conf`);
  }
  return login;
}
