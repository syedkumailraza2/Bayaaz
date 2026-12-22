import { apiFetch } from "@/lib/session";

export type VideoSuggestion = { videoId: string; title: string; channelName: string; url: string; thumbnail?: string; duration?: string; status: "suggested" | "selected" | "verified" | "rejected" };
export type Enrichment = { _id: string; kalaam: { _id: string; title: string; category: string; tags?: string[]; referenceAudio?: unknown }; status: string; language?: string; script?: string; detectionConfidence?: number; suggestions?: Record<string, unknown>; videoSuggestions?: VideoSuggestion[] };
export type EnrichmentPage = { items: Enrichment[]; page: number; total: number; hasMore: boolean };
export const enrichmentOverview = () => apiFetch<Record<string, unknown>>("/admin/content-enrichment/overview");
export const enrichmentItems = (params: { page?: number; limit?: number; status?: string } = {}) => { const q = new URLSearchParams({ page: String(params.page ?? 1), limit: String(params.limit ?? 25) }); if (params.status) q.set("status", params.status); return apiFetch<EnrichmentPage>(`/admin/content-enrichment/items?${q}`); };
export const runEnrichment = (stage: string, ids?: string[]) => apiFetch<Record<string, unknown>>(`/admin/content-enrichment/${stage}`, { method: "POST", body: JSON.stringify({ ids }) });
export const approveEnrichment = (id: string, metadata?: Record<string, unknown>) => apiFetch<Enrichment>(`/admin/content-enrichment/${id}/approve`, { method: "PATCH", body: JSON.stringify({ metadata }) });
export const rejectEnrichment = (id: string) => apiFetch<Enrichment>(`/admin/content-enrichment/${id}/reject`, { method: "PATCH" });
export const bulkApproveEnrichment = (ids: string[], fields: Record<string, unknown>) => apiFetch<{ approved: number }>("/admin/content-enrichment/bulk-approve", { method: "POST", body: JSON.stringify({ ids, fields }) });
export const enrichmentJobs = () => apiFetch<{ jobs: Array<{ _id: string; type: string; status: string; currentStage?: string; processed: number; total: number }> }>("/admin/content-enrichment/jobs");
export type DuplicateGroup = { groupId: string; matches: Array<{ _id: string; score: number; confidence: string; classification: string; reason: string; source: { _id: string; title: string; content?: { lines: string[] }[] }; target: { _id: string; title: string; content?: { lines: string[] }[] } }>; records: Array<{ _id: string; title: string; category: string; language?: string | null; script?: string | null; content?: { lines: string[] }[] }> };
export const duplicateGroups = () => apiFetch<{ groups: DuplicateGroup[] }>("/admin/content-enrichment/duplicate-groups");
export const reviewDuplicate = (id: string, status: "confirmed" | "rejected" | "linked") => apiFetch(`/admin/content-enrichment/duplicates/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
export const mergeDuplicate = (groupId: string, primaryId: string, duplicateId: string) => apiFetch(`/admin/content-enrichment/duplicates/${groupId}/merge`, { method: "POST", body: JSON.stringify({ confirm: true, primaryId, duplicateId }) });
export const updateVideo = (enrichmentId: string, videoId: string, status: "selected" | "verified" | "rejected") => apiFetch<Enrichment>(`/admin/content-enrichment/${enrichmentId}/videos/${videoId}`, { method: "PATCH", body: JSON.stringify({ status }) });
export const addManualVideo = (enrichmentId: string, url: string) => apiFetch<Enrichment>(`/admin/content-enrichment/${enrichmentId}/videos/manual`, { method: "POST", body: JSON.stringify({ url }) });
