/** Installation evidence from successful reads, never a user permission. */
export type RepositoryAccess = 'installed' | 'unconfirmed' | 'unknown'
export type ReadEvidence = { readonly repositoryAccess?: RepositoryAccess }
export function repositoryAccess(response: Response): RepositoryAccess {
  const value = response.headers.get('X-LabourChain-Repository-Access')
  return value === 'installed' || value === 'unconfirmed' ? value : 'unknown'
}
/** Keep the existing business data/array shape; evidence is supplied by the service port. */
export function withRepositoryAccess<T extends object>(value: T, access: RepositoryAccess): T & ReadEvidence {
  return Object.defineProperty(value, 'repositoryAccess', { value: access, enumerable: false })
}
export function mergeRepositoryAccess(...values: (RepositoryAccess | undefined)[]): RepositoryAccess {
  if (values.includes('unconfirmed')) return 'unconfirmed'
  return values.length > 0 && values.every(value => value === 'installed') ? 'installed' : 'unknown'
}
