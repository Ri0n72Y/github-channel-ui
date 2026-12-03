/** Public Topic source metadata required by the cross-runtime paging helpers. */
export type TopicCandidate = { full_name: string; html_url: string }
export type TopicCandidatesMeta = {
  repository: { full_name: string };
  config: { whitelist: boolean } | null;
  allowedRepositories: readonly string[]
}
export type TopicCandidatePage<T extends TopicCandidate> = {
  page: number; perPage: number; hasNext: boolean; windowExhausted: boolean;
  items: readonly T[]
}
export type TopicCandidateSummary<T extends TopicCandidate> = {
  items: T[]; ended: boolean; windowExhausted: boolean
}

export function validTopicRepository(owner: unknown, repo: unknown): boolean
export function validTopicSlug(value: unknown): boolean
export function safeTopicCoverUrl(value: unknown): string | null

/** @summary Report the exact validated scalar shape for each YAML document kind. */
export function parseTopicYaml(source: unknown, kind: 'project'): { repository: string }
export function parseTopicYaml(source: unknown, kind?: 'config'): {
  topic: string; whitelist: boolean; cover?: string; fullDescription?: boolean
}
export function parseTopicYaml(source: unknown, kind: 'config' | 'project'):
  { repository: string } | { topic: string; whitelist: boolean; cover?: string; fullDescription?: boolean }

export function readmeFields(readme: string): {
  title: string; description: string; email: string; datetime: string
}

/** @summary Preserve full caller repository records while applying the whitelist. */
export function accumulateTopicProjects<T extends TopicCandidate>(
  meta: TopicCandidatesMeta,
  pages: Array<Pick<TopicCandidatePage<T>, 'hasNext' | 'windowExhausted' | 'items'>>,
  minimum?: number
): TopicCandidateSummary<T>

export function topicTargetKey(owner: string, repo: string): string

/** @summary Return the original repository type after bounded, abortable pagination. */
export function loadTopicProjectCandidates<T extends TopicCandidate>(
  meta: TopicCandidatesMeta,
  getPage: (page: number) => Promise<TopicCandidatePage<T>>,
  signal?: AbortSignal,
  minimum?: number
): Promise<TopicCandidateSummary<T> & { pagesRead: number }>

export type TopicInstalledMeta = Omit<TopicCandidatesMeta, 'repository'> & {
  repository: { full_name: string } | null
}
export interface TopicInstalledCursor { readonly page:number; readonly offset:number }
export interface TopicInstalledCandidate extends TopicCandidate {
  readonly id:number
}
export interface TopicInstalledPage<T extends TopicInstalledCandidate> {
  readonly page:number; readonly offset:number; readonly perPage:number
  readonly hasNext:boolean; readonly nextPage:number|null; readonly nextOffset:number|null
  readonly windowExhausted:boolean; readonly items:readonly T[]
}
export function loadInstalledTopicBatch<T extends TopicInstalledCandidate>(
  meta: TopicInstalledMeta,
  getPage:(page:number,offset:number)=>Promise<TopicInstalledPage<T>>,
  signal?:AbortSignal,cursor?:TopicInstalledCursor,existingIds?:readonly number[],
  minimum?:number
):Promise<{items:T[];cursor:TopicInstalledCursor|null;ended:boolean;
  windowExhausted:boolean;slicesRead:number}>
