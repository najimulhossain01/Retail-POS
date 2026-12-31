import { createClient, SupabaseClient } from '@supabase/supabase-js';

// Environment variables or fallback values
const envUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const envKey = (
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY
)?.trim();

const supabaseUrl = envUrl || 'https://placeholder-url.supabase.co';
const supabaseAnonKey = envKey || 'placeholder-anon-key';

export const isSupabaseConfigured = (): boolean => {
  return (
    Boolean(envUrl) &&
    Boolean(envKey) &&
    supabaseUrl !== 'https://placeholder-url.supabase.co' &&
    supabaseAnonKey !== 'placeholder-anon-key'
  );
};

// Supabase client instance
export const supabase: SupabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});

/**
 * Health check to verify cloud database reachability
 */
export async function testSupabaseConnection(): Promise<{ connected: boolean; message: string }> {
  if (!isSupabaseConfigured()) {
    return {
      connected: false,
      message: 'Supabase credentials are not configured. Running in offline mirror mode.',
    };
  }

  try {
    const { error } = await supabase.from('shops').select('id').limit(1);
    if (error && error.code !== 'PGRST116') {
      return { connected: false, message: error.message };
    }
    return { connected: true, message: 'Cloud database connected successfully.' };
  } catch (err) {
    return {
      connected: false,
      message: err instanceof Error ? err.message : 'Failed to connect to Supabase.',
    };
  }
}

export default supabase;
