import axios from 'axios';

const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:8080/api';

const client = axios.create({
  baseURL: API_URL,
  timeout: 10000,
});

export const api = {
  // Reservas
  getReservations: (year?: number, ytd?: boolean) =>
    client.get('/reservations', { params: { year, ytd } }),
  
  // Resumen
  getYearSummary: (year: number, ytd?: boolean) =>
    client.get('/year-summary', { params: { year, ytd } }),
  
  // Ajustes
  getExpenses: () => client.get('/settings/expenses'),
  createExpense: (data: { effectiveFrom: string; monthlyAmount: number }) =>
    client.post('/settings/expenses', data),
  updateExpense: (id: number, data: { effectiveFrom: string; monthlyAmount: number }) =>
    client.put(`/settings/expenses/${id}`, data),
  deleteExpense: (id: number) => client.delete(`/settings/expenses/${id}`),
};

export default client;
