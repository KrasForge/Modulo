import type { Sourced } from './hwApi';

/** Why the repository was not read. Nothing when it was. */
export const sourceNote = (one: Sourced): string | null => (one.source_problem === null ? null : one.source_problem === 'no_repository' ? 'The system names no repository, so only uploaded files count.'
  : one.source_problem === 'enclave_stays_inside' ? 'In this enclave, only uploaded files count. The server asks nobody outside.' : 'The repository could not be read right now, so only uploaded files count.');
