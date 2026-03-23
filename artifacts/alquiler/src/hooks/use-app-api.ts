import { useQueryClient } from "@tanstack/react-query";
import { 
  useListReservations, useCreateReservation, useUpdateReservation, useDeleteReservation,
  useListCleanings, useCreateCleaning, useUpdateCleaning, useDeleteCleaning, useMarkCleaningPaid,
  useGetYearSummary, useGetBalanceForecast,
  getListReservationsQueryKey, getListCleaningsQueryKey, getGetYearSummaryQueryKey
} from "@workspace/api-client-react";

export function useReservations(year?: number) {
  return useListReservations({ year });
}

export function useCreateAppReservation() {
  const queryClient = useQueryClient();
  return useCreateReservation({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListReservationsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(new Date().getFullYear()) });
      }
    }
  });
}

export function useUpdateAppReservation() {
  const queryClient = useQueryClient();
  return useUpdateReservation({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListReservationsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(new Date().getFullYear()) });
      }
    }
  });
}

export function useDeleteAppReservation() {
  const queryClient = useQueryClient();
  return useDeleteReservation({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListReservationsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(new Date().getFullYear()) });
      }
    }
  });
}

export function useCleanings(year?: number, paid?: boolean) {
  return useListCleanings({ year, paid });
}

export function useCreateAppCleaning() {
  const queryClient = useQueryClient();
  return useCreateCleaning({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListCleaningsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(new Date().getFullYear()) });
      }
    }
  });
}

export function useUpdateAppCleaning() {
  const queryClient = useQueryClient();
  return useUpdateCleaning({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListCleaningsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(new Date().getFullYear()) });
      }
    }
  });
}

export function useDeleteAppCleaning() {
  const queryClient = useQueryClient();
  return useDeleteCleaning({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListCleaningsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(new Date().getFullYear()) });
      }
    }
  });
}

export function useMarkAppCleaningPaid() {
  const queryClient = useQueryClient();
  return useMarkCleaningPaid({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListCleaningsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(new Date().getFullYear()) });
      }
    }
  });
}

export function useYearSummary(year: number, ytd?: boolean) {
  return useGetYearSummary(year, ytd !== undefined ? { ytd } : undefined);
}

export function useBalanceForecast() {
  return useGetBalanceForecast();
}
