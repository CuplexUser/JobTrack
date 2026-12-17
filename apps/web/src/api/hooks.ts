/**
 * React Query bindings.
 *
 * The invalidation lists are the interesting part: writing an application changes the
 * period counts, the dashboard and the company stats too, so every mutation names
 * everything it can affect. Getting that wrong shows up as a sidebar count that disagrees
 * with the table — exactly the kind of quiet inconsistency this app is meant to avoid.
 */

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type { BackupConfigPatch, CoverLetterTarget, JobApplicationDetail, KnownLocationChange } from '@jobtrack/shared';
import { api } from './index.js';

export const keys = {
  applications: (filter: unknown) => ['applications', filter] as const,
  application: (id: string) => ['application', id] as const,
  periods: (archived: boolean) => ['periods', archived] as const,
  // Under `applications`, so every application write already refreshes the suggestions.
  applicationLocations: () => ['applications', 'locations'] as const,
  companies: (params: unknown) => ['companies', params] as const,
  company: (id: string) => ['company', id] as const,
  companySuggest: (q: string) => ['company-suggest', q] as const,
  tags: () => ['tags'] as const,
  notes: (params: unknown) => ['notes', params] as const,
  dashboard: () => ['dashboard'] as const,
  // Under `dashboard`, so everything that refreshes the dashboard refreshes these too.
  statistics: (params: unknown) => ['dashboard', 'statistics', params] as const,
  duplicates: (params: unknown) => ['duplicates', params] as const,
  duplicateGroups: () => ['duplicates', 'groups'] as const,
  search: (q: string) => ['search', q] as const,
  openings: (params: unknown) => ['openings', params] as const,
  contacts: (params: unknown) => ['contacts', params] as const,
  profile: () => ['profile'] as const,
  rules: () => ['rules'] as const,
  autoBackup: () => ['auto-backup'] as const,
  autoBackupFiles: () => ['auto-backup', 'files'] as const,
  fitWeights: () => ['fit-weights'] as const,
  jobSources: () => ['job-sources'] as const,
  knownLocations: () => ['known-locations'] as const,
  language: () => ['language'] as const,
  exportProfile: () => ['export-profile'] as const,
  autoGhostPreview: () => ['rules', 'auto-ghost'] as const,
  contact: (id: string) => ['contact', id] as const,
  linkedContacts: (targetType: string, targetId: string) => ['contacts', 'linked', targetType, targetId] as const,
  opening: (id: string) => ['opening', id] as const,
  coverLetter: (targetType: string, id: string) => ['cover-letter', targetType, id] as const,
  dbTargets: () => ['db-targets'] as const,
  dataStatus: () => ['data-status'] as const,
  meta: () => ['meta'] as const,
};

/** Everything an application write can invalidate. */
function invalidateApplicationScope(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: ['applications'] });
  void client.invalidateQueries({ queryKey: ['application'] });
  void client.invalidateQueries({ queryKey: ['periods'] });
  void client.invalidateQueries({ queryKey: ['dashboard'] });
  void client.invalidateQueries({ queryKey: ['companies'] });
  void client.invalidateQueries({ queryKey: ['company'] });
  void client.invalidateQueries({ queryKey: ['tags'] });
  void client.invalidateQueries({ queryKey: ['duplicates'] });
  void client.invalidateQueries({ queryKey: ['search'] });
}

export function useApplications(filter: Record<string, unknown>) {
  return useQuery({
    queryKey: keys.applications(filter),
    queryFn: () => api.listApplications(filter),
    placeholderData: (previous) => previous, // keep the table steady while filters change
  });
}

/**
 * The applications table, paged with "Load more".
 *
 * Infinite rather than plain: every page fetched so far stays in `data.pages`, so the
 * button appends to the table instead of replacing what is already on screen. The cursor
 * is therefore page state, not filter state — it never appears in the query key, which is
 * what lets a filter change start again from the first page.
 */
export function useApplicationsInfinite(filter: Record<string, unknown>) {
  return useInfiniteQuery({
    queryKey: keys.applications(filter),
    queryFn: ({ pageParam }) =>
      api.listApplications(pageParam ? { ...filter, cursor: pageParam } : filter),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.cursor : null),
    placeholderData: (previous) => previous, // keep the table steady while filters change
  });
}

export function useApplication(id: string | undefined) {
  return useQuery({
    queryKey: keys.application(id ?? ''),
    queryFn: () => api.getApplication(id!),
    enabled: Boolean(id),
  });
}

/** The year/month tree for either the active applications or the archived ones. */
export function usePeriods(archived = false) {
  return useQuery({ queryKey: keys.periods(archived), queryFn: () => api.periods(archived) });
}

/** How many applications are archived, for the list's Active/Archived switch. */
export function useArchivedApplicationCount() {
  return useQuery({
    queryKey: keys.applications({ archived: 'true', limit: 1 }),
    queryFn: () => api.listApplications({ archived: 'true', limit: 1 }),
    select: (data) => data.total,
  });
}

export function useApplicationLocations() {
  return useQuery({
    queryKey: keys.applicationLocations(),
    queryFn: () => api.applicationLocations(),
  });
}

export function useDashboard() {
  return useQuery({ queryKey: keys.dashboard(), queryFn: () => api.dashboard() });
}

export function useStatistics(params: Record<string, unknown>) {
  return useQuery({
    queryKey: keys.statistics(params),
    queryFn: () => api.statistics(params),
    // Keep the last range on screen while the next one loads, instead of flashing a skeleton.
    placeholderData: (previous) => previous,
  });
}

export function useTags() {
  return useQuery({ queryKey: keys.tags(), queryFn: () => api.listTags() });
}

export function useCompanies(params: Record<string, unknown> = {}) {
  return useQuery({
    queryKey: keys.companies(params),
    queryFn: () => api.listCompanies(params),
  });
}

export function useCompany(id: string | undefined) {
  return useQuery({
    queryKey: keys.company(id ?? ''),
    queryFn: () => api.getCompany(id!),
    enabled: Boolean(id),
  });
}

export function useNotes(params: Record<string, unknown> = {}) {
  return useQuery({ queryKey: keys.notes(params), queryFn: () => api.listNotes(params) });
}

/**
 * The Notes page's list, a page at a time with Load more. Its key sits under `notes` like
 * the whole lists, so a note saved or deleted anywhere refreshes it too, but apart from
 * them: one cache entry cannot hold both a list and pages.
 */
export function useNotePages(params: Record<string, unknown>) {
  return useInfiniteQuery({
    queryKey: ['notes', 'pages', params] as const,
    queryFn: ({ pageParam }) => api.pageNotes(pageParam ? { ...params, cursor: pageParam } : params),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.cursor : null),
    placeholderData: (previous) => previous, // keep the list steady while the search changes
  });
}

/**
 * The live duplicate check.
 *
 * Runs only once there is a company to look up — a title alone cannot be a duplicate of
 * anything, since the check is always scoped to one employer. The debounce lives in the
 * component so the delay is visible where the typing happens.
 */
export function useDuplicateCheck(params: {
  company: string;
  title?: string;
  excludeId?: string;
  enabled?: boolean;
}) {
  const { enabled = true, ...query } = params;
  return useQuery({
    queryKey: keys.duplicates(query),
    queryFn: () => api.checkDuplicates(query),
    enabled: enabled && query.company.trim().length > 1,
    staleTime: 5_000,
  });
}

/** The whole-database sweep behind the duplicates page. */
export function useDuplicateGroups() {
  return useQuery({
    queryKey: keys.duplicateGroups(),
    queryFn: () => api.duplicateGroups(),
  });
}

export function useCompanySuggestions(q: string) {
  return useQuery({
    queryKey: keys.companySuggest(q),
    queryFn: () => api.suggestCompanies(q),
    enabled: q.trim().length > 0,
    staleTime: 30_000,
  });
}

export function useCreateApplication() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => api.createApplication(body),
    onSuccess: () => invalidateApplicationScope(client),
  });
}

export function useUpdateApplication() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) => api.updateApplication(id, body),
    onSuccess: (updated, { id }) => {
      // Shown at once, so leaving the editor does not flash the old values. The history and
      // the notes are not in the reply and come with the refetch.
      client.setQueryData<JobApplicationDetail>(keys.application(id), (old) => (old ? { ...old, ...updated } : old));
      invalidateApplicationScope(client);
    },
  });
}

export function useChangeStatus() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) => api.changeStatus(id, body),
    onSuccess: () => invalidateApplicationScope(client),
  });
}

export function useDeleteApplication() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteApplication(id),
    onSuccess: () => invalidateApplicationScope(client),
  });
}

/** Removing the repeats the duplicates page found — one call, one invalidation. */
export function useDeleteApplications() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => api.deleteApplications(ids),
    onSuccess: () => invalidateApplicationScope(client),
  });
}

export function useUpdateCompany() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) => api.updateCompany(id, body),
    onSuccess: () => invalidateApplicationScope(client),
  });
}

export function useSaveNote() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: unknown }) =>
      id ? api.updateNote(id, body) : api.createNote(body),
    onSuccess: (saved) => {
      client.setQueriesData<JobApplicationDetail>({ queryKey: ['application'] }, (old) =>
        old ? { ...old, notes: old.notes.map((note) => (note.id === saved.id ? saved : note)) } : old,
      );
      void client.invalidateQueries({ queryKey: ['notes'] });
      void client.invalidateQueries({ queryKey: ['application'] });
      void client.invalidateQueries({ queryKey: ['search'] });
    },
  });
}

export function useDeleteNote() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteNote(id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['notes'] });
      void client.invalidateQueries({ queryKey: ['application'] });
    },
  });
}

export function useOpenings(params: Record<string, unknown> = {}) {
  // Refetched on focus like `useOpening`, so letters written over MCP show up in the list.
  return useQuery({
    queryKey: keys.openings(params),
    queryFn: () => api.listOpenings(params),
    refetchOnWindowFocus: true,
  });
}

/**
 * One opening, for its detail page. Refetched when the window regains focus (the app turns
 * that off by default): cover letters are written over MCP by another process, and coming
 * back from Claude Desktop should show them without a reload.
 */
export function useOpening(id: string | undefined) {
  return useQuery({
    queryKey: keys.opening(id ?? ''),
    queryFn: () => api.getOpening(id!),
    enabled: Boolean(id),
    refetchOnWindowFocus: true,
  });
}

/** The cover letter of an opening or an application; refetched on focus for the same reason as `useOpening`. */
export function useCoverLetter(targetType: CoverLetterTarget, id: string | undefined) {
  return useQuery({
    queryKey: keys.coverLetter(targetType, id ?? ''),
    queryFn: async () => (await api.getCoverLetter(targetType, id!)).coverLetter,
    enabled: Boolean(id),
    refetchOnWindowFocus: true,
  });
}

/** Saving or removing a letter changes the openings list's "has a letter" mark too. */
function invalidateCoverLetter(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: ['cover-letter'] });
  void client.invalidateQueries({ queryKey: ['openings'] });
}

export function useSaveCoverLetter() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ targetType, id, body }: { targetType: CoverLetterTarget; id: string; body: string }) =>
      api.saveCoverLetter(targetType, id, body),
    onSuccess: ({ coverLetter }, { targetType, id }) => {
      // Shown at once, so leaving the editor does not flash the old text.
      client.setQueryData(keys.coverLetter(targetType, id), coverLetter);
      invalidateCoverLetter(client);
    },
  });
}

export function useDeleteCoverLetter() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ targetType, id }: { targetType: CoverLetterTarget; id: string }) =>
      api.deleteCoverLetter(targetType, id),
    onSuccess: () => invalidateCoverLetter(client),
  });
}

function invalidateOpenings(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: ['openings'] });
  void client.invalidateQueries({ queryKey: ['opening'] });
  // Converting or deleting an opening moves or removes its cover letter.
  void client.invalidateQueries({ queryKey: ['cover-letter'] });
  // Statistics count openings saved and converted.
  void client.invalidateQueries({ queryKey: ['dashboard', 'statistics'] });
}

export function useCreateOpening() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => api.createOpening(body),
    onSuccess: () => invalidateOpenings(client),
  });
}

export function useUpdateOpening() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) => api.updateOpening(id, body),
    onSuccess: (opening, { id }) => {
      client.setQueryData(keys.opening(id), opening);
      invalidateOpenings(client);
    },
  });
}

export function useCheckDeadlines() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.checkDeadlines(),
    onSuccess: () => invalidateOpenings(client),
  });
}

export function useDeleteOpening() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteOpening(id),
    onSuccess: () => invalidateOpenings(client),
  });
}

/** Converting an opening also creates an application, so it invalidates both scopes. */
export function useConvertOpening() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) => api.convertOpening(id, body),
    onSuccess: () => {
      invalidateOpenings(client);
      void client.invalidateQueries({ queryKey: ['applications'] });
      void client.invalidateQueries({ queryKey: ['application'] });
      void client.invalidateQueries({ queryKey: ['periods'] });
      void client.invalidateQueries({ queryKey: ['dashboard'] });
      void client.invalidateQueries({ queryKey: ['companies'] });
      void client.invalidateQueries({ queryKey: ['search'] });
    },
  });
}

export function useDbTargets() {
  return useQuery({ queryKey: keys.dbTargets(), queryFn: () => api.getDbTargets() });
}

/**
 * No cache to invalidate on success — a successful switch means the server is about to exit,
 * so the caller's job is to poll `/api/db/targets` until it answers again and reload.
 */
export function useSwitchDb() {
  return useMutation({ mutationFn: (target: string) => api.switchDb(target) });
}

export function useDataStatus() {
  return useQuery({ queryKey: keys.dataStatus(), queryFn: () => api.getDataStatus() });
}

/** Clearing (or seeding) touches every table, so every cached query is invalidated, not just a scoped list. */
export function useClearDatabase() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.clearDatabase(),
    onSuccess: () => void client.invalidateQueries(),
  });
}

export function useSeedDatabase() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.seedDatabase(),
    onSuccess: () => void client.invalidateQueries(),
  });
}

/**
 * Version and driver are fixed for the life of the server process, so this never needs
 * refetching — and when a database switch restarts that process, the page reloads anyway.
 */
export function useMeta() {
  return useQuery({ queryKey: keys.meta(), queryFn: () => api.getMeta(), staleTime: Infinity });
}

export function useContacts(params: Record<string, unknown> = {}) {
  return useQuery({
    queryKey: keys.contacts(params),
    queryFn: () => api.listContacts(params),
    placeholderData: (previous) => previous, // keep the table steady while filters change
  });
}

export function useContact(id: string | undefined) {
  return useQuery({
    queryKey: keys.contact(id ?? ''),
    queryFn: () => api.getContact(id!),
    enabled: Boolean(id),
  });
}

/** People everywhere they appear: the people pages, the dashboard, and duplicate checks. */
function invalidatePeople(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: ['contacts'] });
  void client.invalidateQueries({ queryKey: ['contact'] });
  void client.invalidateQueries({ queryKey: ['dashboard'] });
  void client.invalidateQueries({ queryKey: ['duplicates'] });
  void client.invalidateQueries({ queryKey: ['search'] });
}

export function useLinkedContacts(targetType: 'application' | 'opening', targetId: string | undefined) {
  return useQuery({
    queryKey: keys.linkedContacts(targetType, targetId ?? ''),
    queryFn: () => api.linkedContacts(targetType, targetId!),
    enabled: Boolean(targetId),
  });
}

export function useSaveContact() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: unknown }) =>
      id ? api.updateContact(id, body) : api.createContact(body),
    onSuccess: () => invalidatePeople(client),
  });
}

export function useDeleteContact() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteContact(id),
    onSuccess: () => invalidatePeople(client),
  });
}

export function useLogInteraction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ contactId, body }: { contactId: string; body: unknown }) => api.logInteraction(contactId, body),
    onSuccess: () => invalidatePeople(client),
  });
}

export function useDeleteInteraction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteInteraction(id),
    onSuccess: () => invalidatePeople(client),
  });
}

export function useLinkContact() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ contactId, body }: { contactId: string; body: unknown }) => api.linkContact(contactId, body),
    onSuccess: () => invalidatePeople(client),
  });
}

export function useUnlinkContact() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (linkId: string) => api.unlinkContact(linkId),
    onSuccess: () => invalidatePeople(client),
  });
}

export function useProfile() {
  return useQuery({ queryKey: keys.profile(), queryFn: () => api.getProfile() });
}

/** A new profile changes every opening's fit, so the openings are refetched too. */
export function useSaveProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => api.updateProfile(body),
    onSuccess: (profile) => {
      client.setQueryData(keys.profile(), profile);
      void client.invalidateQueries({ queryKey: ['openings'] });
      // Places typed into a level on save join the known list.
      void client.invalidateQueries({ queryKey: keys.knownLocations() });
    },
  });
}

/** Places offered when typing a location into the profile. */
export function useKnownLocations() {
  return useQuery({ queryKey: keys.knownLocations(), queryFn: () => api.getKnownLocations() });
}

export function useAddKnownLocation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (place: string) => api.addKnownLocation(place),
    onSuccess: (known) => client.setQueryData(keys.knownLocations(), known),
  });
}

/** A rename or removal also reaches into the profile's levels, and so into every fit. */
function useKnownLocationChange<T>(mutationFn: (input: T) => Promise<KnownLocationChange>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: ({ known, profile }) => {
      client.setQueryData(keys.knownLocations(), known);
      client.setQueryData(keys.profile(), profile);
      void client.invalidateQueries({ queryKey: ['openings'] });
    },
  });
}

export function useRenameKnownLocation() {
  return useKnownLocationChange(({ from, to }: { from: string; to: string }) => api.renameKnownLocation(from, to));
}

export function useRemoveKnownLocation() {
  return useKnownLocationChange((place: string) => api.removeKnownLocation(place));
}

export function useRules() {
  return useQuery({ queryKey: keys.rules(), queryFn: () => api.getRules() });
}

export function useSaveRules() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => api.updateRules(body),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['rules'] }),
  });
}

/** Refreshed every minute while shown, so the last and next run times stay current. */
export function useAutoBackup(enabled = true) {
  return useQuery({ queryKey: keys.autoBackup(), queryFn: () => api.getAutoBackup(), enabled, refetchInterval: 60_000 });
}

export function useSaveAutoBackup() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: BackupConfigPatch) => api.updateAutoBackup(patch),
    onSuccess: (status) => {
      client.setQueryData(keys.autoBackup(), status);
      void client.invalidateQueries({ queryKey: keys.autoBackupFiles() });
    },
  });
}

export function useSetBackupPassphrase() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (passphrase: string | null) => api.setBackupPassphrase(passphrase),
    onSuccess: (status) => client.setQueryData(keys.autoBackup(), status),
  });
}

export function useRunAutoBackup() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.runAutoBackup(),
    // A failed run is recorded too, so the status refreshes either way.
    onSettled: () => void client.invalidateQueries({ queryKey: ['auto-backup'] }),
  });
}

export function useAutoBackupFiles(enabled: boolean) {
  return useQuery({ queryKey: keys.autoBackupFiles(), queryFn: () => api.listAutoBackups(), enabled, retry: false });
}

export function useFitWeights() {
  return useQuery({ queryKey: keys.fitWeights(), queryFn: () => api.getFitWeights() });
}

/** New weights reshape every saved opening's score, so the openings are refetched too. */
export function useSaveFitWeights() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => api.updateFitWeights(body),
    onSuccess: (weights) => {
      client.setQueryData(keys.fitWeights(), weights);
      void client.invalidateQueries({ queryKey: ['openings'] });
    },
  });
}

/** The job platforms and APIs the user searches, each list best first. */
export function useJobSources() {
  return useQuery({ queryKey: keys.jobSources(), queryFn: () => api.getJobSources() });
}

export function useSaveJobSources() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => api.updateJobSources(body),
    onSuccess: (sources) => client.setQueryData(keys.jobSources(), sources),
  });
}

/** The language shared with the Windows tray app; `code` is null until either app has set one. */
export function useLanguage() {
  return useQuery({ queryKey: keys.language(), queryFn: () => api.getLanguage() });
}

export function useSaveLanguage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => api.updateLanguage(body),
    onSuccess: (language) => client.setQueryData(keys.language(), language),
  });
}

/** How the Applications page exports; the default profile until one is saved. */
export function useExportProfile() {
  return useQuery({ queryKey: keys.exportProfile(), queryFn: () => api.getExportProfile() });
}

export function useSaveExportProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => api.updateExportProfile(body),
    onSuccess: (profile) => client.setQueryData(keys.exportProfile(), profile),
  });
}

/** What the auto-ghost rule would change now. Only fetched while the rule is switched on. */
export function useAutoGhostPreview(enabled: boolean) {
  return useQuery({ queryKey: keys.autoGhostPreview(), queryFn: () => api.previewAutoGhost(), enabled });
}

export function useRunAutoGhost() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.runAutoGhost(),
    onSuccess: () => {
      invalidateApplicationScope(client);
      void client.invalidateQueries({ queryKey: ['rules'] });
    },
  });
}
