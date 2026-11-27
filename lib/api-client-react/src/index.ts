import { useQuery, useMutation, type UseQueryOptions, type UseMutationOptions } from "@tanstack/react-query";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface Reservation {
  id: number;
  platform: "booking" | "airbnb" | "vrbo" | "private" | "own";
  status: "active" | "cancelled";
  guestName: string;
  bookingDate: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  grossAmount: number;
  bookingGrossAmount?: number;
  guestPaidAmount?: number;
  guestServiceFee?: number;
  taxesAmount?: number;
  irnrAmount?: number;
  platformFee: number;
  netAmount: number;
  cleaningCost: number;
  guestsCount: number;
  childrenCount: number;
  babiesCount: number;
  needsCrib: boolean;
  needsHighChair: boolean;
  needsBabyBath: boolean;
  year: number;
  month: number;
  notes?: string | null;
  createdAt?: string | null;
}

export interface CreateReservationInput {
  platform: "booking" | "airbnb" | "vrbo" | "private" | "own";
  status?: "active" | "cancelled";
  guestName: string;
  bookingDate?: string;
  checkIn: string;
  checkOut: string;
  grossAmount: number;
  bookingGrossAmount?: number;
  guestPaidAmount?: number;
  guestServiceFee?: number;
  platformFee: number;
  cleaningCost: number;
  guestsCount: number;
  childrenCount?: number;
  babiesCount?: number;
  needsCrib?: boolean;
  needsHighChair?: boolean;
  needsBabyBath?: boolean;
  notes?: string;
}

export interface Cleaning {
  id: number;
  date: string;
  cost: number;
  cleanerName?: string | null;
  reservationId?: number | null;
  paid: boolean;
  paidAt?: string | null;
  notes?: string | null;
  year: number;
  month: number;
  isCustomPrice?: boolean;
  createdAt?: string | null;
}

export interface CreateCleaningInput {
  date: string;
  cost: number;
  cleanerName?: string;
  reservationId?: number;
  notes?: string;
}

export interface YearSummary {
  year: number;
  totalGross: number;
  totalPlatformFees: number;
  totalIrnr: number;
  totalOutputVat: number;
  totalTaxes: number;
  taxBreakdown: {
    id: number | null;
    taxType: "irnr" | "output_vat";
    concept: string;
    amount: number;
  }[];
  totalNet: number;
  totalCleaningCosts: number;
  totalCleaningPaid: number;
  totalCleaningPending: number;
  reservationCount: number;
  cancelledReservationCount: number;
  byPlatform: Record<string, PlatformSummary>;
  byMonth: MonthSummary[];
}

export interface PlatformSummary {
  gross: number;
  fees: number;
  net: number;
  count: number;
}

export interface MonthSummary {
  month: number;
  gross: number;
  fees: number;
  net: number;
  cleaningCosts: number;
  reservationCount: number;
  byPlatform: Record<string, number>;
}

export interface BalanceForecast {
  month: string;
  expected: number;
  received: number;
}

// ─── API Base ─────────────────────────────────────────────────────────────────
// In local dev we keep same-origin '/api' and rely on Vite proxy.
// In production set VITE_API_BASE_URL (e.g. https://my-api.vercel.app).
const env = (import.meta as ImportMeta & { env?: { VITE_API_BASE_URL?: string } }).env;
const apiOrigin = env?.VITE_API_BASE_URL?.replace(/\/$/, "") ?? "";
const BASE = apiOrigin ? `${apiOrigin}/api` : "/api";

let authCredentials: { username: string; password: string } | null = null;
let onAuthRequired: (() => void) | null = null;

export function setAuthCredentials(credentials: { username: string; password: string } | null) {
  authCredentials = credentials;
}

export function setOnAuthRequired(callback: () => void) {
  onAuthRequired = callback;
}

function getCurrentAuthCredentials() {
  if (authCredentials) return authCredentials;
  // React context effects may not have run yet when the first query starts.
  // Read the persisted login lazily to avoid an unauthenticated startup request.
  try {
    if (typeof localStorage === "undefined") return null;
    const stored = localStorage.getItem("auth_credentials");
    if (!stored) return null;
    const parsed = JSON.parse(stored);
    if (typeof parsed?.username !== "string" || typeof parsed?.password !== "string") return null;
    authCredentials = parsed;
    return authCredentials;
  } catch {
    return null;
  }
}

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(options?.headers as Record<string, string> || {}) };
  const credentials = getCurrentAuthCredentials();

  if (credentials) {
    const encoded = btoa(`${credentials.username}:${credentials.password}`);
    headers["Authorization"] = `Basic ${encoded}`;
  }

  const res = await fetch(`${BASE}${path}`, {
    headers,
    ...options,
  });

  if (res.status === 401) {
    if (onAuthRequired) {
      onAuthRequired();
    }
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error ?? "Autenticación requerida");
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error ?? `HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as unknown as T;
  return res.json() as Promise<T>;
}

// ─── Reservations ─────────────────────────────────────────────────────────────

export const getListReservationsQueryKey = (params?: { year?: number; platform?: string }) =>
  ["reservations", params] as const;

export function useListReservations(params?: { year?: number; platform?: string }, options?: UseQueryOptions<Reservation[]>) {
  const query = new URLSearchParams();
  if (params?.year) query.set("year", String(params.year));
  if (params?.platform) query.set("platform", params.platform);
  const qs = query.toString() ? `?${query.toString()}` : "";
  return useQuery<Reservation[]>({
    queryKey: getListReservationsQueryKey(params),
    queryFn: () => apiFetch<Reservation[]>(`/reservations${qs}`),
    ...options,
  });
}

export function useCreateReservation(options?: { mutation?: UseMutationOptions<Reservation, Error, CreateReservationInput> }) {
  return useMutation<Reservation, Error, CreateReservationInput>({
    mutationFn: (data) => apiFetch<Reservation>("/reservations", { method: "POST", body: JSON.stringify(data) }),
    ...options?.mutation,
  });
}

export function useUpdateReservation(options?: { mutation?: UseMutationOptions<Reservation, Error, { id: number } & CreateReservationInput> }) {
  return useMutation<Reservation, Error, { id: number } & CreateReservationInput>({
    mutationFn: ({ id, ...data }) => apiFetch<Reservation>(`/reservations/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    ...options?.mutation,
  });
}

export function useDeleteReservation(options?: { mutation?: UseMutationOptions<void, Error, number> }) {
  return useMutation<void, Error, number>({
    mutationFn: (id) => apiFetch<void>(`/reservations/${id}`, { method: "DELETE" }),
    ...options?.mutation,
  });
}

// ─── Cleanings ────────────────────────────────────────────────────────────────

export const getListCleaningsQueryKey = (params?: { year?: number; paid?: boolean }) =>
  ["cleanings", params] as const;

export function useListCleanings(params?: { year?: number; paid?: boolean }, options?: UseQueryOptions<Cleaning[]>) {
  const query = new URLSearchParams();
  if (params?.year) query.set("year", String(params.year));
  if (params?.paid !== undefined) query.set("paid", String(params.paid));
  const qs = query.toString() ? `?${query.toString()}` : "";
  return useQuery<Cleaning[]>({
    queryKey: getListCleaningsQueryKey(params),
    queryFn: () => apiFetch<Cleaning[]>(`/cleanings${qs}`),
    ...options,
  });
}

export function useCreateCleaning(options?: { mutation?: UseMutationOptions<Cleaning, Error, CreateCleaningInput> }) {
  return useMutation<Cleaning, Error, CreateCleaningInput>({
    mutationFn: (data) => apiFetch<Cleaning>("/cleanings", { method: "POST", body: JSON.stringify(data) }),
    ...options?.mutation,
  });
}

export function useUpdateCleaning(options?: { mutation?: UseMutationOptions<Cleaning, Error, { id: number } & CreateCleaningInput> }) {
  return useMutation<Cleaning, Error, { id: number } & CreateCleaningInput>({
    mutationFn: ({ id, ...data }) => apiFetch<Cleaning>(`/cleanings/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    ...options?.mutation,
  });
}

export function useDeleteCleaning(options?: { mutation?: UseMutationOptions<void, Error, number> }) {
  return useMutation<void, Error, number>({
    mutationFn: (id) => apiFetch<void>(`/cleanings/${id}`, { method: "DELETE" }),
    ...options?.mutation,
  });
}

export function useMarkCleaningPaid(options?: { mutation?: UseMutationOptions<Cleaning, Error, number> }) {
  return useMutation<Cleaning, Error, number>({
    mutationFn: (id) => apiFetch<Cleaning>(`/cleanings/${id}/paid`, { method: "PATCH" }),
    ...options?.mutation,
  });
}

// ─── Summary ──────────────────────────────────────────────────────────────────

export const getGetYearSummaryQueryKey = (year: number, params?: { ytd?: boolean }) =>
  ["summary", year, params] as const;

export function useGetYearSummary(year: number, params?: { ytd?: boolean }, options?: UseQueryOptions<YearSummary>) {
  const query = new URLSearchParams();
  if (params?.ytd) query.set("ytd", "true");
  const qs = query.toString() ? `?${query.toString()}` : "";
  return useQuery<YearSummary>({
    queryKey: getGetYearSummaryQueryKey(year, params),
    queryFn: () => apiFetch<YearSummary>(`/summary/${year}${qs}`),
    enabled: !!year,
    ...options,
  });
}

// ─── Balance Forecast ─────────────────────────────────────────────────────────

export const getGetBalanceForecastQueryKey = (year: number) =>
  ["balance-forecast", year] as const;

export function useGetBalanceForecast(year: number, options?: UseQueryOptions<BalanceForecast[]>) {
  return useQuery<BalanceForecast[]>({
    queryKey: getGetBalanceForecastQueryKey(year),
    queryFn: () => apiFetch<BalanceForecast[]>(`/balance-forecast/${year}`),
    enabled: !!year,
    ...options,
  });
}
