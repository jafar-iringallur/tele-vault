const env = import.meta.env as Record<string, string | undefined>;

export const API_URL: string = env.VITE_API_URL ?? '';
