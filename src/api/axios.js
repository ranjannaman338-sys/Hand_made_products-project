import axios from 'axios';

const API_BASE_URL = (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_API_BASE_URL)
  ? process.env.NEXT_PUBLIC_API_BASE_URL
  : '/api';

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Interceptor to attach JWT token if saved in localStorage (useful fallback for cross-origin or local dev)
api.interceptors.request.use((config) => {
  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('kalakart_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

// Response interceptor for consistent error extraction
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const data = error.response?.data;
    const fieldErrors = Array.isArray(data?.errors) ? data.errors : [];
    const baseMessage =
      data?.message ||
      data?.error ||
      error.message ||
      'An unexpected error occurred';

    const customMessage =
      fieldErrors.length > 0
        ? fieldErrors
            .map((e) => (e?.message ? e.message : String(e)))
            .join(' • ')
        : baseMessage;

    const err = new Error(customMessage);
    err.errors = fieldErrors;
    err.status = error.response?.status;
    return Promise.reject(err);
  }
);

export default api;
